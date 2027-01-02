/** Le fil : la liste des endroits, avant et après, à cocher. Note par note, ou machine par machine pour un réseau. */
import type { App } from '../ui/app'
import { h } from '../ui/dom'
import { tieOf } from '../projets/scope'
import { HOLE, type Place } from './find'
import type { Machine } from './net'
import { plural } from './watch'

export const ARROW = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>'
export interface Row { place: Place; box: HTMLInputElement; el: HTMLElement; dot: HTMLElement; text: HTMLElement; group?: Group }
/** une machine : sa case coche ou décoche tous ses endroits, qu'on déplie */
export interface Group { m: Machine; box: HTMLInputElement; el: HTMLElement; dot: HTMLElement; body: HTMLElement; sum: HTMLElement; say: HTMLElement }

/** à la place d'une donnée floutée, toujours la même longueur */
export const DOTS = '••••••'
/** la ligne d'un endroit, avec l'avant et l'après */
function excerpt(p: Place, next: string | null): (Node | string)[] {
  const a = Math.max(0, p.from - 34), value = p.line.slice(p.from, p.from + p.size), rest = p.line.slice(p.from + p.size), clean = (s: string) => s.replaceAll(HOLE, ' ')
  if (p.veil) return [clean((a ? '…' : '') + p.line.slice(a, p.from).trimStart()), h('mark', { textContent: DOTS }), clean(rest.slice(0, 60) + (rest.length > 60 ? '…' : ''))]
  // le masque d'une fiche, changé avec son adresse : « 10.0.0.9/24 » devient « 10.0.0.9/25 »
  if (next !== null && p.mask?.to) { const gap = p.mask.value.startsWith('/') ? '' : ' '; return [clean(p.line.slice(a, p.from)), h('del', { textContent: value + gap + p.mask.value }), h('ins', { textContent: next + gap + p.mask.to })] }
  return [clean((a ? '…' : '') + p.line.slice(a, p.from).trimStart()), ...(next === null ? [h('mark', { textContent: value })] : [h('del', { textContent: value }), h('ins', { textContent: next })]), clean(rest.slice(0, 60) + (rest.length > 60 ? '…' : ''))]
}

interface Say { /** voir un endroit */ go(r: Row): void; /** une case cochée ou décochée */ ticked(): void; busy(): boolean; /** la liste a changé de forme */ moved(): void }
export class PlaceList {
  readonly el = h('div', { class: 'fil-list' })
  rows: Row[] = []
  groups: Group[] = []
  places: Place[] = []
  constructor(private app: App, private from: string, private home: string | null, private say: Say) {}

  /** `machines` : les mêmes endroits, réunis ; `foot` : ce qui est dit en bas de la liste */
  fill(places: Place[], machines: Machine[] | null, foot: HTMLElement[]) {
    this.rows = []; this.groups = []; this.places = places
    this.el.replaceChildren()
    let note = ''
    if (machines) for (const m of machines) this.addGroup(m)
    else for (const p of places) {
      if (p.note !== note) { note = p.note; this.el.append(h('h3', { textContent: this.titleOf(p) }, ...tieOf(this.app, p.note, this.home, this.from))) }
      this.el.append(this.addRow(p).el)
    }
    this.el.append(...foot)
  }
  private titleOf = (p: Place) => (p.note === this.from ? 'Cette note' : p.title)
  private addRow(place: Place, group?: Group): Row {
    const box = h('input', { type: 'checkbox', checked: !place.why && !place.fixed, disabled: place.fixed }), dot = h('i', { class: 'fil-dot' }), text = h('span', { class: 'fil-line' })
    const tie = group ? [h('b', { textContent: this.titleOf(place) }), ...tieOf(this.app, place.note, this.home, this.from), ' · '] : []
    const why = h('small', {}, ...tie, place.why || place.kind), el = h('div', { class: 'fil-row' + (place.kind === 'Commande' ? ' cmd' : '') + (place.fixed ? ' fixed' : '') }, dot, box, h('span', { class: 'fil-txt' }, text, why))
    const row: Row = { place, box, el, dot, text, group }
    box.setAttribute('aria-label', `Changer aussi ici : ${(place.veil ? `${place.title}, une donnée floutée` : place.line.replaceAll(HOLE, ' ').trim()).slice(0, 120)}`)
    const view = h('button', { type: 'button', class: 'fil-view', title: 'Voir dans la note' }, h('span', { textContent: 'Voir' }))
    view.insertAdjacentHTML('beforeend', ARROW)
    view.onclick = () => this.say.go(row)
    el.append(view)
    el.addEventListener('click', (e) => { if (e.target !== box && !view.contains(e.target as Node) && !place.fixed && !this.say.busy()) box.click() })
    box.onchange = () => this.say.ticked()
    this.rows.push(row)
    return row
  }
  private addGroup(m: Machine) {
    const box = h('input', { type: 'checkbox' }), dot = h('i', { class: 'fil-dot' }), sum = h('small', {}), body = h('div', { class: 'fil-in', hidden: true })
    const say = h('button', { type: 'button', class: 'fil-say' }, h('span', { class: 'fil-line' }, ...(m.who ? [h('b', { textContent: m.who }), ' '] : []), ...(m.veil ? [] : m.to === null || m.to === m.ip ? [m.ip] : [h('del', { textContent: m.ip }), h('ins', { textContent: m.to })])), sum)
    say.insertAdjacentHTML('beforeend', ARROW)
    const el = h('div', { class: 'fil-row fil-machine' }, dot, box, say), g: Group = { m, box, el, dot, body, sum, say }
    box.setAttribute('aria-label', `Changer ${m.who || (m.veil ? 'une donnée floutée' : m.ip)} partout`)
    box.disabled = m.places.every((p) => p.fixed)
    say.onclick = () => this.unfold(g)
    box.onchange = () => { for (const r of this.rows) if (r.group === g && !r.place.fixed) r.box.checked = box.checked; this.say.ticked() }
    this.groups.push(g)
    for (const p of m.places) body.append(this.addRow(p, g).el)
    say.setAttribute('aria-expanded', 'false')
    this.el.append(el, body)
  }
  unfold(g: Group, on = !!g.body.hidden) { g.body.hidden = !on; g.el.classList.toggle('open', on); g.say.setAttribute('aria-expanded', String(on)); this.say.moved() }

  checked = () => this.rows.filter((r) => r.box.checked)
  /** ce qui se voit en premier : les machines, sinon les endroits */
  get heads(): (Row | Group)[] { return this.groups.length ? this.groups : this.rows }
  headOf = (r: Row) => (r.group ? this.groups.indexOf(r.group) : this.rows.indexOf(r))
  knots = () => (this.groups.length ? this.groups.map((g) => ({ dot: g.dot, on: this.rows.some((r) => r.group === g && r.box.checked) })) : this.rows.map((r) => ({ dot: r.dot, on: r.box.checked })))
  /** combien de machines déménagent (le réseau lui-même n'en est pas une) */
  get moving() { return this.groups.filter((g) => g.box.checked && !g.m.net && !g.m.veil).length }
  /** réécrit l'avant et l'après de chaque ligne */
  paint(next: string | null) {
    for (const { place: p, el, box, text } of this.rows) {
      el.classList.toggle('off', !box.checked)
      text.replaceChildren(...excerpt(p, p.fixed ? null : p.to ?? next))
    }
    for (const g of this.groups) {
      const L = this.rows.filter((r) => r.group === g), c = L.filter((r) => r.box.checked).length, why = L.find((r) => r.place.why)?.place.why
      g.box.checked = c > 0; g.box.indeterminate = c > 0 && c < L.length
      g.el.classList.toggle('off', !c)
      g.sum.textContent = c === L.length ? plural(c, 'endroit', 'endroits') : c || !why ? `${c} sur ${plural(L.length, 'endroit', 'endroits')}` : why
    }
  }
}
