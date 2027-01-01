/**
 * Le fil : écrire la nouvelle valeur aux endroits cochés, et tout défaire d'un coup. Chaque endroit est relu juste
 * avant : si son texte n'est plus celui qu'on a montré, on n'y touche pas, et on le dit.
 */
import type { JSONContent } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { blockText, isTextBlock } from './find'
import type { InkEdit, Rewritten } from '../drawing/net/rewrite'

export interface Edit { note: string; path: number[]; at: number; size: number; /** texte du bloc avant */ block: string; text: string; /** dans un schéma : où la valeur est rangée dans ses données */ ink?: string[]; /** pour défaire : le schéma entier d'avant, tant qu'il est encore celui qu'on a écrit */ back?: { now: string; src: string } }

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
  for (const e of edits) { const k = e.path.join('.') + '|' + (e.ink?.join() ?? ''); const L = g.get(k); if (L) L.push(e); else g.set(k, [e]) }
  return [...g.values()].map((L) => L.sort((a, b) => b.at - a.at))
}
const after = (L: Edit[]) => L.reduce((t, e) => t.slice(0, e.at) + e.text + t.slice(e.at + e.size), L[0].block)
/** de quoi revenir en arrière */
function inverse(L: Edit[]): Edit[] {
  const block = after(L)
  let shift = 0
  return [...L].reverse().map((e) => { const x: Edit = { note: e.note, path: e.path, at: e.at + shift, size: e.text.length, block, text: e.block.slice(e.at, e.at + e.size), ...(e.ink ? { ink: e.ink } : {}) }; shift += e.text.length - e.size; return x })
}
export interface Changed<T> { doc: T; undo: Edit[]; missed: number }

/** un schéma redessiné d'avance, à poser si celui de la note n'a pas bougé entre-temps */
export interface Redrawn { path: number[]; was: string; now: string; done: Edit[] }
/** Redessine les schémas à changer. C'est long (l'outil de dessin s'en charge) : on l'écrit ensuite, d'un coup, avec le reste. */
export async function redraw(srcAt: (path: number[]) => unknown, edits: Edit[], tool: (src: string, E: InkEdit[]) => Promise<Rewritten | null>): Promise<Redrawn[]> {
  const by = new Map<string, Edit[]>(), out: Redrawn[] = []
  for (const e of edits) if (e.ink) { const k = e.path.join('.'); by.set(k, [...(by.get(k) ?? []), e]) }
  for (const L of by.values()) {
    const was = srcAt(L[0].path), path = L[0].path
    if (typeof was !== 'string') continue
    if (L[0].back?.now === was) { out.push({ path, was, now: L[0].back.src, done: L }); continue }
    try {
      const r = await tool(was, L.map((e) => ({ keys: e.ink!, block: e.block, at: e.at, size: e.size, text: e.text })))
      if (r) out.push({ path, was, now: r.src, done: r.done.map((i) => L[i]) })
    } catch (e) { console.warn('Trame : schéma pas redessiné', e) }
  }
  return out
}
const undoInk = (r: Redrawn): Edit[] => byBlock(r.done).flatMap(inverse).map((e) => ({ ...e, back: { now: r.now, src: r.was } }))
/** les schémas dont le dessin est prêt et n'a pas bougé ; le reste est compté comme laissé */
function putInks(edits: Edit[], drawn: Redrawn[], srcAt: (path: number[]) => unknown, put: (r: Redrawn) => void, undo: Edit[]): number {
  let missed = edits.filter((e) => e.ink).length
  for (const r of drawn) if (srcAt(r.path) === r.was) { put(r); undo.push(...undoInk(r)); missed -= r.done.length }
  return missed
}
export const srcIn = (doc: JSONContent) => (path: number[]) => { const n = nodeAt(doc, path); return n?.type === 'drawing' ? n.attrs?.src : null }
export const srcOpen = (editor: Editor) => (path: number[]) => { const at = nodePos(editor.state.doc, path), n = at === null ? null : editor.state.doc.nodeAt(at); return n?.type.name === 'drawing' ? n.attrs.src : null }

/** dans une note fermée */
export function changeDoc(doc: JSONContent, edits: Edit[], drawn: Redrawn[] = []): Changed<JSONContent> {
  const undo: Edit[] = []
  let missed = putInks(edits, drawn, srcIn(doc), (r) => { doc = edited(doc, r.path, 0, (n) => ({ ...n, attrs: { ...n.attrs, src: r.now } })) }, undo)
  for (const L of byBlock(edits.filter((e) => !e.ink))) {
    const n = nodeAt(doc, L[0].path)
    if (!n || !isTextBlock(n) || blockText(n) !== L[0].block) { missed += L.length; continue }
    doc = edited(doc, L[0].path, 0, (b) => { let content = b.content ?? []; for (const e of L) content = splice(content, e.at, e.size, e.text); return { ...b, content } })
    undo.push(...inverse(L))
  }
  return { doc, undo, missed }
}
/** position, dans l'éditeur, d'un nœud */
export function nodePos(doc: PMNode, path: number[]): number | null {
  let n = doc, pos = 0
  for (const [d, i] of path.entries()) {
    if (i >= n.childCount) return null
    if (d) pos++
    for (let k = 0; k < i; k++) pos += n.child(k).nodeSize
    n = n.child(i)
  }
  return pos
}
/** position, dans l'éditeur, du début du texte d'un bloc */
export function posOf(doc: PMNode, path: number[]): number | null {
  const at = nodePos(doc, path)
  return at !== null && doc.nodeAt(at)?.isTextblock ? at + 1 : null
}
/** rangs, à chaque niveau, du nœud placé à cette position */
export function pathOf(doc: PMNode, pos: number): number[] {
  const $p = doc.resolve(pos)
  return Array.from({ length: $p.depth + 1 }, (_, d) => $p.index(d))
}
/** dans la note ouverte : par l'éditeur, pour que le curseur et Ctrl+Z s'y retrouvent */
export function changeOpen(editor: Editor, edits: Edit[], drawn: Redrawn[] = []): Omit<Changed<never>, 'doc'> {
  const { state } = editor, tr = closeHistory(state.tr), undo: Edit[] = []
  let missed = putInks(edits, drawn, srcOpen(editor), (r) => { tr.setNodeAttribute(nodePos(state.doc, r.path)!, 'src', r.now) }, undo)
  for (const L of byBlock(edits.filter((e) => !e.ink))) {
    const pos = posOf(state.doc, L[0].path), n = pos === null ? null : state.doc.resolve(pos).parent
    if (pos === null || !n || blockText(n.toJSON() as JSONContent) !== L[0].block) { missed += L.length; continue }
    for (const e of L) tr.insertText(e.text, tr.mapping.map(pos) + e.at, tr.mapping.map(pos) + e.at + e.size)
    undo.push(...inverse(L))
  }
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('trame-fil', true))
  return { undo, missed }
}
