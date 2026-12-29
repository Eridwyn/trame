/** Du tableau de la note (ProseMirror) à la grille que lit dress.ts, et retour vers les positions. */
import type { EditorState } from '@tiptap/pm/state'
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import { gridOf, type Grid } from './dress'

const grids = new WeakMap<PMNode, Grid>()
const plainText = (cell: PMNode) => {
  const p = cell.firstChild
  if (cell.childCount !== 1 || p?.type.name !== 'paragraph') return false
  let text = true
  p.forEach((n) => { if (!n.isText) text = false })
  return text
}
const LINE = '\n'
export const cellText = (cell: PMNode) => cell.textBetween(0, cell.content.size, LINE, (n) => (n.type.name === 'hardBreak' ? LINE : n.type.name === 'noteLink' ? String(n.attrs.title || 'Note') : ''))

export function gridFrom(table: PMNode): Grid {
  let g = grids.get(table)
  if (g) return g
  const rows: Parameters<typeof gridOf>[0] = []
  table.forEach((row) => {
    const list: (typeof rows)[number] = []
    row.forEach((c) => list.push({ text: cellText(c), head: c.type.name === 'tableHeader', rows: Number(c.attrs.rowspan) || 1, cols: Number(c.attrs.colspan) || 1, plain: plainText(c) }))
    rows.push(list)
  })
  g = gridOf(rows)
  grids.set(table, g)
  return g
}

export interface Spot { table: PMNode; /** position du tableau */ pos: number }
export interface CellSpot extends Spot { /** position de la case */ at: number; row: number; col: number }

/** tableau (le plus proche) qui contient cette position */
export function tableAround($p: ResolvedPos): Spot | null {
  for (let d = $p.depth; d > 0; d--) if ($p.node(d).type.name === 'table') return { table: $p.node(d), pos: $p.before(d) }
  return null
}
/** case qui contient cette position */
export function cellAround($p: ResolvedPos): CellSpot | null {
  for (let d = $p.depth; d > 1; d--) {
    if (!/^table(Cell|Header)$/.test($p.node(d).type.name)) continue
    const at = $p.before(d), table = $p.node(d - 2), pos = $p.before(d - 2), i = TableMap.get(table).map.indexOf(at - pos - 1)
    return i < 0 ? null : { table, pos, at, row: Math.floor(i / TableMap.get(table).width), col: i % TableMap.get(table).width }
  }
  return null
}
/** case où est le curseur (ou celle d'où part la sélection) */
export function currentCell(state: EditorState): CellSpot | null {
  const s = state.selection
  if (s instanceof CellSelection) return cellAround(state.doc.resolve(s.$anchorCell.pos + 1))
  const a = cellAround(s.$from), b = s.empty ? a : cellAround(s.$to)
  return a && b && a.at === b.at ? a : null
}
/** position d'une case dans le document */
export const cellPos = (s: Spot, row: number, col: number) => { const m = TableMap.get(s.table); return s.pos + 1 + m.map[row * m.width + col] }

export interface Zone extends Spot { r0: number; r1: number; c0: number; c1: number }
/** cases choisies, en lignes et colonnes ; une seule case si c'est le curseur */
export function zoneOf(state: EditorState): Zone | null {
  const s = state.selection
  if (s instanceof CellSelection) {
    const t = tableAround(state.doc.resolve(s.$anchorCell.pos + 1))
    if (!t) return null
    const r = TableMap.get(t.table).rectBetween(s.$anchorCell.pos - t.pos - 1, s.$headCell.pos - t.pos - 1)
    return { ...t, r0: r.top, r1: r.bottom - 1, c0: r.left, c1: r.right - 1 }
  }
  const c = currentCell(state)
  if (!c) return null
  const r = TableMap.get(c.table).findCell(c.at - c.pos - 1)
  return { table: c.table, pos: c.pos, r0: r.top, r1: r.bottom - 1, c0: r.left, c1: r.right - 1 }
}
/** plan d'adressage d'un dessin : Trame le refait elle-même, on n'y touche pas */
export const isOwn = (table: PMNode) => !/(^|\s)inkplan(\s|$)/.test(String(table.attrs.cls ?? ''))
