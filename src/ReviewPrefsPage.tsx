import { useEffect, useState } from 'react'
import { db, isArchived, type Folder } from './db'
import { useReviewPrefs, type ReviewPrefs } from './hooks'
import { Sheet } from './App'
import { t } from './i18n'
import { pushReviewPool, testNotification } from './native'

// 알림 시간은 항상 0시 → 24시 순서로 보여주고 저장한다
const sortTimes = <T extends { time: string }>(l: T[]) => [...l].sort((a, b) => a.time.localeCompare(b.time))
const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches

const DAYS = ['일', '월', '화', '수', '목', '금', '토']

export function ReviewPrefsPage({ kind, folders, back }: { kind: 'lock' | 'notify'; folders: Folder[]; back: () => void }) {
  const [p, setRaw] = useReviewPrefs(kind)
  const set = (patch: Partial<ReviewPrefs>) => {
    if (!native && kind === 'notify' && patch.enabled && 'Notification' in window) Notification.requestPermission()
    setRaw(patch)
    pushReviewPool(kind, { ...p, ...patch })
  }
  const [picking, setPicking] = useState(false)
  const [testMsg, setTestMsg] = useState('')
  const timesKey = p.times?.map((x) => x.time).join(',')
  useEffect(() => { if (kind === 'notify' && p.times && document.activeElement?.getAttribute('type') !== 'time' && timesKey !== sortTimes(p.times).map((x) => x.time).join(',')) set({ times: sortTimes(p.times) }) }, [timesKey])
  const decks = folders.filter((f) => !f.isCollection && !isArchived(f.id, folders))
  const chosen = decks.filter((d) => p.deckIds.includes(d.id))
  const label = chosen.length === 0 ? t('덱을 골라줘') : chosen.length === 1 ? chosen[0].name : `${chosen[0].name} ${t('외')} ${chosen.length - 1}${t('개 덱')}`
  const native = !!(window as any).Capacitor?.isNativePlatform?.()
  const sel = <K extends keyof ReviewPrefs>(k: K, opts: [ReviewPrefs[K], string][]) => (
    <select value={String(p[k])} onChange={(e) => set({ [k]: opts.find(([v]) => String(v) === e.target.value)![0] } as Partial<ReviewPrefs>)}>
      {opts.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}
    </select>
  )
  return (
    <>
      <header className="bar">
        <button className="icon-btn" onClick={back}>←</button>
        <h1 className="grow">{kind === 'lock' ? t('잠금화면') : t('카드 알림')}</h1>
      </header>
      <main className="list">
        {!native && kind === 'lock' && <p className="notice">{t('이 기능은 갤럭시 앱에서 작동해. 여기서 바꾼 설정은 동기화되지 않고 기기마다 따로야.')}</p>}
        {!native && kind === 'notify' && <p className="notice">{t('PC에서는 이 앱이 열려 있을 때만 알림이 와. 폰 앱은 닫혀 있어도 와.')}</p>}
        <div className="setting">
          <div className="grow">{kind === 'lock' ? t('잠금화면') : t('알림')}</div>
          <input type="checkbox" className="switch" checked={p.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        </div>
        {kind === 'notify' && (
          <>
            <p className="muted small pad">{t('배터리 최적화 때문에 알림이 늦을 수 있어.')}</p>
            <div className="days">
              {DAYS.map((d, i) => (
                <button key={d} className={p.days[i] ? 'on' : ''} onClick={() => set({ days: p.days.map((x, k) => (k === i ? !x : x)) })}>{t(d)}</button>
              ))}
            </div>
            {p.times.map((tm, i) => (
              <div className="setting" key={i}>
                <input type="time" value={tm.time} onChange={(e) => { const next = p.times.map((x, k) => (k === i ? { ...x, time: e.target.value } : x)); set({ times: coarse ? sortTimes(next) : next }) }} onBlur={() => set({ times: sortTimes(p.times) })} />
                <span className="grow" />
                <input type="checkbox" className="switch" checked={tm.on} onChange={(e) => set({ times: p.times.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)) })} />
                <button className="icon-btn sm" onClick={() => set({ times: p.times.filter((_, k) => k !== i) })}>✕</button>
              </div>
            ))}
            <button className="sheet-item" onClick={() => set({ times: sortTimes([...p.times, { time: '21:00', on: true }]) })}>＋ {t('시간 추가')}</button>
            <h3 className="section">{t('반복 알림')}</h3>
            <div className="setting"><div className="grow">{t('간격')}</div>{sel('intervalMin', [[0, t('안함')], [30, t('30분마다')], [60, t('1시간마다')], [120, t('2시간마다')], [180, t('3시간마다')]])}</div>
            {p.intervalMin > 0 && (
              <div className="setting">
                <div className="grow">{t('알림 받을 시간대')}</div>
                <select value={p.fromHour} onChange={(e) => set({ fromHour: +e.target.value })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}:00</option>)}</select>
                ~
                <select value={p.toHour} onChange={(e) => set({ toHour: +e.target.value })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}:00</option>)}</select>
              </div>
            )}
          </>
        )}
        <h3 className="section">{t('덱 선택')}</h3>
        <button className="setting" onClick={() => setPicking(true)}><span className="grow ellipsis">{label}</span>›</button>
        <div className="radios">
          {([['learning', '외우는 중 카드만'], ['learned', '외운 카드만'], ['both', '둘 다']] as const).map(([k, l]) => (
            <label key={k}><input type="radio" checked={p.pool === k} onChange={() => set({ pool: k })} /> {t(l)}</label>
          ))}
        </div>
        <div className="setting"><div className="grow">{t('별표 카드만')}</div>{sel('starredOnly', [[false, t('끔')], [true, t('켬')]])}</div>
        {kind === 'lock' && (
          <>
            <div className="setting"><div className="grow">{t('정답 표시')}</div>{sel('hideAnswer', [[true, t('가리기')], [false, t('보이기')]])}</div>
            <div className="setting"><div className="grow">{t('아래 버튼')}</div>{sel('buttons', [['grade', t('다시 공부 / 외웠어')], ['nav', t('이전 / 다음만')]])}</div>
            <div className="setting"><div className="grow">{t('카드 순서')}</div>{sel('order', [['random', t('랜덤')], ['sequential', t('순서대로')]])}</div>
            <div className="setting"><div className="grow">{t('문제/정답 바꾸기')}</div>{sel('swap', [['default', t('기본')], ['swap', t('바꾸기')], ['random', t('랜덤')]])}</div>
            <div className="setting"><div className="grow">{t('배경색')}</div><input type="color" value={p.background} onChange={(e) => set({ background: e.target.value })} /></div>
          </>
        )}
        {kind === 'notify' && <div className="setting"><div className="grow">{t('알림 소리')}</div>{sel('sound', [[true, t('켬')], [false, t('끔')]])}</div>}
        {kind === 'notify' && native && <div className="pad"><button onClick={async () => setTestMsg(await testNotification(p))}>{t('테스트 알림 보내기')}</button>{testMsg && <p className="small muted">{testMsg}</p>}</div>}
      </main>
      {picking && (
        <Sheet title={t('덱 선택')} close={() => setPicking(false)}>
          <div className="btns pad-x">
            <button onClick={() => set({ deckIds: decks.map((d) => d.id) })}>{t('전체 선택')}</button>
            <button onClick={() => set({ deckIds: [] })}>{t('전체 해제')}</button>
          </div>
          <div className="deck-pick">
            {folders.filter((f) => !f.parentId && !f.archived).map((f) => <PickNode key={f.id} f={f} folders={folders} p={p} set={set} depth={0} />)}
          </div>
        </Sheet>
      )}
    </>
  )
}

function PickNode({ f, folders, p, set, depth }: { f: Folder; folders: Folder[]; p: ReviewPrefs; set: (x: Partial<ReviewPrefs>) => void; depth: number }) {
  const kids = folders.filter((x) => x.parentId === f.id)
  if (f.isCollection) {
    const ids = folders.filter((x) => !x.isCollection && isUnder(x, f.id, folders)).map((x) => x.id)
    const all = ids.length > 0 && ids.every((id) => p.deckIds.includes(id))
    return (
      <>
        <label style={{ paddingLeft: depth * 18 }}>
          <input type="checkbox" checked={all} onChange={() => set({ deckIds: all ? p.deckIds.filter((x) => !ids.includes(x)) : [...new Set([...p.deckIds, ...ids])] })} /> 📁 {f.name}
        </label>
        {kids.map((k) => <PickNode key={k.id} f={k} folders={folders} p={p} set={set} depth={depth + 1} />)}
      </>
    )
  }
  const on = p.deckIds.includes(f.id)
  return (
    <label style={{ paddingLeft: depth * 18 }}>
      <input type="checkbox" checked={on} onChange={() => set({ deckIds: on ? p.deckIds.filter((x) => x !== f.id) : [...p.deckIds, f.id] })} /> {f.name}
    </label>
  )
}

function isUnder(f: Folder, ancestor: string, folders: Folder[]): boolean {
  let cur: Folder | undefined = f
  while (cur?.parentId) {
    if (cur.parentId === ancestor) return true
    cur = folders.find((x) => x.id === cur!.parentId)
  }
  return false
}

export async function buildPool(p: ReviewPrefs) {
  const folders = await db.folders.toArray()
  const cards = (await db.cards.where('folderId').anyOf(p.deckIds).toArray()).filter(
    (c) => !c.deleted && !isArchived(c.folderId, folders) && (p.pool === 'both' || (p.pool === 'learned') === c.finished) && (!p.starredOnly || c.starred),
  )
  return cards
}
