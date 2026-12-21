// Bulk import/export: Excel (A=문제, B=정답, same as memoryjjang.com), CSV/TSV, pasted text, JSON from Claude
import * as XLSX from 'xlsx'
import { t } from './i18n'
import { db, newCard, newFolder, type Card } from './db'

export interface QA {
  q: string
  a: string
  stars?: number
}

/** Rows from an Excel/CSV file: column A question, column B answer, no header (a 문제/정답 header row is skipped). */
export async function readSheet(file: Blob): Promise<QA[]> {
  // 텍스트(탭 구분)는 직접 읽는다: 엑셀 파서는 1/2 같은 값을 날짜로 바꿔버림
  const name = (file as File).name ?? ''
  if (/\.(txt|tsv|text)$/i.test(name) || file.type === 'text/plain') return cleanRows(parseTsv((await file.text()).replace(/^\uFEFF/, '')))
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, raw: false })
  return cleanRows(rows.map((r) => [String(r[0] ?? ''), String(r[1] ?? '')]))
}

/** 탭 구분 텍스트. 큰따옴표로 감싼 칸은 줄바꿈·탭을 포함할 수 있다 (엑셀 복사 형식). */
function parseTsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', i = 0, quoted = false
  while (i < text.length) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 2; continue }
      if (ch === '"') { quoted = false; i++; continue }
      cell += ch; i++; continue
    }
    if (ch === '"' && cell === '') { quoted = true; i++; continue }
    if (ch === '\t') { row.push(cell); cell = ''; i++; continue }
    if (ch === '\n' || ch === '\r') {
      row.push(cell); cell = ''
      if (row.some((c) => c.trim())) rows.push(row)
      row = []
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1
      continue
    }
    cell += ch; i++
  }
  row.push(cell)
  if (row.some((c) => c.trim())) rows.push(row)
  return rows
}

function cleanRows(rows: string[][]): QA[] {
  // 문제 앞에 붙은 ★ 개수는 별 개수로 바꾼다 (예: "★★ Which ..." → 별 2개)
  const out = rows.map(([q, a]) => {
    let qq = (q ?? '').trim()
    const m = /^(★+)\s*/.exec(qq)
    const stars = m ? Math.min(5, m[1].length) : 0
    if (m) qq = qq.slice(m[0].length)
    return { q: qq, a: (a ?? '').trim(), ...(stars ? { stars } : {}) }
  }).filter((r) => r.q || r.a)
  if (out.length && /^(문제|question|q|front|앞면?)$/i.test(out[0].q) && /^(정답|답|answer|a|back|뒷면?)$/i.test(out[0].a)) out.shift()
  return out
}

/**
 * Parse text pasted from Claude or anywhere:
 * - JSON: [{"q":..,"a":..}] or [{"question":..,"answer":..}] or [[q,a],..]
 * - tab separated (copied from a spreadsheet or a Claude table)
 * - markdown table | q | a |
 * - "q :: a" or "q | a" per line
 */
export function parsePasted(text: string): QA[] {
  const t = text.trim()
  if (!t) return []
  if (t.startsWith('[') || t.startsWith('{')) {
    try {
      let data = JSON.parse(t)
      if (!Array.isArray(data)) data = data.cards ?? []
      return cleanRows(
        (data as unknown[]).map((x) =>
          Array.isArray(x)
            ? [String(x[0] ?? ''), String(x[1] ?? '')]
            : (() => {
                const o = x as Record<string, unknown>
                return [String(o.q ?? o.question ?? o.front ?? o['문제'] ?? ''), String(o.a ?? o.answer ?? o.back ?? o['정답'] ?? '')]
              })(),
        ),
      )
    } catch {
      /* fall through to line formats */
    }
  }
  const lines = t.split(/\r?\n/)
  if (lines.filter((l) => l.trim().startsWith('|')).length >= 2) {
    return cleanRows(
      lines
        .filter((l) => l.trim().startsWith('|') && !/^\s*\|[\s:|-]+\|\s*$/.test(l))
        .map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((s) => s.trim().replace(/<br\s*\/?>/gi, '\n'))),
    )
  }
  if (t.includes('\t')) {
    // TSV; quoted cells may contain newlines
    // 직접 파싱: 엑셀 파서는 1/2 같은 값을 날짜로 바꿔버려서 쓰지 않는다
    return cleanRows(parseTsv(t))
  }
  for (const sep of ['::', ' | ', ' - ', ' = ', ':']) {
    if (lines.filter((l) => l.includes(sep)).length >= Math.max(1, lines.length * 0.6)) {
      return cleanRows(lines.map((l) => {
        const i = l.indexOf(sep)
        return i < 0 ? [l, ''] : [l.slice(0, i), l.slice(i + sep.length)]
      }))
    }
  }
  return cleanRows(lines.map((l) => [l, '']))
}

/** Add many cards in one transaction (thousands at once, no slowdown). */
export async function addCards(folderId: string, items: QA[], skipDuplicates = true, idPrefix?: string): Promise<{ added: number; skipped: number }> {
  const existing = (await db.cards.where('folderId').equals(folderId).toArray()).filter((c) => !c.deleted)
  // like 암기짱: a card whose question+answer already exists anywhere (any deck) is not added again
  const norm = (x: string) => x.trim().replace(/\s+/g, ' ')
  const seen = new Set<string>()
  await db.cards.each((c) => { if (!c.deleted) seen.add(`${norm(c.question)}\u0000${norm(c.answer)}`) })
  let seq = existing.reduce((m, c) => Math.max(m, c.seqs[0]), -1) + 1
  const rows: Card[] = []
  let skipped = 0
  for (const it of items) {
    const key = `${norm(it.q)}\u0000${norm(it.a)}`
    if (skipDuplicates && seen.has(key)) {
      skipped++
      continue
    }
    seen.add(key)
    const c = newCard(folderId, it.q, it.a, seq++)
    if (idPrefix) c.id = `${idPrefix}-${rows.length + skipped}`
    // 붙여넣은 JSON에 별 개수가 있으면 같이 넣는다
    const st = Math.max(0, Math.min(5, Math.round(Number((it as { stars?: number }).stars) || 0)))
    if (st) { c.starLevel = st; c.starred = true }
    rows.push(c)
  }
  await db.cards.bulkPut(rows)
  return { added: rows.length, skipped }
}

/** Excel in the exact format memoryjjang.com/cards accepts (A=문제, B=정답, no header). */
export function cardsToXlsx(cards: Pick<Card, 'question' | 'answer'>[]): Blob {
  const ws = XLSX.utils.aoa_to_sheet(cards.map((c) => [c.question, c.answer]))
  ws['!cols'] = [{ wch: 50 }, { wch: 50 }]
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'cards')
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
  return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export const attachSummary = (r: Awaited<ReturnType<typeof attachToCards>>) =>
  `${t('그림 붙이기')}: ${t('카드')} ${r.matched}${t('장')}, ${t('그림')} ${r.images}${t('개')}` +
  (r.failed ? `, ${t('못 받은 그림')} ${r.failed}${t('개')}` : '') +
  (r.missing.length ? `, ${t('못 찾은 카드')} ${r.missing.length}${t('장')}: ${r.missing.slice(0, 3).join(' / ')}` : '')

export const CLAUDE_PROMPT = `아래 내용을 암기 카드로 만들어줘.
출력은 아래 JSON 하나만, 설명 없이 코드 블록으로.
{"format":"memocards","version":1,"decks":[{"path":"컬렉션/덱 이름","cards":[{"q":"문제","a":"정답","stars":0}]}]}
규칙: path의 / 는 컬렉션 구분. 줄바꿈은 \\n. stars는 0~5 (중요할수록 높게).

내용:
`

/* ------------------------------------------------------------------
 * Claude-friendly deck file ("memocards" JSON). One file can carry many decks,
 * nested collections (path with "/"), stars, learned state and images (data: URL or https URL).
 * {
 *   "format": "memocards", "version": 1,
 *   "decks": [
 *     { "path": "의학/Upper limb", "cards": [ { "q": "...", "a": "...", "stars": 2, "learned": false,
 *         "qImages": ["data:image/png;base64,..."], "aImages": [] } ] }
 *   ]
 * }
 * A bare array [{q,a}] or {deck:"name", cards:[...]} also works.
 * ------------------------------------------------------------------ */
export interface DeckFileCard extends QA {
  stars?: number
  learned?: boolean
  qImages?: string[]
  aImages?: string[]
}
export interface DeckFile {
  /** "attach": 새 카드를 만들지 않고, 문제가 같은 기존 카드에 그림·별만 붙인다 */
  mode?: 'attach'
  decks: { path: string; cards: DeckFileCard[] }[]
}

export function parseDeckFile(text: string, fallbackDeck: string): DeckFile | null {
  let data: any
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  const normCard = (o: any): DeckFileCard => ({
    q: String(o.q ?? o.question ?? o.front ?? o['문제'] ?? '').trim(),
    a: String(o.a ?? o.answer ?? o.back ?? o['정답'] ?? '').trim(),
    stars: o.stars ?? o.starLevel,
    learned: o.learned ?? o.finished,
    qImages: o.qImages ?? o.questionImages,
    aImages: o.aImages ?? o.answerImages,
  })
  if (Array.isArray(data)) return { decks: [{ path: fallbackDeck, cards: data.map((x) => (Array.isArray(x) ? { q: String(x[0]), a: String(x[1] ?? '') } : normCard(x))) }] }
  if (Array.isArray(data.decks)) return { mode: data.mode === 'attach' ? 'attach' : undefined, decks: data.decks.map((d: any) => ({ path: String(d.path ?? d.name ?? d.deck ?? fallbackDeck), cards: (d.cards ?? []).map(normCard) })) }
  if (Array.isArray(data.cards)) return { decks: [{ path: String(data.deck ?? data.path ?? fallbackDeck), cards: data.cards.map(normCard) }] }
  return null
}

async function folderForPath(path: string): Promise<string> {
  const parts = path.split('/').map((s) => s.trim()).filter(Boolean)
  if (!parts.length) parts.push('Claude')
  const all = (await db.folders.toArray()).filter((f) => !f.deleted)
  let parent: string | null = null
  for (let i = 0; i < parts.length; i++) {
    const isLast = i === parts.length - 1
    let f = all.find((x) => x.name === parts[i] && x.parentId === parent && x.isCollection === !isLast)
    if (!f) {
      f = newFolder(parts[i], !isLast, parent)
      f.id = `p:${parts.slice(0, i + 1).join('/')}${isLast ? '' : '/'}` // same id on every device, so sync doesn't duplicate decks
      await db.folders.put(f)
      all.push(f)
    }
    parent = f.id
  }
  return parent!
}

async function urlKey(ref: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(ref))
  return Array.from(new Uint8Array(h).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function storeImageRef(ref: string): Promise<string | null> {
  try {
    // 같은 주소의 그림은 같은 이름 → 두 번 가져와도 중복으로 안 붙음
    const key = /^https?:/i.test(ref) ? await urlKey(ref) : ''
    if (key) {
      const old = await db.images.where('name').startsWith(`url-${key}.`).first()
      if (old) return old.name
    }
    const res = await fetch(ref)
    if (!res.ok) return null
    const blob = await res.blob()
    if (!blob.type.startsWith('image/')) return null
    const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : blob.type.includes('gif') ? 'gif' : blob.type.includes('svg') ? 'svg' : 'jpg'
    const name = key ? `url-${key}.${ext}` : `${crypto.randomUUID()}-app-${Math.floor(Date.now() / 1000)}.${ext}`
    await db.images.put({ name, blob, updatedAt: Date.now() })
    return name
  } catch {
    return null
  }
}

const norm = (s: string) => s.replace(/^★+\s*/, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** 기존 카드에 그림·별만 붙이기 (문제 글자로 찾음, 새 카드는 안 만듦) */
export async function attachToCards(f: DeckFile): Promise<{ matched: number; images: number; failed: number; missing: string[] }> {
  const all = (await db.cards.toArray()).filter((c) => !c.deleted)
  const folders = (await db.folders.toArray()).filter((x) => !x.deleted)
  let matched = 0, images = 0, failed = 0
  const missing: string[] = []
  for (const d of f.decks) {
    const deckName = d.path.split('/').map((x) => x.trim()).filter(Boolean).pop()
    const deckIds = new Set(folders.filter((x) => x.name === deckName && !x.isCollection).map((x) => x.id))
    for (const c of d.cards) {
      const key = norm(c.q)
      const cands = all.filter((x) => norm(x.question) === key)
      const row = cands.find((x) => deckIds.has(x.folderId)) ?? cands[0]
      if (!row) { missing.push(c.q); continue }
      matched++
      const add = async (refs: string[] | undefined, have: string[], max: number) => {
        const out: string[] = []
        for (const r of refs ?? []) {
          if (have.length + out.length >= max) break
          const n = await storeImageRef(r)
          if (!n) { failed++; continue }
          if (!have.includes(n) && !out.includes(n)) { out.push(n); images++ }
        }
        return out
      }
      const qi = await add(c.qImages, row.qImages, 3)
      const ai = await add(c.aImages, row.aImages, 4)
      const patch: Partial<typeof row> = { updatedAt: Date.now() }
      if (qi.length) { patch.qImages = [...row.qImages, ...qi]; patch.qRatios = [...row.qRatios, ...qi.map(() => 1)] }
      if (ai.length) { patch.aImages = [...row.aImages, ...ai]; patch.aRatios = [...row.aRatios, ...ai.map(() => 1)] }
      if (c.stars != null) { const st = Math.max(0, Math.min(5, Number(c.stars))); patch.starLevel = st; patch.starred = st > 0 }
      await db.cards.update(row.id, patch)
    }
  }
  return { matched, images, failed, missing }
}

export async function importDeckFile(f: DeckFile, idPrefix?: string): Promise<{ added: number; skipped: number; decks: number }> {
  if (f.mode === 'attach') {
    await attachToCards(f)
    return { added: 0, skipped: 0, decks: f.decks.length }
  }
  let added = 0
  let skipped = 0
  for (const d of f.decks) {
    const folderId = await folderForPath(d.path)
    const plain = d.cards.filter((c) => c.q || c.a)
    const r = await addCards(folderId, plain, true, idPrefix && `${idPrefix}-${f.decks.indexOf(d)}`)
    added += r.added
    skipped += r.skipped
    // apply extras (stars, learned, images) to the cards just created
    const extras = plain.filter((c) => c.stars || c.learned || c.qImages?.length || c.aImages?.length)
    if (extras.length) {
      const rows = await db.cards.where('folderId').equals(folderId).toArray()
      for (const c of extras) {
        const row = rows.find((x) => x.question === c.q && x.answer === c.a && !x.deleted)
        if (!row) continue
        const qImages = (await Promise.all((c.qImages ?? []).slice(0, 3).map(storeImageRef))).filter(Boolean) as string[]
        const aImages = (await Promise.all((c.aImages ?? []).slice(0, 4).map(storeImageRef))).filter(Boolean) as string[]
        const stars = Math.max(0, Math.min(5, Number(c.stars ?? row.starLevel)))
        await db.cards.update(row.id, {
          starLevel: stars,
          starred: stars > 0,
          finished: c.learned ?? row.finished,
          qImages: [...row.qImages, ...qImages],
          qRatios: [...row.qRatios, ...qImages.map(() => 1)],
          aImages: [...row.aImages, ...aImages],
          aRatios: [...row.aRatios, ...aImages.map(() => 1)],
          updatedAt: Date.now(),
        })
      }
    }
  }
  return { added, skipped, decks: f.decks.length }
}
