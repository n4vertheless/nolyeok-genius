// Read aloud (premium "audio"). Browser: Web Speech API. Android app: the phone's own TTS engine.
// Mixed sentences are split into Korean and English runs, each read by its own voice,
// so English words get native pronunciation instead of a Korean accent.
import { Capacitor } from '@capacitor/core'
import { TextToSpeech } from '@capacitor-community/text-to-speech'

type Run = { text: string; lang: 'ko-KR' | 'en-US' }

/** Split into runs by script. Digits, spaces and punctuation stay with the run they sit in. */
export function splitByLanguage(text: string): Run[] {
  const runs: Run[] = []
  let cur: Run | null = null
  for (const ch of text) {
    const lang = /[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(ch) ? 'ko-KR' : /[A-Za-zÀ-ž]/.test(ch) ? 'en-US' : null
    if (lang && cur && cur.lang !== lang) {
      // move trailing neutral chars (e.g. "(" before the next word) to the new run
      const m = /[\s([{"'“‘]*$/.exec(cur.text)
      const carry = m ? m[0] : ''
      cur.text = cur.text.slice(0, cur.text.length - carry.length)
      runs.push(cur)
      cur = { text: carry + ch, lang }
    } else if (!cur) cur = { text: ch, lang: lang ?? 'ko-KR' }
    else cur.text += ch
  }
  if (cur) runs.push(cur)
  // a run without letters (only numbers/symbols) joins its neighbour
  const out: Run[] = []
  for (const r of runs) {
    if (!r.text.trim()) { if (out.length) out[out.length - 1].text += r.text; continue }
    out.push(r)
  }
  if (out.length && !/[A-Za-z가-힣]/.test(out[0].text) && out[1]) { out[1].text = out[0].text + out[1].text; out.shift() }
  return out
}

let token = 0
/** 마지막 읽기 실패 이유 (설정 화면에서 보여줌) */
export let lastError = ''

// 목소리 고르기: 언어(en/ko)별로 고른 목소리 이름을 저장해 두고 읽을 때 쓴다
export interface VoiceInfo { name: string; lang: string; local: boolean; idx: number }
let voiceCache: VoiceInfo[] | null = null
let webVoices: SpeechSynthesisVoice[] = []
export async function listVoices(force = false): Promise<VoiceInfo[]> {
  if (voiceCache && !force) return voiceCache
  if (Capacitor.isNativePlatform()) {
    const { voices } = await TextToSpeech.getSupportedVoices().catch(() => ({ voices: [] as SpeechSynthesisVoice[] }))
    voiceCache = voices.map((v, idx) => ({ name: v.name || v.voiceURI, lang: v.lang, local: v.localService, idx }))
  } else if ('speechSynthesis' in window) {
    webVoices = speechSynthesis.getVoices()
    if (!webVoices.length) {
      await new Promise((r) => { speechSynthesis.onvoiceschanged = r; setTimeout(r, 1500) })
      webVoices = speechSynthesis.getVoices()
    }
    voiceCache = webVoices.map((v, idx) => ({ name: v.name, lang: v.lang, local: v.localService, idx }))
  } else voiceCache = []
  return voiceCache
}
export const voicePref = (base: 'en' | 'ko') => localStorage.getItem(`voice:${base}`) ?? ''
export function setVoicePref(base: 'en' | 'ko', name: string) { localStorage.setItem(`voice:${base}`, name) }
function pickVoice(lang: string): VoiceInfo | undefined {
  const base = lang.startsWith('en') ? 'en' : 'ko'
  const name = voicePref(base)
  return name ? voiceCache?.find((v) => v.name === name) : undefined
}
export const pitchPref = () => Number(localStorage.getItem('voice:pitch') ?? 1)
let rate = 0.95
export function setSpeechRate(r: number) { rate = r }

// 지금 읽고 있는 버튼 (화면에서 재생 중 표시용)
let current: string | null = null
const subs = new Set<() => void>()
function setCurrent(k: string | null) { current = k; subs.forEach((f) => f()) }
export function speakingKey() { return current }
export function onSpeakingChange(f: () => void) { subs.add(f); return () => void subs.delete(f) }

export function stopSpeech() {
  token++
  setCurrent(null)
  if (Capacitor.isNativePlatform()) void TextToSpeech.stop().catch(() => {})
  else if ('speechSynthesis' in window) speechSynthesis.cancel()
}

/** 같은 key로 다시 부르면 멈춘다 */
export function toggleSpeak(key: string, ...parts: string[]) {
  if (current === key) { stopSpeech(); return }
  void speak(...parts).then(() => {}) // speak sets current to null at the end
  setCurrent(key)
}

export async function speak(...parts: string[]) {
  const runs = parts.filter((p) => p?.trim()).flatMap((p) => splitByLanguage(p.slice(0, 2000)))
  if (!runs.length) return
  const my = ++token
  if (!voiceCache) await listVoices().catch(() => {})
  const pitch = pitchPref()
  const done = () => { if (my === token) setCurrent(null) }
  if (Capacitor.isNativePlatform()) {
    await TextToSpeech.stop().catch(() => {})
    for (const r of runs) {
      if (my !== token) return // a newer speak() started or it was stopped
      const v = pickVoice(r.lang)
      // 고른 목소리가 안 되면(설치 안 됨 등) 기본 목소리로, 그것도 안 되면 언어 지정 없이 다시 시도
      const tries = [
        ...(v ? [{ text: r.text, lang: v.lang, rate, pitch, voice: v.idx }] : []),
        { text: r.text, lang: r.lang, rate, pitch },
        { text: r.text, rate, pitch },
      ]
      for (const o of tries) {
        if (my !== token) return
        try { await TextToSpeech.speak(o); lastError = ''; break } catch (e) { lastError = String((e as Error)?.message ?? e) }
      }
    }
    done()
    return
  }
  if (!('speechSynthesis' in window)) return done()
  speechSynthesis.cancel()
  await new Promise<void>((resolve) => {
    const fin = () => { done(); resolve() }
    runs.forEach((r, i) => {
      const u = new SpeechSynthesisUtterance(r.text)
      u.lang = r.lang
      u.rate = rate
      u.pitch = pitch
      const v = pickVoice(r.lang)
      if (v && webVoices[v.idx]) { u.voice = webVoices[v.idx]; u.lang = webVoices[v.idx].lang }
      if (i === runs.length - 1) { u.onend = fin; u.onerror = fin }
      speechSynthesis.speak(u)
    })
    // 멈추면 onend가 안 올 수도 있어서 주기적으로 확인
    const iv = setInterval(() => { if (my !== token) { clearInterval(iv); resolve() } }, 300)
  })
}

/** 마지막 speak()가 끝났거나 멈췄는지 확인하는 토큰 */
export function speechToken() { return token }
