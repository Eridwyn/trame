/**
 * Le fil : le panneau qui montre où une valeur vit ailleurs, avant et après, à cocher. Rien ne change sans le
 * bouton du bas, et tout se défait d'un coup.
 */
import { flash, shownPlace } from '../editor/table/shown'
import './thread.css'
import type { App } from '../ui/app'
import { $, dialog, h, toast } from '../ui/dom'
import { closeAI } from '../ui/lazy'
import { isPhone } from '../ui/phone'
import { onDocLoaded } from '../editor/editor'
import { cellAround, cellText, gridFrom } from '../editor/table/model'
import { changeDoc, changeOpen, posOf, type Edit } from './change'
import { calm, ThreadDrawing } from './draw'
import { hits, HOLE, MAX_PLACES, replacement, type Place } from './find'
import { showMark } from './mark'
import { link, projectOf } from '../projets/projets'
import { asideRows, tieOf, type Places } from '../projets/scope'
import { plural, findPlaces, THREAD, type Start } from './watch'

const ARROW = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>', CROSS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>', OK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>'
interface Row { place: Place; box: HTMLInputElement; el: HTMLElement; dot: HTMLElement; text: HTMLElement }
let current: { close(quiet?: boolean): void } | null = null
export const closeThread = () => current?.close(true)
let lastUndo: (() => Promise<void>) | null = null
export const canUndoThread = () => !!lastUndo
export const undoThread = () => void lastUndo?.()

const originCell = (app: App, o: Start['origin']) => {
  const doc = app.editor.state.doc, p = app.current?.id === o.note ? posOf(doc, [...o.path, 0]) : null
  return p === null ? null : cellAround(doc.resolve(p))
}
/** la ligne d'un endroit, avec l'avant et l'après */
function excerpt(p: Place, next: string | null): (Node | string)[] {
  const a = Math.max(0, p.from - 34), value = p.line.slice(p.from, p.from + p.size), rest = p.line.slice(p.from + p.size), clean = (s: string) => s.replaceAll(HOLE, ' ')
  return [clean((a ? '…' : '') + p.line.slice(a, p.from).trimStart()), ...(next === null ? [h('mark', { textContent: value })] : [h('del', { textContent: value }), h('ins', { textContent: next })]), clean(rest.slice(0, 60) + (rest.length > 60 ? '…' : ''))]
}
/** `now` : ce qu'on vient d'écrire dans la case ; null : ouvert depuis le brin, on écrit la nouvelle valeur ici */
export function openThread(app: App, start: Start, places: Places, now: string | null) {
  current?.close(true)
  closeAI()
  const { motif, origin } = start, old = motif.part(start.text) ?? start.text.trim(), fromCell = now === null
  let next = now === null ? null : replacement(motif, start.text, now), typed = now ?? start.text, busy = false, gone = false, seen: Row | null = null, moving = false
  const rows: Row[] = [], many = places.length >= MAX_PLACES, home = projectOf(app.store.get(origin.note)?.folder ?? '')
  // ------------------------------------------------------------ mise en place
  const list = h('div', { class: 'fil-list' }); let group = ''
  for (const place of places) {
    if (place.note !== group) { group = place.note; list.append(h('h3', { textContent: place.note === origin.note ? 'Cette note' : place.title }, ...tieOf(app, place.note, home))) }
    const box = h('input', { type: 'checkbox', checked: !place.why && !place.fixed, disabled: place.fixed }), dot = h('i', { class: 'fil-dot' }), text = h('span', { class: 'fil-line' })
    const why = h('small', { textContent: place.why || place.kind }), el = h('div', { class: 'fil-row' + (place.kind === 'Commande' ? ' cmd' : '') + (place.fixed ? ' fixed' : '') }, dot, box, h('span', { class: 'fil-txt' }, text, why))
    const row: Row = { place, box, el, dot, text }
    box.setAttribute('aria-label', `Changer aussi ici : ${place.line.trim().slice(0, 120)}`)
    const view = h('button', { type: 'button', class: 'fil-view', title: 'Voir dans la note' }, h('span', { textContent: 'Voir' }))
    view.insertAdjacentHTML('beforeend', ARROW)
    view.onclick = () => go(row)
    el.append(view)
    el.addEventListener('click', (e) => { if (e.target !== box && !view.contains(e.target as Node) && !place.fixed && !busy) box.click() })
    box.onchange = () => { refresh(); if (seen === row) mark() }
    rows.push(row); list.append(el)
  }
  list.append(...asideRows(places, old, (p) => void link(home!, p, true).then(() => { app.afterFiling(); return findPlaces(app, start, () => !gone) }).then((L) => { if (L) openThread(app, start, L, now === null ? null : typed) }), app.readOnly))
  const n = places.length, title = h('b', { id: 'filTitle', textContent: `${motif.label} vit à ${many ? `plus de ${MAX_PLACES} autres endroits` : plural(n, 'autre endroit', 'autres endroits')}` })
  const x = h('button', { type: 'button', class: 'fil-x', title: 'Fermer (Échap)', ariaLabel: 'Fermer', innerHTML: CROSS, onclick: () => close() })
  const input = fromCell ? h('input', { type: 'text', class: 'fil-input', ariaLabel: 'La valeur, à changer partout', value: old, spellcheck: false, autocomplete: 'off', inputMode: motif.kind === 'ip' || motif.kind === 'price' ? 'decimal' : 'text', enterKeyHint: 'done' }) : null
  const hint = h('small', {}), top = input ? h('label', { class: 'fil-field' }, input, hint) : h('p', { class: 'fil-change' }, h('del', { textContent: old }), ' devient ', h('ins', { textContent: next ?? '' }))
  const apply = h('button', { type: 'button', class: 'btn primary' }), leave = h('button', { type: 'button', class: 'btn', textContent: input ? 'Annuler' : 'Laisser', onclick: () => close() })
  const nav = h('div', { class: 'fil-nav', hidden: true }), head = h('header', {}, h('span', { class: 'fil-ic', innerHTML: THREAD }), title, x)
  const panel = h('aside', { class: 'fil-panel' }, head, nav, top, list, h('footer', {}, apply, leave))
  panel.setAttribute('role', 'complementary'); panel.setAttribute('aria-labelledby', 'filTitle')

  const scroll = $('#scroll'), drawing = new ThreadDrawing(() => (gone ? null : { panel, list, from: seen ? shownPlace(document.querySelector('.fil-old,.fil-here')) : cellDom(), area: scroll, knots: seen ? [{ dot: seen.dot, on: seen.box.checked }] : rows.map((r) => ({ dot: r.dot, on: r.box.checked })) }))
  const originAt = () => originCell(app, origin)
  const cellDom = () => { const c = originAt(), dom = c && app.editor.view.nodeDOM(c.at); return dom instanceof HTMLElement ? shownPlace(dom.querySelector('p') ?? dom) : null }

  // ------------------------------------------------------------ ce qui est montré
  const checked = () => rows.filter((r) => r.box.checked)
  function refresh() {
    const k = checked().length + (input ? 1 : 0)
    for (const { place: p, el, box, text } of rows) {
      el.classList.toggle('off', !box.checked)
      text.replaceChildren(...excerpt(p, p.fixed ? null : next))
    }
    apply.textContent = input ? (next === null ? 'Changer partout' : `Changer partout (${k})`) : k ? (k > 1 ? `Changer ces ${k} endroits` : 'Changer cet endroit') : 'Rien de coché'
    apply.disabled = busy || next === null || !k
    if (input) hint.textContent = next === null && input.value.trim() !== old ? 'Cette valeur ne ressemble pas à l’ancienne.' : checked().length ? `Écris la nouvelle valeur : elle ira dans la case et aux endroits cochés (${checked().length} sur ${n}).` : 'Rien de coché : seule la case changera.'
    drawing.soon()
  }
  if (input) {
    input.oninput = () => { typed = input.value; next = replacement(motif, start.text, typed); if (next === old) next = null; refresh(); if (seen) mark() }
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (isPhone()) input.blur(); else if (!apply.disabled) void run() } }
  }

  // ------------------------------------------------------------ aller voir, sans fermer le fil
  const posIn = (p: Place) => { const at = posOf(app.editor.state.doc, p.path); return at === null || app.editor.state.doc.resolve(at).parent.content.size !== p.block.length ? null : at + p.at }
  function mark() {
    const p = seen?.place, at = p && !p.fixed && app.current?.id === p.note ? posIn(p) : null
    showMark(app.editor, p && at !== null && at !== undefined ? { from: at, to: at + p.size, text: next, on: seen!.box.checked } : null)
    drawing.soon()
  }
  function toView(el: Element | null | undefined) {
    if (!el) return
    const q = el.getBoundingClientRect(), a = scroll.getBoundingClientRect(), bottom = isPhone() ? Math.min(a.bottom, panel.getBoundingClientRect().top) : a.bottom
    if (q.top < a.top + 40 || q.bottom > bottom - 40) scroll.scrollTop += q.top - (a.top + (bottom - a.top) * 0.4)
    flash(el)
  }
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
    for (const r of rows) r.el.classList.toggle('cur', r === row)
    panel.classList.add('peek')
    drawNav()
    mark()
    requestAnimationFrame(() => {
      if (gone || seen !== row) return
      if (p.fixed) { const at = [...p.path]; let node = app.editor.state.doc, pos = 0; at.forEach((i, d) => { if (d) pos++; for (let k = 0; k < i; k++) pos += node.child(k).nodeSize; node = node.child(i) }); toView(shownPlace(app.editor.view.nodeDOM(pos) as Element | null)) } else toView(shownPlace(document.querySelector('.fil-old,.fil-here')))
      row.el.scrollIntoView({ block: 'nearest' })
      drawing.weave([], 0.5)
    })
  }
  function back() {
    travel(origin.note)
    seen = null
    for (const r of rows) r.el.classList.remove('cur')
    panel.classList.remove('peek')
    nav.hidden = true
    mark()
    requestAnimationFrame(() => { toView(cellDom()); drawing.draw() })
  }
  function drawNav() {
    const i = seen ? rows.indexOf(seen) : -1, step = (d: number, label: string, cls: string) => { const b = h('button', { type: 'button', class: 'fil-step ' + cls, title: label, innerHTML: ARROW, onclick: () => go(rows[(i + d + rows.length) % rows.length]) }); b.setAttribute('aria-label', label); return b }
    nav.hidden = i < 0
    const home = h('button', { type: 'button', class: 'fil-home', onclick: back }, 'Retour au tableau')
    nav.replaceChildren(home, h('span', { class: 'fil-gap' }), ...(rows.length > 1 ? [step(-1, 'Endroit précédent', 'prev'), h('small', { textContent: `${i + 1} / ${rows.length}` }), step(1, 'Endroit suivant', '')] : []))
  }

  // ------------------------------------------------------------ changer
  async function run() {
    if (busy || next === null || !app.roomToWrite()) return
    const to = checked(), text = next, edits: Edit[] = to.map(({ place: p }) => ({ note: p.note, path: p.path, at: p.at, size: p.size, block: p.block, text }))
    if (input) {
      const c = originAt(), cell = c && gridFrom(c.table).cells[c.row][c.col]
      if (app.current?.id !== origin.note) back()
      const doc = app.editor.state.doc, p = posOf(doc, [...origin.path, 0]), block = p === null ? null : cellText(doc.resolve(p).node(-1))
      if (block === null || block !== start.text || (cell && !cell.plain)) { toast('La case a changé entre-temps : referme le fil et retouche-la.'); return }
      const part = hits(motif, block)[0]
      edits.push({ note: origin.note, path: [...origin.path, 0], at: part?.at ?? 0, size: part?.size ?? block.length, block, text: part ? text : typed.trim() })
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
    const lit = (i: number) => { const r = rows[i]; r.el.classList.add('ok'); r.dot.innerHTML = OK }
    if (seen) to.forEach((r) => lit(rows.indexOf(r))); else await drawing.send(to.map((r) => rows.indexOf(r)), lit)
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
  list.addEventListener('scroll', drawing.soon); refresh()
  // les poignées du tableau se replacent : la note vient de rétrécir
  dispatchEvent(new Event('resize'))
  toView(cellDom())
  // mesuré avant que le panneau glisse : le fil arriverait sinon à côté
  drawing.weave(rows.map((r) => r.el))
  if (!calm()) panel.animate(isPhone() ? [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }] : [{ opacity: 0, transform: 'translateX(14px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' })
  if (isPhone()) (document.activeElement as HTMLElement | null)?.blur()
  else if (input) { input.focus(); input.select() } // ouvert pendant qu'on écrit ailleurs : le curseur reste où il est
}

// ---------------------------------------------------------------- écrire dans les notes
const byNote = (L: Edit[]) => { const m = new Map<string, Edit[]>(); for (const e of L) m.set(e.note, [...(m.get(e.note) ?? []), e]); return m }

/** note par note ; ce qui a changé depuis n'est pas touché. Rend de quoi revenir en arrière */
function write(app: App, edits: Edit[]): { undo: Edit[]; missed: number; away: string[] } {
  const undo: Edit[] = [], away: string[] = []
  let missed = 0
  app.commitEditor()
  for (const [id, L] of byNote(edits)) {
    const n = app.store.get(id)
    if (!n || n.trashed) { missed += L.length; continue }
    if (app.windows?.has(id)) { missed += L.length; away.push(n.title || 'Sans titre'); continue }
    if (app.current?.id === id && !app.atHome && !app.newer) {
      const r = changeOpen(app.editor, L)
      app.commitEditor()
      undo.push(...r.undo); missed += r.missed
      continue
    }
    const r = changeDoc(n.doc, L)
    if (r.undo.length) app.store.update(id, { doc: r.doc })
    undo.push(...r.undo); missed += r.missed
  }
  app.renderSide()
  return { undo, missed, away }
}
const notesOf = (L: Edit[], app: App) => new Set(L.map((e) => e.note).filter((id) => id !== app.current?.id)).size

async function writeAll(app: App, edits: Edit[]): Promise<boolean> {
  // une version de chaque note, avant : même des jours après, on peut revenir
  try { for (const id of byNote(edits).keys()) if (app.store.get(id)) await app.store.snapshot(id, 'Avant « changer partout »') } catch (e) {
    await dialog({ title: 'Rien n’a été changé', body: 'Trame n’a pas pu garder une copie des notes avant : ' + (e instanceof Error ? e.message : String(e)), ok: 'D’accord', cancel: false })
    return false
  }
  const { undo, missed, away } = write(app, edits), k = undo.length, others = notesOf(undo, app)
  const left = away.length ? ` « ${away[0]} » est ouverte dans une autre fenêtre : rien n’y a changé.` : missed ? ` ${plural(missed, 'endroit avait', 'endroits avaient')} changé entre-temps : laissé${missed > 1 ? 's' : ''} tel${missed > 1 ? 's' : ''} quel${missed > 1 ? 's' : ''}.` : ''
  if (!k) { toast('Rien n’a été changé.' + left, 8000); return false }
  const back = async () => {
    if (lastUndo !== back) return
    lastUndo = null
    if (!app.roomToWrite()) return
    const r = write(app, undo)
    toast(r.missed ? `${plural(r.undo.length, 'endroit remis', 'endroits remis')} comme avant. ${plural(r.missed, 'autre a', 'autres ont')} changé depuis : regarde les versions de la note.` : 'Tout est revenu comme avant.', r.missed ? 9000 : 4000)
  }
  lastUndo = back
  toast(`${plural(k, 'endroit mis à jour', 'endroits mis à jour')}${others ? `, dans ${plural(others, 'autre note', 'autres notes')}` : ''}.${left}`, 12000, { label: 'Tout annuler', run: () => void back(), anywhere: true })
  return true
}
