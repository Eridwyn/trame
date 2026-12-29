/**
 * Dessine un tableau en fiches, par état, en calendrier, en organigramme ou en graphique. Du HTML inerte, le même
 * dans la note, au PDF et dans la page partagée ; view-live.ts y ajoute les gestes dans une note modifiable.
 */
import { statesOf } from './dress'
import type { View } from './options'
import { columnTitle, dayOf, lines, nameColumn, parentColumn, textOf, type Seen } from './shapes'
import { fold, isTick, mood, num, sayDate, today } from './values'
import { drawChart } from './chart'
import { checksOf } from './network'
import type { NetFigure } from './net-figure'

export interface Stage {
  s: Seen
  doc: Document
  /** place disponible, en pixels */
  width: number
  /** dans une note modifiable : cases vides montrées, flèches du calendrier */
  live: boolean
  /** contenu d'une case qui n'est pas que du texte (image, liste…) */
  rich(row: number, col: number): Node[]
  /** mois montré par le calendrier (année × 12 + mois), sinon le prochain qui a quelque chose */
  month?: number
}

export function el(doc: Document, tag: string, cls = '', ...kids: (Node | string | null | undefined | false)[]): HTMLElement {
  const n = doc.createElement(tag)
  if (cls) n.className = cls
  for (const k of kids) if (k) n.append(k)
  return n
}
/** une valeur hors du tableau, avec l'habit de sa case */
export function value(st: Stage, row: number, col: number): HTMLElement {
  const { s, doc } = st, cell = s.g.cells[row][col]!, x = s.d.cells[cell.row][cell.index], out = el(doc, 'span', ['tv-val', ...x.cls.filter((c) => c !== 'tr-bad')].join(' '))
  out.dataset.at = `${row}.${col}`
  if (!cell.plain) { out.classList.add('tv-rich'); out.append(...st.rich(row, col)); return out }
  const text = cell.text.trim(), show = x.data['data-alt'] ?? (x.hide ? '' : text), t = el(doc, 'span', ['tr-t', ...x.text].join(' '))
  for (const [k, v] of Object.entries(x.data)) if (k !== 'data-alt') t.setAttribute(k, v)
  if (x.soft && show === text) t.append(text.slice(0, x.soft[0]), el(doc, 'span', 'tr-soft', text.slice(x.soft[0]))); else t.textContent = show
  if (text || x.hide || x.data.role) out.append(t)
  return out
}
const filled = (s: Seen, r: number, c: number) => { const x = s.g.cells[r][c]!; return !!x.text.trim() || !x.plain }

// ---------------------------------------------------------------- fiches
/** la ligne au plus petit prix, quand c'est le calcul choisi sous le tableau */
function cheapest(s: Seen): number {
  const p = s.d.roles.indexOf('prix')
  if (p < 0 || s.o.total !== 'min') return -1
  const all = lines(s).filter((r) => num(textOf(s.g, r, p)) !== null)
  return all.length > 1 ? all.reduce((a, r) => (num(textOf(s.g, r, p))! < num(textOf(s.g, a, p))! ? r : a)) : -1
}
function cards(st: Stage): HTMLElement {
  const { s, doc } = st, { roles } = s.d, name = nameColumn(s), state = roles.indexOf('etat'), price = roles.indexOf('prix'), low = cheapest(s)
  return el(doc, 'div', 'tv-cards', ...lines(s).map((r) => {
    const big = price >= 0 && price !== name && filled(s, r, price), list = el(doc, 'dl')
    roles.forEach((k, c) => {
      if (c === name || c === state || (c === price && big) || (!filled(s, r, c) && k !== 'fait' && !st.live)) return
      list.append(el(doc, 'dt', '', columnTitle(s, c)), el(doc, 'dd', '', value(st, r, c)))
    })
    return el(doc, 'div', 'tv-card' + (r === low ? ' tv-low' : ''),
      el(doc, 'div', 'tv-head', el(doc, 'b', '', value(st, r, name)), state >= 0 && state !== name && value(st, r, state)),
      big && el(doc, 'div', 'tv-price', value(st, r, price), r === low && el(doc, 'small', '', 'le moins cher')), list.childElementCount > 0 && list)
  }))
}

// ---------------------------------------------------------------- par état
function board(st: Stage): HTMLElement {
  const { s, doc } = st, { roles } = s.d, state = roles.indexOf('etat'), name = nameColumn(s), rows = lines(s), states = statesOf(s.g, state)
  if (rows.some((r) => !textOf(s.g, r, state))) states.unshift('')
  return el(doc, 'div', 'tv-board', ...states.map((v) => {
    const mine = rows.filter((r) => textOf(s.g, r, state) === v), chip = el(doc, 'span', v ? 'tr-t tr-chip' : 'tr-soft', v || 'Sans état')
    chip.dataset.mood = mood(v)
    const col = el(doc, 'div', 'tv-lane', el(doc, 'div', 'tv-head', el(doc, 'span', 'tr-etat', chip), el(doc, 'small', '', String(mine.length))), ...mine.map((r) => {
      const more = roles.flatMap((k, c) => (c !== name && c !== state && filled(s, r, c) && (k || s.g.width < 6) ? [value(st, r, c)] : []))
      const card = el(doc, 'div', 'tv-item', el(doc, 'b', '', value(st, r, name)), more.length > 0 && el(doc, 'div', 'tv-more', ...more))
      card.dataset.row = String(r)
      return card
    }))
    col.dataset.state = v
    return col
  }))
}

// ---------------------------------------------------------------- calendrier
const DAY = 864e5
const monthOf = (n: number) => { const d = new Date(n * DAY); return d.getUTCFullYear() * 12 + d.getUTCMonth() }
const firstDay = (m: number) => Math.round(Date.UTC(Math.floor(m / 12), m % 12, 1) / DAY)
interface Event { row: number; day: number }
function calendar(st: Stage): HTMLElement {
  const { s, doc } = st, { roles } = s.d, date = roles.indexOf('date'), name = nameColumn(s) === date ? (date ? 0 : 1) : nameColumn(s), now = today()
  const all = lines(s).map((row) => ({ row, day: dayOf(s, row, date) })), events = all.filter((x): x is Event => x.day !== null).sort((a, b) => a.day - b.day), none = all.filter((x) => x.day === null)
  const states = roles.flatMap((k, c) => (k === 'etat' || k === 'fait' ? [c] : []))
  const done = (r: number) => states.some((c) => (roles[c] === 'fait' ? isTick(textOf(s.g, r, c)) : mood(textOf(s.g, r, c)) === 'ok'))
  const event = (x: { row: number; day: number | null }) => {
    const e = el(doc, 'div', 'tv-event', value(st, x.row, name))
    e.dataset.row = String(x.row)
    e.dataset.mood = done(x.row) ? 'ok' : states.length && ((x.day !== null && x.day < now) || states.some((c) => mood(textOf(s.g, x.row, c)) === 'ko')) ? 'ko' : ''
    return e
  }
  const box = el(doc, 'div', 'tv-cal'), months = [...new Set(events.map((x) => monthOf(x.day)))]
  const agenda = () => {
    let last: number | null = null
    for (const x of events) {
      if (x.day !== last) { last = x.day; const t = el(doc, 'p', 'tv-day' + (x.day === now ? ' tv-now' : ''), (x.day === now ? 'Aujourd’hui, ' : x.day === now + 1 ? 'Demain, ' : '') + sayDate(x.day, { weekday: 'long', day: 'numeric', month: 'long', ...(Math.abs(x.day - now) > 300 ? { year: 'numeric' } : {}) })); box.append(t) }
      box.append(event(x))
    }
  }
  const grid = (m: number) => {
    const a = firstDay(m), z = firstDay(m + 1), start = a - ((new Date(a * DAY).getUTCDay() + 6) % 7), g = el(doc, 'div', 'tv-month')
    const head = el(doc, 'div', 'tv-title', el(doc, 'b', '', sayDate(a, { month: 'long', year: 'numeric' })))
    head.dataset.month = String(m)
    for (let i = 0; i < 7; i++) g.append(el(doc, 'small', '', sayDate(start + i, { weekday: 'short' })))
    for (let n = start; n < z || (n - start) % 7; n++) {
      const c = el(doc, 'div', 'tv-cell' + (n < a || n >= z ? ' tv-out' : '') + (n === now ? ' tv-now' : ''), el(doc, 'span', 'tv-num', String(new Date(n * DAY).getUTCDate())), ...events.filter((x) => x.day === n).map(event))
      c.dataset.day = String(n)
      g.append(c)
    }
    box.append(head, g)
  }
  if (st.width < 560) agenda()
  else if (st.live) grid(st.month ?? monthOf((events.find((x) => x.day >= now) ?? events.at(-1))?.day ?? now))
  // au PDF et dans une page partagée : tous les mois où il y a quelque chose, sinon des lignes manqueraient
  else if (months.length < 4) months.forEach(grid)
  else agenda()
  if (none.length) box.append(el(doc, 'p', 'tv-day', 'Sans date'), ...none.map(event))
  return box
}

// ---------------------------------------------------------------- organigramme
function tree(st: Stage): HTMLElement {
  const { s, doc } = st, up = parentColumn(s), rows = lines(s), kids = new Map<string, number[]>()
  for (const r of rows) { const k = fold(textOf(s.g, r, up)); kids.set(k, [...(kids.get(k) ?? []), r]) }
  const branch = (r: number): HTMLElement => {
    const info = s.d.roles.flatMap((_, c) => (c && c !== up && filled(s, r, c) ? [value(st, r, c)] : [])), box = el(doc, 'div', 'tv-node', el(doc, 'b', '', value(st, r, 0)), ...info)
    box.dataset.row = String(r)
    const under = kids.get(fold(textOf(s.g, r, 0)))
    return el(doc, 'li', '', box, under && el(doc, 'ul', '', ...under.map(branch)))
  }
  return el(doc, 'div', 'tv-tree', el(doc, 'ul', '', ...(kids.get('') ?? []).map(branch)))
}

// ---------------------------------------------------------------- schéma et configuration
let engine: typeof import('./net-figure') | null = null
/** le moteur des schémas n'est chargé que pour un tableau montré en schéma ; à attendre avant un PDF ou une page partagée */
export const loadNet = async () => (engine ??= await import('./net-figure'))
export const netReady = () => !!engine
export const isNetView = (v: View | null) => v === 'deux' || v === 'sch' || v === 'cfg'
/** avant de fabriquer un PDF ou une page : charge le moteur si l'une des notes montre un tableau en schéma */
export const netFor = async (docs: unknown) => { if (!engine && /\bvue-(deux|sch|cfg)\b/.test(JSON.stringify(docs))) await loadNet() }
/** le schéma dessiné dans une boîte, pour view-live.ts */
export const figures = new WeakMap<Element, NetFigure>()
function schema(st: Stage): HTMLElement {
  const { s, doc } = st, box = el(doc, 'div', 'tv-schema')
  if (!engine) return box
  const f = engine.figure(s, new Set(st.live ? checksOf(s.g, s.d.roles, s.d.off).map((c) => c.row) : []))
  if (st.live) {
    const sheet = el(doc, 'div', 'tv-sheet')
    sheet.innerHTML = f.svg
    box.append(sheet)
    const svg = sheet.firstElementChild as SVGElement
    svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', f.label)
    sheet.style.maxWidth = `${Math.round(f.w * 1.05)}px`; sheet.style.minWidth = `${Math.round(Math.min(f.w * 0.72, 640))}px`
    figures.set(box, f)
    return box
  }
  const img = doc.createElement('img')
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(f.svg)
  img.alt = f.label
  img.style.maxWidth = `min(100%, ${Math.round(f.w * 1.05)}px)`
  box.append(img)
  return box
}
function config(st: Stage): HTMLElement {
  return el(st.doc, 'div', 'tv-configs', ...(engine?.configs(st.s) ?? []).map((c) => {
    const one = el(st.doc, 'div', 'tv-config', el(st.doc, 'div', 'tv-head', el(st.doc, 'b', '', `${c.name}, Cisco IOS`)), el(st.doc, 'pre', '', c.text))
    return one
  }))
}

export function drawView(view: View, st: Stage): HTMLElement {
  if (view === 'deux' || view === 'sch' || view === 'cfg') return el(st.doc, 'div', 'tr-view tr2 tv-net', view === 'cfg' ? config(st) : schema(st))
  const inner = view === 'fic' ? cards(st) : view === 'etat' ? board(st) : view === 'cal' ? calendar(st) : view === 'org' ? tree(st) : drawChart(st)
  return el(st.doc, 'div', `tr-view tr2 tv-${view}`, inner)
}
