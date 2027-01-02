/**
 * Fiches, par état, calendrier… dans une note modifiable : on touche une valeur pour la changer, on tire une carte
 * d'un état ou d'un jour à l'autre. Tout s'écrit dans les cases du tableau, qui reste la seule vérité.
 */
import type { Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { popMenu } from '../../ui/dom'
import { allow, isOpen } from '../../secret/gate'
import { ctx } from '../context'
import { statesOf, titlesOf } from './dress'
import { setOptions, writeCell } from './edit'
import { followPointer } from './drag'
import { fresh, pickMenu, under } from './menus'
import { cellPos, gridFrom, type Spot } from './model'
import { columnKeys, type TableOptions, type View } from './options'
import { chartOf, columnTitle, nameColumn, parentColumn, shapesOf, textOf, type Seen } from './shapes'
import { fold, isTick, writeDate } from './values'
import { plots } from './chart'
import { wireNet } from './net-live'
import { drawView, isNetView, loadNet, netReady } from './view'

export interface Here { spot: Spot; seen: Seen }
/** ce qui est dessiné, retrouvé d'après la page : le tableau a pu bouger ou changer depuis */
export type Find = () => Here | null

// ---------------------------------------------------------------- animation
const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches
const spots = (root: ParentNode): Map<string, DOMRect> => {
  const m = new Map<string, DOMRect>()
  for (const x of root.querySelectorAll<HTMLElement>('[data-at]')) { const q = x.getBoundingClientRect(); if (q.width && !m.has(x.dataset.at!)) m.set(x.dataset.at!, q) }
  return m
}
const tableOf = (box: Element): HTMLTableElement | null => { let e: Element | null = box; while (e && !e.matches('.tableWrapper')) e = e.previousElementSibling; return e?.querySelector('table') ?? null }
const cellRects = (table: HTMLTableElement): Map<string, DOMRect> => {
  const m = new Map<string, DOMRect>(), top = innerHeight + 400
  for (const [r, row] of [...table.rows].entries()) { const y = row.getBoundingClientRect(); if (!y.height || y.bottom < -400 || y.top > top) continue; for (const [c, cell] of [...row.cells].entries()) m.set(`${r}.${c}`, (cell.firstElementChild ?? cell).getBoundingClientRect()) }
  return m
}
/** chaque valeur part de là où elle était et rejoint sa nouvelle place : on voit que ce sont les mêmes données */
function glide(foot: Element, change: () => void) {
  const parent = foot.parentElement, table = tableOf(foot), old = foot.previousElementSibling
  if (!parent || !table || calm()) { change(); return }
  const index = [...parent.children].indexOf(table.closest('.tableWrapper')!), before = old?.classList.contains('tr-view') ? spots(old) : cellRects(table), scroll = old?.querySelector('.tv-board')?.scrollLeft ?? 0
  change()
  const now = parent.children[index]?.nextElementSibling, view = now?.classList.contains('tr-view') ? now : null
  if (scroll && view) view.querySelector('.tv-board')!.scrollLeft = scroll
  const move = (x: Element, a: DOMRect | undefined) => {
    const b = x.getBoundingClientRect()
    if (!a || !b.width || b.top > innerHeight + 200 || b.bottom < -200 || Math.hypot(a.left - b.left, a.top - b.top) < 2) return
    x.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)`, position: 'relative', zIndex: 3 }, { transform: 'none', position: 'relative', zIndex: 3 }], { duration: 380, easing: 'cubic-bezier(.22,.9,.28,1)' })
  }
  if (view) {
    for (const x of view.querySelectorAll<HTMLElement>('[data-at]')) move(x, before.get(x.dataset.at!))
    for (const b of view.querySelectorAll('.tv-bar i')) if (!before.size || !old?.querySelector('.tv-bar')) b.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.22,.9,.28,1)' })
    for (const p of view.querySelectorAll('.tv-area,.tv-dot,.tv-name')) if (!old?.querySelector('.tv-plot')) p.animate([{ opacity: 0 }, {}], { duration: 500 })
  } else {
    const t = parent.children[index]?.querySelector('table')
    if (t) [...t.rows].forEach((row, r) => [...row.cells].forEach((cell, c) => { if (cell.firstElementChild) move(cell.firstElementChild, before.get(`${r}.${c}`)) }))
  }
}

// ---------------------------------------------------------------- écrire
function write(editor: Editor, box: Element, find: Find, row: number, col: number, text: string) {
  const h = find()
  if (!h || !editor.isEditable || textOf(gridFrom(h.spot.table), row, col) === text) return
  if (h.seen.g.cells[row]?.[col]?.plain === false) { ctx.toast(RICH); return }
  const at = cellPos(h.spot, row, col), old = textOf(gridFrom(h.spot.table), row, col)
  glide(box.nextElementSibling ?? box, () => editor.view.dispatch(closeHistory(writeCell(editor.state.tr, at, text))))
  ctx.valueChanged?.(at, old)
}
const RICH = 'Cette case contient autre chose que du texte. Reviens au tableau pour la modifier.'

/** écrire sur place : un champ prend la place de la valeur, Entrée ou un clic ailleurs l'enregistre, Échap abandonne */
function writeHere(editor: Editor, box: Element, find: Find, v: HTMLElement, row: number, col: number) {
  const h = find()
  if (!h || v.querySelector('textarea')) return
  const cell = gridFrom(h.spot.table).cells[row][col]!
  if (!cell.plain) { ctx.toast(RICH); return }
  if (cell.open !== undefined) { ctx.toast('Cette case contient un passage flouté. Reviens au tableau pour la modifier.'); return }
  // case d'une colonne floutée : vérification d'abord, si l'option la demande
  if (h.seen.g.cells[row][col]!.secret && !isOpen()) { void allow().then((ok) => { if (ok && v.isConnected) writeHere(editor, box, find, v, row, col) }); return }
  const was = cell.text, i = document.createElement('textarea'), kids = [...v.childNodes]
  let over = false
  i.value = was; i.rows = 1; i.className = 'tv-in'; i.spellcheck = false
  i.setAttribute('aria-label', columnTitle(h.seen, col) || 'Valeur')
  const size = () => { i.style.height = '0'; i.style.height = `${i.scrollHeight}px`; i.style.width = `${Math.max(3, ...i.value.split('\n').map((l) => l.length)) + 2}ch` }
  const end = (keep: boolean) => { if (over) return; over = true; v.replaceChildren(...kids); if (keep && i.value.trim() !== was.trim()) write(editor, box, find, row, col, i.value.trim()) }
  i.addEventListener('input', size)
  i.addEventListener('blur', () => end(true))
  i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.isComposing) return; if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); end(e.key === 'Enter') } })
  v.replaceChildren(i)
  size(); i.focus(); i.select()
}
function touchValue(editor: Editor, box: Element, find: Find, v: HTMLElement) {
  const h = find(), [row, col] = v.dataset.at!.split('.').map(Number)
  if (!h || !editor.isEditable) return
  const role = h.seen.d.roles[col]
  if (role === 'fait' && h.seen.g.cells[row][col]!.plain) write(editor, box, find, row, col, isTick(textOf(h.seen.g, row, col)) ? '' : 'x')
  else if (role === 'date' || role === 'etat' || (role === 'qui' && col !== nameColumn(h.seen))) pickMenu(editor, h.spot, row, col, v, (text) => write(editor, box, find, row, col, text))
  else writeHere(editor, box, find, v, row, col)
}

// ---------------------------------------------------------------- déplacer une carte
interface Drop { to?: string; ok(target: Element, h: Here): (() => void) | null; /** où l'on est, quand la page ne le dit pas seule (dessin) */ find?(x: number, y: number): Element | null; /** agrandissement du dessin */ scale?: number }
/** à la souris on tire ; au doigt on reste appuyé, sinon la page défile comme d'habitude */
function carry(e: PointerEvent, card: HTMLElement | SVGElement, box: HTMLElement, find: Find, drop: Drop) {
  if (e.button || (e.target as Element).closest('button,textarea')) return
  const touch = e.pointerType !== 'mouse', x0 = e.clientX, y0 = e.clientY, scroll = box.closest('.scroll') ?? document.documentElement, lanes = box.querySelector<HTMLElement>('.tv-board,.tv-tree,.tv-schema'), k = drop.scale ?? 1
  let on = false, over: Element | null = null, sx = 0, sy = 0, wait = 0
  const lift = () => { on = true; sx = lanes?.scrollLeft ?? 0; sy = scroll.scrollTop; getSelection()?.removeAllRanges(); card.classList.add('tv-carried'); lanes?.classList.add('tv-free'); document.body.classList.add('tr-dragging'); if (touch) navigator.vibrate?.(12) }
  const place = (x: number, y: number) => {
    card.style.transform = `translate(${(x - x0 + (lanes?.scrollLeft ?? 0) - sx) / k}px,${(y - y0 + scroll.scrollTop - sy) / k}px)${drop.scale ? '' : ' rotate(1.5deg)'}`
    const t = drop.find ? drop.find(x, y) : document.elementFromPoint(x, y)?.closest(drop.to!) ?? null, h = find(), good = t && box.contains(t) && h && drop.ok(t, h) ? t : null
    if (good !== over) { over?.classList.remove('tv-over-here'); good?.classList.add('tv-over-here'); over = good }
  }
  const stopScroll = (t: TouchEvent) => { if (on) t.preventDefault() }
  const leave = () => { clearTimeout(wait); removeEventListener('touchmove', stopScroll); removeEventListener('pointermove', early); removeEventListener('pointerup', leave); removeEventListener('pointercancel', leave) }
  const early = (m: PointerEvent) => { if (Math.hypot(m.clientX - x0, m.clientY - y0) > 9) leave() }
  const run = (from: PointerEvent) => followPointer(from, scroll, lanes, (x, y) => {
    if (!on) { if (Math.hypot(x - x0, y - y0) < 6) return; lift() }
    place(x, y)
  }, (done) => {
    leave()
    if (!on) return
    // le clic qui suit le lâcher n'ouvre rien
    addEventListener('click', (c) => { c.stopPropagation(); c.preventDefault() }, { capture: true, once: true, signal: AbortSignal.timeout(80) })
    document.body.classList.remove('tr-dragging'); lanes?.classList.remove('tv-free'); over?.classList.remove('tv-over-here')
    const h = find(), act = done && over && h ? drop.ok(over, h) : null
    if (act) act()
    card.classList.remove('tv-carried'); card.style.transform = ''
  })
  if (!touch) { run(e); return }
  addEventListener('touchmove', stopScroll, { passive: false }); addEventListener('pointermove', early); addEventListener('pointerup', leave); addEventListener('pointercancel', leave)
  wait = window.setTimeout(() => { removeEventListener('pointermove', early); removeEventListener('pointerup', leave); removeEventListener('pointercancel', leave); lift(); run(e); place(x0, y0) }, 280)
}

// ---------------------------------------------------------------- bulle d'un graphique
function wirePlot(plot: HTMLElement) {
  const info = plots.get(plot)!, tip = document.createElement('div'), svg = plot.querySelector('svg')!, dots = [...plot.querySelectorAll('.tv-dot')]
  tip.className = 'tv-tip'; tip.hidden = true
  plot.append(tip)
  const show = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' && e.type === 'pointermove') return
    const q = svg.getBoundingClientRect(), k = q.width / info.w, x = (e.clientX - q.left) / k, y = (e.clientY - q.top) / k
    const far = (i: number) => (info.line ? Math.abs(info.spots[i].x - x) : Math.hypot(info.spots[i].x - x, info.spots[i].y - y))
    const best = info.spots.reduce((a, _, i) => (far(i) < far(a) ? i : a), 0), near = info.line || far(best) < (e.pointerType === 'mouse' ? 44 : 60)
    dots.forEach((d, i) => d.classList.toggle('tv-hot', near && i === best))
    tip.hidden = !near
    if (!near) return
    const p = info.spots[best]
    tip.replaceChildren(...p.say.map((t, i) => { const s = document.createElement(i ? 'span' : 'b'); s.textContent = t; return s }))
    tip.style.left = `${Math.max(0, Math.min(p.x * k - tip.offsetWidth / 2, q.width - tip.offsetWidth))}px`
    tip.style.top = `${p.y * k - tip.offsetHeight - 14 < 0 ? p.y * k + 14 : p.y * k - tip.offsetHeight - 14}px`
  }
  plot.addEventListener('pointermove', show); plot.addEventListener('pointerdown', show)
  plot.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse') return; tip.hidden = true; for (const d of dots) d.classList.remove('tv-hot') })
}

// ---------------------------------------------------------------- réglages d'une forme
const options = (editor: Editor, foot: Element, find: Find, change: (o: TableOptions, h: Here) => void) => {
  const h = find()
  if (h && fresh(editor, h.spot)) glide(foot, () => editor.view.dispatch(closeHistory(setOptions(editor.state.tr, h.spot, (o) => change(o, h)))))
}
const segment = (label: string, list: { label: string; on: boolean; run(): void }[]) => {
  const box = document.createElement('div')
  box.className = 'tv-seg'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', label)
  for (const x of list) {
    const b = document.createElement('button')
    b.type = 'button'; b.textContent = x.label; b.setAttribute('aria-pressed', String(x.on))
    b.addEventListener('mousedown', (e) => e.preventDefault())
    b.addEventListener('click', () => { if (!x.on) x.run() })
    box.append(b)
  }
  return box
}
/** « Tableau, Fiches, Par état… » sous le tableau : seulement les formes auxquelles il se prête */
export function shapeSwitch(editor: Editor, foot: HTMLElement, find: Find, shapes: ReturnType<typeof shapesOf>, view: View | null): HTMLElement {
  const go = (v: View | null) => () => options(editor, foot, find, (o) => { o.view = v })
  return segment('Montrer en', [{ label: 'Tableau', on: !view, run: go(null) }, ...shapes.map((x) => ({ label: x.label, on: x.view === view, run: go(x.view) }))])
}
/** barres ou points, et quelles colonnes croiser */
function chartTools(editor: Editor, box: HTMLElement, find: Find, s: Seen) {
  const c = chartOf(s), chart = box.querySelector('.tv-chart'), foot = () => box.nextElementSibling ?? box
  if (!c || !chart || c.kind === 'line') return
  if (c.kind === 'bar' ? c.crossable : c.barable) chart.prepend(segment('Type de graphique', ([['bar', 'Barres'], ['xy', 'Croisé']] as const).map(([k, label]) => ({ label, on: c.kind === k, run: () => options(editor, foot(), find, (o) => { o.chart.kind = k }) }))))
  if (c.kind !== 'xy' || c.choices.length < 3) return
  const keys = columnKeys(titlesOf(s.g)), pick = (label: string, i: 0 | 1) => {
    const e = document.createElement('select'), now = [c.x, c.y]
    e.setAttribute('aria-label', label)
    for (const col of c.choices) { const o = document.createElement('option'); o.value = String(col); o.textContent = columnTitle(s, col); o.selected = col === now[i]; e.append(o) }
    e.addEventListener('change', () => { const v = +e.value, to = [...now]; if (to[1 - i] === v) to[1 - i] = to[i]; to[i] = v; options(editor, foot(), find, (o) => { o.chart = { kind: 'xy', axes: [keys[to[0]], keys[to[1]]] } }) })
    return e
  }
  box.querySelector('.tv-caption')?.replaceChildren(pick('En hauteur', 1), ' selon ', pick('En largeur', 0))
}

// ---------------------------------------------------------------- la forme, vivante
const months = new WeakMap<Editor, Map<number, number>>()
export function viewNode(editor: Editor, seen: Seen, view: View, locate: (box: HTMLElement) => Here | null): HTMLElement {
  const box = document.createElement('div')
  box.contentEditable = 'false'
  box.className = 'tr-view'
  const find = () => (box.isConnected ? locate(box) : null)
  let width = 0
  const draw = () => {
    const h = find(), s = h?.seen ?? seen, live = editor.isEditable, table = tableOf(box), month = h ? months.get(editor)?.get(h.spot.pos) : undefined
    const made = drawView(view, { s, doc: document, width, live, month, rich: (r, c) => { const x = s.g.cells[r][c]!, cell = table?.rows[x.row]?.cells[x.index]; return cell ? [...cell.childNodes].map((n) => n.cloneNode(true)) : [document.createTextNode(s.g.cells[r][c]!.text)] } })
    box.className = made.className
    box.replaceChildren(...made.childNodes)
    for (const p of box.querySelectorAll<HTMLElement>('.tv-plot')) if (plots.has(p)) wirePlot(p)
    if (live) wire(s)
    if (isNetView(view) && !netReady()) void loadNet().then(() => { if (box.isConnected) draw() }).catch(() => ctx.toast('Le schéma n’a pas pu être chargé. Recharge Trame, puis recommence.'))
  }
  const wire = (s: Seen) => {
    chartTools(editor, box, find, s)
    if (view === 'sch' || view === 'deux') wireNet({ editor, box, find, apply: (tr) => glide(box.nextElementSibling ?? box, () => editor.view.dispatch(tr)), carry: (e, card, d) => carry(e, card as SVGElement, box, find, { ...d, ok: (t) => () => d.done(t) }) })
    if (view === 'cfg') for (const c of box.querySelectorAll('.tv-config')) {
      const b = document.createElement('button')
      b.type = 'button'; b.className = 'btn small'; b.textContent = 'Copier'
      b.addEventListener('click', () => void navigator.clipboard.writeText(c.querySelector('pre')!.textContent!).then(() => ctx.toast('Configuration copiée.'), () => ctx.toast('La copie a été refusée. Sélectionne le texte à la main.')))
      c.querySelector('.tv-head')!.append(b)
    }
    if (view !== 'gr') for (const v of box.querySelectorAll<HTMLElement>('[data-at]')) { v.tabIndex = 0; v.setAttribute('role', 'button') }
    const cards = (sel: string, drop: Drop) => { for (const k of box.querySelectorAll<HTMLElement>(sel)) { k.classList.add('tv-grab'); k.addEventListener('pointerdown', (e) => carry(e, k, box, find, drop)) } }
    if (view === 'etat') {
      const col = s.d.roles.indexOf('etat')
      cards('.tv-item', { to: '.tv-lane', ok: (t, h) => { const r = +dragged(box), v = (t as HTMLElement).dataset.state!; return v && textOf(h.seen.g, r, col) !== v ? () => write(editor, box, find, r, col, v) : null } })
      for (const k of box.querySelectorAll<HTMLElement>('.tv-item')) {
        const b = document.createElement('button'), r = +k.dataset.row!
        b.type = 'button'; b.className = 'tv-move'; b.title = 'Changer d’état'; b.textContent = '⋮'; b.setAttribute('aria-label', 'Changer d’état')
        b.addEventListener('click', () => { const h = find(), at = under(b); if (h) popMenu(at.x, at.y, statesOf(h.seen.g, col).filter((v) => v !== textOf(h.seen.g, r, col)).map((v) => ({ label: v, act: () => write(editor, box, find, r, col, v) }))) })
        k.append(b)
      }
    }
    if (view === 'cal') {
      const col = s.d.roles.indexOf('date')
      cards('.tv-event', { to: '.tv-cell', ok: (t, h) => { const r = +dragged(box), v = writeDate(+(t as HTMLElement).dataset.day!); return textOf(h.seen.g, r, col) !== v ? () => write(editor, box, find, r, col, v) : null } })
      const head = box.querySelector<HTMLElement>('.tv-title')
      if (head) for (const [label, by] of [['Mois précédent', -1], ['Mois suivant', 1]] as const) {
        const b = document.createElement('button')
        b.type = 'button'; b.className = 'tv-turn'; b.title = label; b.textContent = by < 0 ? '‹' : '›'; b.setAttribute('aria-label', label)
        b.addEventListener('click', () => { const h = find(); if (!h) return; const m = months.get(editor) ?? new Map<number, number>(); months.set(editor, m); m.set(h.spot.pos, +head.dataset.month! + by); draw() })
        if (by < 0) head.prepend(b); else head.append(b)
      }
    }
    if (view === 'org') {
      const col = parentColumn(s)
      cards('.tv-node', { to: '.tv-node', ok: (t, h) => {
        const g = h.seen.g, r = +dragged(box), to = +(t as HTMLElement).dataset.row!, card = box.querySelector(`.tv-node[data-row="${r}"]`)
        // ni sous elle-même, ni sous quelqu'un qui dépend d'elle
        return to === r || card?.parentElement?.contains(t) || fold(textOf(g, r, col)) === fold(textOf(g, to, 0)) ? null : () => write(editor, box, find, r, col, textOf(g, to, 0))
      } })
    }
  }
  box.addEventListener('click', (e) => { const v = (e.target as Element).closest<HTMLElement>('[data-at]'); if (v && view !== 'gr' && !v.querySelector('textarea') && !(e.target as Element).closest('a')) touchValue(editor, box, find, v) })
  box.addEventListener('keydown', (e) => { const v = e.target as HTMLElement; if ((e.key === 'Enter' || e.key === ' ') && v.dataset?.at) { e.preventDefault(); touchValue(editor, box, find, v) } })
  // la largeur n'est connue qu'une fois dans la page ; un graphique et un calendrier se refont quand elle change
  const measure = () => { const w = box.clientWidth; if (!w || Math.abs(w - width) < 24 || box.querySelector('textarea,.tv-carried')) return; const first = !width; width = w; if (!first || view === 'gr' || view === 'cal') draw() }
  width = Math.round(editor.view?.dom?.clientWidth ?? 0) || 680
  draw()
  new ResizeObserver(measure).observe(box)
  return box
}
const dragged = (box: HTMLElement) => box.querySelector<HTMLElement>('.tv-carried')?.dataset.row ?? '-1'
