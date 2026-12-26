/**
 * Une image, un dessin, un tableau ou une liste sélectionné n'est jamais effacé par mégarde : taper, coller ou insérer écrit dessous au lieu de
 * le remplacer. Pour l'effacer : le sélectionner puis Suppr ou Retour arrière, ou Couper.
 */
import { Extension } from '@tiptap/core'
import { NodeSelection, Plugin, type EditorState, type Selection } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { keptBlock, keptMedia, leaveDrawing, roomAfter } from './place-drawing'

/** La touche écrit-elle un caractère ? (AltGr compris, « ^ » en attente de sa lettre aussi) */
const writes = (e: KeyboardEvent) => (e.key.length === 1 || e.key === 'Dead') && ((!e.ctrlKey && !e.altKey && !e.metaKey) || e.getModifierState('AltGraph'))

/** Retour arrière en début de ligne, Suppr en fin de ligne : le bloc voisin est sélectionné, pas effacé d'un coup. */
function selectNeighbour(state: EditorState, back: boolean): Selection | null {
  const { $from, empty } = state.selection
  if (!empty || !$from.parent.isTextblock || !$from.parent.content.size || !$from.depth) return null
  if ($from.parentOffset !== (back ? 0 : $from.parent.content.size)) return null
  const $at = state.doc.resolve(back ? $from.before() : $from.after()), near = back ? $at.nodeBefore : $at.nodeAfter
  return near && keptMedia(near) ? NodeSelection.create(state.doc, back ? $at.pos - near.nodeSize : $at.pos) : null
}

/**
 * Téléphone : la touche « effacer » n'a pas de nom, le navigateur annonce seulement l'effacement, et le ferait lui-même en
 * emportant l'image d'à côté. Au bord d'une ligne, on rejoue la touche Retour arrière (ou Suppr) d'un ordinateur.
 */
function eraseAtEdge(view: EditorView, e: InputEvent): boolean {
  if (!e.cancelable || view.composing || !e.inputType.startsWith('delete')) return false
  const { $from, empty } = view.state.selection, back = e.inputType.endsWith('Backward')
  if ((!back && !e.inputType.endsWith('Forward')) || !empty || !$from.parent.isTextblock) return false
  if ($from.parentOffset !== (back ? 0 : $from.parent.content.size)) return false
  const key = new KeyboardEvent('keydown', back ? { key: 'Backspace', keyCode: 8 } : { key: 'Delete', keyCode: 46 })
  return !!view.someProp('handleKeyDown', (f) => f(view, key))
}

const inlineContent = (state: EditorState, v: unknown): boolean => {
  if (typeof v === 'string') return !/^\s*</.test(v)
  const first: unknown = Array.isArray(v) ? v[0] : v
  const type = first && typeof first === 'object' && 'type' in first ? first.type : null
  return typeof type === 'string' ? !!state.schema.nodes[type]?.isInline : false
}

/** Priorité basse : la dernière commande déclarée sous un nom l'emporte, ici sur celle de Tiptap. */
export const InsertBelowMedia = Extension.create({
  name: 'insertBelowMedia',
  priority: 1,
  addCommands() {
    return {
      // même commande que celle de Tiptap, sauf quand un bloc entier est sélectionné
      insertContent: (value, options) => ({ tr, state, dispatch, commands }) => {
        const { selection } = tr
        if (!(selection instanceof NodeSelection) || !keptBlock(selection.node)) return commands.insertContentAt({ from: selection.from, to: selection.to }, value, options)
        if (!inlineContent(state, value)) {
          const name = !Array.isArray(value) && value && typeof value === 'object' && 'type' in value && typeof value.type === 'string' ? value.type : 'paragraph'
          return commands.insertContentAt(roomAfter(selection, state.schema.nodes[name] ?? state.schema.nodes.paragraph).pos, value, options)
        }
        const at = roomAfter(selection, state.schema.nodes.paragraph).pos
        if (dispatch) tr.insert(at, state.schema.nodes.paragraph.create())
        return commands.insertContentAt(at + 1, value, options)
      },
    }
  },
})

/** Priorité haute : avant les touches de Tiptap. */
export const KeepMedia = Extension.create({
  name: 'keepMedia',
  priority: 1000,
  addProseMirrorPlugins() {
    const { editor } = this
    /** curseur sur sa propre ligne, sous le bloc sélectionné */
    const below = () => leaveDrawing(editor, true, true)
    // clavier de téléphone : la touche n'a pas de nom, on ne sait qu'ensuite si elle écrit ou si elle efface
    let guess: { doc: PMNode; at: number; added: boolean } | null = null
    return [new Plugin({
      props: {
        handleKeyDown: (view, e) => {
          if (!view.editable) return false
          if (e.key === 'Backspace' || e.key === 'Delete') {
            const s = selectNeighbour(view.state, e.key === 'Backspace')
            if (s) view.dispatch(view.state.tr.setSelection(s).scrollIntoView())
            return !!s
          }
          guess = null
          if (writes(e)) below()
          else if (e.keyCode === 229) {
            const at = view.state.selection.from, { doc } = view.state
            if (below()) guess = { doc: view.state.doc, at, added: view.state.doc !== doc }
          }
          return false
        },
        // clavier de téléphone, dictée, émojis du système : pas de touche annoncée
        handleTextInput: (view, _from, _to, text) => {
          if (!below()) return false
          view.dispatch(view.state.tr.insertText(text).scrollIntoView())
          return true
        },
        handlePaste: (view) => { if (view.editable) below(); return false },
        handleDOMEvents: {
          compositionstart: (view) => { if (view.editable) below(); return false },
          beforeinput: (view, e) => {
            if (view.editable && guess?.doc === view.state.doc && e.inputType.startsWith('delete')) {
              const { state } = view, { $from } = state.selection
              const tr = state.tr
              if (guess.added) tr.delete($from.before(), $from.after()) // la ligne ajoutée pour écrire ne sert plus
              view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, guess.at)).deleteSelection())
              guess = null
              e.preventDefault()
              return true
            }
            // « Entrée » : la ligne vient déjà d'être ajoutée
            if (view.editable && guess?.added && guess.doc === view.state.doc && e.inputType === 'insertParagraph') { guess = null; e.preventDefault(); return true }
            if (view.editable && eraseAtEdge(view, e)) { e.preventDefault(); return true }
            if (!view.editable || e.inputType !== 'insertText' || !e.data || !below()) return false
            e.preventDefault()
            view.dispatch(view.state.tr.insertText(e.data).scrollIntoView())
            return true
          },
        },
      },
    })]
  },
})
