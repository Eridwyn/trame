import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { TextSelection } from '@tiptap/pm/state'
import { ctx } from './context'

/** tableau d'adressage qui suit la position `at` : où commence ce qu'on peut remplacer (son titre compris, sauf si on y a écrit autre chose), lui-même, où il finit */
export function planAt(doc: PMNode, at: number): { table: PMNode; from: number; end: number } | null {
  let pos = at, from = at, n = doc.nodeAt(pos)
  if (n?.type.name === 'heading' && /Plan d.adressage/.test(n.textContent)) {
    pos += n.nodeSize
    if (!/^[^\p{L}\p{N}]*Plan d.adressage\s*$/u.test(n.textContent)) from = pos
    n = doc.nodeAt(pos)
  }
  return n?.type.name === 'table' && n.attrs.cls === 'inkplan' ? { table: n, from, end: pos + n.nodeSize } : null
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

/** deux copies du schéma (« avant / après »), puis un seul tableau : il peut être celui de l'autre copie */
function sharedPlan(doc: PMNode, pos: number, plan: { table: PMNode; end: number }): boolean {
  const up = doc.resolve(pos).nodeBefore, next = doc.nodeAt(plan.end), gap = next?.type.name === 'paragraph' && !next.content.size ? next.nodeSize : 0
  // deux tableaux de suite : chacun a déjà le sien
  if (up?.type.name !== 'drawing' || planAt(doc, plan.end + gap)) return false
  let said = String(up.attrs.src || '')
  if (/^data:/.test(said)) try { said = decodeURIComponent(said).toLowerCase() } catch { return true } else return true
  let hit = false
  plan.table.forEach((r) => { const t = r.firstChild?.type.name === 'tableCell' ? r.firstChild.textContent.trim().toLowerCase() : ''; if (t && said.includes(t)) hit = true })
  return hit
}
/** juste sous le bloc qui est en `pos` ; un dessin dans une rangée d'images : sous la rangée entière */
export function below(doc: PMNode, pos: number): number {
  const r = doc.resolve(pos), { paragraph } = doc.type.schema.nodes
  let d = r.depth
  while (d > 0 && !r.node(d).canReplaceWith(r.indexAfter(d), r.indexAfter(d), paragraph)) d--
  return d === r.depth ? pos + (doc.nodeAt(pos)?.nodeSize ?? 0) : r.after(d + 1)
}
/** place le curseur dans le paragraphe qui commence en `pos`, créé s'il n'y en a pas */
export function writeAt(editor: Editor, pos: number) {
  const { state } = editor, tr = state.tr
  if (state.doc.nodeAt(pos)?.type.name !== 'paragraph') tr.insert(pos, state.schema.nodes.paragraph.create())
  editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)))
}

/** Plan d'adressage produit par le dessin : inséré sous le dessin, en remplaçant l'ancien s'il y en a un. */
export function insertPlanAfter(editor: Editor, drawingPos: number, html: string) {
  const { doc } = editor.state, node = doc.nodeAt(drawingPos)
  if (!node) return
  const at = below(doc, drawingPos), old = planAt(doc, at), mine = old && sameNet(old.table, html), keep = mine && (extras(old.table) || sharedPlan(doc, drawingPos, old)), before = doc.content.size
  const swap = mine && !keep, from = swap ? old.from : at
  // un groupe d'annulation à part : Ctrl+Z rend l'ancien tableau, pas l'ancien schéma
  editor.chain().command(({ tr }) => { closeHistory(tr); return true }).insertContentAt({ from, to: swap ? old.end : at }, from > at ? html.replace(/^\s*<h\d[^>]*>[\s\S]*?<\/h\d>/, '') : html).run()
  if (keep) ctx.toast('L’ancien tableau d’adressage est gardé sous le nouveau')
  else if (mine) ctx.toast('Tableau d’adressage refait. Ctrl+Z rend l’ancien.')
  // la suite de la note s'écrit sous le tableau, pas dans sa dernière case
  writeAt(editor, (swap ? old.end : at) + editor.state.doc.content.size - before)
}
