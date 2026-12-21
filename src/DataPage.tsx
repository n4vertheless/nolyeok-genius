import { useRef, useState } from 'react'
import { db, deckIdsUnder, getSetting, newFolder, setSetting, type Folder } from './db'
import { exportMemk, importMemk } from './memk'
import { addCards, attachSummary, attachToCards, cardsToXlsx, CLAUDE_PROMPT, download, importDeckFile, parseDeckFile, parsePasted, readSheet, type QA } from './bulk'
import { CLIENT_ID_DEFAULT, connectDrive, disconnectDrive, syncNow, useSyncStatus } from './sync'
import { scopeName, type Scope } from './App'
import { useLiveQuery } from 'dexie-react-hooks'
import { t } from './i18n'

export function DataPage({ folders, scope, back, go }: { folders: Folder[]; scope?: Scope; back: () => void; go: (v: any) => void }) {
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  // 끝나면 화면 아래에 잠깐 뜨는 알림 (위쪽 안내문은 스크롤하면 안 보여서)
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null)
  const toastTimer = useRef<number>(0)
  const showToast = (text: string, ok: boolean) => {
    setToast({ text, ok })
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 6000)
  }
  const run = async (f: () => Promise<string | void>) => {
    setBusy(true)
    setMsg('')
    try {
      const r = await f()
      if (r) { setMsg(r); showToast(r, true) }
    } catch (e) {
      setMsg(`${t('오류')}: ${(e as Error).message}`)
      showToast(`${t('오류')}: ${(e as Error).message}`, false)
    } finally {
      setBusy(false)
    }
  }
  const pickFile = (accept: string, cb: (f: File) => void) => {
    const i = document.createElement('input')
    i.type = 'file'
    if (accept) i.accept = accept
    i.onchange = () => i.files?.[0] && cb(i.files[0])
    i.click()
  }

  /* ---- import target deck ---- */
  const decks = folders.filter((f) => !f.isCollection)
  const [target, setTarget] = useState<string>(scope && decks.some((d) => d.id === scope) ? scope : '__new')
  const [newName, setNewName] = useState('')
  const [paste, setPaste] = useState('')
  const pasteJson = paste.trim().replace(/^```\w*\n?|```$/g, '').trim()
  const deckFile = pasteJson.startsWith('{') ? parseDeckFile(pasteJson, newName.trim() || t('붙여넣은 카드')) : null
  const preview: QA[] = deckFile ? deckFile.decks.flatMap((d) => d.cards) : paste ? parsePasted(pasteJson) : []
  const resolveTarget = async (fallbackName: string) => {
    if (target !== '__new') return target
    const f = newFolder(newName.trim() || fallbackName, false, null)
    await db.folders.put(f)
    setTarget(f.id)
    return f.id
  }

  /* ---- export ---- */
  const exportScope = scope ?? 'all'
  const exportIds = exportScope === 'all' || exportScope === 'starred' ? undefined : [exportScope]
  const exportCards = async () => {
    const all = (await db.cards.toArray()).filter((c) => !c.deleted)
    if (exportScope === 'all') return all
    if (exportScope === 'starred') return all.filter((c) => c.starred)
    const ids = new Set(deckIdsUnder(exportScope, folders))
    return all.filter((c) => ids.has(c.folderId))
  }
  const fileBase = scopeName(exportScope, folders).replace(/[\\/:*?"<>|]/g, '_')

  const sync = useSyncStatus()
  const clientId = useLiveQuery(() => getSetting('googleClientId', CLIENT_ID_DEFAULT), [], CLIENT_ID_DEFAULT)
  const [cid, setCid] = useState<string | null>(null)

  return (
    <>
      <header className="bar">
        <button className="icon-btn" onClick={back}>←</button>
        <h1 className="grow">{t('백업·동기화·가져오기·내보내기')}</h1>
      </header>
      <main className="list pad-x">
        {(busy || msg) && <div className={`notice ${busy ? 'busy' : ''}`}>{busy ? `${t('처리 중')}… ${msg}` : msg}</div>}

        <h3 className="section">{t('구글 드라이브 동기화')}</h3>
        <p className="muted small">{t('PC와 폰에서 같은 구글 계정으로 연결하면 카드가 자동으로 맞춰져. 내 드라이브의 숨김 앱 폴더에만 저장돼.')}</p>
        {location.protocol === 'file:' && !window.NativeAuth ? (
          <p className="notice">{t('지금 쓰는 html 파일 버전에서는 구글이 로그인을 막아서 동기화가 안 돼. 웹주소 버전이나 갤럭시 앱에서 연결할 수 있어. 그 전까지는 MEMK 내보내기/가져오기로 옮겨줘.')}</p>
        ) : sync.connected ? (
          <div className="btns">
            <span className="grow">{sync.busy ? sync.msg ?? t('동기화 중') : sync.error ? `⚠ ${sync.error}` : sync.last ? `${t('마지막 동기화')} ${new Date(sync.last).toLocaleTimeString()}` : t('연결됨')}</span>
            {sync.needLogin ? (
              <button className="primary" onClick={() => run(async () => { await connectDrive(); return t('연결됐어') })}>{t('다시 로그인')}</button>
            ) : (
              <button onClick={() => syncNow()}>{t('지금 동기화')}</button>
            )}
            <button onClick={() => disconnectDrive()}>{t('연결 해제')}</button>
          </div>
        ) : (
          <div className="btns">
            <button className="primary" disabled={!clientId && !window.NativeAuth} onClick={() => run(async () => { await connectDrive(); return t('연결됐어') })}>{t('구글 드라이브 연결')}</button>
            {sync.error && <span className="danger-text">{sync.error}</span>}
          </div>
        )}
        {!window.NativeAuth && location.protocol !== 'file:' && (
          <details className="small">
            <summary>{t('구글 클라이언트 ID')} {clientId ? '✓' : `(${t('필요')})`}</summary>
            <div className="btns">
              <input className="grow" placeholder="xxxx.apps.googleusercontent.com" value={cid ?? clientId} onChange={(e) => setCid(e.target.value)} />
              <button onClick={() => setSetting('googleClientId', (cid ?? '').trim())}>{t('저장')}</button>
            </div>
          </details>
        )}

        <h3 className="section">{t('가져오기')}</h3>
        <p className="muted small">{t('제일 빠른 방법: Claude에게 카드를 만들어서 구글 드라이브의 암기카드 Inbox 폴더에 저장해달라고 하면, 앱이 동기화할 때 알아서 가져와.')}</p>
        <div className="btns">
          <button onClick={() => pickFile('', (f) => run(async () => {
            if (!/\.(memk|zip)$/i.test(f.name)) throw new Error(t('memk 파일을 골라줘'))
            const r = await importMemk(f, setMsg)
            return `${t('가져오기 완료')}: ${t('덱')} ${r.folders}, ${t('카드')} ${r.cards} (${t('업데이트')} ${r.updated}), ${t('사진')} ${r.images}`
          }))}>💡 {t('MEMK 파일 (암기짱 백업)')}</button>
        </div>

        <div className="box">
          <label>{t('넣을 덱')}
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="__new">＋ {t('새 덱 만들기')}</option>
              {decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          {target === '__new' && <input placeholder={t('새 덱 이름')} value={newName} onChange={(e) => setNewName(e.target.value)} />}
          <div className="btns">
            <button onClick={() => pickFile('', (f) => run(async () => {
              if (/\.json$/i.test(f.name)) {
                const df = parseDeckFile(await f.text(), newName.trim() || f.name.replace(/\.\w+$/, ''))
                if (!df) throw new Error('JSON')
                if (df.mode === 'attach') return attachSummary(await attachToCards(df))
                const r = await importDeckFile(df)
                return `${t('덱')} ${r.decks}, ${t('카드')} ${r.added}${t('장 추가')}`
              }
              const rows = await readSheet(f)
              const id = await resolveTarget(f.name.replace(/\.\w+$/, ''))
              const r = await addCards(id, rows)
              return `${(await db.folders.get(id))?.name ?? ''} · ${t('카드')} ${r.added}${t('장 추가')}` + (r.skipped ? `, ${t('중복')} ${r.skipped}${t('장 건너뜀')}` : '')
            }))}>📊 {t('엑셀/CSV/JSON/텍스트 파일')}</button>
          </div>
          <label>{t('붙여넣기 (Claude가 만든 JSON, 표, 탭 구분 모두 가능)')}
            <textarea rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'[{"q":"apple","a":"사과"}]\napple\t사과\n| apple | 사과 |'} />
          </label>
          {preview.length > 0 && (
            <div className="preview small">
              <b>{t('미리보기')} {preview.length}{t('장')}</b>
              {preview.slice(0, 3).map((p, i) => <div key={i}>• {p.q.slice(0, 60)} → {p.a.slice(0, 60)}</div>)}
            </div>
          )}
          <div className="btns">
            <button className="primary" disabled={!preview.length} onClick={() => run(async () => {
              if (deckFile?.mode === 'attach') {
                const r = await attachToCards(deckFile)
                setPaste('')
                return attachSummary(r)
              }
              if (deckFile && (deckFile.decks.length > 1 || pasteJson.includes('"path"') || pasteJson.includes('"deck"'))) {
                const r = await importDeckFile(deckFile)
                setPaste('')
                return `${t('덱')} ${r.decks}, ${t('카드')} ${r.added}${t('장 추가')}` + (r.skipped ? `, ${t('중복')} ${r.skipped}${t('장 건너뜀')}` : '')
              }
              const id = await resolveTarget(t('붙여넣은 카드'))
              const r = await addCards(id, preview)
              setPaste('')
              return `${(await db.folders.get(id))?.name ?? ''} · ${t('카드')} ${r.added}${t('장 추가')}` + (r.skipped ? `, ${t('중복')} ${r.skipped}${t('장 건너뜀')}` : '')
            })}>{t('카드 추가')}</button>
            <button onClick={() => { navigator.clipboard.writeText(CLAUDE_PROMPT); setMsg(t('Claude용 요청문을 복사했어. Claude에 붙여넣고 내용을 이어 붙이면 돼.')) }}>📋 {t('Claude 요청문 복사')}</button>
          </div>
        </div>

        <h3 className="section">{t('내보내기')}: {scopeName(exportScope, folders)}</h3>
        <div className="btns col">
          <button onClick={() => run(async () => { download(await exportMemk(exportIds, setMsg), `${fileBase}.memk`); return t('MEMK 저장 완료. 암기짱 앱의 Import MEMK File로 열 수 있어.') })}>💡 {t('MEMK (암기짱에서 열기)')}</button>
          <button onClick={() => run(async () => { download(cardsToXlsx(await exportCards()), `${fileBase}.xlsx`); return t('엑셀 저장 완료. memoryjjang.com/cards 의 엑셀파일 전송하기에 그대로 쓸 수 있어.') })}>📊 {t('엑셀 (A열 문제, B열 정답)')}</button>
          <button onClick={() => run(async () => {
            const cards = await exportCards()
            const json = JSON.stringify(cards.map((c) => ({ q: c.question, a: c.answer, deck: folders.find((f) => f.id === c.folderId)?.name, learned: c.finished, stars: c.starLevel })), null, 1)
            download(new Blob([json], { type: 'application/json' }), `${fileBase}.json`)
            return t('JSON 저장 완료. Claude에 파일째 올리면 돼.')
          })}>🤖 {t('JSON (Claude에 올리기)')}</button>
          <button onClick={() => go({ name: 'print', scope: exportScope })}>📄 PDF</button>
        </div>
      </main>
      {toast && <div className={`toast ${toast.ok ? 'ok' : 'err'}`} role="status" onClick={() => setToast(null)}>{toast.ok ? '✓ ' : '⚠ '}{toast.text}</div>}
    </>
  )
}
