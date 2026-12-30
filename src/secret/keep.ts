/**
 * Une case floutée par sa colonne le reste quand la colonne ne la couvre plus : titres supprimés ou redevenus des cases
 * ordinaires, cases séparées après une fusion… Son texte prend alors le flou lui-même. Seul « Ne plus flouter » l'enlève.
 */
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { blurredIn } from './spots'
import { MARK } from './words'

/** posé sur la transaction qui remet une colonne au clair exprès */
export const CLEARED = 'trame-flou-retire'

/** `next` : ce qui est déjà ajouté à la suite (réglages qui suivent leur colonne) */
export function keepBlurred(trs: readonly Transaction[], known: { pos: number; table: PMNode }[], state: EditorState, next: Transaction | null): Transaction | null {
  if (!trs.some((t) => t.docChanged) || trs.some((t) => t.getMeta('trame-load') || t.getMeta('history$') || t.getMeta(CLEARED))) return next
  const mark = state.schema.marks[MARK].create()
  let out = next
  for (const { pos, table } of known) {
    const was = blurredIn(table)
    if (!was.size) continue
    table.descendants((cell, at) => {
      if (!was.has(cell)) return !/^table(Cell|Header)$/.test(cell.type.name)
      // juste dedans : une case dont seuls les réglages changent (séparée, titre ordinaire) est la même case
      let to = pos + 2 + at
      for (const t of trs) { const r = t.mapping.mapResult(to, 1); if (r.deletedAfter) return false; to = r.pos }
      to--
      const doc = out?.doc ?? state.doc, now = doc.nodeAt(to)
      if (!now || !/^table(Cell|Header)$/.test(now.type.name) || !now.textContent) return false
      const parent = doc.resolve(to)
      if (parent.depth && blurredIn(parent.node(-1)).has(now)) return false
      let bare = false
      now.descendants((n) => { if (n.isInline && !n.marks.some((m) => m.type.name === MARK)) bare = true; return !bare })
      if (bare) out = (out ?? state.tr).addMark(to + 1, to + now.nodeSize - 1, mark)
      return false
    })
  }
  return out
}
