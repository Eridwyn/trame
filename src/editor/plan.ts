import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { ctx } from './context'

/** tableau d'adressage qui suit la position `at` (avec son titre s'il en a un) : où il commence, lui-même, où il finit */
export function planAt(doc: PMNode, at: number): { table: PMNode; end: number } | null {
  let pos = at, n = doc.nodeAt(pos)
  if (n?.type.name === 'heading' && /Plan d.adressage/.test(n.textContent)) { pos += n.nodeSize; n = doc.nodeAt(pos) }
  return n?.type.name === 'table' && n.attrs.cls === 'inkplan' ? { table: n, end: pos + n.nodeSize } : null
}
/** ce que le tableau contient en plus : un dessin, une image, un paragraphe de trop dans une case */
function extras(t: PMNode): boolean {
  let x = false
  t.descendants((n) => { if (n.type.name === 'drawing' || n.type.name === 'image' || (/^table(Cell|Header)$/.test(n.type.name) && n.childCount > 1)) x = true; return !x })
  return x
}
const cells = (L: (string | null | undefined)[]) => new Set(L.map((s) => (s || '').trim().toLowerCase()).filter(Boolean))
/** le tableau parle-t-il d'au moins un des mêmes équipements ? Sinon c'est celui d'un autre schéma. */
function sameNet(t: PMNode, html: string): boolean {
  // les lignes suivantes d'un même équipement n'ont pas sa case : elle est fusionnée
  const rows = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('tr')].filter((r) => r.querySelector('td')), full = Math.max(0, ...rows.map((r) => r.cells.length)), now = cells(rows.filter((r) => r.cells.length === full).map((r) => r.cells[0]?.textContent))
  const old: PMNode[] = []
  t.forEach((r) => { if (r.firstChild?.type.name === 'tableCell') old.push(r) })
  const wide = Math.max(0, ...old.map((r) => r.childCount)), was = cells(old.filter((r) => r.childCount === wide).map((r) => r.firstChild!.textContent))
  return !was.size || !now.size || [...was].some((x) => now.has(x))
}

/** Plan d'adressage produit par le dessin : inséré sous le dessin, en remplaçant l'ancien s'il y en a un. */
export function insertPlanAfter(editor: Editor, drawingPos: number, html: string) {
  const { doc } = editor.state, node = doc.nodeAt(drawingPos)
  if (!node) return
  const at = drawingPos + node.nodeSize, old = planAt(doc, at), mine = old && sameNet(old.table, html), keep = mine && extras(old.table), before = doc.content.size
  editor.chain().insertContentAt({ from: at, to: mine && !keep ? old.end : at }, html).run()
  if (keep) ctx.toast('L’ancien tableau d’adressage est gardé sous le nouveau : il contient autre chose que les adresses')
  else if (mine) ctx.toast('Tableau d’adressage refait. Ctrl+Z rend l’ancien.')
  // la suite de la note s'écrit sous le tableau, pas dans sa dernière case
  const { state } = editor, end = mine && !keep ? old.end + state.doc.content.size - before : at + state.doc.content.size - before, next = state.doc.nodeAt(end), tr = state.tr
  if (!next?.isTextblock) tr.insert(end, state.schema.nodes.paragraph.create())
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 1)))
}
