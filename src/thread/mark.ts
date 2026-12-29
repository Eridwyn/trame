/** Le fil : la valeur montrée dans la note, avec sa remplaçante à côté. Rien n'est écrit : c'est une décoration. */
import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { h } from '../ui/dom'

const key = new PluginKey<DecorationSet>('trame-fil')
interface Shown { from: number; to: number; text: string | null; /** cochée : l'ancienne est barrée */ on: boolean }

export const ThreadMark = Extension.create({
  name: 'threadMark',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, set) {
          const m = tr.getMeta(key) as Shown | null | undefined
          if (m === null || tr.getMeta('trame-load')) return DecorationSet.empty
          if (!m) return set.map(tr.mapping, tr.doc)
          const deco = [Decoration.inline(m.from, m.to, { class: m.text !== null && m.on ? 'fil-old' : 'fil-here' })]
          if (m.text !== null && m.on) { const text = m.text; deco.push(Decoration.widget(m.to, () => h('ins', { class: 'fil-new', textContent: text }), { side: 1, key: text })) }
          return DecorationSet.create(tr.doc, deco)
        },
      },
      props: { decorations: (state) => key.getState(state) },
    })]
  },
})
export function showMark(editor: Editor, m: Shown | null) {
  if (editor.isDestroyed || (!m && key.getState(editor.state) === DecorationSet.empty)) return
  editor.view.dispatch(editor.state.tr.setMeta(key, m).setMeta('addToHistory', false))
}
