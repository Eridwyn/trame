/**
 * Le flou dans la note : tout ce qui est flouté est caché, sauf ce qu'on vient de demander à voir, quelques secondes.
 * Rien n'est écrit dans la note pour ça : ce sont des décorations.
 */
import { Extension } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { ctx } from '../editor/context'
import { copyText } from '../editor/code'
import { h } from '../ui/dom'
import { copiedText, onCopy, onDrag, transformCopied, transformPastedHTML } from './copy'
import { allow, isOpen } from './gate'
import { spotsOf, spotText, type Spot } from './spots'

/** temps d'affichage ; plus long quand on est en train d'écrire la donnée */
export const SHOW_MS = 8000
const TYPE_MS = 20_000

interface View { spots: Spot[]; shown: Spot | null; /** change à chaque affichage ou frappe : le temps repart */ turn: number; typed: boolean; deco: DecorationSet }
const key = new PluginKey<View>('trame-flou')
type Meta = { show: Spot | null }

const same = (a: Spot | null, b: Spot | null) => !!a && !!b && a.from === b.from && a.to === b.to && a.cell === b.cell
function paint(state: EditorState, spots: Spot[], shown: Spot | null) {
  return DecorationSet.create(state.doc, spots.map((s) => {
    const on = same(s, shown)
    if (s.cell) return Decoration.node(s.from, s.to, { class: on ? 'secret-cell-on' : 'secret-cell' })
    return Decoration.inline(s.from, s.to, on ? { class: 'secret-on' } : { class: 'secret-off', 'aria-hidden': 'true' })
  }))
}
/** écrit à l'instant dans cette donnée (et rien qu'elle) : on doit voir ce qu'on tape */
const writtenIn = (tr: Transaction, s: Spot) => tr.steps.length > 0 && tr.steps.every((st, i) => {
  const later = tr.mapping.slice(i + 1)
  let ok = true
  st.getMap().forEach((_a, _b, a, b) => { if (later.map(a, 1) < s.from || later.map(b, -1) > s.to) ok = false })
  return ok
}) && tr.mapping.maps.some((m) => { let any = false; m.forEach(() => { any = true }); return any })

function apply(tr: Transaction, prev: View, _old: EditorState, state: EditorState): View {
  const meta = tr.getMeta(key) as Meta | undefined
  if (!tr.docChanged && !meta && !(tr.selectionSet && prev.shown)) return prev
  const spots = tr.docChanged ? spotsOf(state.doc) : prev.spots, sel = state.selection
  let shown = prev.shown, turn = prev.turn, typed = prev.typed
  if (meta) { shown = spots.find((s) => same(s, meta.show)) ?? null; turn++; typed = false }
  else {
    if (tr.docChanged) {
      const plain = !tr.getMeta('trame-load') && !tr.getMeta('history$')
      const a = shown && tr.mapping.map(shown.from, -1), b = shown && tr.mapping.map(shown.to, 1)
      shown = (shown && spots.find((s) => s.cell === shown!.cell && s.from < b! && s.to > a!)) || null
      if (!shown && plain) {
        const here = spots.find((s) => sel.from >= s.from && sel.to <= s.to)
        if (here && !prev.spots.some((s) => tr.mapping.map(s.from, 1) < here.to && tr.mapping.map(s.to, -1) > here.from) && writtenIn(tr, here)) shown = here
      }
      if (shown && plain && sel.from >= shown.from && sel.to <= shown.to) { turn++; typed = true }
    }
    // le curseur est parti ailleurs : on recache
    if (shown && tr.selectionSet && (sel.from < shown.from || sel.to > shown.to)) shown = null
  }
  return { spots, shown, turn, typed, deco: paint(state, spots, shown) }
}

/** un passage caché se prend d'un bloc : le curseur ne se promène pas dans ce qu'on ne voit pas */
function wholeOnly(state: EditorState): Transaction | null {
  const { spots, shown } = key.getState(state)!, s = state.selection
  if (!(s instanceof TextSelection)) return null
  let { from, to } = s
  for (const x of spots) {
    if (x.cell || same(x, shown)) continue
    if (s.empty) { if (x.from < s.from && s.from < x.to) { from = x.from; to = x.to } } else { if (x.from < from && from < x.to) from = x.from; if (x.from < to && to < x.to) to = x.to }
  }
  if (from === s.from && to === s.to) return null
  return state.tr.setSelection(s.anchor <= s.head ? TextSelection.create(state.doc, from, to) : TextSelection.create(state.doc, to, from))
}

export const hideSecret = (view: EditorView) => { if (!view.isDestroyed && key.getState(view.state)?.shown) view.dispatch(view.state.tr.setMeta(key, { show: null }).setMeta('addToHistory', false)) }
const still = (view: EditorView, s: Spot) => (view.isDestroyed ? null : key.getState(view.state)?.spots.find((x) => same(x, s)) ?? null)

function showNow(view: EditorView, s: Spot) {
  const { state } = view, tr = state.tr.setMeta(key, { show: s }).setMeta('addToHistory', false), sel = state.selection
  // le clic laisse le curseur devant, ou tout le passage choisi (la première lettre tapée l'effacerait) : à la fin
  if (!s.cell && sel.from >= s.from && sel.to <= s.to && !(sel instanceof NodeSelection)) tr.setSelection(TextSelection.create(tr.doc, s.to))
  view.dispatch(tr)
}
export async function reveal(view: EditorView, s: Spot) {
  if (!(await allow())) return
  const now = still(view, s)
  if (now) showNow(view, now)
}
export async function copySecret(view: EditorView, s: Spot) {
  if (!(await allow())) return
  const now = still(view, s)
  if (!now) return
  ctx.toast((await copyText(spotText(view.state.doc, now))) ? 'Copié, sans l’afficher.' : 'Copie impossible : affiche la donnée, puis Ctrl+C.')
}

const at = (view: EditorView, target: EventTarget | null): Spot | null => {
  const el = target instanceof Element ? target.closest<HTMLElement>('.secret-cell,.secret-cell-on,.secret') : null
  if (!el || !view.dom.contains(el)) return null
  const cell = el.closest<HTMLElement>('.secret-cell,.secret-cell-on') ?? null, p = view.posAtDOM(cell ?? el, 0)
  return key.getState(view.state)!.spots.find((s) => (cell ? s.cell && p > s.from && p < s.to : !s.cell && p >= s.from && p < s.to)) ?? null
}
/** case cachée où se trouve le curseur */
const hiddenHere = (state: EditorState): Spot | null => {
  const { spots, shown } = key.getState(state)!, s = state.selection
  return s instanceof CellSelection ? null : spots.find((x) => x.cell && !same(x, shown) && s.from > x.from && s.to < x.to) ?? null
}
/** avant d'écrire dans une case cachée, on la montre ; vrai : le geste attend la vérification */
function beforeWrite(view: EditorView): boolean {
  const s = hiddenHere(view.state)
  if (!s) return false
  if (isOpen()) { showNow(view, s); return false }
  void reveal(view, s)
  return true
}
/** effacer juste à côté d'un passage caché : il est d'abord choisi, pour voir ce qui va partir */
function beforeErase(view: EditorView, back: boolean): boolean {
  if (!view.editable) return false
  const cell = hiddenHere(view.state)
  if (cell) { void reveal(view, cell); return true }
  const { spots, shown } = key.getState(view.state)!, s = view.state.selection
  if (!s.empty) return false
  const x = spots.find((p) => !p.cell && !same(p, shown) && (back ? p.to === s.from : p.from === s.from))
  if (!x) return false
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, x.from, x.to)))
  return true
}

/** flèches : un passage caché se choisit d'un coup, puis se quitte (le navigateur, lui, y resterait coincé) */
function stepOver(view: EditorView, dir: 1 | -1, extend: boolean): boolean {
  const { spots, shown } = key.getState(view.state)!, { doc, selection: s, tr } = view.state
  if (!(s instanceof TextSelection)) return false
  const hidden = spots.filter((x) => !x.cell && !same(x, shown)), go = (a: number, b = a) => { view.dispatch(tr.setSelection(TextSelection.create(doc, a, b)).scrollIntoView()); return true }
  if (!extend && hidden.some((x) => x.from === s.from && x.to === s.to)) return go(dir > 0 ? s.to : s.from)
  const x = hidden.find((q) => (dir > 0 ? q.from : q.to) === s.head)
  if (!x || (!extend && !s.empty)) return false
  return extend ? go(s.anchor, dir > 0 ? x.to : x.from) : go(x.from, x.to)
}

/** petite bulle au-dessus de la donnée : voir, copier sans afficher, ne plus flouter */
function bubble(view: EditorView, clear: ((s: Spot) => void) | null) {
  const btn = (text: string, run: (s: Spot) => void) => {
    const b = h('button', { type: 'button', textContent: text })
    b.addEventListener('mousedown', (e) => e.preventDefault())
    b.addEventListener('click', () => { const s = on; close(); if (s) run(s) })
    return b
  }
  const see = btn('Voir', (s) => { if (same(s, key.getState(view.state)!.shown)) hideSecret(view); else void reveal(view, s) })
  const copy = btn('Copier', (s) => void copySecret(view, s)), un = btn('Ne plus flouter', (s) => clear?.(s))
  copy.title = 'Copier sans afficher'
  const box = h('div', { class: 'secret-pop', role: 'toolbar', hidden: true }, see, copy, un)
  box.setAttribute('aria-label', 'Donnée floutée')
  let on: Spot | null = null, wait: ReturnType<typeof setTimeout> | undefined
  const close = () => { clearTimeout(wait); on = null; box.hidden = true }
  const open = (s: Spot, el: HTMLElement) => {
    clearTimeout(wait)
    on = s
    see.textContent = same(s, key.getState(view.state)!.shown) ? 'Cacher' : 'Voir'
    un.hidden = !clear || !view.editable
    un.textContent = s.cell ? 'Ne plus flouter la colonne' : 'Ne plus flouter'
    if (!box.isConnected) document.body.append(box)
    box.hidden = false
    const r = el.getClientRects()[0] ?? el.getBoundingClientRect(), top = r.top - box.offsetHeight - 4
    box.style.left = `${Math.max(6, Math.min(r.left, innerWidth - box.offsetWidth - 6))}px`
    box.style.top = `${top < 60 ? r.bottom + 4 : top}px`
  }
  const later = (f: () => void, ms: number) => { clearTimeout(wait); wait = setTimeout(f, ms) }
  box.addEventListener('mouseenter', () => clearTimeout(wait))
  box.addEventListener('mouseleave', () => later(close, 250))
  return { box, open, close, later, isOn: (s: Spot) => same(s, on) }
}

export interface SecretOptions { /** remettre au clair (note ouverte seulement, pas l'aperçu des versions) */ clear: ((view: EditorView, s: Spot) => void) | null }
export const SecretView = Extension.create<SecretOptions>({
  name: 'secretView',
  // avant les tableaux : une copie est masquée d'abord, un clic sur une case cachée la montre
  priority: 1100,
  addOptions: () => ({ clear: null }),
  addProseMirrorPlugins() {
    const { clear } = this.options
    let pop: ReturnType<typeof bubble> | null = null
    return [new Plugin<View>({
      key,
      state: {
        init: (_, state) => { const spots = spotsOf(state.doc); return { spots, shown: null, turn: 0, typed: false, deco: paint(state, spots, null) } },
        apply,
      },
      appendTransaction: (trs, _old, state) => (trs.some((t) => t.selectionSet || t.docChanged) ? wholeOnly(state) : null),
      props: {
        decorations: (state) => key.getState(state)!.deco,
        transformCopied,
        clipboardTextSerializer: copiedText,
        transformPastedHTML,
        handlePaste: (view) => beforeWrite(view),
        handleTextInput(view, from, to, text) {
          if (beforeWrite(view)) return true
          const { shown } = key.getState(view.state)!
          if (!shown || shown.cell || from !== to || to !== shown.to) return false
          // à la suite d'un passage qu'on regarde : on complète la donnée
          const marks = view.state.doc.resolve(to).nodeBefore?.marks ?? []
          view.dispatch(view.state.tr.replaceWith(from, to, view.state.schema.text(text, marks)).scrollIntoView())
          return true
        },
        handleKeyDown(view, e) {
          const { shown, spots } = key.getState(view.state)!, s = view.state.selection
          if (e.key === 'Escape' && shown) { hideSecret(view); return true }
          if ((e.key === 'Backspace' || e.key === 'Delete') && !e.isComposing) return beforeErase(view, e.key === 'Backspace')
          if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey && stepOver(view, e.key === 'ArrowRight' ? 1 : -1, e.shiftKey)) return true
          const here = e.key === 'F2' ? hiddenHere(view.state) : null
          const whole = here ?? (e.key === 'Enter' || e.key === ' ' || e.key === 'F2' ? spots.find((x) => !x.cell && !same(x, shown) && x.from === s.from && x.to === s.to) : null)
          if (!whole || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false
          e.preventDefault()
          void reveal(view, whole)
          return true
        },
        handleDOMEvents: {
          beforeinput: (view, e) => {
            if (!/^delete/.test(e.inputType) || !e.cancelable || view.composing || !beforeErase(view, !/Forward/.test(e.inputType))) return false
            e.preventDefault()
            return true
          },
          copy: (view, e) => onCopy(view, e, false, (s) => void copySecret(view, s)),
          cut: (view, e) => view.editable && onCopy(view, e, true, () => {}),
          dragstart: (view, e) => onDrag(view, e),
          click(view, e) {
            const s = at(view, e.target), { shown } = key.getState(view.state)!
            if (!s || e.button || e.shiftKey || e.ctrlKey || e.metaKey || same(s, shown)) return false
            const sel = view.state.selection
            if (sel instanceof CellSelection || (!sel.empty && !(sel.from === s.from && sel.to === s.to) && !(sel.from >= s.from && sel.to <= s.to))) return false
            const touch = (e as PointerEvent).pointerType ? (e as PointerEvent).pointerType === 'touch' : matchMedia('(pointer:coarse)').matches
            // au doigt, pas de survol : on propose d'abord, pour pouvoir copier sans montrer
            if (touch) pop?.open(s, (e.target as Element).closest<HTMLElement>('.secret-cell,.secret')!)
            else { pop?.close(); void reveal(view, s) }
            return true
          },
          mouseover(view, e) {
            if (!matchMedia('(hover:hover)').matches || e.buttons) return false
            const s = at(view, e.target), el = s && (e.target as Element).closest<HTMLElement>('.secret-cell,.secret-cell-on,.secret')
            if (s && el) { if (!pop?.isOn(s)) pop?.later(() => { if (el.isConnected && still(view, s)) pop?.open(s, el) }, 350) } else pop?.later(() => pop?.close(), 250)
            return false
          },
          mouseleave: () => { pop?.later(() => pop?.close(), 250); return false },
        },
      },
      view(view) {
        const p = pop = bubble(view, clear && ((s) => clear(view, s)))
        let timer: ReturnType<typeof setTimeout> | undefined, turn = 0
        const hide = () => hideSecret(view), gone = () => { if (document.hidden) hide() }
        addEventListener('blur', hide); addEventListener('beforeprint', hide); document.addEventListener('visibilitychange', gone); addEventListener('scroll', p.close, true)
        return {
          update(v, old) {
            if (old.doc !== v.state.doc) p.close()
            const st = key.getState(v.state)!
            if (!st.shown) { clearTimeout(timer); return }
            if (st.turn === turn && key.getState(old)?.shown) return
            turn = st.turn
            clearTimeout(timer)
            timer = setTimeout(hide, st.typed ? TYPE_MS : SHOW_MS)
          },
          destroy() {
            clearTimeout(timer); p.close(); p.box.remove()
            removeEventListener('blur', hide); removeEventListener('beforeprint', hide); document.removeEventListener('visibilitychange', gone); removeEventListener('scroll', p.close, true)
          },
        }
      },
    })]
  },
})
/** la donnée sous le curseur, ou choisie */
export function spotHere(state: EditorState): Spot | null {
  const R = state.selection.ranges, from = Math.min(...R.map((r) => r.$from.pos)), to = Math.max(...R.map((r) => r.$to.pos))
  return key.getState(state)?.spots.find((x) => from >= x.from && to <= x.to) ?? null
}
