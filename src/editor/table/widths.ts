/** Largeur des colonnes : tirer un trait ne bouge pas les autres colonnes, et tout le geste tient en un seul Ctrl+Z. */
import type { Editor } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import { columnResizingPluginKey, TableMap } from '@tiptap/pm/tables'
import { cellAround, gridFrom, isOwn, type Spot } from './model'

/** largeur de chaque colonne à l'écran, ou null si une colonne ne peut pas être mesurée */
function shown(view: EditorView, s: Spot): number[] | null {
  const box = view.nodeDOM(s.pos), table = box instanceof HTMLElement ? box.querySelector('table') : null, g = gridFrom(s.table), w: number[] = []
  if (!table) return null
  for (let r = 0; r < g.height; r++) for (let i = 0; i < g.width; i++) {
    const cell = g.cells[r][i]
    if (cell && cell.cols === 1 && !w[i]) w[i] = Math.round((table.rows[cell.row]?.cells[cell.index] as HTMLElement | undefined)?.getBoundingClientRect().width ?? 0)
  }
  return Array.from(w, (x) => x || 0).filter(Boolean).length < g.width ? null : w
}
/** écrit `widths` ; sans `force`, une largeur déjà choisie est gardée */
function write(tr: Transaction, s: Spot, widths: number[], force = false): Transaction {
  const m = TableMap.get(s.table), seen = new Set<number>()
  m.map.forEach((off, i) => {
    if (seen.has(off)) return
    seen.add(off)
    const cell = s.table.nodeAt(off)!, col = i % m.width, colwidth = Array.from({ length: cell.attrs.colspan as number }, (_, k) => (force ? 0 : (cell.attrs.colwidth as number[] | null)?.[k]) || widths[col + k])
    if (JSON.stringify(cell.attrs.colwidth) !== JSON.stringify(colwidth)) tr.setNodeMarkup(s.pos + 1 + off, undefined, { ...cell.attrs, colwidth })
  })
  return tr
}
const cellsOf = (table: PMNode) => { const L: { off: number; node: PMNode }[] = []; table.forEach((row, o) => row.forEach((node, c) => L.push({ off: o + 1 + c, node }))); return L }
/** redonne aux cases les largeurs de `from` (même tableau, un instant plus tôt ou plus tard) */
function like(tr: Transaction, pos: number, table: PMNode, from: PMNode): Transaction | null {
  const a = cellsOf(table), b = cellsOf(from)
  if (a.length !== b.length) return null
  a.forEach((c, i) => { if (JSON.stringify(c.node.attrs.colwidth) !== JSON.stringify(b[i].node.attrs.colwidth)) tr.setNodeMarkup(pos + 1 + c.off, undefined, { ...c.node.attrs, colwidth: b[i].node.attrs.colwidth }) })
  return tr
}

/** au début du geste : chaque colonne garde la largeur qu'elle a. À la fin, l'historique n'en retient qu'une étape */
export function freezeWidths(view: EditorView) {
  const h = columnResizingPluginKey.getState(view.state) as { activeHandle: number } | undefined
  if (!h || h.activeHandle < 0 || !view.editable) return
  const c = cellAround(view.state.doc.resolve(h.activeHandle + 1)), widths = c && isOwn(c.table) ? shown(view, c) : null
  if (!c || !widths) return
  const before = c.table, tr = write(view.state.tr, c, widths)
  if (tr.docChanged) view.dispatch(tr.setMeta('addToHistory', false))
  const frozen = view.state.doc.nodeAt(c.pos)
  addEventListener('mouseup', () => setTimeout(() => {
    if (view.isDestroyed) return
    const after = view.state.doc.nodeAt(c.pos)
    if (after?.type !== before.type || !frozen || !after || cellsOf(after).length !== cellsOf(before).length) return
    const back = like(view.state.tr, c.pos, after, before)
    if (!back?.docChanged) return
    view.dispatch(back.setMeta('addToHistory', false))
    // un simple clic sur le trait ne change rien
    if (after.eq(frozen)) return
    const now = view.state.doc.nodeAt(c.pos)!, done = like(view.state.tr, c.pos, now, after)
    if (done?.docChanged) view.dispatch(closeHistory(done))
  }), { once: true })
}
/** au doigt : une colonne plus large ou plus étroite, depuis son menu */
export function widen(editor: Editor, s: Spot, col: number, by: number) {
  const w = shown(editor.view, s)
  if (!w) return
  w[col] = Math.max(48, w[col] + by)
  editor.view.dispatch(closeHistory(write(editor.state.tr, s, w, true)))
}
