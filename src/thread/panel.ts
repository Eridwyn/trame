/**
 * Le fil : le panneau qui montre où une valeur vit ailleurs, avant et après, à cocher. Rien ne change sans le
 * bouton du bas, et tout se défait d'un coup.
 */
import { flash, shownPlace } from '../editor/table/shown'
import './thread.css'
import type { App } from '../ui/app'
import { $, h, toast } from '../ui/dom'
import { closeAI } from '../ui/lazy'
import { isPhone } from '../ui/phone'
import { onDocLoaded } from '../editor/editor'
import { cellAround, cellText, gridFrom } from '../editor/table/model'
import { nodePos, posOf, type Edit } from './change'
import { calm, ThreadDrawing } from './draw'
import { blockText, hits, MAX_PLACES, replacement, type Place } from './find'
import { ARROW, PlaceList, type Row } from './list'
import { showMark } from './mark'
import { moveOf, netText, type Machine, type Move } from './net'
import { writeAll } from './write'
import type { JSONContent } from '@tiptap/core'
import { link, projectOf } from '../projets/projets'
import { asideRows, type Places } from '../projets/scope'
import { plural, findNet, findPlaces, findSwaps, MAX_NET, THREAD, type Start } from './watch'
export { canUndoThread, undoThread } from './write'

const CROSS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>', OK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>'
let current: { close(quiet?: boolean): void } | null = null
export const closeThread = () => current?.close(true)

const originCell = (app: App, o: Start['origin']) => {
  const doc = app.editor.state.doc, p = app.current?.id === o.note ? posOf(doc, [...o.path, 0]) : null
  return p === null ? null : cellAround(doc.resolve(p))
}
/** le réseau que ces valeurs viennent de quitter, et celui où elles vont : toutes les autres peuvent suivre */
function moveFor(start: Start, typed: string): Move | null {
  if (start.motif.kind !== 'ip') return null
  const L = (start.swaps ?? [{ start, now: typed }]).map((x) => moveOf(x.start.text, x.now, x.start.bits)), a = L[0]
  return a && L.every((b) => b && b.from.n === a.from.n && b.to.n === a.to.n && b.from.bits === a.from.bits) ? a : null
}
/** le schéma à cet endroit de la note ouverte */
function inkDom(app: App, path: number[]) { const at = nodePos(app.editor.state.doc, path), d = at === null ? null : app.editor.view.nodeDOM(at); return d instanceof HTMLElement ? shownPlace(d.querySelector('img') ?? d) : null }
/** d'où part le fil : la case, la valeur dans sa phrase, ou le schéma */
function startDom(app: App, o: Start['origin']) {
  if (app.current?.id !== o.note || app.atHome) return null
  if (o.at === null) return inkDom(app, o.path)
  if (o.at !== undefined) return shownPlace(document.querySelector('.fil-old,.fil-here'))
  const c = originCell(app, o), dom = c && app.editor.view.nodeDOM(c.at)
  return dom instanceof HTMLElement ? shownPlace(dom.querySelector('p') ?? dom) : null
}
/** amène la valeur sous les yeux, au-dessus du panneau au téléphone */
function bringIn(el: Element | null, scroll: HTMLElement, panel: HTMLElement) {
  if (!el) return
  const q = el.getBoundingClientRect(), a = scroll.getBoundingClientRect(), bottom = isPhone() ? Math.min(a.bottom, panel.getBoundingClientRect().top) : a.bottom
  if (q.height > bottom - a.top - 80 ? q.top > bottom - 120 || q.bottom < a.top + 120 : q.top < a.top + 40 || q.bottom > bottom - 40) scroll.scrollTop += q.top - (a.top + (bottom - a.top) * 0.4)
  flash(el)
}
/** en haut du panneau pendant qu'on va voir : revenir, endroit d'avant, endroit d'après */
function navOf(i: number, n: number, home: string, back: () => void, go: (k: number) => void): HTMLElement[] {
  const step = (d: number, label: string, cls: string) => h('button', { type: 'button', class: 'fil-step ' + cls, title: label, ariaLabel: label, innerHTML: ARROW, onclick: () => go((i + d + n) % n) })
  return [h('button', { type: 'button', class: 'fil-home', onclick: back }, home), h('span', { class: 'fil-gap' }), ...(n > 1 ? [step(-1, 'Endroit précédent', 'prev'), h('small', { textContent: `${i + 1} / ${n}` }), step(1, 'Endroit suivant', '')] : [])]
}
/** la nouvelle valeur à l'endroit d'où l'on part ; null : il a changé entre-temps */
function originEdit(app: App, { origin: o, motif, text: was }: Start, old: string, text: string, typed: string): Edit | null {
  const loose = o.at !== undefined, path = loose ? o.path : [...o.path, 0], doc = app.editor.state.doc, p = posOf(doc, path), $p = p === null ? null : doc.resolve(p)
  const c = loose ? null : originCell(app, o), cell = c && gridFrom(c.table).cells[c.row][c.col], block = !$p ? null : loose ? blockText($p.parent.toJSON() as JSONContent) : cellText($p.node(-1))
  if (block === null || (loose ? block.slice(o.at!, o.at! + old.length) !== old : block !== was) || (cell && !cell.plain)) return null
  const part = loose ? { at: o.at!, size: old.length } : hits(motif, block)[0]
  return { note: o.note, path, at: part?.at ?? 0, size: part?.size ?? block.length, block, text: part ? text : typed.trim() }
}
/** le titre, ce qui change, et jusqu'où : tout ce qui est au-dessus de la liste */
function topOf(start: Start, old: string, input: HTMLInputElement | null, choose: (whole: boolean) => void) {
  const title = h('b', { id: 'filTitle' }), hint = h('small', {}), was = h('del', {}), now = h('ins', {}), several = !!start.swaps
  const top = input ? h('label', { class: 'fil-field' }, input, hint) : h('p', { class: 'fil-change' }, was, ' devient ', now)
  const ways = [several ? 'Ces adresses' : 'Cette adresse', 'Tout le réseau'].map((t, i) => h('button', { type: 'button', role: 'radio', onclick: () => choose(!!i) }, t)), way = h('div', { class: 'fil-way', role: 'radiogroup', ariaLabel: 'Jusqu’où changer' }, ...ways)
  const say = (k: number, move: Move | null, whole: boolean, next: string | null) => {
    const net = whole ? move : null, most = net ? MAX_NET : MAX_PLACES, where = k >= most ? `plus de ${most} autres endroits` : plural(k, 'autre endroit', 'autres endroits')
    title.textContent = net ? `Le réseau ${netText(net.from)} vit à ${where}` : several ? `Les anciennes valeurs vivent à ${where}` : `${start.motif.label} vit à ${where}`
    if (!input) { top.hidden = several && !net; was.textContent = net ? netText(net.from) : old; now.textContent = net ? netText(net.to) : next ?? '' }
    way.hidden = !move || (move.whole && !several)
    ways.forEach((b, i) => b.setAttribute('aria-checked', String(whole === !!i)))
  }
  return { title, top, way, hint, say }
}
/** `now` : ce qu'on vient d'écrire dans la case ; null : ouvert depuis le brin, on écrit la nouvelle valeur ici */
export function openThread(app: App, start: Start, places: Places, now: string | null) {
  current?.close(true); closeAI()
  const { motif, origin } = start, old = motif.part(start.text) ?? start.text.trim(), fromCell = now === null
  const loose = origin.at !== undefined, drawn = origin.at === null, several = !!start.swaps
  let next = now === null ? null : replacement(motif, start.text, now), typed = now ?? start.text, busy = false, gone = false, seen: Row | null = null, moving = false
  let asked = 0
  const home = projectOf(app.store.get(origin.note)?.folder ?? '')
  let move = moveFor(start, typed), whole = !!move?.whole
  // ------------------------------------------------------------ mise en place
  const list = new PlaceList(app, origin.note, home, { go: (r) => go(r), ticked: () => { refresh(); mark() }, busy: () => busy, moved: () => drawing.soon() })
  function fill(L: Places, machines: Machine[] | null = null) {
    seen = null
    const relink = (p: string) => void link(home!, p, true).then(() => { app.afterFiling(); return findPlaces(app, start, () => !gone) }).then((A) => { if (A) openThread(app, start, A, now === null ? null : typed) })
    list.fill(L, machines, asideRows(L, whole && move ? netText(move.from) : several ? 'Une de ces adresses' : old, relink, app.readOnly))
  }
  /** cette adresse seulement, ou tout son réseau */
  async function choose(all: boolean) {
    const mine = ++asked, alive = () => !gone && mine === asked
    whole = all && !!move
    if (whole || several) {
      const r = whole ? await findNet(app, start, move!, (start.swaps ?? [{ start, now: typed }]).map((x) => x.now.split('/')[0]), alive) : await findSwaps(app, start, alive)
      if (!r || !alive()) return
      fill(r.places, r.list)
    } else { const L = whole ? null : await findPlaces(app, start, alive); if (!L || !alive()) return; fill(L) }
    words(); refresh(); mark()
    drawing.weave(list.heads.map((r) => r.el), 0.6)
  }
  const x = h('button', { type: 'button', class: 'fil-x', title: 'Fermer (Échap)', ariaLabel: 'Fermer', innerHTML: CROSS, onclick: () => close() })
  const input = fromCell ? h('input', { type: 'text', class: 'fil-input', ariaLabel: 'La valeur, à changer partout', value: old, spellcheck: false, autocomplete: 'off', inputMode: motif.kind === 'ip' || motif.kind === 'price' ? 'decimal' : 'text', enterKeyHint: 'done' }) : null
  const { title, top, way, hint, say } = topOf(start, old, input, (all) => { if (all !== whole && !busy) void choose(all) }), words = () => say(list.places.length, move, whole, next)
  const apply = h('button', { type: 'button', class: 'btn primary' }), leave = h('button', { type: 'button', class: 'btn', textContent: input ? 'Annuler' : 'Laisser', onclick: () => close() })
  const nav = h('div', { class: 'fil-nav', hidden: true }), head = h('header', {}, h('span', { class: 'fil-ic', innerHTML: THREAD }), title, x)
  const panel = h('aside', { class: 'fil-panel' }, head, nav, top, way, list.el, h('footer', {}, apply, leave))
  panel.setAttribute('role', 'complementary'); panel.setAttribute('aria-labelledby', 'filTitle')

  const scroll = $('#scroll'), drawing = new ThreadDrawing(() => (gone ? null : { panel, list: list.el, from: seen ? (seen.place.ink || seen.place.fixed ? inkDom(app, seen.place.path) : shownPlace(document.querySelector('.fil-old,.fil-here'))) : startDom(app, origin), area: scroll, knots: seen ? [{ dot: seen.dot, on: seen.box.checked }] : list.knots() }))

  // ------------------------------------------------------------ ce qui est montré
  function refresh() {
    const k = list.checked().length + (input ? 1 : 0)
    const moved = list.moving
    list.paint(next)
    apply.textContent = busy ? 'Un instant…' : input ? (next === null ? 'Changer partout' : `Changer partout (${k})`) : !k ? 'Rien de coché' : moved > 1 && whole ? `Déplacer ${plural(moved, 'machine', 'machines')}` : k > 1 ? `Changer ces ${k} endroits` : 'Changer cet endroit'
    apply.disabled = busy || (next === null && !several) || !k
    if (input) hint.textContent = next === null && input.value.trim() !== old ? 'Cette valeur ne ressemble pas à l’ancienne.' : list.checked().length ? `Écris la nouvelle valeur : elle ira ${loose ? 'ici' : 'dans la case'} et aux endroits cochés (${list.checked().length} sur ${list.rows.length}).` : `Rien de coché : seule ${loose ? 'cette ligne' : 'la case'} changera.`
    drawing.soon()
  }
  let pause: ReturnType<typeof setTimeout> | undefined
  if (input) {
    input.oninput = () => { typed = input.value; next = replacement(motif, start.text, typed); if (next === old) next = null
      const m = next === null ? null : moveFor(start, typed), changed = m?.to.n !== move?.to.n
      if (whole && !m?.whole && !m) { refresh(); return } // encore en train d'écrire : la liste du réseau reste là
      move = m
      if (whole && changed) { clearTimeout(pause); pause = setTimeout(() => void choose(true), 300); return }
      words(); refresh(); mark()
    }
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (isPhone()) input.blur(); else if (!apply.disabled) void run() } }
  }

  // ------------------------------------------------------------ aller voir, sans fermer le fil
  const posIn = (p: Place) => { const at = posOf(app.editor.state.doc, p.path); return at === null || app.editor.state.doc.resolve(at).parent.content.size !== p.block.length ? null : at + p.at }
  function mark() {
    const p = seen?.place, at = p && !p.fixed && !p.ink && app.current?.id === p.note ? posIn(p) : null
    // parti d'une phrase : la valeur de départ se montre aussi, tant qu'on est chez elle
    const o = !seen && loose && !drawn && app.current?.id === origin.note ? posOf(app.editor.state.doc, origin.path) : null, size = (input ? old : motif.part(typed) ?? typed).length
    showMark(app.editor, p && at !== null && at !== undefined ? { from: at, to: at + p.size, text: p.to ?? next, on: seen!.box.checked } : o !== null && o + origin.at! + size <= app.editor.state.doc.content.size ? { from: o + origin.at!, to: o + origin.at! + size, text: input ? next : null, on: !!input } : null)
    drawing.soon()
  }
  const toView = (el: Element | null) => bringIn(el, scroll, panel)
  const travel = (id: string) => { if (app.current?.id === id && !app.atHome) return; moving = true; try { app.open(id) } finally { moving = false } }
  // une autre note ouverte sans passer par le fil : on est passé à autre chose
  const onLoad = () => { if (!moving && !busy && app.current?.id !== (seen?.place.note ?? origin.note)) close(true) }
  function go(row: Row) {
    if (busy) return
    const p = row.place
    if (!app.store.get(p.note) || app.store.get(p.note)!.trashed) { toast('Cette note n’est plus là.'); return }
    travel(p.note)
    if (app.current?.id !== p.note) return // ouverte dans sa propre fenêtre : elle est passée devant
    seen = row
    if (row.group?.body.hidden) list.unfold(row.group, true)
    for (const r of list.rows) r.el.classList.toggle('cur', r === row)
    panel.classList.add('peek')
    drawNav()
    mark()
    requestAnimationFrame(() => {
      if (gone || seen !== row) return
      toView(p.fixed || p.ink ? inkDom(app, p.path) : shownPlace(document.querySelector('.fil-old,.fil-here')))
      row.el.scrollIntoView({ block: 'nearest' })
      drawing.weave([], 0.5)
    })
  }
  function back() {
    travel(origin.note)
    seen = null
    for (const r of list.rows) r.el.classList.remove('cur')
    panel.classList.remove('peek')
    nav.hidden = true
    mark()
    requestAnimationFrame(() => { toView(startDom(app, origin)); drawing.draw() })
  }
  function drawNav() {
    const i = seen ? list.rows.indexOf(seen) : -1, n = list.rows.length
    nav.hidden = i < 0
    nav.replaceChildren(...navOf(i, n, drawn ? 'Retour au schéma' : loose ? 'Retour au texte' : 'Retour au tableau', back, (k) => go(list.rows[k])))
  }

  // ------------------------------------------------------------ changer
  async function run() {
    if (busy || (next === null && !several) || !app.roomToWrite()) return
    const to = list.checked(), text = next ?? '', edits: Edit[] = to.map(({ place: p }) => ({ note: p.note, path: p.path, at: p.at, size: p.size, block: p.block, text: p.to ?? text, ...(p.ink ? { ink: p.ink } : {}) }))
    if (input) {
      if (app.current?.id !== origin.note) back()
      const e = originEdit(app, start, old, text, typed)
      if (!e) { toast(`${loose ? 'Cette ligne' : 'La case'} a changé entre-temps : referme le fil et retouche-la.`); return }
      edits.push(e)
    }
    busy = true
    refresh()
    const res = await writeAll(app, edits)
    busy = false
    if (!res) { refresh(); return }
    if (gone) return
    // les endroits changés s'allument un à un, puis tout se referme
    panel.classList.add('done')
    showMark(app.editor, null)
    const hit = [...new Set(to.map(list.headOf))], lit = (i: number) => { const r = list.heads[i]; r.el.classList.add('ok'); r.dot.innerHTML = OK }
    if (seen) hit.forEach(lit); else await drawing.send(hit, lit)
    if (gone) return
    setTimeout(() => close(), calm() ? 700 : 420)
  }
  apply.onclick = () => void run()

  // ------------------------------------------------------------ fermer
  function close(quiet = false) {
    if (gone) return
    const wait = quiet ? 0 : drawing.unweave()
    gone = true
    if (current === self) current = null
    showMark(app.editor, null)
    document.removeEventListener('keydown', onKey)
    onDocLoaded.delete(onLoad)
    if (!quiet && !calm()) panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, delay: 110, fill: 'both' })
    setTimeout(() => {
      drawing.destroy(); panel.remove()
      if (!current) { document.body.classList.remove('fil-open'); dispatchEvent(new Event('resize')) }
    }, wait)
  }
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !busy && !document.querySelector('.overlay,.ctxmenu,.pal.open')) { e.preventDefault(); close() } }
  const self = { close }
  current = self
  document.addEventListener('keydown', onKey); onDocLoaded.add(onLoad)
  panel.style.setProperty('--fil-top', `${Math.max(0, Math.round($('.topbar')?.getBoundingClientRect().bottom ?? 0))}px`)
  document.body.append(panel, drawing.svg)
  document.body.classList.add('fil-open')
  list.el.addEventListener('scroll', drawing.soon)
  if (!whole && !several) fill(places)
  words(); refresh(); mark()
  // les poignées du tableau se replacent : la note vient de rétrécir
  dispatchEvent(new Event('resize'))
  toView(startDom(app, origin))
  // mesuré avant que le panneau glisse : le fil arriverait sinon à côté
  if (whole || several) void choose(whole); else drawing.weave(list.heads.map((r) => r.el))
  if (!calm()) panel.animate(isPhone() ? [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }] : [{ opacity: 0, transform: 'translateX(14px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' })
  if (isPhone()) (document.activeElement as HTMLElement | null)?.blur()
  else if (input) { input.focus(); input.select() } // ouvert pendant qu'on écrit ailleurs : le curseur reste où il est
}
