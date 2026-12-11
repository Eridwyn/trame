import type { Editor } from '@tiptap/core'
import { CellSelection } from '@tiptap/pm/tables'

/**
 * Alignement horizontal du contenu des cellules : toutes les cellules sélectionnées
 * (glisser pour en sélectionner plusieurs), sinon la cellule où est le curseur.
 * align = null : retour à l'alignement par défaut (gauche).
 */
export function alignCells(editor: Editor, align: 'left' | 'center' | 'right' | 'justify' | null): boolean {
  const { state } = editor
  const sel = state.selection
  const cells: { pos: number; size: number }[] = []
  if (sel instanceof CellSelection) {
    sel.forEachCell((node, pos) => cells.push({ pos, size: node.nodeSize }))
  } else {
    const $p = sel.$from
    for (let d = $p.depth; d > 0; d--) {
      const n = $p.node(d)
      if (n.type.name === 'tableCell' || n.type.name === 'tableHeader') { cells.push({ pos: $p.before(d), size: n.nodeSize }); break }
    }
  }
  if (!cells.length) return false
  const tr = state.tr
  for (const c of cells) {
    state.doc.nodesBetween(c.pos, c.pos + c.size, (node, pos) => {
      if (node.type.name === 'paragraph' || node.type.name === 'heading') {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, textAlign: align === 'left' ? null : align })
        return false
      }
      return true
    })
  }
  editor.view.dispatch(tr)
  editor.commands.focus()
  return true
}

/** Alignement commun des cellules visées (pour allumer le bon bouton), ou undefined si mélangé. */
export function cellsAlign(editor: Editor): string | null | undefined {
  const { state } = editor
  const sel = state.selection
  const found = new Set<string | null>()
  const visit = (from: number, to: number) => state.doc.nodesBetween(from, to, (n) => {
    if (n.type.name === 'paragraph' || n.type.name === 'heading') { found.add(n.attrs.textAlign ?? null); return false }
    return true
  })
  if (sel instanceof CellSelection) sel.forEachCell((n, pos) => visit(pos, pos + n.nodeSize))
  else {
    const $p = sel.$from
    for (let d = $p.depth; d > 0; d--) {
      const n = $p.node(d)
      if (n.type.name === 'tableCell' || n.type.name === 'tableHeader') { visit($p.before(d), $p.before(d) + n.nodeSize); break }
    }
  }
  if (found.size !== 1) return undefined
  const v = [...found][0]
  return v === 'left' ? null : v
}
