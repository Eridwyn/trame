/** Où sont les données floutées de la note ouverte : passages de texte et cases des colonnes floutées. */
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'
import { blurredColumns, isHead } from '../editor/table/dress'
import { optionsOf } from '../editor/table/edit'
import { gridFrom } from '../editor/table/model'
import { MARK } from './words'

/** `cell` : la case entière (positions juste avant et juste après elle) */
export interface Spot { from: number; to: number; cell: boolean }

const NONE: [number, number][] = []
const inBlock = new WeakMap<PMNode, [number, number][]>()
const hasMark = (n: PMNode) => n.marks.some((m) => m.type.name === MARK)
/** passages floutés d'un bloc de texte, comptés depuis son début */
function runs(block: PMNode): [number, number][] {
  let r = inBlock.get(block)
  if (r) return r
  r = NONE
  block.forEach((n, at) => {
    if (!hasMark(n)) return
    const last = r!.at(-1), end = at + n.nodeSize
    if (last && last[1] === at) last[1] = end; else r = [...r!, [at, end]]
  })
  inBlock.set(block, r)
  return r
}
const inTable = new WeakMap<PMNode, ReadonlySet<PMNode>>()
export function blurredIn(table: PMNode): ReadonlySet<PMNode> {
  let s = inTable.get(table)
  if (s) return s
  const out = new Set<PMNode>(), o = optionsOf(table)
  if (o.modern || o.blur.size) {
    const g = gridFrom(table), off = blurredColumns(g, o)
    if (off.some(Boolean)) g.cells.forEach((row) => row.forEach((x, c) => { if (x && off[c] && !isHead(g, x.row) && (x.text.trim() || !x.plain)) out.add(table.child(x.row).child(x.index)) }))
  }
  inTable.set(table, s = out)
  return s
}
export function spotsOf(doc: PMNode): Spot[] {
  const out: Spot[] = [], cells: ReadonlySet<PMNode>[] = []
  doc.descendants((n, pos, parent) => {
    if (n.type.name === 'table') { const s = blurredIn(n); if (s.size) cells.push(s); return true }
    if (parent?.type.name === 'tableRow' && cells.some((s) => s.has(n))) {
      // une même case peut servir deux fois dans la note (copie) : c'est son propre tableau qui compte
      const table = doc.resolve(pos).node(-1)
      if (blurredIn(table).has(n)) { out.push({ from: pos, to: pos + n.nodeSize, cell: true }); return false }
    }
    if (!n.isTextblock) return !n.isAtom
    for (const [a, b] of runs(n)) out.push({ from: pos + 1 + a, to: pos + 1 + b, cell: false })
    return false
  })
  return out
}
export const hasSecret = (n: PMNode): boolean => { let any = false; n.descendants((c) => { if (hasMark(c)) any = true; return !any }); return any }
/** ce qu'on copie d'une donnée : son texte */
export const spotText = (doc: PMNode, s: Spot) => doc.textBetween(s.from, s.to, '\n', (n) => (n.type.name === 'hardBreak' ? '\n' : n.type.name === 'noteLink' ? String(n.attrs.title || 'Note') : n.type.name === 'pdfAttachment' ? String(n.attrs.name || '') : '')).replace(/^\n+|\n+$/g, '')
/** le même contenu, tout son texte flouté : une case sortie de sa colonne le reste */
export function markAll(f: Fragment, doc: PMNode): Fragment {
  const mark = doc.type.schema.marks[MARK].create(), out: PMNode[] = []
  f.forEach((n) => out.push(n.isInline ? n.mark(mark.addToSet(n.marks)) : n.childCount && (!n.isTextblock || n.type.allowsMarkType(mark.type)) ? n.copy(markAll(n.content, doc)) : n))
  return Fragment.from(out)
}
