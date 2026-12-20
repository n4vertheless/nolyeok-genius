// 듣기 모드: 요리·샤워할 때 폴더 단위로 틀어두고 문제 → 쉼 → 정답 순서로 계속 읽어준다.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Card, Folder } from './db'
import { db } from './db'
import { scopeName, StarButton, useScopeCards, type Scope } from './App'
import { setSpeechRate, speak, stopSpeech } from './speech'
import { t } from './i18n'

interface ListenOpts {
  status: 'all' | 'learning' | 'learned'
  starMin: number
  order: 'seq' | 'random'
  read: 'both' | 'q' | 'a'
  swap: boolean
  gap: number // 정답 전 쉬는 초
  between: number // 다음 카드 전 쉬는 초
  repeat: number // 카드마다 반복 횟수
  rate: number
  loop: boolean
  chime: boolean // 카드 사이 '띵' 소리
}
const DEF: ListenOpts = { status: 'all', starMin: 0, order: 'seq', read: 'both', swap: false, gap: 3, between: 4, repeat: 1, rate: 0.95, loop: true, chime: true }

let actx: AudioContext | null = null
function chime() {
  try {
    actx ??= new AudioContext()
    const now = actx.currentTime
    for (const [f, d] of [[880, 0], [1320, 0.12]] as const) {
      const osc = actx.createOscillator(); const g = actx.createGain()
      osc.frequency.value = f; osc.type = 'sine'
      g.gain.setValueAtTime(0.0001, now + d); g.gain.exponentialRampToValueAtTime(0.25, now + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + d + 0.5)
      osc.connect(g).connect(actx.destination); osc.start(now + d); osc.stop(now + d + 0.55)
    }
  } catch { /* */ }
}

function shuffle<T>(a: T[]) {
  const b = [...a]
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]] }
  return b
}

export function ListenPage({ scope, folders, back }: { scope: Scope; folders: Folder[]; back: () => void }) {
  const cards = useScopeCards(scope, folders)
  const [o, setO] = useState<ListenOpts>(() => ({ ...DEF, ...JSON.parse(localStorage.getItem('listenOpts') ?? '{}') }))
  useEffect(() => localStorage.setItem('listenOpts', JSON.stringify(o)), [o])
  const [list, setList] = useState<Card[] | null>(null) // 재생 목록 (시작할 때 고정)
  const [idx, setIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [phase, setPhase] = useState<'q' | 'gap' | 'a' | 'between'>('q')
  const gen = useRef(0)
  const wake = useRef<{ release: () => Promise<void> } | null>(null)

  const pool = useMemo(() => (cards ?? []).filter((c) => (o.status === 'all' || (o.status === 'learned') === c.finished) && c.starLevel >= o.starMin), [cards, o.status, o.starMin])

  // 화면 꺼짐 방지 (재생 중에만)
  useEffect(() => {
    const nav = navigator as Navigator & { wakeLock?: { request: (k: 'screen') => Promise<{ release: () => Promise<void> }> } }
    const get = async () => { try { if (playing && nav.wakeLock && document.visibilityState === 'visible') wake.current = await nav.wakeLock.request('screen') } catch { /* */ } }
    if (playing) void get()
    else { void wake.current?.release().catch(() => {}); wake.current = null }
    const vis = () => { if (playing) void get() }
    document.addEventListener('visibilitychange', vis)
    return () => document.removeEventListener('visibilitychange', vis)
  }, [playing])

  useEffect(() => () => { gen.current++; stopSpeech(); void wake.current?.release().catch(() => {}) }, [])

  const run = async (l: Card[], start: number) => {
    const my = ++gen.current
    setSpeechRate(o.rate)
    const alive = () => my === gen.current
    const wait = (s: number) => new Promise<void>((r) => { const end = Date.now() + s * 1000; const iv = setInterval(() => { if (!alive() || Date.now() >= end) { clearInterval(iv); r() } }, 100) })
    let i = start
    while (alive()) {
      if (i >= l.length) {
        if (!o.loop) break
        i = 0
        if (o.order === 'random') { l = shuffle(l); setList(l) }
      }
      setIdx(i)
      const c = l[i]
      if (o.chime) { setPhase('between'); chime(); await wait(0.8); if (!alive()) return }
      const q = o.swap ? c.answer : c.question
      const a = o.swap ? c.question : c.answer
      for (let k = 0; k < o.repeat && alive(); k++) {
        if (o.read !== 'a') { setPhase('q'); await speak(q || t('사진 문제')) }
        if (!alive()) return
        if (o.read === 'both') { setPhase('gap'); await wait(o.gap) }
        if (!alive()) return
        if (o.read !== 'q') { setPhase('a'); await speak(a || t('사진 정답')) }
        if (!alive()) return
        setPhase('between'); await wait(o.between)
      }
      i++
    }
    if (alive()) setPlaying(false)
  }

  const start = () => {
    const l = o.order === 'random' ? shuffle(pool) : pool
    setList(l); setIdx(0); setPlaying(true)
    void run(l, 0)
  }
  const pause = () => { gen.current++; stopSpeech(); setPlaying(false) }
  const resume = () => { if (!list) return; setPlaying(true); void run(list, idx) }
  const jump = (d: number) => {
    if (!list) return
    const n = Math.min(list.length - 1, Math.max(0, idx + d))
    gen.current++; stopSpeech(); setIdx(n)
    if (playing) void run(list, n)
  }

  const sel = <T extends string | number>(label: string, value: T, opts: [T, string][], set: (v: T) => void) => (
    <div className="setting"><div className="grow">{label}</div>
      <select value={String(value)} onChange={(e) => { const v = opts.find(([k]) => String(k) === e.target.value)![0]; set(v) }}>
        {opts.map(([k, l]) => <option key={String(k)} value={String(k)}>{l}</option>)}
      </select>
    </div>
  )
  const secs = (arr: number[]): [number, string][] => arr.map((n) => [n, `${n}${t('초')}`])

  const cur = list?.[idx]
  const live = cur && cards?.find((c) => c.id === cur.id)
  return (
    <>
      <header className="bar">
        <button className="icon-btn" onClick={() => { pause(); back() }}>←</button>
        <h1 className="grow ellipsis">🎧 {t('듣기')} · {scopeName(scope, folders)}</h1>
      </header>
      {!list ? (
        <main className="list">
          {sel(t('카드 상태'), o.status, [['all', t('전체')], ['learning', t('외우는 중')], ['learned', t('외움')]], (v) => setO({ ...o, status: v }))}
          {sel(t('별표'), o.starMin, [0, 1, 2, 3, 4, 5].map((l) => [l, l === 0 ? t('전체 카드') : l === 5 ? '★5' : `★${l} ${t('이상')}`] as [number, string]), (v) => setO({ ...o, starMin: v }))}
          {sel(t('순서'), o.order, [['seq', t('순서대로')], ['random', t('무작위')]], (v) => setO({ ...o, order: v }))}
          {sel(t('읽을 내용'), o.read, [['both', t('문제 → 정답')], ['q', t('문제만')], ['a', t('정답만')]], (v) => setO({ ...o, read: v }))}
          {sel(t('문제/정답 바꾸기'), o.swap ? 1 : 0, [[0, t('기본')], [1, t('정답을 먼저')]], (v) => setO({ ...o, swap: !!v }))}
          {o.read === 'both' && sel(t('정답 전 생각할 시간'), o.gap, secs([1, 2, 3, 5, 8, 10]), (v) => setO({ ...o, gap: v }))}
          {sel(t('다음 카드 전 쉬는 시간'), o.between, secs([1, 2, 3, 4, 5, 7, 10, 15]), (v) => setO({ ...o, between: v }))}
          {sel(t('카드 사이 알림음'), o.chime ? 1 : 0, [[1, t('켜기')], [0, t('끄기')]], (v) => setO({ ...o, chime: !!v }))}
          {sel(t('카드마다 반복'), o.repeat, [[1, '1'], [2, '2'], [3, '3']], (v) => setO({ ...o, repeat: v }))}
          {sel(t('읽는 속도'), o.rate, [[0.7, '0.7×'], [0.85, '0.85×'], [0.95, '1×'], [1.15, '1.2×'], [1.4, '1.5×']], (v) => setO({ ...o, rate: v }))}
          {sel(t('끝나면'), o.loop ? 1 : 0, [[1, t('처음부터 계속')], [0, t('멈춤')]], (v) => setO({ ...o, loop: !!v }))}
          <p className="muted small pad">{t('들을 카드')} {pool.length}{t('장')}. {t('듣기 안내')}</p>
          <div className="pad"><button className="primary wide" disabled={!pool.length} onClick={start}>▶ {t('듣기 시작')}</button></div>
        </main>
      ) : (
        <main className="listen">
          <div className="listen-progress"><div style={{ width: `${((idx + 1) / list.length) * 100}%` }} /></div>
          <div className="listen-count muted">{idx + 1} / {list.length}</div>
          {cur && (
            <div className="listen-card">
              <div className="listen-star"><StarButton level={live?.starLevel ?? cur.starLevel} onPick={(l) => db.cards.update(cur.id, { starLevel: l, starred: l > 0, updatedAt: Date.now() })} /></div>
              <div className={`listen-q ${phase === 'q' ? 'now' : ''}`}>{o.swap ? cur.answer : cur.question}</div>
              <div className={`listen-a ${phase === 'a' ? 'now' : ''} ${phase === 'q' || phase === 'gap' ? 'hidden' : ''}`}>{o.swap ? cur.question : cur.answer}</div>
              {phase === 'gap' && <div className="muted">… {t('생각해 봐')}</div>}
            </div>
          )}
          <div className="listen-ctrl">
            <button onClick={() => jump(-1)} aria-label={t('이전')}>⏮</button>
            {playing ? <button className="primary big" onClick={pause} aria-label={t('일시정지')}>⏸</button>
              : <button className="primary big" onClick={resume} aria-label={t('재생')}>▶</button>}
            <button onClick={() => jump(1)} aria-label={t('다음')}>⏭</button>
          </div>
          <div className="pad" style={{ textAlign: 'center' }}><button onClick={() => { pause(); setList(null) }}>{t('설정 바꾸기')}</button></div>
        </main>
      )}
    </>
  )
}
