// Import / export of 암기짱 .memk backups (a flat ZIP: images + folders.json + cards.json + counter.json)
import JSZip from 'jszip'
import { t } from './i18n'
import { db, type Card, type Folder } from './db'

const IMG_PREFIX = '/data/user/0/com.metastudiolab.memorize/files/image/'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function parseJavaDate(s?: string): number {
  if (!s) return Date.now()
  const m = /^(\w{3}) (\d{1,2}), (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT([+-])(\d{2}):(\d{2})$/.exec(s.trim())
  if (!m) {
    const t = Date.parse(s)
    return Number.isNaN(t) ? Date.now() : t
  }
  const [, mon, d, y, hh, mm, ss, sign, oh, om] = m
  const utc = Date.UTC(+y, MONTHS.indexOf(mon), +d, +hh, +mm, +ss)
  const off = (sign === '+' ? 1 : -1) * (+oh * 60 + +om) * 60000
  return utc - off
}

export function formatJavaDate(t: number): string {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  const offMin = -d.getTimezoneOffset()
  const sign = offMin >= 0 ? '+' : '-'
  const a = Math.abs(offMin)
  return `${MONTHS[d.getMonth()]} ${p(d.getDate())}, ${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} GMT${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`
}

const baseName = (p?: string) => (p ? p.slice(p.lastIndexOf('/') + 1) : '')

type Json = Record<string, unknown>

export interface ImportResult {
  folders: number
  cards: number
  images: number
  updated: number
}

/** Merge a .memk into the local DB. Cards are matched by uuid, so importing twice does not duplicate. */
export async function importMemk(file: Blob, onProgress?: (msg: string) => void): Promise<ImportResult> {
  onProgress?.(t('파일 여는 중'))
  const zip = await JSZip.loadAsync(file)
  const read = async (n: string) => JSON.parse((await zip.file(n)?.async('string')) ?? '[]') as Json[]
  const rawFolders = await read('folders.json')
  const rawCards = await read('cards.json')

  const fid = (n: unknown) => `m${n}`
  const existingFolders = new Map((await db.folders.toArray()).map((f) => [f.id, f]))
  const folders: Folder[] = rawFolders.map((f) => {
    const id = fid(f.id)
    const prev = existingFolders.get(id)
    const t = parseJavaDate(f.modified as string)
    return {
      id,
      name: String(f.name ?? ''),
      isCollection: f.parent === true,
      parentId: f.parentFolderId != null ? fid(f.parentFolderId) : null,
      sequence: Number(f.sequence ?? 0),
      createdAt: prev?.createdAt ?? t,
      updatedAt: Math.max(t, prev?.updatedAt ?? 0),
      deleted: 0,
    }
  })

  const existingCards = new Map((await db.cards.toArray()).map((c) => [c.id, c]))
  let updated = 0
  const pick = (c: Json, base: string, n: number) =>
    Array.from({ length: n }, (_, i) => c[`${base}${i === 0 ? '' : i + 1}`])
  const cards: Card[] = rawCards.map((c) => {
    const id = String(c.uuid ?? `memk-${c.id}`)
    const prev = existingCards.get(id)
    if (prev) updated++
    const qP = pick(c, 'questionImagePath', 3)
    const qR = pick(c, 'questionImageRatio', 3)
    const aP = pick(c, 'answerImagePath', 4)
    const aR = pick(c, 'answerImageRatio', 4)
    const t = parseJavaDate(c.modified as string)
    return {
      id,
      folderId: fid(c.folderId),
      question: String(c.question ?? ''),
      answer: String(c.answer ?? ''),
      qImages: qP.map((p) => baseName(p as string)).filter(Boolean),
      qRatios: qP.map((p, i) => (p ? Number(qR[i] ?? 1) : NaN)).filter((x) => !Number.isNaN(x)),
      aImages: aP.map((p) => baseName(p as string)).filter(Boolean),
      aRatios: aP.map((p, i) => (p ? Number(aR[i] ?? 1) : NaN)).filter((x) => !Number.isNaN(x)),
      finished: c.finished === true,
      starred: c.starred === true,
      starLevel: Number(c.starLevel ?? 0),
      reversed: c.reversed === true,
      seqs: [c.sequence, c.sequence2, c.sequence3, c.sequence4].map((x) => Number(x ?? 0)),
      createdAt: prev?.createdAt ?? t,
      updatedAt: t,
      deleted: 0,
    }
  })

  const imgFiles = Object.values(zip.files).filter((f) => !f.dir && /\.(png|jpe?g|webp|gif)$/i.test(f.name))
  let done = 0
  const now = Date.now()
  for (let i = 0; i < imgFiles.length; i += 50) {
    const chunk = imgFiles.slice(i, i + 50)
    const rows = await Promise.all(
      chunk.map(async (f) => {
        const type = /\.png$/i.test(f.name) ? 'image/png' : 'image/jpeg'
        const blob = new Blob([await f.async('arraybuffer')], { type })
        return { name: baseName(f.name), blob, updatedAt: now }
      }),
    )
    await db.images.bulkPut(rows)
    done += rows.length
    onProgress?.(`${t('사진')} ${done}/${imgFiles.length}`)
  }

  onProgress?.(t('카드 저장 중'))
  await db.transaction('rw', db.folders, db.cards, async () => {
    await db.folders.bulkPut(folders)
    await db.cards.bulkPut(cards)
  })
  return { folders: folders.length, cards: cards.length, images: imgFiles.length, updated }
}

/** Build a .memk that real 암기짱 can open via "Import MEMK File". */
export async function exportMemk(folderIds?: string[], onProgress?: (msg: string) => void): Promise<Blob> {
  let folders = (await db.folders.toArray()).filter((f) => !f.deleted)
  if (folderIds) {
    const keep = new Set<string>()
    const add = (id: string) => {
      const f = folders.find((x) => x.id === id)
      if (!f || keep.has(id)) return
      keep.add(id)
      folders.filter((x) => x.parentId === id).forEach((x) => add(x.id))
    }
    folderIds.forEach(add)
    // include parent collections so the tree stays intact
    for (const id of [...keep]) {
      const p = folders.find((x) => x.id === id)?.parentId
      if (p) keep.add(p)
    }
    folders = folders.filter((f) => keep.has(f.id))
  }
  const idMap = new Map<string, number>()
  folders.forEach((f, i) => idMap.set(f.id, i + 1))
  const byId = new Map(folders.map((f) => [f.id, f]))
  const cards = (await db.cards.toArray()).filter((c) => !c.deleted && idMap.has(c.folderId))

  const zip = new JSZip()
  const used = new Set<string>()
  cards.forEach((c) => [...c.qImages, ...c.aImages].forEach((n) => used.add(n)))
  let n = 0
  for (const name of used) {
    const row = await db.images.get(name)
    if (row) zip.file(name, row.blob)
    if (++n % 100 === 0) onProgress?.(`${t('사진')} ${n}/${used.size}`)
  }

  const sortKeys = (o: Json) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)))
  const fJson = folders.map((f) => {
    const parent = f.parentId ? byId.get(f.parentId) : undefined
    return sortKeys({
      cardCount: cards.filter((c) => c.folderId === f.id).length,
      folderCount: folders.filter((x) => x.parentId === f.id).length,
      id: idMap.get(f.id),
      isDirty: false,
      isSelected: false,
      isSpecialFolder: false,
      modified: formatJavaDate(f.updatedAt),
      name: f.name,
      parent: f.isCollection,
      parentFolderId: parent ? idMap.get(parent.id) : undefined,
      parentFolderName: parent?.name,
      sequence: f.sequence,
    })
  })
  const cJson = cards.map((c, i) => {
    const o: Json = {
      answer: c.answer,
      finished: c.finished,
      folderId: idMap.get(c.folderId),
      folderName: byId.get(c.folderId)?.name,
      id: i + 1,
      modified: formatJavaDate(c.updatedAt),
      question: c.question,
      reversed: c.reversed,
      selected: false,
      sequence: c.seqs[0] ?? i,
      sequence2: c.seqs[1] ?? i,
      sequence3: c.seqs[2] ?? i,
      sequence4: c.seqs[3] ?? i,
      starLevel: c.starLevel,
      starred: c.starred,
      uuid: c.id,
    }
    c.qImages.slice(0, 3).forEach((nm, k) => {
      const s = k === 0 ? '' : String(k + 1)
      o[`questionImagePath${s}`] = IMG_PREFIX + nm
      o[`questionImageRatio${s}`] = c.qRatios[k] ?? 1
    })
    c.aImages.slice(0, 4).forEach((nm, k) => {
      const s = k === 0 ? '' : String(k + 1)
      o[`answerImagePath${s}`] = IMG_PREFIX + nm
      o[`answerImageRatio${s}`] = c.aRatios[k] ?? 1
    })
    return sortKeys(o)
  })
  zip.file('folders.json', JSON.stringify(fJson))
  zip.file('cards.json', JSON.stringify(cJson))
  zip.file(
    'counter.json',
    JSON.stringify([{ card_minus_sequence: 0, card_sequence: cards.length + 1, folder_minus_sequence: 0, folder_sequence: folders.length + 1, id: 1 }]),
  )
  onProgress?.(t('압축 중'))
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
}
