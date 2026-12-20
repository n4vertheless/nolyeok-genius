// Bulk import/export: Excel (A=문제, B=정답, same as memoryjjang.com), CSV/TSV, pasted text, JSON from Claude
import * as XLSX from 'xlsx'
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
  if (Array.isArray(data.decks)) return { decks: data.decks.map((d: any) => ({ path: String(d.path ?? d.name ?? d.deck ?? fallbackDeck), cards: (d.cards ?? []).map(normCard) })) }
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

async function storeImageRef(ref: string): Promise<string | null> {
  try {
    const blob = await (await fetch(ref)).blob()
    const ext = blob.type.includes('png') ? 'png' : 'jpg'
    const name = `${crypto.randomUUID()}-app-${Math.floor(Date.now() / 1000)}.${ext}`
    await db.images.put({ name, blob, updatedAt: Date.now() })
    return name
  } catch {
    return null
  }
}

export async function importDeckFile(f: DeckFile, idPrefix?: string): Promise<{ added: number; skipped: number; decks: number }> {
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
