// 별표 모의고사: pick starred cards from one folder, answer in order, self-grade, then review mistakes.
import { useEffect, useMemo, useState } from 'react'
import type { Card, Folder } from './db'
import { db } from './db'
import { Images, scopeName, StarButton, Stars, useScopeCards, type Scope } from './App'
import { t } from './i18n'

export interface ExamOpts {
  scope: Scope
  starMin: number
  count: number // 0 = all
  minutes: number // 0 = no limit
  perCard: number // seconds per card, 0 = off; when it runs out the card counts as wrong and the next one comes up
  typeAnswer: boolean
  /** 집중훈련: 다시 암기한 카드만 다음 회독에 다시 나옴, 전부 완료할 때까지 (카드 원래 상태는 안 바뀜) */
  drill?: boolean
}

export function ExamSetup({ scope, folders, back, start, drill = false }: { scope: Scope; folders: Folder[]; back: () => void; start: (o: ExamOpts) => void; drill?: boolean }) {
  const cards = useScopeCards(scope, folders)
  const [o, setO] = useState<ExamOpts>({ scope, starMin: 0, count: drill ? 0 : 20, minutes: 0, perCard: 0, typeAnswer: false, drill })
  const pool = (cards ?? []).filter((c) => c.starLevel >= o.starMin)
  const byLevel = [1, 2, 3, 4, 5].map((l) => (cards ?? []).filter((c) => c.starLevel === l).length)
  const row = (label: string, el: React.ReactNode) => <div className="setting"><div className="grow">{label}</div>{el}</div>
  return (
    <>
      <header className="bar"><button className="icon-btn" onClick={back}>←</button><h1 className="grow ellipsis">{o.drill ? t('집중훈련') : t('모의고사')} · {scopeName(scope, folders)}</h1></header>
      <main className="list">
        {row(t('방식'), (
          <select value={o.drill ? 'drill' : 'exam'} onChange={(e) => setO({ ...o, drill: e.target.value === 'drill', minutes: 0 })}>
            <option value="exam">{t('모의고사')}</option>
            <option value="drill">{t('집중훈련')}</option>
          </select>
        ))}
        <div className="pad small">
          {byLevel.map((n, i) => <span key={i} style={{ marginRight: 14 }}><Stars level={i + 1} /> {n}</span>)}
        </div>
        {row(t('출제 범위'), (
          <select value={o.starMin} onChange={(e) => setO({ ...o, starMin: +e.target.value })}>
            {[0, 1, 2, 3, 4, 5].map((l) => <option key={l} value={l}>{l === 0 ? t('전체 카드') : l === 5 ? '★5' : `★${l} ${t('이상')}`}</option>)}
          </select>
        ))}
        {row(t('문항 수'), (
          <select value={o.count} onChange={(e) => setO({ ...o, count: +e.target.value })}>
            {[10, 20, 30, 50, 100, 0].map((n) => <option key={n} value={n}>{n ? `${n}` : t('전부')}</option>)}
          </select>
        ))}
        {row(t('제한 시간 방식'), (
          <select value={o.perCard ? 'card' : o.minutes ? 'total' : 'none'} onChange={(e) => {
            const m = e.target.value
            setO({ ...o, perCard: m === 'card' ? 10 : 0, minutes: m === 'total' ? 20 : 0 })
          }}>
            <option value="none">{t('없음')}</option>
            <option value="card">{t('카드별 제한 시간')}</option>
            {!o.drill && <option value="total">{t('전체 시험 제한 시간')}</option>}
          </select>
        ))}
        {o.perCard > 0 && row(t('카드당 제한 시간'), (
          <select value={o.perCard} onChange={(e) => setO({ ...o, perCard: +e.target.value })}>
            {[3, 5, 10, 15, 20, 30, 60].map((n) => <option key={n} value={n}>{n === 60 ? `1${t('분')}` : `${n}${t('초')}`}</option>)}
          </select>
        ))}
        {o.minutes > 0 && row(t('전체 제한 시간'), (
          <select value={o.minutes} onChange={(e) => setO({ ...o, minutes: +e.target.value })}>
            {[5, 10, 20, 30, 45, 60, 90, 120].map((n) => <option key={n} value={n}>{`${n}${t('분')}`}</option>)}
          </select>
        ))}
        {row(t('답 직접 쓰기'), <input type="checkbox" className="switch" checked={o.typeAnswer} onChange={(e) => setO({ ...o, typeAnswer: e.target.checked })} />)}
        <p className="muted small pad">{t('출제 가능')} {pool.length}{t('장')}. {o.drill ? t('집중훈련 안내') : t('문제를 보고 답을 떠올린 뒤, 정답을 확인하고 맞음/틀림을 직접 채점해. 시험 중에 왼쪽 위 별을 눌러 별표를 칠 수 있어.')}</p>
        <div className="pad"><button className="primary wide" disabled={!pool.length} onClick={() => start(o)}>{o.drill ? t('훈련 시작') : t('시험 시작')}</button></div>
      </main>
    </>
  )
}

function shuffle<T>(a: T[]) {
  const b = [...a]
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[b[i], b[j]] = [b[j], b[i]]
  }
  return b
}

export function Exam({ opts, folders, back }: { opts: ExamOpts; folders: Folder[]; back: () => void }) {
  const cards = useScopeCards(opts.scope, folders)
  const [ids, setIds] = useState<string[] | null>(null)
  const [i, setI] = useState(0)
  const [shown, setShown] = useState(false)
  const [hidden, setHidden] = useState(false) // 한 번 본 정답을 다시 가린 상태 (채점은 그대로 가능)
  const [typed, setTyped] = useState('')
  const [marks, setMarks] = useState<Record<string, { ok: boolean; typed: string; ms: number; timeout?: boolean }>>({})
  const [cardLeft, setCardLeft] = useState(opts.perCard)
  const [startedAt] = useState(Date.now())
  const [shownAt, setShownAt] = useState(Date.now())
  const [endedAt, setEndedAt] = useState(0)
  const [endAt] = useState(opts.minutes ? Date.now() + opts.minutes * 60000 : 0)
  const [now, setNow] = useState(Date.now())
  const [finished, setFinished] = useState(false)
  // 집중훈련
  const [round, setRound] = useState(1)
  const [seen, setSeen] = useState<Record<string, number>>({}) // 카드별 본 횟수
  const [again, setAgain] = useState<string[]>([]) // 이번 회독에서 다시 암기한 카드
  const [allIds, setAllIds] = useState<string[]>([])
  const [doneIds, setDoneIds] = useState<Set<string>>(new Set())
  useEffect(() => {
    if (cards && !ids) {
      const pool = shuffle(cards.filter((c) => c.starLevel >= opts.starMin))
      const picked = (opts.count ? pool.slice(0, opts.count) : pool).map((c) => c.id)
      setIds(picked)
      setAllIds(picked)
    }
  }, [cards])
  useEffect(() => {
    if (!endAt || finished) return
    const tm = setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= endAt) setFinished(true)
    }, 1000)
    return () => clearInterval(tm)
  }, [finished])
  useEffect(() => {
    if (finished && !endedAt) setEndedAt(Date.now())
  }, [finished])
  // per-card time limit
  useEffect(() => {
    if (!opts.perCard || finished || !ids) return
    setCardLeft(opts.perCard)
    const tm = setInterval(() => setCardLeft((l) => Math.max(0, l - 1)), 1000)
    return () => clearInterval(tm)
  }, [i, round, finished, !!ids])
  useEffect(() => {
    if (opts.perCard && cardLeft === 0 && !finished && ids) grade(false, true)
  }, [cardLeft])
  const byId = useMemo(() => new Map((cards ?? []).map((c) => [c.id, c])), [cards])
  if (!ids || !cards) return <p className="empty">{t('불러오는 중…')}</p>
  const cur = byId.get(ids[i])
  const grade = (ok: boolean, timeout = false) => {
    if (!cur) return
    setMarks((m) => ({ ...m, [cur.id]: { ok, typed, ms: Date.now() - shownAt, timeout } }))
    setShownAt(Date.now())
    setShown(false)
    setHidden(false)
    setTyped('')
    if (opts.drill) {
      setSeen((m) => ({ ...m, [cur.id]: (m[cur.id] ?? 0) + 1 }))
      const nextAgain = ok ? again : [...again, cur.id]
      if (ok) setDoneIds((d) => new Set(d).add(cur.id))
      if (i + 1 < ids.length) { setAgain(nextAgain); setI(i + 1); return }
      // 한 회독 끝: 다시 암기한 카드만 섞어서 다음 회독
      if (!nextAgain.length) { setFinished(true); return }
      setIds(shuffle(nextAgain))
      setAgain([])
      setI(0)
      setRound((r) => r + 1)
      return
    }
    if (i + 1 >= ids.length) setFinished(true)
    else setI(i + 1)
  }
  if (opts.drill && (finished || !cur)) return <DrillResult ids={allIds} done={doneIds} seen={seen} rounds={round} byId={byId} back={back} totalMs={(endedAt || Date.now()) - startedAt} />
  if (finished || !cur) return <ExamResult ids={ids} byId={byId} marks={marks} folders={folders} back={back} totalMs={(endedAt || Date.now()) - startedAt} />
  const left = endAt ? Math.max(0, Math.ceil((endAt - now) / 1000)) : 0
  return (
    <>
      <header className="bar">
        <button className="icon-btn" onClick={back}>←</button>
        <h1 className="grow ellipsis">{opts.drill ? `${round}${t('회독')} · ${i + 1}/${ids.length}` : `${t('모의고사')} ${i + 1}/${ids.length}`}</h1>
        {opts.perCard > 0 && <span className={`timer card-timer ${cardLeft <= 3 ? 'urgent' : ''}`}>⏱ {cardLeft}s</span>}
        {endAt > 0 && <span className="timer">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>}
        <button onClick={() => setFinished(true)}>{t('제출')}</button>
      </header>
      <main className="study">
        <div className="progress"><div className="track"><div style={{ width: `${((i + 1) / ids.length) * 100}%` }} /></div></div>
        <div className="study-head"><StarButton level={cur.starLevel} onPick={(l) => db.cards.update(cur.id, { starLevel: l, starred: l > 0, updatedAt: Date.now() })} />
          {opts.drill && (seen[cur.id] ?? 0) > 0 && <span className="drill-badge">{(seen[cur.id] ?? 0) + 1}{t('번째 보는 중')}</span>}
          <span className="grow" />
          {opts.drill ? <span className="muted small">{t('완료')} {doneIds.size}/{allIds.length}</span> : <span className="muted small">{folders.find((f) => f.id === cur.folderId)?.name}</span>}</div>
        <div className="study-q"><div className="pre">{cur.question}</div><Images names={cur.qImages} /></div>
        {opts.typeAnswer && <div className="pad"><textarea rows={3} placeholder={t('답을 써봐')} value={typed} onChange={(e) => setTyped(e.target.value)} disabled={shown} /></div>}
        <div className={`study-a ${shown && !hidden ? '' : 'covered'}`} onClick={() => { if (window.getSelection()?.toString()) return; if (!shown) setShown(true); else setHidden(!hidden) }}>
          {shown && !hidden ? <><div className="pre">{cur.answer}</div><Images names={cur.aImages} /></> : <span>{t('정답 확인')}</span>}
        </div>
        <div className="study-btns">
          <button className="again" disabled={!shown} onClick={() => grade(false)}>{opts.drill ? t('다시 암기') : `✗ ${t('틀림')}`}</button>
          <button className="known" disabled={!shown} onClick={() => grade(true)}>{opts.drill ? t('암기 완료') : `○ ${t('맞음')}`}</button>
        </div>
      </main>
    </>
  )
}

export function fmtDur(ms: number) {
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return (h ? `${h}${t('시간')} ` : '') + (h || m ? `${m}${t('분')} ` : '') + `${sec}${t('초')}`
}

function ExamResult({ ids, byId, marks, folders, back, totalMs }: { ids: string[]; byId: Map<string, Card>; marks: Record<string, { ok: boolean; typed: string; ms: number; timeout?: boolean }>; folders: Folder[]; back: () => void; totalMs: number }) {
  const [frozenTotal] = useState(totalMs)
  const slowest = ids.filter((id) => marks[id]).sort((a, b) => marks[b].ms - marks[a].ms).slice(0, 5)
  const avg = ids.filter((id) => marks[id]).reduce((s, id) => s + marks[id].ms, 0) / Math.max(1, Object.keys(marks).length)
  const answered = ids.filter((id) => marks[id])
  const right = answered.filter((id) => marks[id].ok).length
  const wrong = ids.filter((id) => marks[id] && !marks[id].ok)
  const skipped = ids.length - answered.length
  const score = Math.round((right / ids.length) * 100)
  const [applied, setApplied] = useState('')
  const bump = async (d: 1 | -1) => {
    const list = d === 1 ? wrong : ids.filter((id) => marks[id]?.ok)
    const now = Date.now()
    for (const id of list) {
      const c = byId.get(id)
      if (!c) continue
      const l = Math.min(5, Math.max(0, c.starLevel + d))
      await db.cards.update(id, { starLevel: l, starred: l > 0, updatedAt: now })
    }
    setApplied(d === 1 ? t('틀린 카드 별을 하나씩 올렸어') : t('맞은 카드 별을 하나씩 내렸어'))
  }
  return (
    <>
      <header className="bar"><button className="icon-btn" onClick={back}>←</button><h1 className="grow">{t('시험 결과')}</h1></header>
      <main className="list pad-x">
        <div className="score"><b>{score}{t('점')}</b><span>{t('맞음')} {right} · {t('틀림')} {wrong.length}{skipped ? ` · ${t('안 푼 문제')} ${skipped}` : ''}</span></div>
        <div className="center muted">⏱ {t('걸린 시간')} {fmtDur(frozenTotal)} · {t('문항당 평균')} {fmtDur(avg)}</div>
        <div className="btns">
          <button disabled={!wrong.length} onClick={() => bump(1)}>{t('틀린 카드 별 +1')}</button>
          <button disabled={!right} onClick={() => bump(-1)}>{t('맞은 카드 별 -1')}</button>
        </div>
        {applied && <div className="notice">{applied}</div>}
        <h3 className="section">{t('가장 오래 걸린 카드')}</h3>
        {slowest.map((id, k) => {
          const c = byId.get(id)!
          return (
            <div className="p-card" key={id}>
              <div className="small muted">{k + 1}. {fmtDur(marks[id].ms)} · {marks[id].timeout ? `⏱ ${t('시간 초과')}` : marks[id].ok ? `○ ${t('맞음')}` : `✗ ${t('틀림')}`}</div>
              <div className="pre"><b>Q.</b> {c.question}</div>
            </div>
          )
        })}
        <h3 className="section">{t('틀린 문제')}</h3>
        {wrong.map((id) => {
          const c = byId.get(id)!
          return (
            <div className="p-card" key={id}>
              <div className="small muted">{folders.find((f) => f.id === c.folderId)?.name}{marks[id].timeout ? ` · ⏱ ${t('시간 초과')}` : ''}</div>
              <div className="pre"><b>Q.</b> {c.question}</div>
              {marks[id].typed && <div className="pre danger-text">✎ {marks[id].typed}</div>}
              <div className="pre p-a">{c.answer}</div>
            </div>
          )
        })}
        {!wrong.length && <p className="muted">{t('틀린 문제가 없어!')}</p>}
      </main>
    </>
  )
}

function DrillResult({ ids, done, seen, rounds, byId, back, totalMs }: { ids: string[]; done: Set<string>; seen: Record<string, number>; rounds: number; byId: Map<string, Card>; back: () => void; totalMs: number }) {
  const [frozenTotal] = useState(totalMs)
  const [applied, setApplied] = useState('')
  const firstTry = ids.filter((id) => done.has(id) && seen[id] === 1).length
  const hard = ids.filter((id) => (seen[id] ?? 0) > 1).sort((a, b) => seen[b] - seen[a])
  const left = ids.filter((id) => !done.has(id))
  const bump = async () => {
    const now = Date.now()
    for (const id of hard) {
      const c = byId.get(id)
      if (!c) continue
      const l = Math.min(5, c.starLevel + 1)
      await db.cards.update(id, { starLevel: l, starred: true, updatedAt: now })
    }
    setApplied(t('여러 번 본 카드 별을 하나씩 올렸어'))
  }
  return (
    <>
      <header className="bar"><button className="icon-btn" onClick={back}>←</button><h1 className="grow">{t('집중훈련 결과')}</h1></header>
      <main className="list pad-x">
        <div className="score"><b>{done.size}/{ids.length}</b><span>{rounds}{t('회독')} · {t('한 번에 완료')} {firstTry} · {t('다시 본 카드')} {hard.length}{left.length ? ` · ${t('남은 카드')} ${left.length}` : ''}</span></div>
        <div className="center muted">⏱ {t('걸린 시간')} {fmtDur(frozenTotal)}</div>
        <div className="btns"><button disabled={!hard.length} onClick={bump}>{t('다시 본 카드 별 +1')}</button></div>
        {applied && <div className="notice">{applied}</div>}
        <h3 className="section">{t('여러 번 본 카드')}</h3>
        {hard.map((id) => {
          const c = byId.get(id)
          if (!c) return null
          return (
            <div className="p-card" key={id}>
              <div className="small muted">{seen[id]}{t('번 봄')}{done.has(id) ? '' : ` · ${t('미완료')}`}</div>
              <div className="pre"><b>Q.</b> {c.question}</div>
              <div className="pre p-a">{c.answer}</div>
            </div>
          )
        })}
        {!hard.length && <p className="muted">{t('전부 한 번에 외웠어!')}</p>}
      </main>
    </>
  )
}
