/**
 * Une note sans ses données confidentielles : chaque passage flouté y est remplacé par une barre, avant toute
 * fabrication. C'est cette copie-là qui part dans un PDF, un lien, une page, à l'IA, et dans la recherche.
 */
import type { JSONContent } from '@tiptap/core'
import { blurredColumns, gridOf, isHead, titlesOf, type Grid } from '../editor/table/dress'
import { columnKeys, readOptions, writeOptions } from '../editor/table/options'
import { BAR, MARK } from './words'
import { zonesOf } from './zones'

export const isSecret = (n: JSONContent) => !!n.marks?.some((m) => m.type === MARK)
const inline = (n: JSONContent): string => (n.type === 'text' ? n.text ?? '' : n.type === 'hardBreak' ? '\n' : n.type === 'noteLink' ? String(n.attrs?.title || 'Note') : '')
const isBlock = (n: JSONContent) => !!n.content && !n.content.some((c) => c.type === 'text' || c.type === 'hardBreak' || c.type === 'noteLink' || c.type === 'pdfAttachment')
const text = (n: JSONContent): string => (isBlock(n) ? n.content!.map(text).join('\n') : (n.content ?? []).map(inline).join(''))

function grid(table: JSONContent): Grid {
  return gridOf((table.content ?? []).map((r) => (r.content ?? []).map((c) => ({
    text: text(c), head: c.type === 'tableHeader', rows: Number(c.attrs?.rowspan) || 1, cols: Number(c.attrs?.colspan) || 1,
    plain: c.content?.length === 1 && c.content[0].type === 'paragraph' && (c.content[0].content ?? []).every((x) => x.type === 'text'),
  }))))
}
/** un filtre retient les valeurs qu'il cache : celles d'une colonne floutée ne partent pas avec la classe du tableau */
export const secretFilter = (table: JSONContent): boolean => {
  const o = readOptions(table.attrs?.cls)
  if (!o.hidden.size) return false
  const g = grid(table), keys = columnKeys(titlesOf(g)), off = blurredColumns(g, o)
  return keys.some((k, c) => off[c] && o.hidden.has(k)) || (off.some(Boolean) && [...o.hidden.keys()].some((k) => !keys.includes(k)))
}
function noFilter(table: JSONContent): JSONContent {
  if (!secretFilter(table)) return table
  const o = readOptions(table.attrs?.cls)
  o.hidden.clear()
  return { ...table, attrs: { ...table.attrs, cls: writeOptions(o) } }
}
const NONE: ReadonlySet<JSONContent> = new Set()
/** cases (déjà remplies) des colonnes floutées de ce tableau */
export function blurredCells(table: JSONContent): ReadonlySet<JSONContent> {
  const o = readOptions(table.attrs?.cls)
  if (!o.modern && !o.blur.size) return NONE
  const g = grid(table), off = blurredColumns(g, o)
  if (!off.some(Boolean)) return NONE
  const out = new Set<JSONContent>()
  g.cells.forEach((row, r) => row.forEach((x, c) => { if (x && off[c] && !isHead(g, x.row) && (x.text.trim() || !x.plain)) out.add(table.content![x.row].content![x.index]) }))
  return out
}

function maskInline(list: JSONContent[]): JSONContent[] {
  if (!list.some(isSecret)) return list
  const out: JSONContent[] = []
  let was = false
  for (const n of list) {
    const now = isSecret(n)
    if (!now) out.push(n)
    else if (!was) out.push({ type: 'text', text: BAR })
    was = now
  }
  return out
}
function walk(whole: JSONContent): JSONContent {
  let n = whole
  if (n.type === 'image') return n.attrs?.text && zonesOf(n.attrs.cls).length ? { ...n, attrs: { ...n.attrs, text: null } } : n
  if (!n.content) return n
  const cells = n.type === 'table' ? blurredCells(n) : NONE
  let changed = false
  const step = (c: JSONContent) => { const m = walk(c); if (m !== c) changed = true; return m }
  let content: JSONContent[]
  if (cells.size) {
    changed = true
    n = noFilter(n)
    content = n.content!.map((row) => ({ ...row, content: row.content?.map((c) => (cells.has(c) ? { ...c, content: [{ type: 'paragraph', content: [{ type: 'text', text: BAR }] }] } : walk(c))) }))
  } else content = maskInline(n.content.map(step))
  if (!changed && content.length === whole.content!.length && content.every((c, i) => c === whole.content![i])) return whole
  return { ...n, content }
}
const made = new WeakMap<JSONContent, JSONContent>()
export function maskDoc(doc: JSONContent): JSONContent {
  let m = made.get(doc)
  if (!m) { m = walk(doc); made.set(doc, m); made.set(m, m) }
  return m
}

/** pour l'IA : le texte des cases floutées porte la marque, et la liste des images qu'elles contiennent */
export function markCells(doc: JSONContent): { doc: JSONContent; images: Set<string> } {
  const images = new Set<string>()
  const mark = (n: JSONContent): JSONContent => {
    if ((n.type === 'image' || n.type === 'drawing') && typeof n.attrs?.src === 'string') images.add(n.attrs.src)
    if (n.type === 'text' || n.type === 'hardBreak' || n.type === 'noteLink' || n.type === 'pdfAttachment') return isSecret(n) ? n : { ...n, marks: [{ type: MARK, attrs: { ref: null } }, ...(n.marks ?? [])] }
    return n.content ? { ...n, content: n.content.map(mark) } : n
  }
  const go = (n: JSONContent): JSONContent => {
    if (!n.content) return n
    const cells = n.type === 'table' ? blurredCells(n) : NONE
    if (cells.size) return { ...noFilter(n), content: noFilter(n).content!.map((row) => ({ ...row, content: row.content?.map((c) => (cells.has(c) ? mark(c) : go(c))) })) }
    const content = n.content.map(go)
    return content.some((c, i) => c !== n.content![i]) ? { ...n, content } : n
  }
  return { doc: go(doc), images }
}
/** un filtre porte sur une colonne floutée quelque part dans la note */
export const hasSecretFilter = (n: JSONContent): boolean => (n.type === 'table' && secretFilter(n)) || !!n.content?.some(hasSecretFilter)
