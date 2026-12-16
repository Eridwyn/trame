import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'

/** Un titre de la note (H1 à H3) : position dans le document, niveau, texte. */
export interface TocItem { pos: number; level: number; text: string }

/** Les titres H1-H3 du document, dans l'ordre (les titres vides sont ignorés). */
export function headings(doc: PMNode): TocItem[] {
  const out: TocItem[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const level = Number(node.attrs.level) || 1
      const text = node.textContent.replace(/\s+/g, ' ').trim()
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
