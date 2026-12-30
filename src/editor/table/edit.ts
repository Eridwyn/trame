/**
 * Gestes sur un tableau : déplacer, trier, remplir, régler. Chaque fonction rend UNE transaction (un seul Ctrl+Z),
 * ou null si le geste couperait une case fusionnée.
 */
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import { blurredColumns, hiddenRows, rolesOf, titlesOf } from './dress'
import { cellPos, gridFrom, shownGrid, type Spot, type Zone } from './model'
import { blurredIn, markAll } from '../../secret/spots'
import { columnKeys, followKeys, keyed, readOptions, writeOptions, type TableOptions } from './options'
import { compare, series } from './values'

export const optionsOf = (table: PMNode) => readOptions(table.attrs.cls)
export function setOptions(tr: Transaction, s: Spot, change: (o: TableOptions) => void): Transaction {
  const o = optionsOf(s.table)
  change(o)
  return tr.setNodeMarkup(s.pos, undefined, { ...s.table.attrs, cls: writeOptions(o) })
}
export const keyOf = (table: PMNode, col: number) => columnKeys(titlesOf(gridFrom(table)))[col]
export const hiddenOf = (table: PMNode) => { const o = optionsOf(table); return o.modern ? hiddenRows(gridFrom(table), o) : gridFrom(table).cells.map(() => false) }

/** `order[i]` = l'ancien numéro de ce qui passe en place i ; null si une case fusionnée serait coupée */
function reorder(table: PMNode, order: number[], rows: boolean): PMNode | null {
  const g = gridFrom(table), place: number[] = []
  order.forEach((o, i) => { place[o] = i })
  for (let r = 0; r < g.height; r++) for (let c = 0; c < g.width; c++) {
    const cell = g.cells[r][c]
    if (!cell) return null
    // chaque case fusionnée doit garder ses lignes (ou ses colonnes) voisines, dans le même ordre
    if (rows ? r + 1 < g.height && g.cells[r + 1][c] === cell && place[r + 1] !== place[r] + 1 : c + 1 < g.width && g.cells[r][c + 1] === cell && place[c + 1] !== place[c] + 1) return null
  }
  if (rows) return table.copy(Fragment.from(order.map((o) => table.child(o))))
  return table.copy(Fragment.from(g.cells.map((row, r) => {
    const seen = new Set<number>(), list: PMNode[] = []
    for (const o of order) { const cell = row[o]!; if (cell.row === r && !seen.has(cell.index)) { seen.add(cell.index); list.push(table.child(r).child(cell.index)) } }
    return table.child(r).copy(Fragment.from(list))
  })))
}
/** `table` avec les réglages de `from`, chacun sur sa colonne : `to(i)` = place de l'ancienne colonne i */
export function keepKeys(from: PMNode, table: PMNode, to: (i: number) => number | null): PMNode {
  const o = optionsOf(from)
  if (!keyed(o)) return table
  const keys = columnKeys(titlesOf(gridFrom(table)))
  return followKeys(o, columnKeys(titlesOf(gridFrom(from))), (i) => { const n = to(i); return n === null ? null : (keys[n] ?? null) }) ? table.type.create({ ...table.attrs, cls: writeOptions(o) }, table.content, table.marks) : table
}
const put = (tr: Transaction, s: Spot, table: PMNode) => tr.replaceWith(s.pos, s.pos + s.table.nodeSize, table)
/** choisit des cases d'un tableau déjà dans la transaction */
export function pick(tr: Transaction, pos: number, r0: number, c0: number, r1 = r0, c1 = c0): Transaction {
  const table = tr.doc.nodeAt(pos)
  if (!table) return tr
  const m = TableMap.get(table), at = (r: number, c: number) => pos + 1 + m.map[Math.min(r, m.height - 1) * m.width + Math.min(c, m.width - 1)]
  return tr.setSelection(CellSelection.create(tr.doc, at(r0, c0), at(r1, c1)))
}

/** déplace les lignes (ou colonnes) a..b juste avant l'ancienne place `to` */
export function moveBlock(tr: Transaction, s: Spot, rows: boolean, a: number, b: number, to: number): Transaction | null {
  const g = gridFrom(s.table), n = rows ? g.height : g.width
  if (a < 0 || b >= n || to < 0 || to > n || (to >= a && to <= b + 1)) return null
  // l'en-tête reste en tête
  if (rows && g.header && (a === 0 || to === 0)) return null
  const all = Array.from({ length: n }, (_, i) => i), out = (i: number) => i < a || i > b
  const order = [...all.slice(0, to).filter(out), ...all.slice(a, b + 1), ...all.slice(to).filter(out)], table = reorder(s.table, order, rows)
  if (!table) return null
  put(tr, s, rows ? table : keepKeys(s.table, table, (i) => order.indexOf(i)))
  const at = order.indexOf(a)
  return rows ? pick(tr, s.pos, at, 0, at + b - a, g.width - 1) : pick(tr, s.pos, 0, at, g.height - 1, at + b - a)
}

/** range vraiment les lignes, l'en-tête en haut et les cases vides en bas */
export function sortBy(tr: Transaction, s: Spot, col: number, dir: 1 | -1): Transaction | null {
  const g = gridFrom(s.table), first = g.header ? 1 : 0, role = rolesOf(g, optionsOf(s.table))[col]
  const at = (r: number) => g.cells[r][col]?.text.trim() ?? '', byNumber = role === 'prix' || role === 'qte'
  const body = g.cells.map((_, r) => r).slice(first).sort((a, b) => (at(a) && at(b) ? compare(at(a), at(b), byNumber) * dir : +!at(a) - +!at(b)) || a - b)
  const table = reorder(s.table, [...(first ? [0] : []), ...body], true)
  return table && put(tr, s, table)
}

/** écrit du texte dans une case, en gardant l'alignement et le style du début de son contenu */
export function writeCell(tr: Transaction, at: number, text: string): Transaction {
  const cell = tr.doc.nodeAt(at), { paragraph } = tr.doc.type.schema.nodes
  if (!cell) return tr
  const p = cell.firstChild, attrs = p?.type === paragraph ? p.attrs : null, marks = p?.firstChild?.isText ? p.firstChild.marks : []
  const lines = text.split('\n').map((t) => paragraph.create(attrs, t ? tr.doc.type.schema.text(t, marks) : null))
  // le curseur était dans la case : il y reste, à la fin (sinon il sauterait dans la case d'à côté)
  const { selection } = tr, inside = selection instanceof TextSelection && selection.from > at && selection.to < at + cell.nodeSize
  tr.replaceWith(at + 1, at + 1 + cell.content.size, lines)
  return inside ? tr.setSelection(TextSelection.near(tr.doc.resolve(at + tr.doc.nodeAt(at)!.nodeSize - 1), -1)) : tr
}

export interface Fill { cells: { row: number; col: number; text: string; from: [number, number] | null }[]; /** la suite sort du réseau */ full: boolean; smart: boolean }
/** ce que donnerait la poignée tirée de la zone `z` jusqu'à la case (row, col) */
export function planFill(z: Zone, row: number, col: number, copy = false): Fill {
  const g = gridFrom(z.table), off = hiddenOf(z.table), seen = g.cells.map((_, r) => r).filter((r) => !off[r]), out: Fill = { cells: [], full: false, smart: false }
  const src = seen.filter((r) => r >= z.r0 && r <= z.r1), title = (c: number) => (g.header ? (g.cells[0][c]?.text ?? '') : '')
  const line = (from: [number, number][], to: [number, number][], head: string, back: boolean) => {
    const list = back ? [...from].reverse() : from, texts = list.map(([r, c]) => g.cells[r][c]?.text ?? '')
    if (texts.every((t) => !t)) return
    // un mot de passe se recopie, il ne se « continue » pas ; et la copie garde le flou
    const held = list.some(([r, c]) => shownGrid(z.table).cells[r][c]?.text !== g.cells[r][c]?.text), copied = copy || held
    const s = held ? { same: true, at: () => null } : series(texts, head)
    if (!s.same) out.smart = true
    to.forEach(([r, c], i) => {
      const cell = g.cells[r][c]
      // place couverte par une case fusionnée : rien à y écrire
      if (!cell || cell.row !== r || (c > 0 && g.cells[r][c - 1] === cell)) return
      const text = copied || s.same ? texts[i % texts.length] : s.at(i, back && texts.length === 1)
      // plus de valeur possible : la case garde ce qu'elle contient
      if (text === null) { out.full = true; return }
      out.cells.push({ row: r, col: c, text, from: copied || s.same ? list[i % list.length] : null })
    })
  }
  const down = row - z.r1, up = z.r0 - row, right = col - z.c1, left = z.c0 - col, far = Math.max(down, up, right, left)
  if (far <= 0) return out
  if (far === down || far === up) {
    const to = far === down ? seen.filter((r) => r > z.r1 && r <= row) : seen.filter((r) => r < z.r0 && r >= Math.max(row, g.header ? 1 : 0)).reverse()
    for (let c = z.c0; c <= z.c1; c++) line(src.map((r) => [r, c]), to.map((r) => [r, c]), title(c), far === up)
  } else for (const r of src) {
    const from: [number, number][] = [], to: [number, number][] = []
    for (let c = z.c0; c <= z.c1; c++) from.push([r, c])
    if (far === right) for (let c = z.c1 + 1; c <= col; c++) to.push([r, c]); else for (let c = z.c0 - 1; c >= col; c--) to.push([r, c])
    line(from, to, '', far === left)
  }
  return out
}
export function applyFill(tr: Transaction, s: Spot, f: Fill): Transaction {
  const off = blurredColumns(gridFrom(s.table), optionsOf(s.table))
  // de la dernière case à la première : les positions d'avant restent justes
  for (const c of [...f.cells].sort((a, b) => b.row - a.row || b.col - a.col)) {
    const at = cellPos(s, c.row, c.col), from = c.from && s.table.nodeAt(cellPos(s, c.from[0], c.from[1]) - s.pos - 1), cell = tr.doc.nodeAt(at)
    // copie : mise en forme et images comprises ; sortie d'une colonne floutée, elle emporte son flou
    if (from && cell) tr.replaceWith(at + 1, at + 1 + cell.content.size, blurredIn(s.table).has(from) && !off[c.col] ? markAll(from.content, tr.doc) : from.content)
    else writeCell(tr, at, c.text)
  }
  return tr
}

/** copie des lignes a..b juste en dessous ; null si une case fusionnée en hauteur les traverse */
export function duplicateRows(tr: Transaction, s: Spot, a: number, b: number): Transaction | null {
  const g = gridFrom(s.table)
  for (let r = a; r <= b; r++) if (g.cells[r].some((c) => c && c.rows > 1)) return null
  let end = s.pos + 1
  for (let r = 0; r <= b; r++) end += s.table.child(r).nodeSize
  const rows: PMNode[] = []
  for (let r = a; r <= b; r++) rows.push(s.table.child(r))
  return tr.insert(end, rows)
}

/** vide ou retire seulement les lignes qui se VOIENT : ce qu'un filtre cache n'est jamais touché sans qu'on le sache */
export function clearSeen(tr: Transaction, z: Zone): Transaction {
  const off = hiddenOf(z.table), all = new Set<number>()
  for (let r = z.r0; r <= z.r1; r++) if (!off[r]) for (let c = z.c0; c <= z.c1; c++) all.add(cellPos(z, r, c))
  // de la dernière à la première : une case fusionnée vidée trop tôt décalerait les suivantes
  for (const at of [...all].sort((a, b) => b - a)) writeCell(tr, at, '')
  return tr
}
export function deleteSeenRows(tr: Transaction, z: Zone): Transaction {
  const off = hiddenOf(z.table), kept: PMNode[] = []
  z.table.forEach((row, _o, r) => { if (r < z.r0 || r > z.r1 || off[r]) kept.push(row) })
  return kept.length ? put(tr, z, keepKeys(z.table, z.table.copy(Fragment.from(kept)), (i) => i)) : tr.delete(z.pos, z.pos + z.table.nodeSize)
}
export const FILTERED = 'Un filtre cache des lignes de ce tableau. Choisis « Tout afficher », puis recommence.'
export function crossesHidden(z: Zone | null): boolean {
  if (!z) return false
  const off = hiddenOf(z.table)
  for (let r = z.r0; r <= z.r1; r++) if (off[r]) return true
  return false
}
