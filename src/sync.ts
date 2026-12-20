// Google Drive sync (appDataFolder: a hidden app-only folder in the user's own Drive).
// Merge rule: every folder/card is merged on its own by newest updatedAt, deletes are kept as
// tombstones, so edits made on PC and phone at the same time don't overwrite each other.
import { useEffect, useState } from 'react'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { t } from './i18n'
import { db, getSetting, setSetting, type Card, type Folder } from './db'
import { importDeckFile, parseDeckFile, parsePasted, readSheet } from './bulk'
import { importMemk } from './memk'

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/drive.readonly'
export const INBOX = '암기카드 Inbox'
const STATE = 'state.json'
const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'

export const CLIENT_ID_DEFAULT = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '87365712307-287c547ubhvq3ntnbfho6lpvk6f021ia.apps.googleusercontent.com' // 웹용 OAuth 클라이언트 (공개돼도 되는 값)

/* ---------- status store ---------- */
type Status = { connected: boolean; busy: boolean; last?: number; error?: string; needLogin?: boolean; msg?: string; inboxImported?: string[] }
let status: Status = { connected: false, busy: false }
const listeners = new Set<(s: Status) => void>()
function setStatus(p: Partial<Status>) {
  status = { ...status, ...p }
  listeners.forEach((l) => l(status))
}
export function useSyncStatus() {
  const [s, set] = useState(status)
  useEffect(() => {
    listeners.add(set)
    return () => void listeners.delete(set)
  }, [])
  return s
}

/* ---------- auth ---------- */
// Native Android supplies tokens through window.NativeAuth (Capacitor plugin); the web uses Google Identity Services.
declare global {
  interface Window {
    google?: any
    NativeAuth?: { getToken(interactive: boolean): Promise<string | null>; signOut(): Promise<void> }
  }
}
let token: { value: string; exp: number } | null = null

// Android app: Google sign-in goes through the native plugin
if (Capacitor.isNativePlatform()) {
  const GoogleAuth = registerPlugin<{ getToken(o: { interactive: boolean }): Promise<{ token: string | null }>; signOut(): Promise<void> }>('GoogleAuth')
  window.NativeAuth = {
    getToken: async (interactive) => (await GoogleAuth.getToken({ interactive })).token ?? null,
    signOut: () => GoogleAuth.signOut(),
  }
}

function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  return new Promise((res, rej) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.onload = () => res()
    s.onerror = () => rej(new Error(t('구글 로그인 스크립트를 못 불러왔어')))
    document.head.appendChild(s)
  })
}

async function getToken(interactive: boolean): Promise<string | null> {
  if (token && token.exp > Date.now() + 60000) return token.value
  if (window.NativeAuth) {
    const nt = await window.NativeAuth.getToken(interactive)
    if (nt) token = { value: nt, exp: Date.now() + 50 * 60000 }
    return nt
  }
  const clientId = await getSetting('googleClientId', CLIENT_ID_DEFAULT)
  if (!clientId) throw new Error(t('구글 클라이언트 ID가 아직 설정되지 않았어'))
  await loadGis()
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      prompt: interactive ? '' : 'none',
      login_hint: localStorage.getItem('googleHint') ?? undefined,
      callback: (r: any) => {
        if (r.error) return interactive ? reject(new Error(r.error)) : resolve(null)
        token = { value: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000 }
        resolve(token.value)
      },
      error_callback: (e: any) => (interactive ? reject(new Error(e?.message ?? 'login failed')) : resolve(null)),
    })
    client.requestAccessToken()
  })
}

async function api(path: string, init: RequestInit = {}, base = API): Promise<Response> {
  const tok = await getToken(false)
  if (!tok) throw new Error('not signed in')
  const r = await fetch(base + path, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${tok}` } })
  if (r.status === 401) {
    token = null
    setStatus({ needLogin: true })
    throw new Error(t('구글 로그인이 만료됐어. 다시 연결해줘'))
  }
  if (!r.ok) throw new Error(`Drive ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return r
}

interface DriveFile {
  id: string
  name: string
  modifiedTime: string
}
async function listAll(q?: string): Promise<DriveFile[]> {
  const out: DriveFile[] = []
  let pageToken = ''
  do {
    const p = new URLSearchParams({ spaces: 'appDataFolder', fields: 'nextPageToken,files(id,name,modifiedTime)', pageSize: '1000' })
    if (q) p.set('q', q)
    if (pageToken) p.set('pageToken', pageToken)
    const r = (await (await api(`/files?${p}`)).json()) as { files: DriveFile[]; nextPageToken?: string }
    out.push(...r.files)
    pageToken = r.nextPageToken ?? ''
  } while (pageToken)
  return out
}

async function upload(name: string, blob: Blob, existingId?: string) {
  const meta = existingId ? {} : { name, parents: ['appDataFolder'] }
  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }))
  form.append('file', blob)
  const path = existingId ? `/files/${existingId}?uploadType=multipart` : `/files?uploadType=multipart`
  return (await (await api(path, { method: existingId ? 'PATCH' : 'POST', body: form }, UPLOAD)).json()) as DriveFile
}

/* ---------- merge ---------- */
interface State {
  v: 1
  folders: Folder[]
  cards: Card[]
}
function mergeList<T extends { id: string; updatedAt: number }>(a: T[], b: T[]): { merged: T[]; changedA: T[]; changedB: boolean } {
  const m = new Map(a.map((x) => [x.id, x]))
  const changedA: T[] = []
  let changedB = false
  const bIds = new Set<string>()
  for (const x of b) {
    bIds.add(x.id)
    const y = m.get(x.id)
    if (!y || x.updatedAt > y.updatedAt) {
      m.set(x.id, x)
      changedA.push(x)
    } else if (y.updatedAt > x.updatedAt) changedB = true
  }
  if (a.some((x) => !bIds.has(x.id))) changedB = true
  return { merged: [...m.values()], changedA, changedB }
}

/* ---------- main sync ---------- */
let running: Promise<void> | null = null

export async function connectDrive() {
  token = null
  await getToken(true)
  await setSetting('driveConnected', true)
  if (!window.NativeAuth)
    api('/about?fields=user(emailAddress)')
      .then((r) => r.json())
      .then((j) => j?.user?.emailAddress && localStorage.setItem('googleHint', j.user.emailAddress))
      .catch(() => {})
  setStatus({ connected: true, error: undefined })
  await syncNow()
}

export async function disconnectDrive() {
  if (window.NativeAuth) await window.NativeAuth.signOut()
  else if (token && window.google) window.google.accounts.oauth2.revoke(token.value)
  token = null
  await setSetting('driveConnected', false)
  setStatus({ connected: false })
}

export function syncNow(): Promise<void> {
  if (running) return running
  running = doSync().finally(() => (running = null))
  return running
}

async function doSync() {
  if (!(await getSetting('driveConnected', false))) return
  setStatus({ busy: true, connected: true, error: undefined, needLogin: false, msg: t('동기화 중') })
  try {
    const tok = await getToken(false)
    if (!tok) {
      setStatus({ needLogin: true })
      throw new Error(t('구글 로그인이 만료됐어. 다시 연결해줘'))
    }
    const files = await listAll()
    const stateFile = files.find((f) => f.name === STATE)
    const lastRemote = await getSetting('lastRemoteModified', '')
    const lastSync = await getSetting('lastSyncAt', 0)

    const localFolders = await db.folders.toArray()
    const localCards = await db.cards.toArray()
    const localDirty = localFolders.some((f) => f.updatedAt > lastSync) || localCards.some((c) => c.updatedAt > lastSync)

    let remote: State = { v: 1, folders: [], cards: [] }
    const remoteChanged = !!stateFile && stateFile.modifiedTime !== lastRemote
    if (stateFile && (remoteChanged || localDirty)) {
      remote = (await (await api(`/files/${stateFile.id}?alt=media`)).json()) as State
    }

    if (remoteChanged || localDirty || !stateFile) {
      const f = mergeList(localFolders, remote.folders)
      const c = mergeList(localCards, remote.cards)
      if (f.changedA.length || c.changedA.length) {
        await db.transaction('rw', db.folders, db.cards, async () => {
          await db.folders.bulkPut(f.changedA)
          await db.cards.bulkPut(c.changedA)
        })
      }
      let modified = stateFile?.modifiedTime ?? ''
      if (f.changedB || c.changedB || !stateFile) {
        setStatus({ msg: t('올리는 중') })
        const body = new Blob([JSON.stringify({ v: 1, folders: f.merged, cards: c.merged } satisfies State)], { type: 'application/json' })
        modified = (await upload(STATE, body, stateFile?.id)).modifiedTime ?? ''
        if (!modified) modified = (await listAll(`name='${STATE}'`))[0]?.modifiedTime ?? ''
      }
      await setSetting('lastRemoteModified', modified)
    }

    // images: upload the ones Drive lacks, download the ones we lack
    const remoteImgs = new Map(files.filter((f) => f.name !== STATE).map((f) => [f.name, f]))
    const localNames = new Set((await db.images.toCollection().primaryKeys()) as string[])
    const toUp = [...localNames].filter((n) => !remoteImgs.has(n))
    const toDown = [...remoteImgs.values()].filter((f) => !localNames.has(f.name))
    let n = 0
    for (const name of toUp) {
      const row = await db.images.get(name)
      if (row) await upload(name, row.blob)
      setStatus({ msg: `${t('사진 올리는 중')} ${++n}/${toUp.length}` })
    }
    n = 0
    for (let i = 0; i < toDown.length; i += 6) {
      await Promise.all(
        toDown.slice(i, i + 6).map(async (f) => {
          const blob = await (await api(`/files/${f.id}?alt=media`)).blob()
          await db.images.put({ name: f.name, blob, updatedAt: Date.now() })
        }),
      )
      n = Math.min(i + 6, toDown.length)
      setStatus({ msg: `${t('사진 받는 중')} ${n}/${toDown.length}` })
    }

    await processInbox()
    await setSetting('lastSyncAt', Date.now())
    setStatus({ busy: false, last: Date.now(), msg: undefined })
  } catch (e) {
    setStatus({ busy: false, error: (e as Error).message, msg: undefined })
  }
}

/** Auto sync: on start, when the app comes back to the foreground, every 30 s while open, and 4 s after an edit. */
export function startAutoSync() {
  getSetting('driveConnected', false).then((c) => {
    setStatus({ connected: c })
    if (c) syncNow()
  })
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow())
  window.addEventListener('online', () => syncNow())
  setInterval(() => document.visibilityState === 'visible' && syncNow(), 30000)
  let timer: number | undefined
  const kick = () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => syncNow(), 4000)
  }
  db.cards.hook('creating', kick)
  db.cards.hook('updating', kick)
  db.folders.hook('creating', kick)
  db.folders.hook('updating', kick)
}

/* ---------- Inbox: files Claude (or you) drop into the Drive folder "암기카드 Inbox" are imported automatically ---------- */
interface InboxFile extends DriveFile {
  mimeType: string
}
async function processInbox() {
  const q = `name='${INBOX}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  const p = new URLSearchParams({ q, fields: 'files(id)', pageSize: '5' })
  const folders = ((await (await api(`/files?${p}`)).json()) as { files: { id: string }[] }).files
  if (!folders.length) return
  const done = await getSetting<Record<string, string>>('inboxDone', {})
  const results: string[] = []
  for (const folder of folders) {
    const lp = new URLSearchParams({ q: `'${folder.id}' in parents and trashed=false`, fields: 'files(id,name,mimeType,modifiedTime)', pageSize: '200', orderBy: 'createdTime' })
    const files = ((await (await api(`/files?${lp}`)).json()) as { files: InboxFile[] }).files
    for (const f of files) {
      if (done[f.id] === f.modifiedTime) continue
      setStatus({ msg: `${t('Inbox 가져오는 중')}: ${f.name}` })
      const base = f.name.replace(/\.\w+$/, '')
      const prefix = `inbox-${f.id}-${Date.parse(f.modifiedTime) || 0}`
      try {
        if (f.mimeType === 'application/vnd.google-apps.spreadsheet') {
          const blob = await (await api(`/files/${f.id}/export?mimeType=${encodeURIComponent('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}`)).blob()
          const df = { decks: [{ path: base, cards: await readSheet(blob) }] }
          await importDeckFile(df, prefix)
        } else if (f.mimeType === 'application/vnd.google-apps.document') {
          const text = await (await api(`/files/${f.id}/export?mimeType=text%2Fplain`)).text()
          const df = parseDeckFile(text.trim().replace(/^```\w*\n?|```$/g, ''), base)
          if (df) await importDeckFile(df, prefix)
        } else {
          const blob = await (await api(`/files/${f.id}?alt=media`)).blob()
          if (/\.memk$/i.test(f.name)) await importMemk(blob)
          else if (/\.json$/i.test(f.name) || f.mimeType.includes('json') || f.mimeType.startsWith('text/')) {
            const text = await blob.text()
            const df = parseDeckFile(text.trim().replace(/^```\w*\n?|```$/g, ''), base)
            if (df) await importDeckFile(df, prefix)
            else {
              await importDeckFile({ decks: [{ path: base, cards: parsePasted(text) }] }, prefix)
            }
          } else {
            await importDeckFile({ decks: [{ path: base, cards: await readSheet(blob) }] }, prefix)
          }
        }
        done[f.id] = f.modifiedTime
        results.push(f.name)
      } catch (e) {
        console.warn('inbox import failed', f.name, e)
      }
    }
  }
  await setSetting('inboxDone', done)
  if (results.length) setStatus({ inboxImported: results })
}
