import Dexie, { type Table } from 'dexie'

export interface Folder {
  id: string
  name: string
  isCollection: boolean
  parentId: string | null
  sequence: number
  archived?: 0 | 1 // 보관함: hidden from home, study, lock screen and notifications, not deleted
  prevParentId?: string | null // 학기 폴더로 묶이기 전 원래 위치 (꺼낼 때 돌려놓기)
  createdAt: number
  updatedAt: number
  deleted: 0 | 1
}

export interface Card {
  id: string // stable uuid, also used for memk round trip
  folderId: string
  question: string
  answer: string
  qImages: string[] // image names (keys in images table)
  aImages: string[]
  qRatios: number[]
  aRatios: number[]
  qAudio?: string // voice recording (key in images table)
  aAudio?: string
  finished: boolean // Learned
  starred: boolean
  starLevel: number
  reversed: boolean
  seqs: number[] // sequence, sequence2, sequence3, sequence4
  createdAt: number
  updatedAt: number
  deleted: 0 | 1
}

export interface ImageRow {
  name: string
  blob: Blob
  updatedAt: number
}

export interface Setting {
  key: string
  value: unknown
}

class MemoDB extends Dexie {
  folders!: Table<Folder, string>
  cards!: Table<Card, string>
  images!: Table<ImageRow, string>
  settings!: Table<Setting, string>
  constructor() {
    super('memojjang')
    this.version(1).stores({
      folders: 'id, parentId, updatedAt, deleted',
      cards: 'id, folderId, updatedAt, deleted, starred, finished, [folderId+deleted]',
      images: 'name, updatedAt',
      settings: 'key',
    })
  }
}

export const db = new MemoDB()

export const uid = () => crypto.randomUUID()

export function newCard(folderId: string, question: string, answer: string, seq = 0): Card {
  const now = Date.now()
  return {
    id: `${uid()}-app-${now}`,
    folderId,
    question,
    answer,
    qImages: [],
    aImages: [],
    qRatios: [],
    aRatios: [],
    finished: false,
    starred: false,
    starLevel: 0,
    reversed: false,
    seqs: [seq, seq, seq, seq],
    createdAt: now,
    updatedAt: now,
    deleted: 0,
  }
}

export function newFolder(name: string, isCollection: boolean, parentId: string | null): Folder {
  const now = Date.now()
  return { id: uid(), name, isCollection, parentId, sequence: 0, createdAt: now, updatedAt: now, deleted: 0 }
}

export async function liveCardsIn(folderIds: string[]): Promise<Card[]> {
  const rows = await db.cards.where('folderId').anyOf(folderIds).toArray()
  return rows.filter((c) => !c.deleted).sort((a, b) => a.seqs[0] - b.seqs[0] || a.createdAt - b.createdAt)
}

/** All deck ids under a folder (the folder itself if it is a deck). */
export function deckIdsUnder(folderId: string, folders: Folder[]): string[] {
  const out: string[] = []
  const walk = (id: string) => {
    const f = folders.find((x) => x.id === id)
    if (!f) return
    if (!f.isCollection) out.push(id)
    folders.filter((x) => x.parentId === id && !x.deleted).forEach((x) => walk(x.id))
  }
  walk(folderId)
  return out
}

/** True if the folder or any parent collection is archived. */
export function isArchived(id: string, folders: Folder[]): boolean {
  let f = folders.find((x) => x.id === id)
  while (f) {
    if (f.archived) return true
    f = f.parentId ? folders.find((x) => x.id === f!.parentId) : undefined
  }
  return false
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const r = await db.settings.get(key)
  return (r?.value as T) ?? fallback
}
export const setSetting = (key: string, value: unknown) => db.settings.put({ key, value })
