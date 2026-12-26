/**
 * Note rechargée par la synchro : retrouver l'endroit où on écrivait. Les blocs restés identiques sont appariés d'abord
 * (l'autre appareil a pu changer plusieurs endroits), et seul le bloc du curseur est comparé lettre à lettre.
 */
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { NodeSelection, Selection, TextSelection, type EditorState } from '@tiptap/pm/state'

/** Au-delà, les blocs du milieu ne sont plus appariés un à un (deux versions de plus de 2 000 blocs tous différents). */
const MAX_PAIRS = 4_000_000

/** Pour chaque enfant de `a`, le numéro de son jumeau dans `b`, ou -1. L'ordre est gardé. */
function twins(a: PMNode, b: PMNode): number[] {
  const out = new Array<number>(a.childCount).fill(-1)
  let head = 0, endA = a.childCount, endB = b.childCount
  while (head < endA && head < endB && a.child(head).eq(b.child(head))) { out[head] = head; head++ }
  while (endA > head && endB > head && a.child(endA - 1).eq(b.child(endB - 1))) out[--endA] = --endB
  const n = endA - head, m = endB - head
  if (!n || !m || n * m > MAX_PAIRS) return out
  // plus longue suite commune
  const w = m + 1, len = new Uint32Array((n + 1) * w), same = new Uint8Array(n * m)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const eq = a.child(head + i).eq(b.child(head + j))
      if (eq) same[i * m + j] = 1
      len[i * w + j] = eq ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1])
    }
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    if (same[i * m + j]) out[head + i++] = head + j++
    else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++
    else j++
  }
  return out
}

/** Part commune (début et fin) de deux blocs de même type, de 0 à 1. */
function likeness(a: PMNode, b: PMNode): number {
  const size = Math.max(a.content.size, b.content.size), start = a.content.findDiffStart(b.content)
  if (start == null) return 1
  const end = a.content.findDiffEnd(b.content)!
  return Math.min(start + a.content.size - end.a, size) / size
}

/** Où se trouve, dans `b`, la place `at` du contenu de `a` ? */
function mapInside(a: PMNode, b: PMNode, at: number): number {
  if (a.inlineContent || !a.childCount) {
    const start = a.content.findDiffStart(b.content), end = a.content.findDiffEnd(b.content)
    if (start == null || !end || at <= start) return Math.min(at, b.content.size)
    return at >= end.a ? at + end.b - end.a : start
  }
  const starts = (n: PMNode) => { const l = [0]; n.forEach((c) => l.push(l[l.length - 1] + c.nodeSize)); return l }
  const from = starts(a), to = starts(b), i = from.findIndex((s, k) => k < a.childCount && at < from[k + 1])
  if (i < 0) return b.content.size
  const pair = twins(a, b), inner = at - from[i]
  if (pair[i] >= 0) return to[pair[i]] + inner
  // le bloc du curseur a changé : c'est le plus ressemblant, entre les voisins restés identiques
  let before = i - 1, after = i + 1
  while (before >= 0 && pair[before] < 0) before--
  while (after < a.childCount && pair[after] < 0) after++
  const low = before < 0 ? 0 : pair[before] + 1, high = after < a.childCount ? pair[after] : b.childCount
  let best = -1, score = -1, count = 0
  for (let j = low; j < high; j++) {
    if (b.child(j).type !== a.child(i).type) continue
    count++
    // à ressemblance égale, celui du même rang
    const s = likeness(a.child(i), b.child(j)) - Math.abs(j - low - (i - before - 1)) * 1e-4
    if (s > score) { best = j; score = s }
  }
  if (best < 0 || (count > 1 && score < 0.3 && !a.child(i).isLeaf)) return to[low]
  return inner ? to[best] + 1 + mapInside(a.child(i), b.child(best), inner - 1) : to[best]
}

/** Le curseur reste où on écrivait. Jamais sur un bloc qu'on n'a pas choisi : hors de l'écran, la touche d'effacement suivante le supprimerait. */
export function sameSpot({ doc: old, selection }: EditorState, doc: PMNode): Selection {
  const pos = mapInside(old, doc, selection.from)
  if (selection instanceof NodeSelection && doc.nodeAt(pos)?.eq(selection.node)) return NodeSelection.create(doc, pos)
  const $pos = doc.resolve(pos)
  if ($pos.parent.isTextblock) return TextSelection.create(doc, pos)
  return Selection.findFrom($pos, 1, true) ?? Selection.findFrom($pos, -1, true) ?? new GapCursor(doc.resolve(doc.content.size))
}

/**
 * Le curseur est dans une légende : il en sort (le même cadre sert à l'image de l'autre note, qui prendrait cette légende).
 * La fonction rendue l'y remet, dans la même note rechargée, avec ce qui était tapé et pas encore écrit dans la note.
 */
export function leaveCaption(editor: Editor): (() => void) | null {
  const cap = document.activeElement, { view } = editor, old = editor.state.doc
  if (!(cap instanceof HTMLElement) || !cap.classList.contains('tr-cap') || !view.dom.contains(cap)) return null
  let at = -1
  old.descendants((n, pos) => { if (at < 0 && 'caption' in n.attrs && view.nodeDOM(pos) === cap.parentElement) at = pos; return at < 0 })
  const text = cap.textContent ?? '', sel = getSelection()
  const offset = (n: Node | null | undefined, o = 0) => (n && n !== cap && cap.contains(n) ? o : o ? text.length : 0)
  const anchor = offset(sel?.anchorNode, sel?.anchorOffset), head = offset(sel?.focusNode, sel?.focusOffset)
  cap.blur()
  return () => {
    const node = at < 0 ? null : old.nodeAt(at), { doc } = editor.state
    if (!node) return
    const pos = mapInside(old, doc, at), now = doc.nodeAt(pos)
    if (now?.type !== node.type) return
    // légende vide : elle n'est affichée que si l'image est sélectionnée
    if (!now.attrs.caption) view.dispatch(editor.state.tr.setSelection(NodeSelection.create(doc, pos)))
    const dom = view.nodeDOM(pos), next = dom instanceof HTMLElement ? dom.querySelector<HTMLElement>(':scope > .tr-cap') : null
    if (!next) return
    next.focus({ preventScroll: true })
    if (text.trim() !== (node.attrs.caption || '')) next.textContent = text
    const t = next.firstChild, max = t?.textContent?.length ?? 0
    if (t) getSelection()?.setBaseAndExtent(t, Math.min(anchor, max), t, Math.min(head, max))
  }
}
