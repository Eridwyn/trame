/**
 * Le schéma d'un tableau, vivant : survoler donne la fiche, toucher un équipement le modifie, le tirer dans un autre
 * VLAN change son VLAN et son adresse, + en ajoute un. Tout s'écrit dans les lignes du tableau.
 */
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import { h, toast } from '../../ui/dom'
import { ctx } from '../context'
import { titlesOf } from './dress'
import { duplicateRows, writeCell } from './edit'
import { whileSame } from './menus'
import { cellPos, type Spot } from './model'
import { netColumns } from './net-rows'
import { freeAfter, nextValue } from './network'
import { textOf, type Seen } from './shapes'
import { series } from './values'
import { figures } from './view'
import { placeCard } from '../../drawing/net/fiche'

interface Here { spot: Spot; seen: Seen }
export interface NetKit {
  editor: Editor
  box: HTMLElement
  find(): Here | null
  /** change le tableau, et chaque valeur glisse vers sa nouvelle place */
  apply(tr: Transaction): void
  carry(e: PointerEvent, card: Element, drop: { find(x: number, y: number): Element | null; scale: number; done(target: Element): void }): void
}
const undoIt = (k: NetKit) => whileSame(k.editor, { label: 'Annuler', anywhere: true, keys: true, run: () => { k.editor.commands.undo() } })
const start = (k: NetKit) => closeHistory(k.editor.state.tr)
/** écrit plusieurs cases en une étape : de la dernière à la première, les places du début restent justes */
function writeAll(k: NetKit, at: Here, cells: { row: number; col: number; text: string }[]) {
  const tr = start(k), kept = cells.filter((c) => at.seen.g.cells[c.row][c.col]?.plain)
  // une image ou un lien vers une note dans la case : on n'écrit jamais par-dessus
  if (kept.length < cells.length) ctx.toast('Une case contient autre chose que du texte : elle n’a pas été changée.')
  for (const c of kept.map((c) => ({ ...c, pos: cellPos(at.spot, c.row, c.col) })).sort((a, b) => b.pos - a.pos)) writeCell(tr, c.pos, c.text)
  k.apply(tr)
}
const rowAt = (table: Spot, row: number) => { let pos = table.pos + 1; for (let i = 0; i < row; i++) pos += table.table.child(i).nodeSize; return pos }

// ---------------------------------------------------------------- fiche à modifier
let shut: (() => void) | null = null
function form(k: NetKit, id: string, by: Element) {
  shut?.()
  const at = k.find(), rows = figures.get(k.box.querySelector('.tv-schema')!)?.built.rows.get(id)
  if (!at || !rows || !k.editor.isEditable) return
  const { g } = at.seen, c = netColumns(at.seen), titles = titlesOf(g), row = rows[0], table = at.spot.table
  const fields = [c.name, c.ip, c.port, c.vlan, c.on].filter((x, i, L) => x >= 0 && L.indexOf(x) === i && g.cells[row][x]?.plain && !g.cells[row][x]?.secret && g.cells[row][x]?.open === undefined).map((col) => ({ col, was: textOf(g, row, col), input: h('input', { type: 'text', class: 'dlg-in', value: textOf(g, row, col), spellcheck: false, autocomplete: 'off', placeholder: nextValue(g, at.seen.d.roles, at.seen.d.off, row, col) ?? '' }) }))
  const same = () => { const now = k.find(); return now && now.spot.table === table ? now : null }
  const done = () => {
    const now = same(), changed = fields.filter((f) => f.input.value.trim() !== f.was)
    shut?.()
    if (!now) { ctx.toast('Le tableau a changé entre-temps. Recommence.'); return }
    if (!changed.length) return
    // le nom porte toutes les lignes de l'équipement ; le reste, seulement la première
    writeAll(k, now, changed.flatMap((f) => (f.col === c.name ? rows : [row]).map((r) => ({ row: r, col: f.col, text: f.input.value.trim() }))))
    ctx.valueChanged?.(cellPos(now.spot, row, changed[0].col), changed[0].was)
  }
  const remove = () => {
    const now = same(), name = textOf(g, row, c.name)
    shut?.()
    if (!now) return
    const tr = start(k), body = g.height - (g.header ? 1 : 0)
    // la dernière ligne se vide au lieu de partir : un tableau garde toujours une ligne
    if (rows.length >= body) for (const f of [...fields].reverse()) writeCell(tr, cellPos(now.spot, row, f.col), '')
    else for (const r of [...rows].reverse()) { const p = rowAt(now.spot, r); tr.delete(p, p + now.spot.table.child(r).nodeSize) }
    k.apply(tr)
    toast(`${name} retiré du schéma et du tableau${rows.length > 1 ? ` (${rows.length} lignes)` : ''}.`, 9000, undoIt(k))
  }
  const box = h('div', { class: 'tv-form' }, ...fields.map((f) => h('label', {}, h('span', { textContent: titles[f.col] || 'Nom' }), f.input)),
    h('footer', {}, h('button', { type: 'button', class: 'btn primary small', textContent: 'Terminé', onclick: done }), h('button', { type: 'button', class: 'btn small tv-remove', textContent: 'Retirer', onclick: remove })))
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', `Modifier ${textOf(g, row, c.name)}`)
  const out = (e: Event) => { if (!box.contains(e.target as Node)) shut?.() }
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut?.() } else if (e.key === 'Enter' && box.contains(e.target as Node) && (e.target as Element).tagName === 'INPUT') { e.preventDefault(); done() } }
  shut = () => { shut = null; document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key, true); box.remove() }
  document.body.append(box)
  placeCard(box, by.getBoundingClientRect())
  document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', key, true)
  if (matchMedia('(pointer:fine)').matches) fields[0]?.input.select()
}

// ---------------------------------------------------------------- ajouter, changer de VLAN
function add(k: NetKit, zone: string) {
  const at = k.find(), z = figures.get(k.box.querySelector('.tv-schema')!)?.built.zones.get(zone)
  if (!at || !z || !k.editor.isEditable) return
  const { g } = at.seen, c = netColumns(at.seen), old = at.spot.table
  const tr = duplicateRows(start(k), at.spot, z.row, z.row)
  if (!tr) return
  const table = tr.doc.nodeAt(at.spot.pos)!, spot = { table, pos: at.spot.pos }, row = z.row + 1
  if (table.childCount !== old.childCount + 1) return
  const names = new Set(g.cells.map((_, r) => textOf(g, r, c.name))), next = series([textOf(g, z.row, c.name)])
  let name = ''
  for (let i = 0; i < 199 && !next.same && !name; i++) { const v = next.at(i); if (v && !names.has(v)) name = v }
  const ports = new Set(g.cells.map((_, r) => textOf(g, r, c.port))), port = c.port < 0 ? null : series([textOf(g, z.row, c.port)])
  let free = ''
  for (let i = 0; i < 99 && port && !port.same && !free; i++) { const v = port.at(i); if (v && !ports.has(v)) free = v }
  const put = new Map<number, string>([[c.name, name || 'Nouveau'], [c.ip, c.ip >= 0 ? freeAfter(g, c.ip, textOf(g, z.row, c.ip)) ?? '' : ''], [c.port, free]])
  // la copie garde le VLAN et le switch ; le reste (notes, dates…) ne vaut que pour l'autre machine
  for (let col = g.width - 1; col >= 0; col--) if (col !== c.vlan && col !== c.on) writeCell(tr, cellPos(spot, row, col), put.get(col) ?? '')
  k.apply(tr)
  toast(`${name || 'Équipement'} ajouté au schéma et au tableau.`, 6000, undoIt(k))
}
function moveTo(k: NetKit, id: string, zone: string) {
  const at = k.find(), built = figures.get(k.box.querySelector('.tv-schema')!)?.built, z = built?.zones.get(zone), rows = built?.rows.get(id)
  if (!at || !z || !rows) return
  const { g } = at.seen, c = netColumns(at.seen), row = rows[0], name = textOf(g, row, c.name), old = c.ip >= 0 ? textOf(g, row, c.ip) : ''
  const ip = c.ip >= 0 && old ? freeAfter(g, c.ip, textOf(g, z.row, c.ip)) : null, cells = [...(c.vlan >= 0 && z.vlan ? [{ row, col: c.vlan, text: z.vlan }] : []), ...(ip ? [{ row, col: c.ip, text: ip }] : [])]
  if (!cells.length) return
  writeAll(k, at, cells)
  toast(`${name}${z.vlan ? ` passe en VLAN ${z.vlan}` : ' change de réseau'}${ip ? `, adresse ${ip.split('/')[0]}` : ''}.`, 7000, undoIt(k))
  if (ip) ctx.valueChanged?.(cellPos({ table: k.editor.state.doc.nodeAt(at.spot.pos)!, pos: at.spot.pos }, row, c.ip), old)
}

let card: HTMLElement | null = null
const hideCard = () => { if (card) card.hidden = true }
/** pose les gestes sur le schéma qu'on vient de dessiner */
export function wireNet(k: NetKit) {
  hideCard() // l'équipement survolé vient d'être redessiné
  const box = k.box.querySelector<HTMLElement>('.tv-schema'), f = box && figures.get(box), svg = box?.querySelector('svg')
  if (!box || !f || !svg) return
  const parts = [...svg.children], zones = f.parts.flatMap((p, i) => (p.kind === 'zone' ? [{ id: p.id, el: parts[i] }] : []))
  let carried = false
  const say = (el: Element, id: string) => {
    if (carried) return
    if (!card) { card = h('div', { class: 'netcard' }); card.setAttribute('role', 'tooltip'); document.body.append(card); addEventListener('scroll', hideCard, true) }
    card.innerHTML = f.card(id)
    card.hidden = false
    placeCard(card, el.getBoundingClientRect())
  }
  f.parts.forEach((p, i) => {
    const el = parts[i] as SVGGElement
    if (p.kind !== 'node') return
    const rows = f.built.rows.get(p.id)
    el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !document.querySelector('.tv-form')) say(el, p.id) })
    el.addEventListener('pointerleave', hideCard)
    // un switch déduit du tableau n'a pas de ligne à lui : rien à modifier
    if (!rows) return
    el.classList.add('tv-device')
    el.setAttribute('tabindex', '0'); el.setAttribute('role', 'button'); el.setAttribute('aria-label', `Modifier ${f.built.doc.els.find((e) => e.id === p.id)?.p?.name ?? ''}`)
    el.addEventListener('click', () => { if (carried) return; hideCard(); form(k, p.id, el) })
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); form(k, p.id, el) } })
    const home = f.built.doc.els.find((e) => e.id === p.id)?.zn
    if (zones.length > 1 && home) el.addEventListener('pointerdown', (e) => {
      carried = false
      k.carry(e, el, {
        scale: svg.getBoundingClientRect().width / f.w,
        find: (x, y) => { carried = true; hideCard(); const z = zones.find((q) => { const r = q.el.getBoundingClientRect(); return x > r.left && x < r.right && y > r.top && y < r.bottom }); return z && z.id !== home ? z.el : null },
        done: (t) => { const z = zones.find((q) => q.el === t); if (z) moveTo(k, p.id, z.id) },
      })
      const end = () => { setTimeout(() => { carried = false }, 90); removeEventListener('pointerup', end); removeEventListener('pointercancel', end) }
      addEventListener('pointerup', end); addEventListener('pointercancel', end)
    })
  })
  for (const z of zones) {
    const q = f.corners.get(z.id)!, b = h('button', { type: 'button', class: 'tv-plus', title: 'Ajouter un équipement ici', textContent: '+', onclick: () => add(k, z.id) })
    b.setAttribute('aria-label', 'Ajouter un équipement ici')
    b.style.left = `${q.x}%`; b.style.top = `${q.y}%`
    svg.parentElement!.append(b)
  }
}
