/** Menus d'un tableau : ligne, colonne, tri, filtre, type de colonne. Chaque action est une seule étape de Ctrl+Z. */
import type { Editor } from '@tiptap/core'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import { CellSelection } from '@tiptap/pm/tables'
import { dialog, h, popMenu, toast } from '../../ui/dom'
import { ctx } from '../context'
import { allow } from '../../secret/gate'
import { CLEARED } from '../../secret/keep'
import { MARK } from '../../secret/words'
import { columnKeys, type Role } from './options'
import { blurredColumns, EMPTY_LABEL, lostBlur, rolesOf, statesOf, titlesOf, valuesOf } from './dress'
import { applyFill, clearSeen, duplicateRows, hiddenOf, keyOf, moveBlock, optionsOf, pick, planFill, setOptions, sortBy, writeCell } from './edit'
import { cellPos, gridFrom, isOwn, shownGrid, zoneOf, type Spot, type Zone } from './model'
import { fillBelow } from './network'
import { widen } from './widths'
import { fullDate, today, writeDate, sayDate, toDate } from './values'

type Items = Parameters<typeof popMenu>[2]
export type Anchor = { x: number; y: number }
export const under = (el: Element): Anchor => { const q = el.getBoundingClientRect(); return { x: q.left, y: q.bottom + 4 } }
export const ROLE_NAMES: Record<Role, string> = { texte: 'Texte simple', prix: 'Prix', qte: 'Nombre', date: 'Date', fait: 'Case à cocher', qui: 'Personne', etat: 'État', ip: 'Adresse IP', port: 'Port', vlan: 'VLAN', nom: 'Équipement' }
const lower = (r: Role) => ROLE_NAMES[r].replace(/^[A-ZÉ](?=[a-zé])/, (x) => x.toLowerCase())
/** proposés à la main ; les autres se reconnaissent au contenu */
const CHOICES: Role[] = ['prix', 'qte', 'date', 'fait', 'qui', 'etat', 'texte']

/** chaque geste est une étape à part : Ctrl+Z n'emporte pas ce qu'on venait d'écrire */
const send = (editor: Editor, tr: Transaction) => editor.view.dispatch(closeHistory(tr))
type Action = { label: string; run: () => void; anywhere?: boolean; valid?: () => boolean; keys?: boolean }
/** un bouton de message n'agit que si rien n'a été écrit depuis : sinon il déferait autre chose */
export const whileSame = (e: Editor, a: Action): Action => { const doc = e.state.doc; return { keys: false, ...a, valid: () => e.state.doc === doc } }
const undo = (e: Editor) => whileSame(e, { label: 'Annuler', run: () => { e.commands.undo() }, anywhere: true, keys: true })
const STALE = 'Le tableau a changé entre-temps. Recommence.'
/** ce tableau est-il toujours celui qu'on avait sous les yeux ? (autre note ouverte, note mise à jour par la synchro…) */
export const fresh = (e: Editor, s: Spot) => { const ok = e.isEditable && e.state.doc.nodeAt(s.pos) === s.table; if (!ok) ctx.toast(STALE); return ok }
/** menu d'un tableau : aucune de ses actions ne s'applique à un autre que lui */
function menu(editor: Editor, s: Spot, at: Anchor, items: Items) {
  popMenu(at.x, at.y, items.map((it) => it && { ...it, act: () => { if (fresh(editor, s)) it.act() } }))
}
const spot = (state: EditorState, pos: number): Spot | null => { const table = state.doc.nodeAt(pos); return table?.type.name === 'table' ? { table, pos } : null }
const MERGED = 'Une case fusionnée serait coupée en deux. Scinde-la d’abord.'
const plural = (n: number, one: string, many: string) => (n > 1 ? many.replace('#', String(n)) : one)
export const roleOf = (s: Spot, col: number) => (optionsOf(s.table).modern ? rolesOf(gridFrom(s.table), optionsOf(s.table))[col] : null)

/** applique, ou dit pourquoi ce n'est pas possible */
export function apply(editor: Editor, tr: Transaction | null, message = MERGED): boolean {
  if (!tr) { ctx.toast(message); return false }
  send(editor, tr.scrollIntoView())
  return true
}
export function choose(editor: Editor, s: Spot, r0: number, c0: number, r1: number, c1: number) {
  send(editor, pick(editor.state.tr, s.pos, r0, c0, r1, c1))
  editor.view.focus()
}
const caretIn = (editor: Editor, pos: number, row: number, col: number) => {
  const s = spot(editor.state, pos)
  if (!s) return
  const at = cellPos(s, Math.min(row, gridFrom(s.table).height - 1), Math.min(col, gridFrom(s.table).width - 1)), { tr } = editor.state
  send(editor, tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1), 1)).scrollIntoView())
  editor.view.focus()
}
export function insertLine(editor: Editor, s: Spot, row: boolean, at: number) {
  const g = gridFrom(s.table), before = at < (row ? g.height : g.width), ref = before ? at : at - 1
  const c = editor.chain().command(({ tr }) => { pick(closeHistory(tr), s.pos, row ? ref : 0, row ? 0 : ref); return true })
  // sous l'en-tête, la nouvelle ligne est une ligne ordinaire
  if (row) (before && !(g.header && at === 1) ? c.addRowBefore() : before ? c.command(({ tr }) => { pick(tr, s.pos, 0, 0); return true }).addRowAfter() : c.addRowAfter()).run()
  else (before ? c.addColumnBefore() : c.addColumnAfter()).run()
  caretIn(editor, s.pos, row ? at : 0, row ? 0 : at)
}

export function sort(editor: Editor, s: Spot, col: number, dir: 1 | -1) {
  if (!apply(editor, sortBy(editor.state.tr, s, col, dir), 'Ce tableau a des cases fusionnées en hauteur. Scinde-les avant de trier.')) return
  caretIn(editor, s.pos, 0, col)
  toast(`Trié par « ${titlesOf(gridFrom(s.table))[col] || `colonne ${col + 1}`} ».`, 5000, undo(editor))
}

/** cases à cocher : les valeurs de la colonne, à garder ou à masquer */
export async function filter(editor: Editor, s: Spot, col: number) {
  const g = gridFrom(s.table), key = keyOf(s.table, col), title = titlesOf(g)[col]
  if (g.cells.some((r) => r.some((c) => c && c.rows > 1))) { ctx.toast('Ce tableau a des cases fusionnées en hauteur. Scinde-les avant de filtrer.'); return }
  const values = valuesOf(g, col), off = new Set(optionsOf(s.table).hidden.get(key)), list = h('div', { class: 'tr-filter' }), boxes: HTMLInputElement[] = []
  for (const { value, count } of values) {
    const i = h('input', { type: 'checkbox', checked: !off.has(value) })
    boxes.push(i)
    list.append(h('label', {}, i, h('span', { textContent: value || EMPTY_LABEL }), h('small', { textContent: String(count) })))
  }
  const all = h('button', { type: 'button', class: 'btn small', textContent: 'Tout cocher', onclick: () => { for (const b of boxes) b.checked = true } })
  const none = h('button', { type: 'button', class: 'btn small', textContent: 'Tout décocher', onclick: () => { for (const b of boxes) b.checked = false } })
  const said = h('p', { class: 'tr-filter-say' })
  const ok = await dialog({
    title: title ? `Lignes à montrer : ${title}` : 'Lignes à montrer', body: h('div', {}, h('div', { class: 'tr-filter-all' }, all, none), list, said), ok: 'Filtrer',
    validate: () => { if (boxes.some((b) => b.checked)) return true; said.textContent = 'Coche au moins une valeur.'; return false },
  })
  if (!ok || !fresh(editor, s)) return
  send(editor, setOptions(editor.state.tr, s, (o) => { const v = values.filter((_, i) => !boxes[i].checked).map((x) => x.value); if (v.length) o.hidden.set(key, v); else o.hidden.delete(key) }))
  // le curseur ne reste pas dans une ligne masquée
  caretIn(editor, s.pos, 0, col)
}
export const showAll = (editor: Editor, s: Spot) => send(editor, setOptions(editor.state.tr, s, (o) => o.hidden.clear()))

export function setRole(editor: Editor, s: Spot, col: number, role: Role | null) {
  const key = keyOf(s.table, col), was = roleOf(s, col)
  send(editor, setOptions(editor.state.tr, s, (o) => { if (role) o.roles.set(key, role); else o.roles.delete(key) }))
  if (role === 'texte' && was && was !== 'texte') toast('Colonne laissée en texte. Trame ne la devinera plus.', 5000, undo(editor))
}
export function roleMenu(editor: Editor, s: Spot, col: number, at: Anchor) {
  const set = optionsOf(s.table).roles.get(keyOf(s.table, col)), o = optionsOf(s.table)
  o.roles.delete(keyOf(s.table, col))
  const guess = rolesOf(gridFrom(s.table), o)[col], tick = (on: boolean) => (on ? '✓ ' : '')
  menu(editor, s, at, [
    { label: `${tick(!set)}D’après le titre (${guess ? lower(guess) : 'texte'})`, act: () => setRole(editor, s, col, null) }, null,
    ...CHOICES.map((r) => ({ label: tick(set === r) + ROLE_NAMES[r], act: () => setRole(editor, s, col, r) })),
  ])
}

const sortItems = (editor: Editor, s: Spot, col: number): Items => {
  const role = roleOf(s, col), n = role === 'prix' || role === 'qte' || role === 'ip' || role === 'vlan'
  const [up, down] = n ? ['du plus petit au plus grand', 'du plus grand au plus petit'] : role === 'date' ? ['de la plus proche à la plus lointaine', 'de la plus lointaine à la plus proche'] : ['de A à Z', 'de Z à A']
  return [{ label: `Trier les lignes ${up}`, act: () => sort(editor, s, col, 1) }, { label: `Trier les lignes ${down}`, act: () => sort(editor, s, col, -1) }]
}
/** « Remplir en dessous » : les cases vides qui suivent, avec les valeurs qu'elles auront */
const fillItems = (editor: Editor, s: Spot, col: number): Items => {
  if (!optionsOf(s.table).modern) return []
  const cells = isBlurred(s, col) ? [] : fillBelow(shownGrid(s.table), rolesOf(gridFrom(s.table), optionsOf(s.table)), hiddenOf(s.table), col), last = cells.at(-1)
  if (!last) return []
  const show = cells.slice(0, 2).map((c) => c.text).join(', ')
  return [{ label: `Remplir en dessous : ${show}${cells.length > 2 ? '…' : ''}`, act: () => {
    const z: Zone = { ...s, r0: cells[0].row, r1: last.row, c0: col, c1: col }
    send(editor, pick(applyFill(editor.state.tr, z, { cells: cells.map((c) => ({ ...c, col, from: null })), full: false, smart: true }), s.pos, z.r0, col, z.r1, col))
    editor.view.focus()
    toast(plural(cells.length, 'Case remplie.', '# cases remplies.'), 5000, undo(editor))
  } }, null]
}
const isBlurred = (s: Spot, col: number) => !!blurredColumns(gridFrom(s.table), optionsOf(s.table))[col]
/** floute une colonne, ou la remet au clair (après vérification si l'option le demande) */
export async function setBlur(editor: Editor, s: Spot, col: number, on: boolean, only = false) {
  if (!on && !(await allow())) return
  if (!fresh(editor, s)) return
  const key = keyOf(s.table, col), keys = columnKeys(titlesOf(gridFrom(s.table)))
  const tr = editor.state.tr.setMeta(CLEARED, !on || only)
  // des passages floutés un à un dans la colonne (collés, par exemple) s'éclaircissent avec elle
  if (!on) gridFrom(s.table).cells.forEach((row, r) => { const x = row[col]; if (x?.open !== undefined && x.row === r) { const at = cellPos(s, r, col); tr.removeMark(at + 1, at + s.table.child(x.row).child(x.index).nodeSize - 1, tr.doc.type.schema.marks[MARK]) } })
  send(editor, setOptions(tr, s, (o) => {
    if (only) for (const k of [...o.blur]) if (!keys.includes(k)) o.blur.delete(k)
    if (on) { o.blur.add(key); o.clear.delete(key); o.hidden.delete(key) } else { o.blur.delete(key); o.clear.add(key) }
  }))
  toast(on ? 'Colonne floutée. Un clic sur une case la montre un instant.' : 'Colonne remise au clair.', 5000, undo(editor))
}
const blurItems = (editor: Editor, s: Spot, col: number, on: boolean): Items => [
  ...(lostBlur(gridFrom(s.table), optionsOf(s.table)) ? [{ label: 'Flouter seulement cette colonne', act: () => void setBlur(editor, s, col, true, true) }] : []),
  { label: on ? 'Ne plus flouter la colonne' : 'Flouter la colonne', act: () => void setBlur(editor, s, col, !on) },
]
/** l'ancien aspect ne connaît pas les colonnes floutées : chaque texte garde alors son propre flou */
function keepBlur(tr: Transaction, s: Spot): Transaction {
  const g = gridFrom(s.table), off = blurredColumns(g, optionsOf(s.table)), mark = tr.doc.type.schema.marks[MARK].create()
  g.cells.forEach((row, r) => row.forEach((x, c) => { if (x && off[c] && x.row === r && (r > 0 || !g.header)) { const at = cellPos(s, r, c); tr.addMark(at + 1, at + s.table.child(x.row).child(x.index).nodeSize - 1, mark) } }))
  return tr
}
const typeItems = (editor: Editor, s: Spot, col: number, at: Anchor): Items => {
  if (!optionsOf(s.table).modern) return []
  const role = roleOf(s, col), on = optionsOf(s.table).hidden.has(keyOf(s.table, col)), blurred = isBlurred(s, col)
  return [
    ...blurItems(editor, s, col, blurred),
    // la fenêtre du filtre liste les valeurs : pas celles d'une colonne floutée
    ...(blurred ? [] : [{ label: on ? '✓ Filtrer…' : 'Filtrer…', act: () => void filter(editor, s, col) }]),
    ...(on ? [{ label: 'Tout afficher', act: () => showAll(editor, s) }] : []), null,
    ...(role && role !== 'texte' ? [{ label: `Laisser en texte (${lower(role)} reconnu)`, act: () => setRole(editor, s, col, 'texte') }] : []),
    ...(blurred ? [] : [{ label: 'Type de la colonne…', act: () => roleMenu(editor, s, col, at) }]),
  ]
}
/** la petite flèche d'un titre de colonne */
export const titleMenu = (editor: Editor, s: Spot, col: number, at: Anchor) => menu(editor, s, at, [...fillItems(editor, s, col), ...sortItems(editor, s, col), ...typeItems(editor, s, col, at)])

export function lineMenu(editor: Editor, z: Zone, row: boolean, at: Anchor) {
  const g = gridFrom(z.table), [a, b] = row ? [z.r0, z.r1] : [z.c0, z.c1], n = b - a + 1, last = (row ? g.height : g.width) - 1, first = row && g.header ? 1 : 0
  const move = (to: number) => () => { apply(editor, moveBlock(editor.state.tr, z, row, a, b, to)); editor.view.focus() }
  const clear = { label: 'Vider', act: () => { apply(editor, clearSeen(editor.state.tr, z)); editor.view.focus() } }
  const items: Items = row ? [
    ...(a > 0 || !g.header ? [{ label: 'Insérer une ligne au-dessus', act: () => insertLine(editor, z, true, a) }] : []),
    { label: 'Insérer une ligne en dessous', act: () => insertLine(editor, z, true, b + 1) },
    ...(a >= first ? [{ label: plural(n, 'Dupliquer', 'Dupliquer les # lignes'), act: () => { apply(editor, duplicateRows(editor.state.tr, z, a, b), 'Scinde d’abord les cases fusionnées de cette ligne.') } }] : []), null,
    ...(a > first ? [{ label: 'Monter', act: move(a - 1) }] : []), ...(a >= first && b < last ? [{ label: 'Descendre', act: move(b + 2) }] : []), null,
    clear, { label: plural(n, 'Supprimer la ligne', 'Supprimer les # lignes'), danger: true, act: () => { editor.chain().focus().deleteRow().run(); toast(plural(n, 'Ligne supprimée.', 'Lignes supprimées.'), 5000, undo(editor)) } },
  ] : [
    ...(n === 1 ? [...fillItems(editor, z, a), ...sortItems(editor, z, a), ...typeItems(editor, z, a, at), null] : []),
    { label: 'Insérer une colonne à gauche', act: () => insertLine(editor, z, false, a) }, { label: 'Insérer une colonne à droite', act: () => insertLine(editor, z, false, b + 1) }, null,
    ...(n === 1 && matchMedia('(pointer:coarse)').matches ? [{ label: 'Plus large', act: () => widen(editor, z, a, 48) }, { label: 'Moins large', act: () => widen(editor, z, a, -48) }, null] : []),
    ...(a > 0 ? [{ label: 'Vers la gauche', act: move(a - 1) }] : []), ...(b < last ? [{ label: 'Vers la droite', act: move(b + 2) }] : []), null,
    clear, { label: plural(n, 'Supprimer la colonne', 'Supprimer les # colonnes'), danger: true, act: () => { editor.chain().focus().deleteColumn().run(); toast(plural(n, 'Colonne supprimée.', 'Colonnes supprimées.'), 5000, undo(editor)) } },
  ]
  menu(editor, z, at, items)
}

// ---------------------------------------------------------------- valeurs proposées
export const canPick = (role: Role | null) => role === 'etat' || role === 'qui' || role === 'date'
const g0 = (s: Spot, row: number, col: number) => gridFrom(s.table).cells[row][col]
export function pickMenu(editor: Editor, s: Spot, row: number, col: number, by: Element, write?: (v: string) => void) {
  if (g0(s, row, col)?.plain === false) { ctx.toast('Cette case contient autre chose que du texte : écris dedans directement.'); return }
  const g = shownGrid(s.table), role = roleOf(s, col), cur = g.cells[row][col]?.text.trim() ?? '', at = under(by)
  const set = (v: string) => () => { if (write) { write(v); return } send(editor, writeCell(editor.state.tr, cellPos(s, row, col), v)); editor.view.focus() }
  const clear: Items = cur ? [null, { label: 'Effacer', act: set('') }] : []
  if (role === 'date') {
    const t = today(), monday = toDate('lundi')!
    menu(editor, s, at, [
      { label: `Aujourd’hui (${sayDate(t, { weekday: 'long' })})`, act: set(writeDate(t)) }, { label: `Demain (${sayDate(t + 1, { weekday: 'long' })})`, act: set(writeDate(t + 1)) },
      { label: `Lundi (${sayDate(monday, { day: 'numeric', month: 'long' })})`, act: set(writeDate(monday)) },
      { label: 'Choisir une date…', act: () => void askDate(fullDate(cur) ?? t).then((n) => { if (n !== null && fresh(editor, s)) set(writeDate(n))() }) }, ...clear,
    ])
    return
  }
  const list = role === 'etat' ? statesOf(g, col) : valuesOf(g, col).map((v) => v.value).filter(Boolean)
  if (!list.length) { ctx.toast('Écris un premier nom : il sera proposé ici ensuite.'); return }
  menu(editor, s, at, [...list.map((v) => ({ label: (v === cur ? '✓ ' : '') + v, act: set(v) })), ...clear])
}
async function askDate(n: number): Promise<number | null> {
  const i = h('input', { type: 'date', class: 'dlg-in', value: new Date(n * 864e5).toISOString().slice(0, 10) })
  i.setAttribute('aria-label', 'Date')
  return (await dialog({ title: 'Choisir une date', body: i, focus: i, ok: 'OK' })) ? fullDate(i.value) : null
}

export function totalMenu(editor: Editor, s: Spot, by: Element) {
  const cur = optionsOf(s.table).total, at = under(by)
  menu(editor, s, at, ([['sum', 'Total'], ['avg', 'Moyenne'], ['min', 'Le moins cher'], ['no', 'Ne rien afficher']] as const).map(([k, l]) => ({ label: (cur === k ? '✓ ' : '') + l, act: () => send(editor, setOptions(editor.state.tr, s, (o) => { o.total = k })) })))
}

// ---------------------------------------------------------------- suite et menu général
/** « Continuer la suite » : les premières cases remplies de la zone choisie servent de modèle pour celles du dessous */
export function continueSeries(editor: Editor) {
  const z = zoneOf(editor.state)
  if (!z) return
  const g = gridFrom(z.table), off = hiddenOf(z.table), rows: number[] = []
  const end = z.r1 > z.r0 ? z.r1 : g.height - 1
  for (let r = z.r0; r <= end; r++) if (!off[r]) rows.push(r)
  const empty = (r: number) => { for (let c = z.c0; c <= z.c1; c++) if (g.cells[r][c]?.text.trim()) return false; return true }
  const at = rows.findIndex(empty), n = at < 0 ? (z.r1 > z.r0 ? 1 : 0) : at
  if (!n) { ctx.toast(at === 0 ? 'Écris d’abord la première valeur.' : 'Il n’y a pas de case vide en dessous.'); return }
  // sans zone choisie, on s'arrête à la première case déjà remplie
  let stop = end
  if (z.r1 === z.r0) for (const r of rows.slice(n)) { if (!empty(r)) break; stop = r }
  fill(editor, { ...z, r1: rows[n - 1] }, stop, z.c1)
}
export function fill(editor: Editor, z: Zone, row: number, col: number, copy = false) {
  const f = planFill(z, row, col, copy)
  if (!f.cells.length) return
  const tr = applyFill(editor.state.tr, z, f)
  pick(tr, z.pos, Math.min(z.r0, row), Math.min(z.c0, col), Math.max(z.r1, row), Math.max(z.c1, col))
  send(editor, tr)
  editor.view.focus()
  if (f.full && !copy) toast('La suite s’arrête là : les dernières cases n’ont pas changé.', 5000)
  else if (f.smart && !copy) toast('Suite continuée.', 6000, whileSame(editor, { label: 'Copier à l’identique', run: () => { editor.commands.undo(); const now = spot(editor.state, z.pos); if (now) fill(editor, { ...z, table: now.table }, row, col, true) } }))
}

export const isModern = (editor: Editor) => { const z = zoneOf(editor.state); return !!z && optionsOf(z.table).modern }
export function tableMenu(editor: Editor, by: Element) {
  const z = zoneOf(editor.state), s = editor.state.selection
  if (!z || !isOwn(z.table)) return
  const at = under(by), g = gridFrom(z.table), modern = optionsOf(z.table).modern, one = z.c0 === z.c1, run = (f: () => unknown) => () => { f(); editor.view.focus() }
  const c = () => editor.chain().focus(), attrs = z.table.attrs, hasWidth = z.table.firstChild?.firstChild?.attrs.colwidth
  const whole = (row: boolean) => () => { choose(editor, z, row ? z.r0 : 0, row ? 0 : z.c0, row ? z.r1 : g.height - 1, row ? g.width - 1 : z.c1); const n = zoneOf(editor.state); if (n) lineMenu(editor, n, row, at) }
  menu(editor, z, at, [
    { label: 'Ligne…', act: whole(true) }, { label: 'Colonne…', act: whole(false) },
    { label: 'Continuer la suite', act: () => continueSeries(editor) },
    ...(one && !modern ? sortItems(editor, z, z.c0) : []), null,
    { label: 'Première ligne en en-tête', act: run(() => c().toggleHeaderRow().run()) }, { label: 'Première colonne en en-tête', act: run(() => c().toggleHeaderColumn().run()) }, null,
    { label: (attrs.align === 'center' ? '✓ ' : '') + 'Centrer le tableau dans la page', act: run(() => c().updateAttributes('table', { align: attrs.align === 'center' ? null : 'center' }).run()) },
    ...(hasWidth ? [{ label: 'Largeurs automatiques', act: () => resetWidths(editor, z) }] : []),
    { label: 'Contenu en haut des cases', act: run(() => c().setCellAttribute('valign', null).run()) }, { label: 'Contenu au milieu des cases', act: run(() => c().setCellAttribute('valign', 'middle').run()) }, { label: 'Contenu en bas des cases', act: run(() => c().setCellAttribute('valign', 'bottom').run()) }, null,
    { label: modern ? 'Revenir à l’ancien aspect' : 'Passer au nouvel aspect', act: () => { send(editor, setOptions(modern ? keepBlur(editor.state.tr, z) : editor.state.tr, z, (o) => { o.modern = !modern; if (modern) { o.blur.clear(); o.clear.clear() } })); toast(modern ? 'Ancien aspect.' : 'Nouvel aspect.', 5000, undo(editor)); if (!(s instanceof CellSelection)) editor.view.focus() } },
    { label: 'Supprimer le tableau', danger: true, act: () => { c().deleteTable().run(); toast('Tableau supprimé.', 5000, undo(editor)) } },
  ])
}
function resetWidths(editor: Editor, s: Spot) {
  const { tr } = editor.state
  s.table.descendants((n, p) => { if (/^table(Cell|Header)$/.test(n.type.name)) { if (n.attrs.colwidth) tr.setNodeMarkup(s.pos + 1 + p, undefined, { ...n.attrs, colwidth: null }); return false } return true })
  send(editor, tr)
}
