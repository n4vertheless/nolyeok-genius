import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, deckIdsUnder, isArchived, newCard, newFolder, type Card, type Folder } from './db'
import { useImageUrl, useSettings, type Settings } from './hooks'
import { DataPage } from './DataPage'
import { Icon } from './icons'
import { ListenPage } from './Listen'
import { ReviewPrefsPage } from './ReviewPrefsPage'
import { saveImage } from './images'
import { DrawPad, PlayButton, Recorder } from './media'
import { lastError as ttsError, listVoices, pitchPref, setVoicePref, speak, voicePref, type VoiceInfo, onSpeakingChange, speakingKey, stopSpeech, toggleSpeak } from './speech'
import { connectDrive, syncNow, useSyncStatus } from './sync'
import { t } from './i18n'
import { Capacitor } from '@capacitor/core'
import { App as CapApp } from '@capacitor/app'
import logoUrl from './assets/logo.png'
import { Exam, ExamSetup, type ExamOpts } from './Exam'

export type Scope = 'all' | 'starred' | string
type Filter = 'all' | 'learning' | 'learned'
type View =
  | { name: 'home' }
  | { name: 'deck'; scope: Scope; search?: boolean; focus?: string }
  | { name: 'studySetup'; scope: Scope; filter: Filter; starMin?: number }
  | { name: 'study'; opts: StudyOpts }
  | { name: 'settings' }
  | { name: 'lock' }
  | { name: 'notify' }
  | { name: 'data'; scope?: Scope }
  | { name: 'print'; scope: Scope }
  | { name: 'examSetup'; scope: Scope; drill?: boolean }
  | { name: 'listen'; scope: Scope }
  | { name: 'exam'; opts: ExamOpts }
  | { name: 'archive' }
  | { name: 'card'; id: string }

export function useFolders() {
  return useLiveQuery(async () => (await db.folders.toArray()).filter((f) => !f.deleted), [], [] as Folder[])
}

export function useScopeCards(scope: Scope, folders: Folder[]) {
  return useLiveQuery(
    async () => {
      let rows: Card[]
      const live = (c: Card) => !isArchived(c.folderId, folders)
      if (scope === 'all') rows = (await db.cards.toArray()).filter(live)
      else if (scope === 'starred') rows = (await db.cards.toArray()).filter((c) => c.starred && live(c))
      else rows = await db.cards.where('folderId').anyOf(deckIdsUnder(scope, folders)).toArray()
      return rows.filter((c) => !c.deleted).sort((a, b) => (a.folderId === b.folderId ? a.seqs[0] - b.seqs[0] : a.folderId < b.folderId ? -1 : 1))
    },
    [scope, folders.length, folders.filter((f) => f.archived).length],
    undefined,
  )
}

export function scopeName(scope: Scope, folders: Folder[]) {
  if (scope === 'all') return t('모든 카드')
  if (scope === 'starred') return t('별표 카드')
  return folders.find((f) => f.id === scope)?.name ?? t('덱')
}

export default function App() {
  const [view, setView] = useState<View>({ name: 'home' })
  const [settings] = useSettings()
  const [drawer, setDrawer] = useState(false)
  const [editCard, setEditCard] = useState<Card | null>(null)
  const folders = useFolders()
  const stack = useRef<View[]>([])
  const go = (v: View) => {
    stack.current.push(view)
    setView(v)
    history.pushState(null, '')
  }
  // screens opened from the side menu return to the open menu on back, like 암기짱
  const fromDrawer = useRef<number | null>(null)
  const back = () => {
    const depth = stack.current.length
    setView(stack.current.pop() ?? { name: 'home' })
    if (fromDrawer.current === depth) {
      fromDrawer.current = null
      setDrawer(true)
    }
  }
  // 알림을 누르면 그 카드 화면으로 이동
  const goRef = useRef(go)
  goRef.current = go
  useEffect(() => {
    // 그 카드가 든 덱 화면을 열고 카드 위치로 내려간다 (못 찾으면 카드 한 장 화면)
    const f = async (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      const c = await db.cards.get(id)
      goRef.current(c && !c.deleted ? { name: 'deck', scope: c.folderId, focus: id } : { name: 'card', id })
    }
    window.addEventListener('open-card', f)
    return () => window.removeEventListener('open-card', f)
  }, [])
  useEffect(() => {
    const onPop = () => back()
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  })
  // Android back button: close the open layer, then go back one screen, and only leave the app from the home screen
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const h = CapApp.addListener('backButton', () => {
      const layer = document.querySelector('.scrim, .zoom, [data-back]') as HTMLElement | null
      if (layer) layer.click()
      else if (drawer) setDrawer(false)
      else if (stack.current.length) back()
      else CapApp.minimizeApp()
    })
    return () => void h.then((x) => x.remove())
  })

  useEffect(() => {
    const dark = settings.theme === 'dark' || (settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.text = settings.textSize
  }, [settings.theme, settings.textSize])

  return (
    <div className="app">
      {view.name === 'home' && <Home folders={folders} go={go} openDrawer={() => setDrawer(true)} settings={settings} />}
      {view.name === 'card' && <CardPage key={view.id} id={view.id} folders={folders} settings={settings} go={go} back={() => history.back()} />}
      {view.name === 'deck' && <DeckPage key={view.scope + (view.focus ?? '')} focus={view.focus} search={view.search} scope={view.scope} folders={folders} go={go} back={() => history.back()} settings={settings} />}
      {view.name === 'studySetup' && <StudySetup scope={view.scope} filter={view.filter} starMin={view.starMin} folders={folders} back={() => history.back()} start={(o) => { setView({ name: 'study', opts: o }) }} />}
      {view.name === 'study' && <Study opts={view.opts} folders={folders} back={() => history.back()} edit={(c) => setEditCard(c)} />}
      {editCard && <CardEditor card={editCard} deckId={editCard.folderId} folders={folders} close={() => setEditCard(null)} />}
      {view.name === 'settings' && <SettingsPage back={() => history.back()} />}
      {view.name === 'lock' && <ReviewPrefsPage kind="lock" folders={folders} back={() => history.back()} />}
      {view.name === 'notify' && <ReviewPrefsPage kind="notify" folders={folders} back={() => history.back()} />}
      {view.name === 'data' && <DataPage folders={folders} scope={view.scope} back={() => history.back()} go={go} />}
      {view.name === 'examSetup' && <ExamSetup key={String(view.drill)} drill={view.drill} scope={view.scope} folders={folders} back={() => history.back()} start={(o) => setView({ name: 'exam', opts: o })} />}
      {view.name === 'listen' && <ListenPage scope={view.scope} folders={folders} back={() => history.back()} />}
      {view.name === 'exam' && <Exam opts={view.opts} folders={folders} back={() => history.back()} />}
      <ScrollTop key={view.name} />
      {view.name === 'archive' && <ArchivePage folders={folders} back={() => history.back()} go={go} />}
      {view.name === 'print' && <PrintPage scope={view.scope} folders={folders} back={() => history.back()} />}
      {drawer && <Drawer folders={folders} close={() => setDrawer(false)} go={(v) => { setDrawer(false); fromDrawer.current = stack.current.length + 1; go(v) }} />}
    </div>
  )
}

/* ---------------- Home ---------------- */

function sortFolders(list: Folder[], how: Settings['deckSort']) {
  const l = [...list]
  if (how === 'alpha') l.sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  else if (how === 'oldest') l.sort((a, b) => a.createdAt - b.createdAt)
  else if (how === 'newest') l.sort((a, b) => b.createdAt - a.createdAt)
  else l.sort((a, b) => a.sequence - b.sequence || a.createdAt - b.createdAt)
  return l
}

function Home({ folders, go, openDrawer, settings }: { folders: Folder[]; go: (v: View) => void; openDrawer: () => void; settings: Settings }) {
  const [, setSettings] = useSettings()
  const counts = useLiveQuery(async () => {
    const m = new Map<string, number>()
    let all = 0
    let starred = 0
    await db.cards.each((c) => {
      if (c.deleted) return
      m.set(c.folderId, (m.get(c.folderId) ?? 0) + 1)
      if (isArchived(c.folderId, folders)) return
      all++
      if (c.starred) starred++
    })
    return { m, all, starred }
  }, [folders.filter((f) => f.archived).map((f) => f.id).join(','), folders.length], { m: new Map<string, number>(), all: 0, starred: 0 })
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<'add' | 'sort' | null>(null)
  const [folderMenu, setFolderMenu] = useState<Folder | null>(null)
  const sync = useSyncStatus()

  const countOf = (id: string): number => (counts.m.get(id) ?? 0) + folders.filter((f) => f.parentId === id).reduce((s, f) => s + countOf(f.id), 0)

  // 길게 누르기: 손을 떼면 다중 선택, 누른 채로 움직이면 드래그로 순서 바꾸기
  const [sel, setSel] = useState<Set<string> | null>(null)
  const [archiving, setArchiving] = useState(false)
  const [drag, setDrag] = useState<{ id: string; parentId: string | null; order: string[]; dy: number } | null>(null)
  const press = useRef<{ id: string; x: number; y: number; timer: number; fired: boolean; grab: number; pid: number } | null>(null)
  const dragRef = useRef(drag)
  dragRef.current = drag
  const suppressClick = useRef(false)
  const levelOf = (parentId: string | null) => sortFolders(folders.filter((f) => f.parentId === parentId && !f.archived), settings.deckSort)

  useEffect(() => {
    // 드래그 중에는 화면 스크롤을 막는다
    const tm = (e: TouchEvent) => { if (dragRef.current || press.current?.fired) e.preventDefault() }
    document.addEventListener('touchmove', tm, { passive: false })
    return () => document.removeEventListener('touchmove', tm)
  }, [])

  const onDown = (f: Folder) => (e: React.PointerEvent) => {
    if (e.button > 0) return
    const el = e.currentTarget as HTMLElement
    const pid = e.pointerId
    const p = { id: f.id, x: e.clientX, y: e.clientY, timer: 0, fired: false, grab: 0, pid }
    p.timer = window.setTimeout(() => {
      p.fired = true
      navigator.vibrate?.(30)
      const wrap = el.closest('[data-fid]') as HTMLElement
      p.grab = p.y - wrap.getBoundingClientRect().top
      try { el.setPointerCapture(pid) } catch { /* */ }
      el.classList.add('pressed')
    }, 450)
    press.current = p
  }
  const onMove = (e: React.PointerEvent) => {
    const p = press.current
    if (!p) return
    const dist = Math.hypot(e.clientX - p.x, e.clientY - p.y)
    if (!p.fired) { if (dist > 10) { clearTimeout(p.timer); press.current = null } return }
    let d = dragRef.current
    if (!d) {
      if (dist < 8 || sel) return
      const f = folders.find((x) => x.id === p.id)!
      d = { id: p.id, parentId: f.parentId, order: levelOf(f.parentId).map((x) => x.id), dy: 0 }
    }
    const wrap = document.querySelector(`[data-fid="${CSS.escape(p.id)}"]`) as HTMLElement | null
    if (!wrap) return
    const natural = wrap.getBoundingClientRect().top - d.dy
    let dy = e.clientY - p.grab - natural
    let order = d.order
    const i = order.indexOf(p.id)
    const rectOf = (id: string) => (document.querySelector(`[data-fid="${CSS.escape(id)}"]`) as HTMLElement | null)?.getBoundingClientRect()
    const prev = i > 0 ? rectOf(order[i - 1]) : undefined
    const next = i < order.length - 1 ? rectOf(order[i + 1]) : undefined
    if (prev && e.clientY < prev.top + prev.height / 2) {
      order = [...order]; [order[i - 1], order[i]] = [order[i], order[i - 1]]; dy += prev.height
    } else if (next && e.clientY > next.top + next.height / 2) {
      order = [...order]; [order[i + 1], order[i]] = [order[i], order[i + 1]]; dy -= next.height
    }
    setDrag({ ...d, order, dy })
  }
  const onUp = async (e: React.PointerEvent) => {
    const p = press.current
    press.current = null
    ;(e.currentTarget as HTMLElement).classList.remove('pressed')
    if (!p) return
    clearTimeout(p.timer)
    if (!p.fired) return
    suppressClick.current = true
    setTimeout(() => (suppressClick.current = false), 150)
    const d = dragRef.current
    if (d) {
      setDrag(null)
      const now = Date.now()
      const byId = new Map(folders.map((f) => [f.id, f]))
      // 보관된 형제 폴더는 뒤로 보내고, 보이는 순서대로 번호를 다시 매긴다
      const hidden = folders.filter((f) => f.parentId === d.parentId && f.archived).map((f) => f.id)
      await db.folders.bulkPut([...d.order, ...hidden].map((id, k) => ({ ...byId.get(id)!, sequence: k, updatedAt: now })))
      if (settings.deckSort !== 'custom') setSettings({ deckSort: 'custom' })
    } else if (e.type === 'pointerup') {
      setSel((s) => toggle(s ?? new Set(), p.id))
    }
  }
  const onCancel = (e: React.PointerEvent) => {
    const p = press.current
    if (p && !p.fired) { clearTimeout(p.timer); press.current = null }
    else if (p) void onUp(e)
  }
  const tapRow = (f: Folder) => {
    if (suppressClick.current) { suppressClick.current = false; return }
    if (sel) { const n = toggle(sel, f.id); setSel(n.size ? n : null); return }
    if (f.isCollection) setOpen((s) => toggle(s, f.id))
    else go({ name: 'deck', scope: f.id })
  }
  const selected = sel ? folders.filter((f) => sel.has(f.id)) : []
  const selCards = selected.reduce((s, f) => s + countOf(f.id), 0)
  const bulkMove = async () => {
    const ids = new Set(selected.map((f) => f.id))
    const collections = folders.filter((x) => x.isCollection && !ids.has(x.id) && !selected.some((s) => deckIdsUnder(s.id, folders).includes(x.id) || isUnder(x.id, s.id)))
    const names = [t('(맨 위)'), ...collections.map((c) => c.name)]
    const pick = prompt(`${t('옮길 곳 번호')}\n${names.map((n, i) => `${i}. ${n}`).join('\n')}`)
    if (pick == null) return
    const k = Number(pick)
    if (Number.isNaN(k) || k < 0 || k >= names.length) return
    const now = Date.now()
    await db.folders.bulkPut(selected.map((f) => ({ ...f, parentId: k === 0 ? null : collections[k - 1].id, updatedAt: now })))
    setSel(null)
  }
  const isUnder = (id: string, ancestor: string): boolean => {
    let cur = folders.find((f) => f.id === id)
    while (cur?.parentId) { if (cur.parentId === ancestor) return true; cur = folders.find((f) => f.id === cur!.parentId) }
    return false
  }
  const bulkDelete = async () => {
    const all = new Set<string>()
    const add = (id: string) => { all.add(id); folders.filter((f) => f.parentId === id).forEach((f) => add(f.id)) }
    selected.forEach((f) => add(f.id))
    const ids = [...all]
    const n = await db.cards.where('folderId').anyOf(ids).filter((c) => !c.deleted).count()
    if (!confirm(t('여러 개 삭제 확인', { k: selected.length, n }))) return
    const now = Date.now()
    await db.transaction('rw', db.folders, db.cards, async () => {
      await db.folders.where('id').anyOf(ids).modify({ deleted: 1, updatedAt: now })
      await db.cards.where('folderId').anyOf(ids).modify({ deleted: 1, updatedAt: now })
    })
    setSel(null)
  }

  const renderLevel = (parentId: string | null, depth: number): React.ReactNode => {
    let list = levelOf(parentId)
    if (drag && drag.parentId === parentId) { const m = new Map(list.map((f) => [f.id, f])); list = drag.order.map((id) => m.get(id)!).filter(Boolean) }
    return list.map((f) => {
      const dragging = drag?.id === f.id
      return (
        <div key={f.id} data-fid={f.id} className={dragging ? 'dragging' : ''} style={dragging ? { transform: `translateY(${drag!.dy}px)` } : undefined}>
          <div className={`row ${sel?.has(f.id) ? 'selected' : ''}`} style={{ paddingLeft: 16 + depth * 20 }}>
            <button className="row-main no-select" onClick={() => tapRow(f)} onPointerDown={onDown(f)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel} onContextMenu={(e) => e.preventDefault()}>
              {sel && <span className={`check ${sel.has(f.id) ? 'on' : ''}`}>{sel.has(f.id) ? '✓' : ''}</span>}
              <span className={`ico ${f.isCollection ? 'ico-folder' : 'ico-deck'}`}><Icon name={f.isCollection ? (open.has(f.id) ? 'folderOpen' : 'folder') : 'deck'} /></span>
              <span className="grow">{f.name}</span>
              <span className="muted">{countOf(f.id)}</span>
              {f.isCollection && <span className="chev">{open.has(f.id) ? '⌄' : '‹'}</span>}
            </button>
            {!sel && <button className="icon-btn" onClick={() => setFolderMenu(f)} aria-label={t('메뉴')}>⋮</button>}
          </div>
          {f.isCollection && open.has(f.id) && !dragging && renderLevel(f.id, depth + 1)}
        </div>
      )
    })
  }

  if (sel) return (
    <>
      <header className="bar sel-bar">
        <button className="icon-btn" data-back onClick={() => setSel(null)} aria-label={t('닫기')}>✕</button>
        <h1 className="grow">{t('선택됨', { k: sel.size })}</h1>
        <button onClick={() => {
          const all = folders.filter((f) => !f.archived && !isArchived(f.id, folders) && (f.parentId === null || open.has(f.parentId)))
          setSel(sel.size >= all.length ? new Set() : new Set(all.map((f) => f.id)))
        }}>{t('전체 선택')}</button>
      </header>
      <main className="list">
        <p className="muted small pad">{t('선택한 폴더 안 카드')} {selCards}{t('장')}</p>
        {renderLevel(null, 0)}
      </main>
      <div className="sel-actions">
        <button disabled={!sel.size} onClick={() => setArchiving(true)}>🗄<span>{t('보관함')}</span></button>
        <button disabled={!sel.size} onClick={bulkMove}>⇄<span>{t('옮기기')}</span></button>
        <button disabled={sel.size !== 1} onClick={() => { const f = selected[0]; setSel(null); go({ name: 'examSetup', scope: f.id }) }}>📝<span>{t('모의고사')}</span></button>
        <button className="danger" disabled={!sel.size} onClick={bulkDelete}>🗑<span>{t('삭제')}</span></button>
      </div>
      {archiving && <ArchiveTargetSheet items={selected.filter((f) => !selected.some((p) => p.id !== f.id && isUnder(f.id, p.id)))} folders={folders} close={() => setArchiving(false)} done={() => { setArchiving(false); setSel(null) }} />}
    </>
  )

  return (
    <>
      <header className="bar">
        <button className="icon-btn" onClick={openDrawer} aria-label={t('메뉴')}>☰</button>
        <img src={logoUrl} className="logo" alt="" /><h1 className="grow">{t('노력의 천재')}</h1>
        <button className="icon-btn" title={t('검색')} onClick={() => go({ name: 'deck', scope: 'all', search: true })}><Icon name="search" /></button>
        {sync.connected && (
          <button className="sync-pill" title={sync.error ?? t('지금 동기화')} onClick={() => (sync.needLogin ? connectDrive().catch(() => {}) : syncNow())}>
            {sync.busy ? `⟳ ${t('동기화 중')}` : sync.needLogin ? `↻ ${t('다시 로그인')}` : sync.error ? `⚠ ${t('동기화 오류')}` : `✓ ${t('동기화됨')}`}
          </button>
        )}
        <button className="icon-btn" onClick={() => setMenu('sort')} aria-label={t('정렬')}>⋮</button>
      </header>
      <main className="list">
        <button className="row-main row" onClick={() => go({ name: 'deck', scope: 'all' })}>
          <span className="ico"><Icon name="all" /></span><span className="grow">{t('모든 카드')}</span><span className="muted">{counts.all}</span>
        </button>
        <button className="row-main row" onClick={() => go({ name: 'deck', scope: 'starred' })}>
          <span className="ico ico-star"><Icon name="star" /></span><span className="grow">{t('별표 카드')}</span><span className="muted">{counts.starred}</span>
        </button>
        {renderLevel(null, 0)}
        {folders.length > 0 && (
          <button className="row-main row archive-row" onClick={() => go({ name: 'archive' })}>
            <span className="ico"><Icon name="archive" /></span><span className="grow">{t('보관함')}</span><span className="muted">{folders.filter((f) => f.archived).length}</span>
          </button>
        )}
        {folders.length === 0 && (
          <div className="empty">
            <p>{t('아직 덱이 없어.')}</p>
            <p>{t('오른쪽 아래 + 버튼으로 새 덱을 만들거나, 암기짱 memk 백업을 가져와.')}</p>
          </div>
        )}
      </main>
      <button className="fab" onClick={() => setMenu('add')} aria-label={t('추가')}><span className="plus" /></button>
      {menu === 'add' && (
        <Sheet title={t('추가')} close={() => setMenu(null)}>
          <SheetItem icon="✎" label={t('새 카드')} onClick={async () => {
            setMenu(null)
            let deck = folders.find((f) => !f.isCollection)
            if (!deck) { deck = newFolder(t('기본 덱'), false, null); await db.folders.put(deck) }
            go({ name: 'deck', scope: deck.id })
          }} />
          <SheetItem icon="☰" label={t('새 덱')} onClick={async () => { setMenu(null); const n = prompt('덱 이름'); if (n) await db.folders.put(newFolder(n, false, null)) }} />
          <SheetItem icon="📁" label={t('새 컬렉션')} onClick={async () => { setMenu(null); const n = prompt('컬렉션 이름'); if (n) await db.folders.put(newFolder(n, true, null)) }} />
          <SheetItem icon="⇩" label={t('엑셀·붙여넣기·Claude로 가져오기')} onClick={() => { setMenu(null); go({ name: 'data' }) }} />
          <SheetItem icon="💡" label={t('MEMK 파일 가져오기')} onClick={() => { setMenu(null); go({ name: 'data' }) }} />
        </Sheet>
      )}
      {menu === 'sort' && (
        <Sheet title={t('덱 정렬')} close={() => setMenu(null)}>
          {([['alpha', t('가나다순')], ['oldest', t('오래된 순')], ['newest', t('최신 순')], ['custom', t('직접 정렬 (길게 눌러 끌기)')]] as const).map(([k, l]) => (
            <SheetItem key={k} icon={settings.deckSort === k ? '●' : '○'} label={l} onClick={() => { setSettings({ deckSort: k }); setMenu(null) }} />
          ))}
        </Sheet>
      )}
      {folderMenu && <FolderMenu f={folderMenu} folders={folders} close={() => setFolderMenu(null)} go={go} />}
    </>
  )
}

function toggle(s: Set<string>, id: string) {
  const n = new Set(s)
  if (n.has(id)) n.delete(id)
  else n.add(id)
  return n
}

function FolderMenu({ f, folders, close, go }: { f: Folder; folders: Folder[]; close: () => void; go: (v: View) => void }) {
  const siblings = folders.filter((x) => x.parentId === f.parentId).sort((a, b) => a.sequence - b.sequence || a.createdAt - b.createdAt)
  const move = async (d: -1 | 1) => {
    const i = siblings.findIndex((x) => x.id === f.id)
    const j = i + d
    if (j < 0 || j >= siblings.length) return
    ;[siblings[i], siblings[j]] = [siblings[j], siblings[i]]
    const now = Date.now()
    await db.folders.bulkPut(siblings.map((x, k) => ({ ...x, sequence: k, updatedAt: now })))
  }
  const collections = folders.filter((x) => x.isCollection && x.id !== f.id)
  return (
    <Sheet title={f.name} close={close}>
      {f.isCollection && <SheetItem icon="☰" label={t('이 컬렉션에 새 덱')} onClick={async () => { const n = prompt('덱 이름'); if (n) await db.folders.put(newFolder(n, false, f.id)); close() }} />}
      {f.isCollection && <SheetItem icon="📁" label={t('이 컬렉션에 새 컬렉션')} onClick={async () => { const n = prompt('컬렉션 이름'); if (n) await db.folders.put(newFolder(n, true, f.id)); close() }} />}
      {f.isCollection && <SheetItem icon="▶" label={t('전체 카드 보기·공부')} onClick={() => { close(); go({ name: 'deck', scope: f.id }) }} />}
      <SheetItem icon="📝" label={t('모의고사')} onClick={() => { close(); go({ name: 'examSetup', scope: f.id }) }} />
      <SheetItem icon="🎯" label={t('집중훈련 (다 외울 때까지)')} onClick={() => { close(); go({ name: 'examSetup', scope: f.id, drill: true }) }} />
      <SheetItem icon="🎧" label={t('듣기 (틀어두고 듣기)')} onClick={() => { close(); go({ name: 'listen', scope: f.id }) }} />
      <SheetItem icon="✎" label={t('이름 바꾸기')} onClick={async () => { const n = prompt('새 이름', f.name); if (n) await db.folders.update(f.id, { name: n, updatedAt: Date.now() }); close() }} />
      <SheetItem icon="↑" label={t('위로')} onClick={() => move(-1)} />
      <SheetItem icon="↓" label={t('아래로')} onClick={() => move(1)} />
      <SheetItem icon="⇄" label={t('다른 컬렉션으로 옮기기')} onClick={async () => {
        const names = [t('(맨 위)'), ...collections.map((c) => c.name)]
        const pick = prompt(`${t('옮길 곳 번호')}\n${names.map((n, i) => `${i}. ${n}`).join('\n')}`)
        if (pick == null) return
        const k = Number(pick)
        if (Number.isNaN(k) || k < 0 || k >= names.length) return
        await db.folders.update(f.id, { parentId: k === 0 ? null : collections[k - 1].id, updatedAt: Date.now() })
        close()
      }} />
      <SheetItem icon="🗄" label={f.archived ? t('보관함에서 꺼내기') : t('보관함으로 옮기기')} onClick={async () => { await db.folders.update(f.id, { archived: f.archived ? 0 : 1, updatedAt: Date.now() }); close() }} />
      <SheetItem icon="⇪" label={t('내보내기 (MEMK, 엑셀, PDF)')} onClick={() => { close(); go({ name: 'data', scope: f.id }) }} />
      <SheetItem icon="🗑" label={t('삭제')} danger onClick={async () => {
        const ids = [f.id, ...folders.filter((x) => deckIdsUnder(f.id, folders).includes(x.id) || x.parentId === f.id).map((x) => x.id)]
        const n = await db.cards.where('folderId').anyOf(ids).count()
        if (!confirm(t('삭제 확인', { name: f.name, n }))) return
        const now = Date.now()
        await db.transaction('rw', db.folders, db.cards, async () => {
          await db.folders.where('id').anyOf(ids).modify({ deleted: 1, updatedAt: now })
          await db.cards.where('folderId').anyOf(ids).modify({ deleted: 1, updatedAt: now })
        })
        close()
      }} />
    </Sheet>
  )
}

/* ---------------- Archive (보관함) ---------------- */

// 보관하기: 각각 따로, 새 학기 폴더로 묶어서, 또는 이미 있는 보관 폴더에 넣기
async function archiveInto(items: Folder[], target: { kind: 'each' } | { kind: 'new'; name: string } | { kind: 'group'; id: string }) {
  const now = Date.now()
  if (target.kind === 'each') {
    await db.folders.bulkPut(items.map((f) => ({ ...f, archived: 1 as const, updatedAt: now })))
    return
  }
  let gid: string
  if (target.kind === 'new') {
    const g = { ...newFolder(target.name, true, null), archived: 1 as const }
    await db.folders.put(g)
    gid = g.id
  } else gid = target.id
  await db.folders.bulkPut(items.filter((f) => f.id !== gid).map((f) => ({ ...f, prevParentId: f.parentId, parentId: gid, archived: 0 as const, updatedAt: now })))
}

function ArchiveTargetSheet({ items, folders, close, done }: { items: Folder[]; folders: Folder[]; close: () => void; done: () => void }) {
  const groups = folders.filter((f) => f.archived && f.isCollection && !items.some((i) => i.id === f.id))
  const [mode, setMode] = useState<'new' | 'group' | 'each'>('new')
  const [name, setName] = useState(() => { const d = new Date(); return `${d.getFullYear()}년 ${d.getMonth() < 7 ? 1 : 2}학기` })
  const [gid, setGid] = useState(groups[0]?.id ?? '')
  return (
    <Sheet title={t('어떻게 보관할까?')} close={close}>
      <div className="pad archive-target">
        <label><input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /> {t('새 학기 폴더로 묶기')}</label>
        {mode === 'new' && <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('예: 2026년 2학기')} />}
        {groups.length > 0 && <label><input type="radio" checked={mode === 'group'} onChange={() => setMode('group')} /> {t('기존 보관 폴더에 넣기')}</label>}
        {mode === 'group' && <select value={gid} onChange={(e) => setGid(e.target.value)}>{groups.map((g) => <option key={g.id} value={g.id}>📁 {g.name}</option>)}</select>}
        <label><input type="radio" checked={mode === 'each'} onChange={() => setMode('each')} /> {t('묶지 않고 각각 보관')}</label>
        <p className="muted small">{t('선택')} {items.length}{t('개')}: {items.map((i) => i.name).join(', ')}</p>
        <button className="primary wide" disabled={!items.length || (mode === 'new' && !name.trim()) || (mode === 'group' && !gid)} onClick={async () => {
          await archiveInto(items, mode === 'each' ? { kind: 'each' } : mode === 'new' ? { kind: 'new', name: name.trim() } : { kind: 'group', id: gid })
          done()
        }}>🗄 {t('보관하기')}</button>
      </div>
    </Sheet>
  )
}

function ArchivePage({ folders, back, go }: { folders: Folder[]; back: () => void; go: (v: View) => void }) {
  const archived = folders.filter((f) => f.archived)
  const [menu, setMenu] = useState<Folder | null>(null)
  const [picking, setPicking] = useState(false)
  const [target, setTarget] = useState(false)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [sel, setSel] = useState<Set<string>>(new Set())
  const archivedIds = archived.map((f) => f.id).join(',')
  const counts = useLiveQuery(async () => {
    const m = new Map<string, number>()
    await db.cards.each((c) => { if (!c.deleted) m.set(c.folderId, (m.get(c.folderId) ?? 0) + 1) })
    return m
  }, [archivedIds, folders.length], new Map<string, number>())
  const countOf = (id: string): number => (counts.get(id) ?? 0) + folders.filter((f) => f.parentId === id).reduce((s, f) => s + countOf(f.id), 0)
  // 꺼내기: 묶이기 전 자리(있으면)로 돌려놓는다
  const restore = async (f: Folder) => {
    const now = Date.now()
    if (f.archived) await db.folders.update(f.id, { archived: 0, updatedAt: now })
    else {
      const prev = f.prevParentId && folders.some((x) => x.id === f.prevParentId && !isArchived(x.id, folders)) ? f.prevParentId : null
      await db.folders.update(f.id, { parentId: prev, prevParentId: undefined, updatedAt: now })
    }
  }
  const unpack = async (g: Folder) => {
    const kids = folders.filter((f) => f.parentId === g.id)
    for (const k of kids) await restore(k)
    await db.folders.update(g.id, { deleted: 1, updatedAt: Date.now() })
  }
  const row = (f: Folder, depth: number): React.ReactNode => (
    <div key={f.id}>
      <div className="row" style={{ paddingLeft: 16 + depth * 20, paddingRight: 4 }}>
        <button className="row-main" onClick={() => (f.isCollection ? setOpen((s) => toggle(s, f.id)) : go({ name: 'deck', scope: f.id }))}>
          <span className={`ico ${f.isCollection ? 'ico-folder' : 'ico-deck'}`}><Icon name={f.isCollection ? (open.has(f.id) ? 'folderOpen' : 'folder') : 'deck'} /></span>
          <span className="grow">{f.name}</span>
          <span className="muted">{countOf(f.id)}</span>
        </button>
        <button onClick={() => restore(f)}>{t('꺼내기')}</button>
        <button className="icon-btn" onClick={() => setMenu(f)}>⋮</button>
      </div>
      {f.isCollection && open.has(f.id) && (
        <>
          {sortFolders(folders.filter((x) => x.parentId === f.id), 'custom').map((x) => row(x, depth + 1))}
          {depth === 0 && folders.some((x) => x.parentId === f.id) && <div className="pad small" style={{ paddingLeft: 36 + depth * 20 }}><button onClick={() => unpack(f)}>{t('폴더 풀어서 전부 꺼내기')}</button></div>}
        </>
      )}
    </div>
  )
  const pickable = folders.filter((f) => !f.archived && !isArchived(f.id, folders))
  return (
    <>
      <header className="bar"><button className="icon-btn" onClick={back}>←</button><h1 className="grow">{t('보관함')}</h1></header>
      <main className="list">
        <p className="muted small pad">{t('보관함 설명 학기')}</p>
        {sortFolders(archived, 'custom').map((f) => row(f, 0))}
        {!archived.length && <p className="empty">{t('보관함이 비어 있어.')}</p>}
        <div className="pad btns">
          <button className="primary" onClick={() => setPicking(true)}>🗄 {t('여러 덱 한 번에 보관하기')}</button>
          {archived.length > 1 && <button onClick={async () => { const now = Date.now(); await db.folders.bulkPut(archived.map((f) => ({ ...f, archived: 0 as const, updatedAt: now }))) }}>{t('전부 꺼내기')}</button>}
        </div>
      </main>
      {menu && <FolderMenu f={menu} folders={folders} close={() => setMenu(null)} go={go} />}
      {picking && !target && (
        <Sheet title={t('보관할 덱 고르기')} close={() => setPicking(false)}>
          <div className="deck-pick">
            {pickable.map((f) => (
              <label key={f.id} style={{ paddingLeft: (f.parentId ? 18 : 0) }}>
                <input type="checkbox" checked={sel.has(f.id)} onChange={() => setSel((x) => toggle(x, f.id))} /> {f.isCollection ? '📁 ' : ''}{f.name}
              </label>
            ))}
          </div>
          <div className="pad btns">
            <button className="primary" disabled={!sel.size} onClick={() => setTarget(true)}>{t('다음')} ({sel.size})</button>
          </div>
        </Sheet>
      )}
      {target && <ArchiveTargetSheet items={pickable.filter((f) => sel.has(f.id) && !pickable.some((p) => sel.has(p.id) && p.id !== f.id && deckIdsUnder(p.id, folders).includes(f.id)))} folders={folders} close={() => setTarget(false)} done={() => { setTarget(false); setPicking(false); setSel(new Set()) }} />}
    </>
  )
}

/* ---------------- Drawer ---------------- */

function Drawer({ folders, close, go }: { folders: Folder[]; close: () => void; go: (v: View) => void }) {
  const stats = useLiveQuery(async () => {
    let learning = 0
    let learned = 0
    await db.cards.each((c) => {
      if (c.deleted) return
      if (c.finished) learned++
      else learning++
    })
    return { learning, learned }
  }, [], { learning: 0, learned: 0 })
  const decks = folders.filter((f) => !f.isCollection).length
  const total = stats.learning + stats.learned
  return (
    <div className="scrim" onClick={close}>
      <nav className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="stats">
          <div><b>{decks}</b><span>{t('덱')}</span></div>
          <div><b>{stats.learning}</b><span>{t('외우는 중')}</span></div>
          <div><b>{stats.learned}</b><span>{t('외움')}</span></div>
          <div><b>{total ? Math.round((stats.learned / total) * 100) : 0}%</b><span>{t('진행률')}</span></div>
        </div>
        <SheetItem icon="☁" label={t('백업·동기화·가져오기·내보내기')} onClick={() => go({ name: 'data' })} />
        <SheetItem icon="🗄" label={t('보관함')} onClick={() => go({ name: 'archive' })} />
        <SheetItem icon="🔔" label={t('카드 알림')} onClick={() => go({ name: 'notify' })} />
        <SheetItem icon="🔒" label={t('잠금화면')} onClick={() => go({ name: 'lock' })} />
        <SheetItem icon="⚙" label={t('설정')} onClick={() => go({ name: 'settings' })} />
      </nav>
    </div>
  )
}

/* ---------------- Deck / card list ---------------- */

function DeckPage({ scope, folders, go, back, settings, search, focus }: { focus?: string; search?: boolean; scope: Scope; folders: Folder[]; go: (v: View) => void; back: () => void; settings: Settings }) {
  const cards = useScopeCards(scope, folders)
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [starMin, setStarMin] = useState(() => Number(sessionStorage.getItem(`star:${scope}`) ?? 0))
  useEffect(() => sessionStorage.setItem(`star:${scope}`, String(starMin)), [starMin])
  const [editing, setEditing] = useState<Card | 'new' | null>(null)
  const [limit, setLimit] = useState(150)
  const [showAll, setShowAll] = useState(settings.showAnswers)
  const isDeck = !!folders.find((f) => f.id === scope && !f.isCollection)
  const listRef = useRef<HTMLElement>(null)
  const posKey = `pos:${scope}`

  const shown = useMemo(() => {
    if (!cards) return []
    const s = q.trim().toLowerCase()
    return cards.filter(
      (c) => (filter === 'all' || (filter === 'learned') === c.finished) && c.starLevel >= starMin && (!s || c.question.toLowerCase().includes(s) || c.answer.toLowerCase().includes(s)),
    )
  }, [cards, filter, q, starMin])

  // 알림에서 온 카드: 목록에서 그 위치로 내려가고 잠깐 강조
  const focused = useRef(false)
  useEffect(() => {
    if (!focus || !cards || focused.current) return
    const idx = shown.findIndex((c) => c.id === focus)
    if (idx < 0) return
    focused.current = true
    setLimit((l) => Math.max(l, idx + 30))
    setTimeout(() => document.querySelector(`[data-cid="${focus}"]`)?.scrollIntoView({ block: 'center' }), 80)
  }, [focus, cards, shown])
  useEffect(() => {
    if (focus || !settings.rememberPosition || !cards) return
    const y = Number(localStorage.getItem(posKey) ?? 0)
    if (y) {
      setLimit(10000)
      requestAnimationFrame(() => window.scrollTo(0, y))
    }
    const onScroll = () => localStorage.setItem(posKey, String(window.scrollY))
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [settings.rememberPosition, !!cards])

  useEffect(() => {
    const onScroll = () => {
      if (window.innerHeight + window.scrollY > document.body.scrollHeight - 1500) setLimit((l) => (l < shown.length ? l + 150 : l))
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [shown.length])

  const learning = cards?.filter((c) => !c.finished).length ?? 0
  const learned = (cards?.length ?? 0) - learning
  // 외움/외우는 중 칸에서 여러 장 골라서 반대쪽으로 보내기
  const [pick, setPick] = useState<Set<string> | null>(null)
  useEffect(() => setPick(null), [filter])
  const moveTo = async (finished: boolean, ids: string[]) => {
    if (!ids.length) return
    const now = Date.now()
    await db.cards.where('id').anyOf(ids).modify({ finished, updatedAt: now })
    setPick(null)
  }
  const target = filter === 'learned' ? t('외우는 중으로') : t('외움으로')

  return (
    <>
      <div className="deck-top">
      <header className="bar">
        <button className="icon-btn" onClick={back} aria-label={t('뒤로')}>←</button>
        <h1 className="grow ellipsis">{scopeName(scope, folders)}</h1>
        <button className="icon-btn" title={t('정답 보이기/숨기기')} onClick={() => setShowAll((s) => !s)}><Icon name={showAll ? 'eye' : 'eyeOff'} /></button>
        <button className="icon-btn" title={t('듣기')} onClick={() => go({ name: 'listen', scope })}><Icon name="headphones" /></button>
        <button className="icon-btn" title={t('모의고사')} onClick={() => go({ name: 'examSetup', scope })}><Icon name="exam" /></button>
        <button className="icon-btn" title={t('내보내기')} onClick={() => go({ name: 'data', scope })}><Icon name="share" /></button>
      </header>
      <div className="tabs">
        {([['all', `${t('전체')} ${cards?.length ?? 0}`], ['learning', `${t('외우는 중')} ${learning}`], ['learned', `${t('외움')} ${learned}`]] as const).map(([k, l]) => (
          <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>
        ))}
      </div>
      <div className="searchbar">
        <input placeholder={t('카드 검색')} autoFocus={search} type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={`star-filter ${starMin ? 'on' : ''}`} value={starMin} onChange={(e) => setStarMin(+e.target.value)} aria-label={t('별표만 보기')}>
          {[0, 1, 2, 3, 4, 5].map((l) => <option key={l} value={l}>{l === 0 ? `☆ ${t('전체')}` : l === 5 ? '★5' : `★${l}+`}</option>)}
        </select>
        <button className="primary" disabled={!shown.length} onClick={() => go({ name: 'studySetup', scope, filter, starMin })}>{t('▶ 공부')}</button>
      </div>
      {filter !== 'all' && shown.length > 0 && !pick && (
        <div className="bulk-bar">
          <button onClick={() => setPick(new Set())}>{t('골라서 보내기')}</button>
          <button onClick={() => confirm(`${shown.length}${t('장')} ${t('모두')} ${target} ${t('보낼까?')}`) && moveTo(filter !== 'learned', shown.map((c) => c.id))}>
            {t('전부')} {target} ({shown.length})
          </button>
        </div>
      )}
      </div>
      <main className={`cards ${pick ? 'picking' : ''}`} ref={listRef}>
        {cards === undefined && <p className="empty">{t('불러오는 중…')}</p>}
        {shown.slice(0, limit).map((c, i) => (
          <CardItem key={c.id} flash={c.id === focus} c={c} n={i + 1} settings={settings} hl={q.trim()} showAnswer={showAll || !!q.trim()} folders={folders} showDeck={!isDeck} onEdit={() => setEditing(c)}
            picked={pick ? pick.has(c.id) : undefined}
            onPick={() => setPick((p) => { const n = new Set(p); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n })} />
        ))}
        {cards && !shown.length && <p className="empty">{t('카드가 없어.')}</p>}
      </main>
      {pick ? (
        <div className="sel-actions pick-actions">
          <button data-back onClick={() => setPick(null)}>{t('취소')}</button>
          <button onClick={() => setPick(pick.size === shown.length ? new Set() : new Set(shown.map((c) => c.id)))}>{pick.size === shown.length ? t('전체 해제') : t('전체 선택')}</button>
          <button className="primary" disabled={!pick.size} onClick={() => moveTo(filter !== 'learned', [...pick])}>{pick.size}{t('장')} {target}</button>
        </div>
      ) : isDeck && <button className="fab" onClick={() => setEditing('new')} aria-label={t('카드 추가')}><span className="plus" /></button>}
      {editing && <CardEditor card={editing === 'new' ? null : editing} deckId={editing === 'new' ? scope : editing.folderId} folders={folders} close={() => setEditing(null)} />}
    </>
  )
}

function CardItem({ c, n, settings, showAnswer, folders, showDeck, onEdit, hl = '', picked, onPick, flash }: { flash?: boolean; hl?: string; c: Card; n: number; settings: Settings; showAnswer: boolean; folders: Folder[]; showDeck: boolean; onEdit: () => void; picked?: boolean; onPick?: () => void }) {
  const [expanded, setExpanded] = useState(settings.expandAnswers)
  const [peek, setPeek] = useState(false)
  useEffect(() => setPeek(false), [showAnswer])
  const visible = showAnswer || peek
  const upd = (p: Partial<Card>) => db.cards.update(c.id, { ...p, updatedAt: Date.now() })
  return (
    <article data-cid={c.id} className={`card ${c.finished ? 'done' : ''} ${picked ? 'picked' : ''} ${flash ? 'flash' : ''}`}
      onClickCapture={picked !== undefined ? (e) => { e.stopPropagation(); e.preventDefault(); onPick?.() } : undefined}>
      <div className="card-top">
        {picked !== undefined && <span className={`check ${picked ? 'on' : ''}`} />}
        {settings.cardNumber && <span className="num">{n}</span>}
        {showDeck && <span className="deck-tag">{folders.find((f) => f.id === c.folderId)?.name}</span>}
        <span className="grow" />
        <StarButton level={c.starLevel} onPick={(l) => upd({ starLevel: l, starred: l > 0 })} />
        <button className="icon-btn sm" onClick={() => upd({ finished: !c.finished })} title={t('외움 표시')}>{c.finished ? '✔' : '○'}</button>
        <button className="icon-btn sm" onClick={onEdit}>✎</button>
      </div>
      <div className="q side" onClick={() => setExpanded((e) => !e)}><span className="grow"><Highlight text={c.question} q={hl} /></span><Speak text={c.question} /><PlayButton name={c.qAudio} /></div>
      <Images names={c.qImages} />
      {expanded && (
        <div className={`a ${visible ? '' : 'hidden'}`} onClick={() => setPeek((p) => !p)}>
          {visible ? (
            <>
              <div className="a-text side"><span className="grow"><Highlight text={c.answer} q={hl} /></span><Speak text={c.answer} /><PlayButton name={c.aAudio} /></div>
              <Images names={c.aImages} />
            </>
          ) : (
            <span className="muted">{t('눌러서 정답 보기')}</span>
          )}
        </div>
      )}
    </article>
  )
}

/** Read-aloud button for one side of a card. */
/** 검색어를 형광펜처럼 칠해서 보여준다 (대소문자 무시) */
export function Highlight({ text, q }: { text: string; q: string }) {
  if (!q || !text) return <>{text}</>
  const lower = text.toLowerCase(), k = q.toLowerCase()
  const out: React.ReactNode[] = []
  let i = 0
  for (let j = lower.indexOf(k); j >= 0; j = lower.indexOf(k, i)) {
    if (j > i) out.push(text.slice(i, j))
    out.push(<mark key={j} className="hl">{text.slice(j, j + k.length)}</mark>)
    i = j + k.length
  }
  out.push(text.slice(i))
  return <>{out}</>
}

/** 알림에서 연 카드 한 장 (정답은 가려진 채로 시작) */
function CardPage({ id, folders, settings, go, back }: { id: string; folders: Folder[]; settings: Settings; go: (v: View) => void; back: () => void }) {
  const card = useLiveQuery(async () => (await db.cards.get(id)) ?? null, [id])
  const [editing, setEditing] = useState(false)
  const deck = card ? folders.find((f) => f.id === card.folderId) : undefined
  return (
    <>
      <header className="bar">
        <button className="icon-btn" onClick={back} aria-label={t('뒤로')}>←</button>
        <h1 className="grow ellipsis">{deck?.name ?? t('카드')}</h1>
      </header>
      <main className="cards">
        {card === undefined && <p className="empty">{t('불러오는 중…')}</p>}
        {(card === null || card?.deleted) && <p className="empty">{t('이 카드를 찾을 수 없어. 지워졌거나 아직 동기화 전일 수 있어.')}</p>}
        {card && !card.deleted && (
          <>
            <CardItem c={card} n={1} settings={{ ...settings, cardNumber: false, expandAnswers: true }} showAnswer={false} folders={folders} showDeck={false} onEdit={() => setEditing(true)} />
            {deck && <div className="pad"><button className="wide" onClick={() => go({ name: 'deck', scope: deck.id })}>{t('이 덱 열기')} ›</button></div>}
          </>
        )}
      </main>
      {editing && card && <CardEditor card={card} deckId={card.folderId} folders={folders} close={() => setEditing(false)} />}
    </>
  )
}

/** 길게 내렸을 때 나타나는 맨 위로 가기 버튼 */
function ScrollTop() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const f = () => setOn(window.scrollY > 800)
    f()
    window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [])
  if (!on) return null
  return <button className="to-top" aria-label={t('맨 위로')} title={t('맨 위로')} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}><Icon name="up" size={22} /></button>
}

export function Speak({ text }: { text: string }) {
  const id = useId()
  const [on, setOn] = useState(speakingKey() === id)
  useEffect(() => onSpeakingChange(() => setOn(speakingKey() === id)), [id])
  useEffect(() => () => { if (speakingKey() === id) stopSpeech() }, [id])
  if (!text?.trim()) return null
  return (
    <button className={`icon-btn sm speak ${on ? 'playing' : ''}`} title={on ? t('읽기 멈춤') : t('읽어주기')} aria-pressed={on}
      onClick={(e) => { e.stopPropagation(); toggleSpeak(id, text) }}>{on ? <><span className="speak-ring" /><Icon name="stop" size={16} /></> : <Icon name="volume" size={20} />}</button>
  )
}

export function Images({ names }: { names: string[] }) {
  if (!names.length) return null
  return <div className="imgs">{names.map((n) => <Img key={n} name={n} />)}</div>
}

function Img({ name }: { name: string }) {
  const url = useImageUrl(name)
  const [zoom, setZoom] = useState(false)
  if (!url) return <div className="img-ph" />
  return (
    <>
      <img src={url} loading="lazy" onClick={(e) => { e.stopPropagation(); setZoom(true) }} />
      {zoom && <div className="zoom" onClick={(e) => { e.stopPropagation(); setZoom(false) }}><img src={url} /></div>}
    </>
  )
}

/* ---------------- Card editor ---------------- */

function CardEditor({ card, deckId, folders, close }: { card: Card | null; deckId: string; folders: Folder[]; close: () => void }) {
  const [settings] = useSettings()
  const [q, setQ] = useState(card?.question ?? '')
  const [a, setA] = useState(card?.answer ?? '')
  const [qImgs, setQImgs] = useState<{ name: string; ratio: number }[]>(card ? card.qImages.map((n, i) => ({ name: n, ratio: card.qRatios[i] ?? 1 })) : [])
  const [aImgs, setAImgs] = useState<{ name: string; ratio: number }[]>(card ? card.aImages.map((n, i) => ({ name: n, ratio: card.aRatios[i] ?? 1 })) : [])
  const [folderId, setFolderId] = useState(deckId)
  const [qAudio, setQAudio] = useState(card?.qAudio)
  const [aAudio, setAAudio] = useState(card?.aAudio)
  const [drawing, setDrawing] = useState<'q' | 'a' | null>(null)
  const decks = folders.filter((f) => !f.isCollection)
  const addImg = async (side: 'q' | 'a', files: FileList | null) => {
    if (!files) return
    for (const f of Array.from(files)) {
      const r = await saveImage(f, settings.imageQuality)
      if (side === 'q') setQImgs((l) => (l.length < 3 ? [...l, r] : l))
      else setAImgs((l) => (l.length < 4 ? [...l, r] : l))
    }
  }
  const save = async (andNext: boolean) => {
    if (!q.trim() && !a.trim() && !qImgs.length) return
    const base = card ?? newCard(folderId, '', '', Date.now() % 1e9)
    if (!card) {
      const max = (await db.cards.where('folderId').equals(folderId).toArray()).reduce((m, c) => Math.max(m, c.seqs[0]), -1)
      base.seqs = [max + 1, max + 1, max + 1, max + 1]
    }
    await db.cards.put({
      ...base,
      folderId,
      question: q,
      answer: a,
      qImages: qImgs.map((x) => x.name),
      qRatios: qImgs.map((x) => x.ratio),
      aImages: aImgs.map((x) => x.name),
      aRatios: aImgs.map((x) => x.ratio),
      qAudio,
      aAudio,
      updatedAt: Date.now(),
    })
    if (andNext) {
      setQ(''); setA(''); setQImgs([]); setAImgs([]); setQAudio(undefined); setAAudio(undefined)
    } else close()
  }
  return (
    <div className="scrim" onClick={close}>
      <div className="editor" onClick={(e) => e.stopPropagation()}>
        <header className="bar">
          <button className="icon-btn" onClick={close}>✕</button>
          <h1 className="grow">{card ? t('카드 편집') : t('새 카드')}</h1>
          {!card && <button onClick={() => save(true)}>{t('저장+다음')}</button>}
          <button className="primary" onClick={() => save(false)}>{t('저장')}</button>
        </header>
        <div className="editor-body">
          <label>{t('덱')}
            <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              {decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label>{t('문제')}
            <textarea autoFocus rows={4} value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <ImgEdit list={qImgs} max={3} set={setQImgs} add={(f) => addImg('q', f)} draw={() => setDrawing('q')} />
          <Recorder value={qAudio} onChange={setQAudio} />
          <label>{t('정답')}
            <textarea rows={6} value={a} onChange={(e) => setA(e.target.value)} />
          </label>
          <ImgEdit list={aImgs} max={4} set={setAImgs} add={(f) => addImg('a', f)} draw={() => setDrawing('a')} />
          <Recorder value={aAudio} onChange={setAAudio} />
          {drawing && <DrawPad close={() => setDrawing(null)} save={(r) => (drawing === 'q' ? setQImgs((l) => [...l, r].slice(0, 3)) : setAImgs((l) => [...l, r].slice(0, 4)))} />}
          {card && (
            <button className="danger" onClick={async () => { if (confirm(t('이 카드를 삭제할까?'))) { await db.cards.update(card.id, { deleted: 1, updatedAt: Date.now() }); close() } }}>{t('카드 삭제')}</button>
          )}
        </div>
      </div>
    </div>
  )
}

function ImgEdit({ list, max, set, add, draw }: { list: { name: string; ratio: number }[]; max: number; set: (l: { name: string; ratio: number }[]) => void; add: (f: FileList | null) => void; draw: () => void }) {
  return (
    <div className="img-edit">
      {list.map((x) => (
        <div key={x.name} className="thumb">
          <Images names={[x.name]} />
          <button onClick={() => set(list.filter((y) => y.name !== x.name))}>✕</button>
        </div>
      ))}
      {list.length < max && (
        <label className="add-img">{t('📷 사진')}<input type="file" accept="image/*" multiple hidden onChange={(e) => add(e.target.files)} /></label>
      )}
      {list.length < max && <button className="add-img" onClick={draw}>✍ {t('손글씨')}</button>}
    </div>
  )
}

/* ---------------- Study ---------------- */

function shuffle<T>(a: T[]) {
  const b = [...a]
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[b[i], b[j]] = [b[j], b[i]]
  }
  return b
}

export interface StudyOpts {
  scope: Scope
  status: Filter
  order: 'random' | 'sequential'
  swap: 'default' | 'swap' | 'random'
  answer: 'hide' | 'show'
  timer: number // seconds, 0 = off
  starMin: number // 0 = any
  drill?: boolean // 집중훈련: 다시 암기한 카드만 다음 회독에, 전부 완료할 때까지 (카드 외움 상태는 안 바뀜)
}

function StudySetup({ scope, filter, starMin, folders, back, start }: { scope: Scope; filter: Filter; starMin?: number; folders: Folder[]; back: () => void; start: (o: StudyOpts) => void }) {
  const saved = JSON.parse(localStorage.getItem('studyOpts') ?? '{}') as Partial<StudyOpts>
  const [o, setO] = useState<StudyOpts>({ order: 'random', swap: 'default', answer: 'hide', timer: 0, starMin: 0, ...saved, scope, status: filter === 'all' ? saved.status ?? 'learning' : filter, ...(starMin != null ? { starMin } : {}) })
  const row = (label: string, el: React.ReactNode) => <div className="setting"><div className="grow">{label}</div>{el}</div>
  const sel = <K extends keyof StudyOpts>(k: K, opts: [StudyOpts[K], string][]) => (
    <select value={String(o[k])} onChange={(e) => setO({ ...o, [k]: opts.find(([v]) => String(v) === e.target.value)![0] })}>
      {opts.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}
    </select>
  )
  return (
    <>
      <header className="bar"><button className="icon-btn" onClick={back}>←</button><h1 className="grow">{t('공부')}</h1></header>
      <main className="list">
        {row(t('덱 선택'), sel('scope', [['all', t('모든 카드')], ['starred', t('별표 카드')], ...folders.map((f) => [f.id, (f.isCollection ? '📁 ' : '') + f.name] as [string, string])]))}
        {row(t('공부 방식'), sel('drill', [[false, t('일반')], [true, t('집중훈련 (다 외울 때까지)')]]))}
        {o.drill && <p className="muted small pad-x">{t('집중훈련 안내')}</p>}
        {row(t('카드 상태'), sel('status', [['learning', t('외우는 중')], ['learned', t('외움')], ['all', t('둘 다')]]))}
        {row(t('별표'), sel('starMin', [[0, t('상관없음')], [1, t('★1개 이상')], [2, t('★2개 이상')], [3, t('★3개 이상')], [4, t('★4개 이상')], [5, t('★5개')]]))}
        {row(t('카드 순서'), sel('order', [['random', t('랜덤')], ['sequential', t('순서대로')]]))}
        {row(t('문제/정답 바꾸기'), sel('swap', [['default', t('기본')], ['swap', t('바꾸기')], ['random', t('랜덤')]]))}
        {row(t('정답 표시'), sel('answer', [['hide', t('가리기')], ['show', t('보이기')]]))}
        {row(t('타이머'), sel('timer', [[0, t('안함')], [3, t('3초')], [5, t('5초')], [10, t('10초')], [20, t('20초')], [30, t('30초')], [60, t('1분')], [120, t('2분')]]))}
        <div className="pad"><button className="primary wide" onClick={() => { localStorage.setItem('studyOpts', JSON.stringify({ ...o, scope: undefined })); start(o) }}>{t('공부 시작')}</button></div>
      </main>
    </>
  )
}

function Study({ opts, folders, back, edit }: { opts: StudyOpts; folders: Folder[]; back: () => void; edit: (c: Card) => void }) {
  const cards = useScopeCards(opts.scope, folders)
  const [queue, setQueue] = useState<{ id: string; swap: boolean }[] | null>(null)
  const [total, setTotal] = useState(0)
  const [revealed, setRevealed] = useState(opts.answer === 'show')
  const [menu, setMenu] = useState(false)
  const [done, setDone] = useState({ known: 0, again: 0 })
  const [left, setLeft] = useState(opts.timer)
  // 틴더처럼 좌우로 밀기: 왼쪽 = 다시 공부, 오른쪽 = 외웠어
  const [dx, setDx] = useState(0)
  const [fly, setFly] = useState(0)
  const [enter, setEnter] = useState(0) // 새 카드가 들어오는 쪽 (1 = 오른쪽, -1 = 왼쪽)
  const drag = useRef<{ x: number; y: number; on: boolean; id: number } | null>(null)
  const swiped = useRef(false)
  // 지나간 카드 기록 (오른쪽으로 밀면 되돌아감)
  const [hist, setHist] = useState<{ item: { id: string; swap: boolean }; known: boolean | null; snap?: DrillSnap }[]>([])
  // 집중훈련 상태
  type Item = { id: string; swap: boolean }
  type DrillSnap = { queue: Item[]; again: Item[]; done: string[]; seen: Record<string, number>; round: number; total: number }
  const [round, setRound] = useState(1)
  const [again, setAgain] = useState<Item[]>([])
  const [doneIds, setDoneIds] = useState<string[]>([])
  const [seen, setSeen] = useState<Record<string, number>>({})
  const [allCount, setAllCount] = useState(0)
  const nextRef = useRef<(known: boolean) => void>(() => {})
  useEffect(() => {
    if (cards && queue === null) {
      let list = cards.filter((c) => (opts.status === 'all' || (opts.status === 'learned') === c.finished) && c.starLevel >= opts.starMin)
      if (opts.order === 'random') list = shuffle(list)
      setQueue(list.map((c) => ({ id: c.id, swap: opts.swap === 'swap' || (opts.swap === 'random' && Math.random() < 0.5) })))
      setTotal(list.length)
      setAllCount(list.length)
    }
  }, [cards])
  const byId = useMemo(() => new Map((cards ?? []).map((c) => [c.id, c])), [cards])
  const cur = queue?.[0] ? byId.get(queue[0].id) : undefined
  // skip cards deleted mid-session
  useEffect(() => {
    if (queue?.length && cards && !byId.get(queue[0].id)) setQueue(queue.slice(1))
  }, [queue, byId])
  // Timer: when it runs out, move on to the next card automatically (card status unchanged), like 암기짱
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    if (!opts.timer || !cur || paused) return
    setLeft(opts.timer)
    const t = setInterval(() => setLeft((l) => {
      if (l <= 1) {
        clearInterval(t)
        if (opts.drill) { setTimeout(() => nextRef.current(false)); return 0 } // 집중훈련: 시간 초과 = 다시 암기
        setQueue((qq) => { if (qq?.[0]) setHist((h) => [...h.slice(-99), { item: qq[0], known: null }]); return qq!.slice(1) })
        setRevealed(opts.answer === 'show')
        return 0
      }
      return l - 1
    }), 1000)
    return () => clearInterval(t)
  }, [cur?.id, queue?.length, paused])
  if (!queue || !cards) return <p className="empty">{t('불러오는 중…')}</p>
  const next = (known: boolean) => {
    if (!cur) return
    if (opts.drill) {
      const snap: DrillSnap = { queue, again, done: doneIds, seen, round, total }
      setHist((h) => [...h.slice(-99), { item: queue[0], known, snap }])
      setSeen({ ...seen, [cur.id]: (seen[cur.id] ?? 0) + 1 })
      const nextAgain = known ? again : [...again, queue[0]]
      if (known) setDoneIds([...doneIds, cur.id])
      setRevealed(opts.answer === 'show')
      if (queue.length > 1) { setAgain(nextAgain); setQueue(queue.slice(1)); return }
      // 한 회독 끝: 다시 암기한 카드만 다음 회독으로
      const nq = opts.order === 'random' ? shuffle(nextAgain) : nextAgain
      setAgain([])
      setQueue(nq)
      if (nq.length) { setRound(round + 1); setTotal(nq.length) }
      return
    }
    if (known !== cur.finished) db.cards.update(cur.id, { finished: known, updatedAt: Date.now() })
    setDone((d) => (known ? { ...d, known: d.known + 1 } : { ...d, again: d.again + 1 }))
    setHist((h) => [...h.slice(-99), { item: queue[0], known }])
    setQueue((qq) => qq!.slice(1))
    setRevealed(opts.answer === 'show')
  }
  nextRef.current = next
  const prev = () => {
    const last = hist[hist.length - 1]
    if (!last) return false
    setHist(hist.slice(0, -1))
    if (last.snap) {
      const z = last.snap
      setQueue(z.queue); setAgain(z.again); setDoneIds(z.done); setSeen(z.seen); setRound(z.round); setTotal(z.total)
      setRevealed(opts.answer === 'show')
      return true
    }
    if (last.known !== null) setDone((d) => (last.known ? { ...d, known: d.known - 1 } : { ...d, again: d.again - 1 }))
    setQueue((qq) => [last.item, ...(qq ?? [])])
    setRevealed(opts.answer === 'show')
    return true
  }
  const sw = queue[0]?.swap
  const pos = total - queue.length + 1
  const deckName = cur ? folders.find((f) => f.id === cur.folderId)?.name ?? '' : ''
  return (
    <>
      <header className="bar">
        <button className="icon-btn" onClick={back}>←</button>
        <h1 className="grow ellipsis">{deckName || scopeName(opts.scope, folders)}</h1>
      </header>
      {cur ? (
        <main className="study">
          <div className="progress">
            <div className="track"><div style={{ width: `${(pos / Math.max(total, 1)) * 100}%` }} /></div>
            <span className="muted">{opts.drill ? `${round}${t('회독')} · ${t('완료')} ${doneIds.length}/${allCount} · ` : opts.status === 'learned' ? `${t('외움')} ` : opts.status === 'all' ? `${t('전체')} ` : `${t('외우는 중')} `}{pos}/{total}</span>
          </div>
          <div className="study-head">
            <StarButton level={cur.starLevel} onPick={(l) => db.cards.update(cur.id, { starLevel: l, starred: l > 0, updatedAt: Date.now() })} />
            {opts.drill && (seen[cur.id] ?? 0) > 0 && <span className="drill-badge">{(seen[cur.id] ?? 0) + 1}{t('번째 보는 중')}</span>}
            <span className="grow" />
            {opts.timer > 0 && <button className="icon-btn sm timer" onClick={() => setPaused(!paused)} title={t('타이머 일시정지')}>{paused ? '▶' : '⏸'} {left}s</button>}
            <button className="icon-btn sm" onClick={() => setMenu(!menu)}>⋮</button>
            {menu && (
              <div className="popmenu">
                <button onClick={() => { setMenu(false); edit(cur) }}>{t('편집')}</button>
                <button onClick={async () => { setMenu(false); if (confirm(t('이 카드를 삭제할까?'))) await db.cards.update(cur.id, { deleted: 1, updatedAt: Date.now() }) }}>{t('삭제')}</button>
              </div>
            )}
          </div>
          <div
            className={`swipe-card ${enter ? 'enter' : fly ? 'fly' : dx ? '' : 'rest'}`}
            style={{ transform: enter ? `translateX(${enter * 105}vw)` : `translateX(${fly ? fly * 120 : (dx / window.innerWidth) * 100}vw) rotate(${(fly ? fly * 120 : (dx / window.innerWidth) * 100) / 14}deg)` }}
            onPointerDown={(e) => {
              if (fly || (e.target as HTMLElement).closest('button, .zoom, a')) return
              drag.current = { x: e.clientX, y: e.clientY, on: false, id: e.pointerId }
            }}
            onPointerMove={(e) => {
              const d = drag.current
              if (!d || d.id !== e.pointerId) return
              const mx = e.clientX - d.x, my = e.clientY - d.y
              if (!d.on) {
                if (Math.abs(my) > 12 && Math.abs(my) > Math.abs(mx)) { drag.current = null; return }
                if (Math.abs(mx) < 10) return
                d.on = true
                ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
                window.getSelection()?.removeAllRanges()
              }
              setDx(mx)
            }}
            onPointerUp={(e) => {
              const d = drag.current
              drag.current = null
              if (!d?.on) return
              swiped.current = true
              setTimeout(() => (swiped.current = false), 50)
              const mx = e.clientX - d.x
              const limit = Math.min(110, window.innerWidth * 0.28)
              const dir = mx > 0 ? 1 : -1
              if (Math.abs(mx) < limit || (dir > 0 && !hist.length)) { setDx(0); return }
              setFly(dir)
              setTimeout(() => {
                if (dir > 0) prev(); else next(false)
                // 다음 카드는 반대쪽에서 들어온다
                setFly(0); setDx(0); setEnter(-dir)
                requestAnimationFrame(() => requestAnimationFrame(() => setEnter(0)))
              }, 180)
            }}
            onPointerCancel={() => { drag.current = null; setDx(0) }}
            onClickCapture={(e) => { if (swiped.current) { e.stopPropagation(); e.preventDefault() } }}
          >
          {(dx || fly) && !enter ? (
            <div className={`swipe-label ${(fly || dx) > 0 ? 'known' : 'again'}`} style={{ opacity: fly ? 1 : Math.min(1, Math.abs(dx) / 110) * ((fly || dx) > 0 && !hist.length ? 0.3 : 1) }}>
              {(fly || dx) > 0 ? (hist.length ? `${t('이전 카드')} ›` : t('처음 카드')) : `‹ ${opts.drill ? t('다시 암기') : t('다시 공부')}`}
            </div>
          ) : null}
          <div className="study-q">
            <div className="pre side"><span className="grow">{sw ? cur.answer : cur.question}</span><Speak text={sw ? cur.answer : cur.question} /><PlayButton name={sw ? cur.aAudio : cur.qAudio} /></div>
            <Images names={sw ? cur.aImages : cur.qImages} />
          </div>
          <div className={`study-a ${revealed ? '' : 'covered'}`} onClick={() => { if (!window.getSelection()?.toString()) setRevealed(!revealed) }}>
            {revealed ? (
              <>
                <div className="pre side"><span className="grow">{sw ? cur.question : cur.answer}</span><Speak text={sw ? cur.question : cur.answer} /><PlayButton name={sw ? cur.qAudio : cur.aAudio} /></div>
                <Images names={sw ? cur.qImages : cur.aImages} />
              </>
            ) : (
              <span>{t('정답')}</span>
            )}
          </div>
          </div>
          <div className="study-btns">
            <button className="prev-btn" disabled={!hist.length} onClick={prev} title={t('이전 카드')}>‹</button>
            <button className="again" onClick={() => next(false)}>{opts.drill ? t('다시 암기') : t('다시 공부')}</button>
            <button className="known" onClick={() => next(true)}>{opts.drill ? t('암기 완료') : t('외웠어')}</button>
          </div>
        </main>
      ) : (
        <main className="empty">
          <h2>{t('다 끝났어!')}</h2>
          {opts.drill ? (
            <>
              <p>{round}{t('회독')} · {t('한 번에 완료')} {Object.values(seen).filter((n) => n === 1).length} · {t('다시 본 카드')} {Object.values(seen).filter((n) => n > 1).length}</p>
              {Object.keys(seen).filter((id) => seen[id] > 1).sort((a, b) => seen[b] - seen[a]).slice(0, 10).map((id) => (
                <div className="p-card left" key={id}><div className="small muted">{seen[id]}{t('번 봄')}</div><div className="pre">{byId.get(id)?.question}</div></div>
              ))}
            </>
          ) : <p>{t('외움')} {done.known} {t('· 다시 공부')} {done.again}</p>}
          <button className="primary" onClick={back}>{t('돌아가기')}</button>
        </main>
      )}
    </>
  )
}

/* ---------------- Settings ---------------- */

function SettingsPage({ back }: { back: () => void }) {
  const [s, set] = useSettings()
  const Opt = <K extends keyof Settings>({ k, label, desc, opts }: { k: K; label: string; desc: string; opts: [Settings[K], string][] }) => (
    <div className="setting">
      <div className="grow"><div>{label}</div><small className="muted">{desc}</small></div>
      <select value={String(s[k])} onChange={(e) => set({ [k]: opts.find(([v]) => String(v) === e.target.value)![0] } as Partial<Settings>)}>
        {opts.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}
      </select>
    </div>
  )
  return (
    <>
      <header className="bar"><button className="icon-btn" onClick={back}>←</button><h1 className="grow">{t('설정')}</h1></header>
      <main className="list">
        <h3 className="section">{t('화면')}</h3>
        <Opt k="theme" label={t('테마')} desc={t('시스템, 라이트, 다크')} opts={[['system', t('시스템')], ['light', t('라이트')], ['dark', t('다크')]]} />
        <h3 className="section">{t('카드 목록')}</h3>
        <Opt k="expandAnswers" label={t('정답 펼치기/접기')} desc={t('목록에서 정답 칸을 펼쳐둘지')} opts={[[true, t('펼침')], [false, t('접음')]]} />
        <Opt k="showAnswers" label={t('정답 보이기/숨기기')} desc={t('숨기면 눌러야 정답이 보여')} opts={[[true, t('보이기')], [false, t('숨기기')]]} />
        <Opt k="textSize" label={t('글자 크기')} desc={t('모든 카드 글자 크기')} opts={[['small', t('작게')], ['default', t('기본')], ['large', t('크게')], ['xlarge', t('아주 크게')]]} />
        <Opt k="rememberPosition" label={t('마지막 위치 기억')} desc={t('덱을 다시 열면 보던 곳으로')} opts={[[false, t('끔')], [true, t('켬')]]} />
        <Opt k="cardNumber" label={t('카드 번호')} desc={t('목록에 번호 표시')} opts={[[false, t('끔')], [true, t('켬')]]} />
        <h3 className="section">{t('읽어주기 목소리')}</h3>
        <VoiceSettings />
        <h3 className="section">{t('카드 편집')}</h3>
        <Opt k="imageQuality" label={t('사진 화질')} desc={t('낮을수록 용량이 작아')} opts={[['low', t('낮음')], ['medium', t('보통')], ['high', t('높음')]]} />
      </main>
    </>
  )
}

function voiceLabel(v: VoiceInfo) {
  // 안드로이드 이름 예: en-us-x-tpf-network → 미국 · tpf · 온라인
  const region: Record<string, string> = { 'en-US': '🇺🇸', 'en-GB': '🇬🇧', 'en-AU': '🇦🇺', 'en-IN': '🇮🇳', 'en-NG': '🇳🇬', 'ko-KR': '🇰🇷' }
  const lang = v.lang.replace('_', '-')
  const m = /x-([a-z0-9]+)-(network|local)/i.exec(v.name)
  const code = m ? m[1] : v.name.replace(/^(Google|Microsoft|Samsung)\s*/i, '')
  return `${region[lang] ?? lang} ${code}${v.local ? '' : ` · ${t('온라인')}`}`
}

function VoiceSettings() {
  const [voices, setVoices] = useState<VoiceInfo[] | null>(null)
  const [, force] = useState(0)
  const [pitch, setPitch] = useState(pitchPref())
  const [err, setErr] = useState('')
  const test = (s: string) => void speak(s).then(() => setErr(ttsError))
  useEffect(() => { void listVoices(true).then(setVoices) }, [])
  const row = (base: 'en' | 'ko', label: string, sample: string) => {
    const list = (voices ?? []).filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(base)).sort((a, b) => a.lang.localeCompare(b.lang) || Number(a.local) - Number(b.local) || a.name.localeCompare(b.name))
    return (
      <div className="setting">
        <div className="grow"><div>{label}</div><small className="muted">{list.length ? `${list.length}${t('개 목소리')}` : t('목소리 불러오는 중')}</small></div>
        <select value={voicePref(base)} onChange={(e) => { setVoicePref(base, e.target.value); force((x) => x + 1); test(sample) }}>
          <option value="">{t('기본')}</option>
          {list.map((v) => <option key={v.name + v.idx} value={v.name}>{voiceLabel(v)}</option>)}
        </select>
        <button className="icon-btn sm" onClick={() => test(sample)} title={t('미리 듣기')}>▶</button>
      </div>
    )
  }
  return (
    <>
      {row('en', t('영어 목소리'), 'The deltoid abducts the arm at the shoulder joint. Great job, keep going!')}
      {row('ko', t('한국어 목소리'), '삼각근은 어깨에서 팔을 외전시킨다.')}
      <div className="setting">
        <div className="grow"><div>{t('목소리 높낮이')}</div><small className="muted">{pitch.toFixed(2)}</small></div>
        <input type="range" min={0.7} max={1.4} step={0.05} value={pitch} onChange={(e) => { setPitch(+e.target.value); localStorage.setItem('voice:pitch', e.target.value) }} onPointerUp={() => speak('Hello! 안녕하세요.')} />
      </div>
      {err && <p className="notice small">{t('읽기 오류')}: {err}</p>}
      <p className="muted small pad">{t('목소리 안내')}</p>
    </>
  )
}

/* ---------------- Print (PDF export) ---------------- */

function PrintPage({ scope, folders, back }: { scope: Scope; folders: Folder[]; back: () => void }) {
  const cards = useScopeCards(scope, folders)
  const [withAnswers, setWithAnswers] = useState(true)
  return (
    <>
      <header className="bar no-print">
        <button className="icon-btn" onClick={back}>←</button>
        <h1 className="grow">{t('PDF로 저장')}</h1>
        <label className="chk"><input type="checkbox" checked={withAnswers} onChange={(e) => setWithAnswers(e.target.checked)} /> {t('정답 포함')}</label>
        <button className="primary" onClick={() => window.print()}>{t('인쇄/PDF')}</button>
      </header>
      <p className="no-print muted pad">{t('인쇄 창에서 대상(프린터)을 PDF로 저장으로 고르면 돼.')}</p>
      <main className="print">
        <h2>{scopeName(scope, folders)}</h2>
        {cards?.map((c, i) => (
          <div className="p-card" key={c.id}>
            <div className="p-q"><b>{i + 1}.</b> {c.question}</div>
            <Images names={c.qImages} />
            {withAnswers && <div className="p-a">{c.answer}<Images names={c.aImages} /></div>}
          </div>
        ))}
      </main>
    </>
  )
}

/* ---------------- small UI bits ---------------- */

export const STAR_COLORS = ['var(--star0)', '#f5c542', '#2ecc9a', '#3a9be0', '#8e5ce6', '#ef5350']

export function Stars({ level }: { level: number }) {
  if (!level) return <span style={{ color: STAR_COLORS[0] }}>★</span>
  return <span style={{ color: STAR_COLORS[level], letterSpacing: -2 }}>{'★'.repeat(level)}</span>
}

/** 암기짱-style star: tap opens a picker with 0~5 colored star levels. */
export function StarButton({ level, onPick }: { level: number; onPick: (l: number) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="icon-btn sm star-btn" onClick={(e) => { e.stopPropagation(); setOpen(true) }} title={t('별표')}><Stars level={level} /></button>
      {open && (
        <div className="scrim center-scrim" onClick={() => setOpen(false)}>
          <div className="star-picker" onClick={(e) => e.stopPropagation()}>
            {[0, 1, 2, 3, 4, 5].map((l) => (
              <button key={l} onClick={() => { onPick(l); setOpen(false) }}>
                <span className="grow" style={{ textAlign: 'left' }}><Stars level={l} /></span>
                {l === level && <span>✓</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

export function Sheet({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  return (
    <div className="scrim" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  )
}

export function SheetItem({ icon, label, onClick, danger }: { icon: string; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button className={`sheet-item ${danger ? 'danger-text' : ''}`} onClick={onClick}>
      <span className="ico">{icon}</span>
      {label}
    </button>
  )
}
