// Bridge to the Android-only features (lock screen cards, card notifications).
// The web layer computes the card pool and hands it to the native ReviewPlugin; the native side
// reports back cards marked Learned / starred on the lock screen.
import { t } from './i18n'
import { registerPlugin, Capacitor } from '@capacitor/core'
import { db, getSetting, type Card } from './db'
import { DEFAULT_LOCK, type ReviewPrefs } from './hooks'
import { buildPool } from './ReviewPrefsPage'

interface ReviewPlugin {
  configure(o: { kind: 'lock' | 'notify'; prefs: string; cards: string; test?: boolean }): Promise<{ enabled?: boolean; cards?: number; error?: string | null } | undefined>
  openNotificationSettings(): Promise<void>
  missingImages(o: { names: string[] }): Promise<{ names: string[] }>
  saveImage(o: { name: string; data: string }): Promise<void>
  takeActions(): Promise<{ actions: string }>
  hasOverlayPermission(): Promise<{ granted: boolean }>
  requestOverlayPermission(): Promise<void>
  takeOpenCard(): Promise<{ id?: string | null }>
  addListener(ev: 'openCard', cb: () => void): Promise<{ remove: () => void }>
}
const Review = registerPlugin<ReviewPlugin>('Review')
export const isNative = () => Capacitor.isNativePlatform()

export async function pushReviewPool(kind: 'lock' | 'notify', prefs: ReviewPrefs, test = false) {
  if (!isNative()) return
  if (kind === 'lock' && prefs.enabled) {
    const { granted } = await Review.hasOverlayPermission()
    if (!granted) await Review.requestOverlayPermission()
  }
  const pool = await buildPool(prefs)
  const folders = await db.folders.toArray()
  const byId = new Map(folders.map((f) => [f.id, f]))
  const pathOf = (id: string) => { const parts: string[] = []; let f = byId.get(id); while (f) { parts.unshift(f.name); f = f.parentId ? byId.get(f.parentId) : undefined } return parts.join(' › ') }
  const paths = new Map<string, string>()
  const cards = pool.map((c) => {
    if (!paths.has(c.folderId)) paths.set(c.folderId, pathOf(c.folderId))
    return { id: c.id, q: c.question, a: c.answer, s: c.starLevel, qi: c.qImages ?? [], ai: c.aImages ?? [], f: paths.get(c.folderId) }
  })
  if (kind === 'lock') void copyImagesToNative(pool).catch(() => {})
  return await Review.configure({ kind, prefs: JSON.stringify(prefs), cards: JSON.stringify(cards), test })
}

/** 테스트 알림: 안 뜨면 이유를 문장으로 돌려준다 */
export async function testNotification(prefs: ReviewPrefs): Promise<string> {
  try {
    const r = await pushReviewPool('notify', prefs, true)
    if (r && r.enabled === false) { await Review.openNotificationSettings(); return t('알림 권한 꺼짐') }
    if (r && !r.cards) return t('알림 카드 없음')
    if (r?.error) return `${t('알림 오류')} ${r.error}`
    return t('테스트 알림 보냄')
  } catch (e) { return `${t('알림 오류')} ${String(e)}` }
}

async function refreshAll() {
  for (const kind of ['lock', 'notify'] as const) {
    const p = { ...DEFAULT_LOCK, ...(await getSetting<Partial<ReviewPrefs>>(kind, {})) }
    if (p.enabled) await pushReviewPool(kind, p)
  }
}

async function applyActions() {
  const { actions } = await Review.takeActions()
  const list = JSON.parse(actions || '[]') as { id: string; learned?: boolean; star?: number }[]
  const now = Date.now()
  for (const a of list) {
    const patch: Partial<Card> = { updatedAt: now }
    if (a.learned !== undefined) patch.finished = a.learned
    if (a.star !== undefined) Object.assign(patch, { starLevel: a.star, starred: a.star > 0 })
    await db.cards.update(a.id, patch)
  }
}

/** 알림을 눌러 열린 카드: 앱 화면이 이 이벤트를 받아 그 카드로 이동한다 */
export const openCardEvent = (id: string) => window.dispatchEvent(new CustomEvent('open-card', { detail: id }))
async function checkOpenCard() {
  const r = await Review.takeOpenCard().catch(() => null)
  if (r?.id) openCardEvent(r.id)
}

export function startNativeBridge() {
  if (!isNative()) return
  void checkOpenCard()
  void Review.addListener('openCard', () => void checkOpenCard())
  applyActions().then(refreshAll)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { applyActions(); void checkOpenCard() }
    else refreshAll()
  })
}

/** PC / browser fallback for card notifications: while the app is open, show a card at the set times and intervals. */
export function startWebNotifications() {
  if (isNative() || !('Notification' in window)) return
  let lastKey = ''
  const tick = async () => {
    const p = { ...DEFAULT_LOCK, ...(await getSetting<Partial<ReviewPrefs>>('notify', {})) }
    if (!p.enabled || Notification.permission !== 'granted') return
    const d = new Date()
    if (!p.days[d.getDay()]) return
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const mins = d.getHours() * 60 + d.getMinutes()
    const inWindow = p.fromHour <= p.toHour ? d.getHours() >= p.fromHour && d.getHours() <= p.toHour : d.getHours() >= p.fromHour || d.getHours() <= p.toHour
    const due = p.times.some((x) => x.on && x.time === hm) || (p.intervalMin > 0 && inWindow && mins % p.intervalMin === 0)
    const key = `${d.toDateString()} ${hm}`
    if (!due || key === lastKey) return
    lastKey = key
    const pool = await buildPool(p)
    if (!pool.length) return
    const c = pool[Math.floor(Math.random() * pool.length)]
    const n = new Notification(c.question.slice(0, 120), { body: c.answer.slice(0, 200), icon: './favicon.png', silent: !p.sound, tag: 'card' })
    n.onclick = () => { window.focus(); openCardEvent(c.id); n.close() }
  }
  setInterval(tick, 20000)
}


// 잠금화면은 앱 밖(네이티브)이라 IndexedDB 사진을 못 읽는다. 쓰이는 사진만 파일로 복사해 둔다.
let copying = false
async function copyImagesToNative(pool: Card[]) {
  if (copying) return
  copying = true
  try {
    const names = [...new Set(pool.flatMap((c) => [...(c.qImages ?? []), ...(c.aImages ?? [])]))]
    if (!names.length) return
    const { names: missing } = await Review.missingImages({ names })
    for (const n of missing) {
      const row = await db.images.get(n)
      if (!row) continue
      const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = rej; r.readAsDataURL(row.blob) })
      await Review.saveImage({ name: n, data })
    }
  } finally { copying = false }
}
