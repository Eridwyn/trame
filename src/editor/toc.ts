import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { BAR, MARK } from '../secret/words'

/** Un titre de la note (H1 à H3) : position dans le document, niveau, texte. */
export interface TocItem { pos: number; level: number; text: string }

/** Texte d'un titre, liens vers des notes compris (un retour à la ligne vaut une espace). */
const titleText = (n: PMNode) => {
  let out = '', was = false
  n.forEach((leaf) => {
    const now = leaf.marks.some((m) => m.type.name === MARK)
    out += now ? (was ? '' : BAR) : leaf.isText ? leaf.text! : leaf.type.name === 'noteLink' ? String(leaf.attrs.title || 'Note') : leaf.type.name === 'hardBreak' ? ' ' : ''
    was = now
  })
  return out
}

/** Les titres H1-H3 du document, dans l'ordre (les titres vides sont ignorés). */
export function headings(doc: PMNode): TocItem[] {
  const out: TocItem[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const level = Number(node.attrs.level) || 1
      const text = titleText(node).replace(/\s+/g, ' ').trim()
      if (level <= 3 && text) out.push({ pos, level, text })
      return false
    }
    // les titres sont des blocs : inutile de descendre dans les paragraphes
    return !node.isTextblock
  })
  return out
}

/** Profondeur dans l'arbre : un H3 sous un H1 (sans H2) est rangé juste sous le H1. */
export function depths(items: TocItem[]): number[] {
  const stack: number[] = []
  return items.map((it) => {
    while (stack.length && stack[stack.length - 1] >= it.level) stack.pop()
    stack.push(it.level)
    return stack.length - 1
  })
}

/** L'élément affiché d'un titre (pour défiler jusqu'à lui). */
export function headingEl(editor: Editor, pos: number): HTMLElement | null {
  try {
    const el = editor.view.nodeDOM(pos)
    return el instanceof HTMLElement ? el : null
  } catch { return null }
}

/**
 * Clignotement du titre visé par le sommaire. C'est une décoration : modifier directement la classe du titre
 * ferait redessiner le titre par l'éditeur (l'élément suivi par le sommaire serait remplacé, et le clignotement perdu).
 */
const flashKey = new PluginKey<DecorationSet>('trame-toc-flash')

export const TocFlash = Extension.create({
  name: 'tocFlash',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: flashKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, set) {
          const meta = tr.getMeta(flashKey) as { pos: number } | null | undefined
          if (meta === null) return DecorationSet.empty
          if (meta) {
            const node = tr.doc.nodeAt(meta.pos)
            return node ? DecorationSet.create(tr.doc, [Decoration.node(meta.pos, meta.pos + node.nodeSize, { class: 'toc-flash' })]) : DecorationSet.empty
          }
          return set.map(tr.mapping, tr.doc)
        },
      },
      props: { decorations: (state) => flashKey.getState(state) },
    })]
  },
})

let flashTimer: ReturnType<typeof setTimeout> | null = null
/** Fait clignoter le titre à la position donnée (1,3 s). */
export function flashHeading(editor: Editor, pos: number) {
  if (editor.isDestroyed) return
  if (flashTimer) clearTimeout(flashTimer)
  const view = editor.view
  view.dispatch(view.state.tr.setMeta(flashKey, null).setMeta('addToHistory', false))
  // une image plus tard, pour que l'animation reparte même si on clique deux fois de suite sur le même titre
  requestAnimationFrame(() => {
    if (editor.isDestroyed) return
    view.dispatch(view.state.tr.setMeta(flashKey, { pos }).setMeta('addToHistory', false))
    flashTimer = setTimeout(() => { flashTimer = null; if (!editor.isDestroyed) view.dispatch(view.state.tr.setMeta(flashKey, null).setMeta('addToHistory', false)) }, 1300)
  })
}
