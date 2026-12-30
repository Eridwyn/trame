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
const inside = new WeakMap<PMNode, Spot[]>()
/** données floutées d'un nœud, comptées depuis son début ; gardées tant qu'il ne change pas (un tableau de 2 000 lignes ne se relit pas à chaque lettre) */
export function spotsOf(node: PMNode): Spot[] {
  const had = inside.get(node)
  if (had) return had
  const out: Spot[] = [], add = (n: PMNode, at: number) => { for (const s of spotsOf(n)) out.push({ from: s.from + at, to: s.to + at, cell: s.cell }) }
  node.forEach((n, at) => {
    if (n.isTextblock) for (const [a, b] of runs(n)) out.push({ from: at + 1 + a, to: at + 1 + b, cell: false })
    else if (n.type.name === 'table') {
      const cells = blurredIn(n)
      n.forEach((row, r) => row.forEach((c, k) => { const pos = at + r + k + 2; if (cells.has(c)) out.push({ from: pos, to: pos + c.nodeSize, cell: true }); else add(c, pos + 1) }))
    } else if (!n.isAtom) add(n, at + 1)
  })
  inside.set(node, out)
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
