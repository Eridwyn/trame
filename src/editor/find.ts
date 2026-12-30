/**
 * Chercher / remplacer dans la note ouverte, et surlignage des mots d'une recherche.
 * Les correspondances sont des décorations (rien n'est ajouté au contenu de la note).
 */
import { flash, shownPlace } from './table/shown'
import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { spotsOf } from '../secret/spots'
import { MARK } from '../secret/words'
import { F, rawSpans, type Marks } from '../ui/search'

/** Ce que l'on cherche : un texte (accents et majuscules ignorés, sauf « exact »), ou les mots d'une recherche. */
export type FindQuery = { kind: 'text'; text: string; exact?: boolean; word?: boolean } | { kind: 'marks'; marks: Marks } | null
export interface Match { from: number; to: number }
interface FindState { query: FindQuery; matches: Match[]; current: number; deco: DecorationSet }

export const findKey = new PluginKey<FindState>('trame-find')

/** Texte de chaque paragraphe (bloc de texte) avec la position de chaque caractère dans le document. */
function blocks(doc: PMNode): { s: string; map: number[] }[] {
  const out: { s: string; map: number[] }[] = [], cells = spotsOf(doc).filter((x) => x.cell)
  doc.descendants((node, pos) => {
    // ce qui est flouté ne se trouve pas (et ne se remplace pas) : il faudrait le montrer
    if (cells.some((x) => x.from === pos)) return false
    if (!node.isTextblock) return true
    let s = ''
    const map: number[] = []
    node.forEach((child, off) => {
      const p = pos + 1 + off
      if (child.isText && !child.marks.some((m) => m.type.name === MARK)) { const t = child.text || ''; for (let i = 0; i < t.length; i++) { s += t[i]; map.push(p + i) } }
      else for (let i = 0; i < child.nodeSize; i++) { s += '￼'; map.push(p + i) }
    })
    out.push({ s, map })
    return false
  })
  return out
}

const isW = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c)

export function findMatches(doc: PMNode, q: FindQuery): Match[] {
  if (!q) return []
  const res: Match[] = []
  for (const { s, map } of blocks(doc)) {
    let sp: [number, number][] = []
    if (q.kind === 'marks') sp = rawSpans(s, q.marks)
    else if (q.text) {
      // pliage caractère par caractère : les positions restent alignées sur le texte d'origine
      let hay = ''
      const needle = q.exact ? q.text : F(q.text)
      const idx: number[] = []
      if (q.exact) { hay = s; for (let i = 0; i < s.length; i++) idx.push(i) }
      else for (let i = 0; i < s.length; i++) { const f = F(s[i]); for (let k = 0; k < f.length; k++) { hay += f[k]; idx.push(i) } }
      if (!needle) continue
      let i = hay.indexOf(needle)
      while (i > -1) {
        const a = idx[i], b = idx[i + needle.length - 1] + 1
        if (!q.word || (!isW(s[a - 1]) && !isW(s[b]))) sp.push([a, b])
        i = hay.indexOf(needle, i + needle.length)
      }
    }
    for (const [a, b] of sp) if (b > a) res.push({ from: map[a], to: map[b - 1] + 1 })
  }
  return res
}

function build(doc: PMNode, query: FindQuery, current: number): FindState {
  const matches = findMatches(doc, query)
  const cur = matches.length ? Math.min(Math.max(current, 0), matches.length - 1) : -1
  const deco = DecorationSet.create(doc, matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === cur ? 'find-hit cur' : 'find-hit' })))
  return { query, matches, current: cur, deco }
}

type Meta = { query?: FindQuery; current?: number }

export const FindHighlight = Extension.create({
  name: 'findHighlight',
  addProseMirrorPlugins() {
    return [new Plugin<FindState>({
      key: findKey,
      state: {
        init: () => ({ query: null, matches: [], current: -1, deco: DecorationSet.empty }),
        apply(tr: Transaction, prev: FindState, _old: EditorState, state: EditorState): FindState {
          const meta = tr.getMeta(findKey) as Meta | undefined
          if (meta) return build(state.doc, meta.query !== undefined ? meta.query : prev.query, meta.current ?? (meta.query !== undefined ? 0 : prev.current))
          if (tr.docChanged && prev.query) return build(state.doc, prev.query, prev.current)
          return prev
        },
      },
      props: { decorations: (state) => findKey.getState(state)?.deco },
    })]
  },
})

export const findState = (editor: Editor) => findKey.getState(editor.state)

export function setFind(editor: Editor, query: FindQuery, current?: number) {
  editor.view.dispatch(editor.state.tr.setMeta(findKey, { query, current }).setMeta('addToHistory', false))
}

/** Première correspondance après la sélection (pour démarrer au bon endroit). */
export function nearest(editor: Editor): number {
  const st = findState(editor)
  if (!st?.matches.length) return -1
  const at = editor.state.selection.from
  const i = st.matches.findIndex((m) => m.from >= at)
  return i < 0 ? 0 : i
}

export function goTo(editor: Editor, i: number) {
  const st = findState(editor)
  if (!st?.matches.length) return
  const n = st.matches.length
  editor.view.dispatch(editor.state.tr.setMeta(findKey, { current: ((i % n) + n) % n }).setMeta('addToHistory', false))
  revealCurrent(editor)
}

export function revealCurrent(editor: Editor) {
  requestAnimationFrame(() => { if (editor.isDestroyed) return; const el = shownPlace(editor.view.dom.querySelector('.find-hit.cur')); el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); flash(el) })
}

/** Remplace la correspondance en cours puis passe à la suivante. */
export function replaceCurrent(editor: Editor, text: string): boolean {
  const st = findState(editor)
  if (!st || st.current < 0) return false
  const m = st.matches[st.current]
  const tr = editor.state.tr
  if (text) tr.insertText(text, m.from, m.to); else tr.delete(m.from, m.to)
  editor.view.dispatch(tr)
  // reprendre APRÈS le texte remplacé (sinon « a » → « ab » retomberait sur le même endroit)
  const after = findState(editor)?.matches ?? []
  const next = after.findIndex((x) => x.from >= m.from + text.length)
  if (after.length) goTo(editor, next < 0 ? 0 : next)
  return true
}

/** Remplace tout (un seul Ctrl+Z annule). Renvoie le nombre de remplacements. */
export function replaceAll(editor: Editor, text: string): number {
  const st = findState(editor)
  if (!st?.matches.length) return 0
  const tr = editor.state.tr
  for (const m of [...st.matches].reverse()) { if (text) tr.insertText(text, m.from, m.to); else tr.delete(m.from, m.to) }
  editor.view.dispatch(tr)
  return st.matches.length
}
