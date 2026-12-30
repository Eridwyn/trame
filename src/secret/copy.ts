/**
 * Copier, couper, glisser avec des données floutées. Une copie mêlée (tout un paragraphe, tout un tableau) part vers
 * Word ou un mail avec des barres à leur place ; recollée dans Trame, elle retrouve les vraies. Choisir la seule
 * donnée, c'est vouloir la copier : elle part telle quelle, après vérification si l'option la demande.
 */
import { DOMSerializer, Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import type { EditorState } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import type { EditorView } from '@tiptap/pm/view'
import { ctx } from '../editor/context'
import { allow, isOpen } from './gate'
import { blurredIn, markAll, spotsOf, type Spot } from './spots'
import { BAR, MARK } from './words'

/** `raw` : la copie en cours emporte les vraies données (couper, glisser, donnée choisie seule) */
export const copying = { raw: false }
export function rawNow() { copying.raw = true; queueMicrotask(() => { copying.raw = false }) }

/** ce que cachent les barres de la dernière copie, gardé en mémoire seulement */
const held = new Map<string, string>()
let copies = 0
const range = (s: EditorState['selection']) => ({ from: Math.min(...s.ranges.map((r) => r.$from.pos)), to: Math.max(...s.ranges.map((r) => r.$to.pos)) })
const picked = (state: EditorState): Spot[] => {
  const s = state.selection
  return s.empty ? [] : spotsOf(state.doc).filter((x) => s.ranges.some((r) => r.$from.pos < x.to && r.$to.pos > x.from))
}
/** la sélection ne contient que cette donnée-là */
export function onlySpot(state: EditorState): Spot | null {
  const L = picked(state), { from, to } = range(state.selection)
  return L.length === 1 && from >= L[0].from && to <= L[0].to ? L[0] : null
}

/** le morceau copié, barres à la place des données (ou données marquées, pour `raw`) */
export function transformCopied(slice: Slice, view: EditorView): Slice {
  const { state } = view, { schema, selection } = state, all = spotsOf(state.doc)
  if (!all.length) return slice
  const cells = new Set<PMNode>(all.filter((x) => x.cell).map((x) => state.doc.nodeAt(x.from)!)), raw = copying.raw
  const { from, to } = range(selection), within = (p: number) => all.some((x) => x.cell && p > x.from && p < x.to)
  const only = all.find((x) => x.cell && from > x.from && to < x.to)
  if (raw) {
    if (only) return new Slice(markAll(slice.content, state.doc), slice.openStart, slice.openEnd)
    // une case sortie de son tableau garde son flou ; un tableau entier garde ses réglages
    const keep = (f: Fragment, table: PMNode | null): Fragment => Fragment.from(f.content.map((n) => (cells.has(n) && !(table && blurredIn(table).has(n)) ? n.copy(markAll(n.content, state.doc)) : n.isTextblock || !n.childCount ? n : n.copy(keep(n.content, n.type.name === 'table' ? n : table)))))
    return new Slice(keep(slice.content, null), slice.openStart, slice.openEnd)
  }
  held.clear()
  const batch = `${++copies}-${Math.random().toString(36).slice(2, 8)}`, ser = DOMSerializer.fromSchema(schema)
  const bar = (f: Fragment) => {
    const box = document.createElement('div'), id = `${batch}-${held.size}`
    box.append(ser.serializeFragment(f))
    held.set(id, box.innerHTML)
    return schema.text(BAR, [schema.marks[MARK].create({ ref: id })])
  }
  const maskCell = (n: PMNode) => n.copy(Fragment.from(schema.nodes.paragraph.create(null, bar(markAll(n.content, state.doc)))))
  const inline = (f: Fragment): Fragment => {
    const out: PMNode[] = []
    let run: PMNode[] = []
    const flush = () => { if (run.length) out.push(bar(Fragment.from(run))); run = [] }
    f.forEach((n) => { if (n.marks.some((m) => m.type.name === MARK)) run.push(n); else { flush(); out.push(n) } })
    flush()
    return Fragment.from(out)
  }
  // `a`, `z` : ce morceau touche le début, la fin de la sélection (une case y est coupée, donc plus la même)
  const walk = (f: Fragment, a: boolean, z: boolean): Fragment => Fragment.from(f.content.map((n, i) => {
    const first = a && i === 0, last = z && i === f.childCount - 1
    if (cells.has(n) || (/^table(Cell|Header)$/.test(n.type.name) && ((first && within(from)) || (last && within(to))))) return n.childCount ? maskCell(n) : n
    if (n.isTextblock) return n.copy(inline(n.content))
    return n.childCount ? n.copy(walk(n.content, first, last)) : n
  }))
  if (only) return new Slice(Fragment.from(schema.nodes.paragraph.create(null, bar(markAll(slice.content, state.doc)))), 1, 1)
  const inner = slice.content.firstChild?.isInline ? inline(slice.content) : walk(slice.content, true, true)
  return Slice.maxOpen(inner).openStart >= slice.openStart ? new Slice(inner, slice.openStart, slice.openEnd) : Slice.maxOpen(inner)
}

/** le texte simple de la copie : pris dans le morceau masqué, l'éditeur relirait sinon la note entière */
export function copiedText(slice: Slice, view: EditorView): string {
  if (copying.raw || view.state.selection instanceof CellSelection || !spotsOf(view.state.doc).length) return ''
  return slice.content.textBetween(0, slice.content.size, '\n\n', (n) => (n.type.name === 'hardBreak' ? '\n' : n.type.name === 'noteLink' ? String(n.attrs.title || 'Note') : ''))
}

/** les barres d'une copie faite ici redeviennent les vraies données, toujours floutées */
export function transformPastedHTML(html: string): string {
  if (!held.size || !html.includes('data-ref=')) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')
  let any = false
  for (const bar of doc.querySelectorAll('span[data-secret][data-ref]')) {
    const real = held.get(bar.getAttribute('data-ref')!)
    if (real === undefined) continue
    const box = doc.createElement('div')
    box.innerHTML = real
    const p = bar.closest('p'), old = box.querySelector(':scope > p,:scope > ul,:scope > ol,:scope > pre,:scope > div,:scope > figure') && p?.textContent === bar.textContent ? p! : bar
    const open = old.getAttribute('data-pm-slice') ?? bar.getAttribute('data-pm-slice')
    if (open && box.firstElementChild) box.firstElementChild.setAttribute('data-pm-slice', open)
    old.replaceWith(...box.childNodes)
    any = true
  }
  return any ? doc.body.innerHTML : html
}

const LOCKED = 'Vérifié. Tu as deux minutes pour recommencer ton geste.'
let told = false
export function onCopy(view: EditorView, e: ClipboardEvent, cut: boolean, copyOne: (s: Spot) => void): boolean {
  if (!picked(view.state).length) return false
  const one = onlySpot(view.state)
  if (cut || one) {
    if (!isOpen()) {
      e.preventDefault()
      if (one && !cut) copyOne(one)
      else void allow().then((ok) => { if (ok) ctx.toast(LOCKED) })
      return true
    }
    rawNow()
    return false
  }
  if (!told) { told = true; ctx.toast('Copié, avec une barre à la place de chaque donnée floutée. Recollé dans Trame, tout revient.', 7000) }
  return false
}
/** glisser déplace la vraie donnée (sinon elle serait perdue), et peut la déposer hors de Trame : même vérification */
export function onDrag(view: EditorView, e: DragEvent): boolean {
  const { state } = view, at = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? 0, $p = state.doc.resolve(at)
  const block = $p.depth ? [$p.before(1), $p.after(1)] : [at, at + (state.doc.nodeAt(at)?.nodeSize ?? 0)]
  if (!picked(state).length && !spotsOf(state.doc).some((x) => x.from < block[1] && x.to > block[0])) return false
  if (isOpen()) { rawNow(); return false }
  e.preventDefault()
  void allow().then((ok) => { if (ok) ctx.toast(LOCKED) })
  return true
}
