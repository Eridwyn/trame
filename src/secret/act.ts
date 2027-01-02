/** Flouter, ou remettre au clair, ce qui est choisi : un passage, des cases, des colonnes entières, une image. */
import type { Editor } from '@tiptap/core'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { CellSelection } from '@tiptap/pm/tables'
import { ctx } from '../editor/context'
import { gridFrom, tableAround, zoneOf } from '../editor/table/model'
import { isOwn } from '../editor/table/model'
import { setBlur } from '../editor/table/menus'
import { allow } from './gate'
import { blurredIn, type Spot } from './spots'
import { spotHere } from './view'
import { MARK } from './words'

export const imageHere = (editor: Editor): { pos: number; node: PMNode } | null => { const s = editor.state.selection; return s instanceof NodeSelection && s.node.type.name === 'image' ? { pos: s.from, node: s.node } : null }

/** remet au clair la donnée (une case : toute sa colonne), après vérification si l'option la demande */
export async function clearSpot(editor: Editor, view: EditorView, s: Spot) {
  if (!(await allow()) || view.isDestroyed || !view.editable) return
  if (s.cell) {
    const $p = view.state.doc.resolve(Math.min(s.from + 1, view.state.doc.content.size)), t = tableAround($p), node = view.state.doc.nodeAt(s.from)
    if (!t || !node || !blurredIn(t.table).has(node)) return
    let col = -1
    gridFrom(t.table).cells.forEach((row) => row.forEach((x, c) => { if (col < 0 && x && t.table.child(x.row).child(x.index) === node && blurredIn(t.table).has(node)) col = c }))
    if (col >= 0) await setBlur(editor, t, col, false)
    return
  }
  const { doc, schema } = view.state
  if (s.to <= doc.content.size && doc.rangeHasMark(s.from, s.to, schema.marks[MARK])) view.dispatch(view.state.tr.removeMark(s.from, s.to, schema.marks[MARK]))
}

let told = false
export async function toggleSecret(editor: Editor) {
  const { view } = editor, { state } = view, mark = state.schema.marks[MARK], sel = state.selection
  if (!editor.isEditable) return
  const img = imageHere(editor)
  if (img) { await (await import('./image-ui')).blurImage(editor, img.pos); return }
  if (sel instanceof NodeSelection && sel.node.type.name === 'drawing') { view.nodeDOM(sel.from)?.dispatchEvent(new Event('tr-flou')); return }
  if (sel instanceof NodeSelection) { ctx.toast('Seuls le texte, les cases, les images et les dessins se floutent.'); return }
  const here = spotHere(state)
  if (here) { await clearSpot(editor, view, here); view.focus(); return }
  if (sel instanceof CellSelection) {
    const z = zoneOf(state), g = z && gridFrom(z.table)
    // colonnes entières : le réglage vaut aussi pour les lignes à venir
    if (z && g && isOwn(z.table) && z.r0 <= (g.header ? 1 : 0) && z.r1 === g.height - 1 && g.height > 1) {
      for (let c = z.c0; c <= z.c1; c++) { const now = tableAround(view.state.doc.resolve(z.pos + 1)); if (now) await setBlur(editor, now, c, true) }
      view.focus()
      return
    }
  }
  if (sel.empty) {
    // le mot sous le curseur ; dans du vide, ce qu'on va taper
    const { $from } = sel, text = $from.parent.textBetween(0, $from.parent.content.size, '\ufffc', '\ufffc'), at = $from.parentOffset
    const a = at - (/[^\s\ufffc]*$/.exec(text.slice(0, at))?.[0].length ?? 0), b = at + (/^[^\s\ufffc]*/.exec(text.slice(at))?.[0].length ?? 0)
    if (a === b) {
      const on = (state.storedMarks ?? $from.marks()).some((m) => m.type === mark)
      view.dispatch(on ? state.tr.removeStoredMark(mark) : state.tr.addStoredMark(mark.create()))
      if (!on) ctx.toast('Ce que tu tapes maintenant sera flouté.')
      view.focus()
      return
    }
    view.dispatch(state.tr.addMark($from.start() + a, $from.start() + b, mark.create()).setSelection(TextSelection.create(state.doc, $from.start() + b)))
  } else {
    const all = sel.ranges.every((r) => { let any = false, every = true; state.doc.nodesBetween(r.$from.pos, r.$to.pos, (n) => { if (n.isInline) { any = true; if (!mark.isInSet(n.marks)) every = false } }); return any && every }) 
    if (all && !(await allow())) return
    const tr = view.state.tr
    for (const r of view.state.selection.ranges) { if (all) tr.removeMark(r.$from.pos, r.$to.pos, mark); else tr.addMark(r.$from.pos, r.$to.pos, mark.create()) }
    if (!tr.docChanged) { ctx.toast('Rien à flouter ici.'); return }
    // le curseur après : ce qu'on tape ensuite n'efface pas ce qu'on vient de flouter
    if (!all && sel instanceof TextSelection) tr.setSelection(TextSelection.create(tr.doc, sel.to))
    view.dispatch(tr)
    if (all) { view.focus(); return }
  }
  view.focus()
  if (!told) { told = true; ctx.toast('Flouté. Un clic le montre 8 secondes. Il ne part ni dans un PDF, ni dans un lien, ni à l’IA.', 7000) }
}
