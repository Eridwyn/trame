/**
 * Le fil : écrire la nouvelle valeur aux endroits cochés, et tout défaire d'un coup. Chaque endroit est relu juste
 * avant : si son texte n'est plus celui qu'on a montré, on n'y touche pas, et on le dit.
 */
import type { JSONContent } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { blockText, isTextBlock } from './find'

export interface Edit { note: string; path: number[]; at: number; size: number; /** texte du bloc avant */ block: string; text: string }

/** remplace un bout du texte d'un bloc ; la nouvelle valeur prend la mise en forme du début de l'ancienne */
export function splice(content: JSONContent[], at: number, size: number, text: string): JSONContent[] {
  const out: JSONContent[] = []
  let p = 0, put = false
  for (const n of content) {
    const s = n.type === 'text' ? n.text ?? '' : null, len = s === null ? 1 : s.length, a = Math.max(0, at - p), b = Math.min(len, at + size - p)
    if (s === null || b <= 0 || a >= len) out.push(n)
    else {
      const next = s.slice(0, a) + (put ? '' : text) + s.slice(b)
      put = true
      if (next) out.push({ ...n, text: next })
    }
    p += len
  }
  return out
}
const edited = (n: JSONContent, path: number[], depth: number, f: (n: JSONContent) => JSONContent): JSONContent =>
  depth === path.length ? f(n) : { ...n, content: n.content!.map((c, i) => (i === path[depth] ? edited(c, path, depth + 1, f) : c)) }
const nodeAt = (doc: JSONContent, path: number[]) => path.reduce<JSONContent | undefined>((n, i) => n?.content?.[i], doc)

/** plusieurs valeurs d'un même bloc : de la dernière à la première, sinon la première déplacerait les suivantes */
function byBlock(edits: Edit[]): Edit[][] {
  const g = new Map<string, Edit[]>()
  for (const e of edits) { const k = e.path.join('.'); const L = g.get(k); if (L) L.push(e); else g.set(k, [e]) }
  return [...g.values()].map((L) => L.sort((a, b) => b.at - a.at))
}
const after = (L: Edit[]) => L.reduce((t, e) => t.slice(0, e.at) + e.text + t.slice(e.at + e.size), L[0].block)
/** de quoi revenir en arrière */
function inverse(L: Edit[]): Edit[] {
  const block = after(L)
  let shift = 0
  return [...L].reverse().map((e) => { const x: Edit = { note: e.note, path: e.path, at: e.at + shift, size: e.text.length, block, text: e.block.slice(e.at, e.at + e.size) }; shift += e.text.length - e.size; return x })
}
export interface Changed<T> { doc: T; undo: Edit[]; missed: number }

/** dans une note fermée */
export function changeDoc(doc: JSONContent, edits: Edit[]): Changed<JSONContent> {
  const undo: Edit[] = []
  let missed = 0
  for (const L of byBlock(edits)) {
    const n = nodeAt(doc, L[0].path)
    if (!n || !isTextBlock(n) || blockText(n) !== L[0].block) { missed += L.length; continue }
    doc = edited(doc, L[0].path, 0, (b) => { let content = b.content ?? []; for (const e of L) content = splice(content, e.at, e.size, e.text); return { ...b, content } })
    undo.push(...inverse(L))
  }
  return { doc, undo, missed }
}
/** position, dans l'éditeur, du début du texte d'un bloc */
export function posOf(doc: PMNode, path: number[]): number | null {
  let n = doc, pos = 0
  for (const [d, i] of path.entries()) {
    if (i >= n.childCount) return null
    if (d) pos++
    for (let k = 0; k < i; k++) pos += n.child(k).nodeSize
    n = n.child(i)
  }
  return n.isTextblock ? pos + 1 : null
}
/** rangs, à chaque niveau, du nœud placé à cette position */
export function pathOf(doc: PMNode, pos: number): number[] {
  const $p = doc.resolve(pos)
  return Array.from({ length: $p.depth + 1 }, (_, d) => $p.index(d))
}
/** dans la note ouverte : par l'éditeur, pour que le curseur et Ctrl+Z s'y retrouvent */
export function changeOpen(editor: Editor, edits: Edit[]): Omit<Changed<never>, 'doc'> {
  const { state } = editor, tr = closeHistory(state.tr), undo: Edit[] = []
  let missed = 0
  for (const L of byBlock(edits)) {
    const pos = posOf(state.doc, L[0].path), n = pos === null ? null : state.doc.resolve(pos).parent
    if (pos === null || !n || blockText(n.toJSON() as JSONContent) !== L[0].block) { missed += L.length; continue }
    for (const e of L) tr.insertText(e.text, tr.mapping.map(pos) + e.at, tr.mapping.map(pos) + e.at + e.size)
    undo.push(...inverse(L))
  }
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('trame-fil', true))
  return { undo, missed }
}
