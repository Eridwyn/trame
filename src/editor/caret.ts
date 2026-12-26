import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

/**
 * Curseur posé par Trame dans une ligne vide (sous un tableau qui vient d'être inséré, par exemple). Chromium garde
 * parfois en mémoire l'emplacement d'avant la mise en page : il montre la bonne ligne, mais écrit la première lettre
 * dans un autre bloc (le titre au-dessus). Reposer le curseur au même endroit une fois la page à jour suffit.
 */
function settle(view: EditorView) {
  const { selection } = view.state
  if (view.isDestroyed || view.composing || !view.hasFocus() || !selection.empty || selection.$from.parent.content.size) return
  const s = view.dom.ownerDocument.getSelection(), at = view.domAtPos(selection.from)
  if (s && s.isCollapsed && s.anchorNode === at.node) s.collapse(at.node, at.offset)
}

export const FreshCaret = Extension.create({
  name: 'freshCaret',
  addProseMirrorPlugins: () => [new Plugin({
    props: { handleDOMEvents: { focus: (view) => { requestAnimationFrame(() => settle(view)); return false } } },
    view: () => ({ update: (view, before) => { if (before.doc !== view.state.doc && view.state.selection.empty && !view.state.selection.$from.parent.content.size) requestAnimationFrame(() => settle(view)) } }),
  })],
})
