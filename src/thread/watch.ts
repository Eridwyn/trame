/**
 * Le fil, côté note : un petit brin sous la valeur touchée (case, phrase, commande) quand elle vit aussi ailleurs. Quand
 * on vient de la changer, le panneau (panel.ts, chargé à ce moment-là) s'ouvre pour une case ; partout ailleurs, et après
 * un schéma modifié, c'est encore le brin qui le propose. Rien n'est marqué au repos.
 */
import type { JSONContent } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { CellSelection } from '@tiptap/pm/tables'
import type { App } from '../ui/app'
import { $, h, toast } from '../ui/dom'
import { ctx } from '../editor/context'
import { isPhone } from '../ui/phone'
import { F } from '../ui/search'
import { blurredColumns, isHead, rolesOf } from '../editor/table/dress'
import { optionsOf } from '../editor/table/edit'
import { cellAround, currentCell, gridFrom, isOwn, shownGrid } from '../editor/table/model'
import { pathOf } from './change'
import { BAR } from '../secret/words'
import { allow, isOpen } from '../secret/gate'
import { MAX_PLACES, motifOf, placesIn, replacement, secretTexts, type Motif, type Origin, type Place } from './find'
import { foundIn, machines, moveOf, netMotif, sized, type Machine, type Move } from './net'
import { followText } from './writing'
import { nameOf, projectOf, sameScope } from '../projets/projets'
import { doubtFolders, strangers, type Places } from '../projets/scope'

export const THREAD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17c5 0 4-10 9-10s3 7 7 7"/><circle cx="4" cy="17" r="2.2"/><circle cx="20" cy="14" r="2.2"/></svg>'
const HELLO = 'trame-fil-vu'
export const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

export interface Start { origin: Origin; motif: Motif; /** texte entier de la case, et la valeur suivie dedans */ text: string; /** schéma : masque de la carte */ bits?: number; /** floutée là d'où l'on part : ni l'ancienne ni la nouvelle valeur ne se montre */ hidden?: boolean; /** plusieurs adresses changées d'un coup dans un schéma */ swaps?: { start: Start; now: string }[] }
/** la case à cette position est-elle de celles qu'on suit ? `text` : ce qu'elle contenait avant */
export function startAt(doc: PMNode, at: number, note: string, text?: string): Start | null {
  if (!/^table(Cell|Header)$/.test(doc.nodeAt(at)?.type.name ?? '')) return null
  const c = cellAround(doc.resolve(at + 1))
  if (!c || !isOwn(c.table) || !optionsOf(c.table).modern) return null
  const g = gridFrom(c.table), x = g.cells[c.row][c.col]
  if (!x?.plain || isHead(g, c.row)) return null
  const hidden = x.open !== undefined || blurredColumns(g, optionsOf(c.table))[c.col]
  const roles = rolesOf(g, optionsOf(c.table)), key = roles.findIndex((r) => r === null || r === 'nom' || r === 'texte'), isKey = c.col === key
  const v = text ?? x.text, motif = motifOf(roles[c.col], v, isKey)
  if (!motif) return null
  const seen = shownGrid(c.table), name = (r: number) => (key < 0 ? '' : seen.cells[r][key]?.text.trim().replace(BAR, '') ?? '')
  const me = isKey ? (hidden ? '' : v.trim()) : name(c.row)
  const others = isKey ? [] : [...new Set(g.cells.map((_, r) => (isHead(g, r) || r === c.row ? '' : name(r))))].filter((n) => n.length > 2 && n.toLowerCase() !== me.toLowerCase())
  return { origin: { note, path: pathOf(doc, at), me, isKey, others }, motif, text: v, ...(hidden ? { hidden } : {}) }
}
/** le réseau que ces valeurs viennent de quitter, et celui où elles vont : toutes les autres peuvent suivre. Une donnée floutée reste seule : montrer son réseau la dirait presque. */
export function moveFor(start: Start, typed: string): Move | null {
  const S = start.swaps ?? [{ start, now: typed }]
  if (start.motif.kind !== 'ip' || S.some((x) => x.start.hidden)) return null
  const L = S.map((x) => moveOf(x.start.text, x.now, x.start.bits)), a = L[0]
  return a && L.every((b) => b && b.from.n === a.from.n && b.to.n === a.to.n && b.from.bits === a.from.bits && b.to.bits === a.to.bits) ? { ...a, whole: L.every((b) => b!.whole) } : null
}

const frame = () => new Promise<void>((r) => { setTimeout(r) })
/** données des schémas d'une note, pour y chercher ce que l'image ne montre pas (passerelle, route) */
const inks = new WeakMap<JSONContent, string[]>()
const inksOf = (doc: JSONContent) => {
  let L = inks.get(doc)
  if (!L) { const out: string[] = [], walk = (n: JSONContent) => { if (n.type === 'drawing' && typeof n.attrs?.src === 'string') out.push(n.attrs.src); n.content?.forEach(walk) }; walk(doc); inks.set(doc, L = out) }
  return L
}
/** ce qui est flouté dans une note, gardé tant qu'elle ne change pas */
const secrets = new WeakMap<JSONContent, string[]>()
const secretsIn = (doc: JSONContent) => { let L = secrets.get(doc); if (!L) secrets.set(doc, L = secretTexts(doc)); return L }
/** rend la main à l'écran toutes les 10 ms ; faux : plus la peine */
const pacer = (alive: () => boolean) => { let end = performance.now() + 10; return async () => { if (performance.now() < end) return true; await frame(); end = performance.now() + 10; return alive() } }
/** à la portée du fil, ou dit en bas de la liste : de quoi proposer quelque chose */
export const worth = (L: Places | null | undefined): L is Places => !!L && (L.length > 0 || !!L.veiled || [...L.aside ?? []].some(([p]) => p))
const others = (L: Places) => [...L.aside ?? []].map(([p]) => p).filter(Boolean).map(nameOf).slice(0, 2).join(' et ')
/** l'étiquette quand rien n'est à changer tout de suite */
export const aloof = (L: Places) => (L.veiled ? 'Vérifier aussi ce qui est flouté' : `Vit aussi chez ${others(L)}`)
/** ce que le fil dit d'un endroit flouté, ou en clair quand on part d'une donnée floutée */
function veil(L: Place[], hidden: boolean) {
  for (const p of L) {
    if (hidden) { p.veil = true; if (!p.secret && !p.fixed) p.why ||= 'En clair ici : ta donnée floutée s’y verrait.' } else if (p.secret) { p.veil = true; p.why = `Floutée, et elle le restera. ${p.why}`.trim() }
  }
}
/** tous les endroits, la note ouverte d'abord ; par petits lots, l'écran ne se fige jamais. null : plus la peine */
export async function findPlaces(app: App, { motif, origin, hidden }: Start, alive: () => boolean, most = MAX_PLACES): Promise<Places | null> {
  await app.search.whenReady()
  if (!alive()) return null
  // « Redemander avant de montrer » : sans vérification, dire qu'une donnée floutée vaut ceci la ferait deviner
  const all = isOpen()
  if (hidden && !all) return Object.assign([], { veiled: true })
  const here = app.current, out = here ? placesIn({ id: here.id, title: here.title, doc: app.editor.getJSON() }, motif, origin, all) : []
  const ids = new Set(app.search.containing(F(motif.needle)))
  if (motif.kind === 'ip') for (const n of app.store.active) if (!ids.has(n.id) && inksOf(n.doc).some((x) => x.includes(motif.needle))) ids.add(n.id)
  const tick = pacer(alive), part = F(motif.needle)
  let veiled = !all && motif.kind === 'ip' && !!here && secretsIn(here.doc).some(anIp)
  for (const n of app.store.active) {
    if (n.id === here?.id || (here && !sameScope(here.folder, n.folder))) continue
    // la recherche ne connaît pas ce qui est flouté : on y regarde à part
    if (all ? !ids.has(n.id) && secretsIn(n.doc).some((x) => F(x).includes(part)) : !veiled && motif.kind === 'ip' && secretsIn(n.doc).some(anIp)) { if (all) ids.add(n.id); else veiled = true }
    if (!(await tick())) return null
  }
  const found = [...ids].filter((id) => id !== here?.id).map((id) => app.store.get(id)).filter((n) => !!n && !n.trashed).sort((a, b) => b!.updated - a!.updated)
  // le fil reste dans son projet et ceux qui lui sont liés, le sien d'abord ; ce qui vit ailleurs est dit, jamais touché
  const home = here ? projectOf(here.folder) : null, away = (n: { folder: string }) => Number(projectOf(n.folder) !== home)
  const near = here ? found.filter((n) => sameScope(here.folder, n!.folder)).sort((a, b) => away(a!) - away(b!)) : found
  for (const n of near) {
    out.push(...placesIn(n!, motif, origin, all))
    if (out.length >= most) break
    if (!(await tick())) return null
  }
  const list: Places = out.slice(0, most)
  if (home) { const s = await strangers(app, home, motif, list, found.filter((n) => !sameScope(here!.folder, n!.folder)).map((n) => ({ p: projectOf(n!.folder) ?? '', k: () => placesIn(n!, motif, origin).length })), alive); if (!s) return null; Object.assign(list, s) }
  else if (here) doubtFolders(app, here.id, motif, list)
  veil(list, !!hidden)
  if (veiled) list.veiled = true
  return list
}
const anIp = (s: string) => /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/.test(s)
export const MAX_NET = 3000
/** tout un réseau qui déménage : ses adresses, machine par machine. `own` : les nouvelles adresses déjà écrites au départ */
export async function findNet(app: App, s: Start, m: Move, own: string[], alive: () => boolean): Promise<{ places: Places; list: Machine[] } | null> {
  // le départ n'est pas une valeur à chercher : tout ce qui reste de l'ancien réseau compte, même dans sa ligne
  const origin = { ...s.origin, me: '', isKey: true, ...(s.origin.at === null ? { at: -1 } : {}) }
  const places = await findPlaces(app, { ...s, motif: netMotif(m.from, sized(m)), origin }, alive, MAX_NET)
  const there = places && (await findPlaces(app, { ...s, motif: netMotif(m.to), origin }, alive, MAX_NET))
  if (!places || !there) return null
  const taken = new Map<string, string>()
  // ce que le schéma de départ contient déjà, c'est le déménagement lui-même
  const mine = (p: Place) => s.origin.at === null && p.note === s.origin.note && p.path.join() === s.origin.path.join()
  for (const p of there) { if (mine(p)) continue; const ip = foundIn(p); if (!own.includes(ip)) taken.set(ip, taken.get(ip) || (p.secret ? '' : p.who) || '') }
  const list = machines(places, m, s.origin.note, taken), { aside, other, veiled } = places
  return { places: Object.assign(list.flatMap((x) => x.places), { aside, other, veiled }), list }
}
/** plusieurs adresses changées d'un coup dans un schéma : chacune avec ses endroits */
export async function findSwaps(app: App, s: Start, alive: () => boolean): Promise<{ places: Places; list: Machine[] } | null> {
  const all: Places = [], list: Machine[] = []
  for (const { start, now } of s.swaps!) {
    const L = await findPlaces(app, start, alive)
    if (!L) return null
    const to = replacement(start.motif, start.text, now)
    if (L.veiled) all.veiled = true
    if (to === null) continue
    const own = L.map((p) => ({ ...p, to }))
    if (own.length) list.push({ ip: start.motif.part(start.text)!, to, who: start.origin.isKey ? '' : start.origin.me, ...(start.hidden ? { veil: true } : {}), places: own })
    all.push(...own)
    for (const [k, v] of L.aside ?? []) (all.aside ??= new Map()).set(k, (all.aside.get(k) ?? 0) + v)
  }
  return { places: all, list }
}

export interface Shown { start: Start; places: Places; at: number; /** dans un texte : fin de la valeur */ to?: number; /** ce qu'on vient d'écrire ; rien : on n'a fait que la toucher */ now?: string }
type Panel = typeof import('./panel')
let panel: Panel | null = null
/** rien à fermer ni à annuler tant que le panneau n'a jamais servi */
export const closeThread = () => panel?.closeThread()
export const canUndoThread = () => !!panel?.canUndoThread()
export const undoThread = () => panel?.undoThread()
const openPanel = async (app: App, s: Start, places: Places, now: string | null) => {
  try {
    // rien de visible à montrer : la vérification d'abord, le panneau seulement s'il y a quelque chose
    if (!places.length && places.veiled) {
      if (!(await allow())) return
      const look = () => true
      if (!moveFor(s, now ?? s.text)?.whole) { const L = s.swaps ? (await findSwaps(app, s, look))?.places : await findPlaces(app, s, look); if (!worth(L)) { toast('Rien de flouté ne porte cette valeur.'); return } places = L }
    }
    (panel ??= await import('./panel')).openThread(app, s, places, now) } catch (e) { toast('Le fil ne s’ouvre pas : ' + (e instanceof Error ? e.message : String(e))) }
}

/** à brancher une fois l'éditeur prêt (jamais dans une fenêtre séparée : elle ne connaît que sa note) */
export function wireThread(app: App) {
  const ed = app.editor
  let was: { at: number; text: string } | null = null, turn = 0, timer: ReturnType<typeof setTimeout> | undefined, shown: Shown | null = null, queued = 0
  const pill = h('button', { type: 'button', class: 'fil-pill', hidden: true })
  pill.addEventListener('mousedown', (e) => e.preventDefault())
  pill.onclick = () => { const s = shown; if (!s) return; hide(); text.drop(); void openPanel(app, s.start, s.places, s.now ?? null) }
  document.body.append(pill)

  /** plus tard, si rien n'a bougé entre-temps */
  const later = (wait: number, f: (alive: () => boolean) => Promise<void>) => {
    clearTimeout(timer)
    const mine = ++turn
    timer = setTimeout(() => void f(() => mine === turn), wait)
  }
  const hide = () => { shown = null; pill.hidden = true; turn++; clearTimeout(timer) }
  const cellAt = () => {
    const s = ed.state.selection
    if (!ed.isEditable || (s instanceof CellSelection && s.$anchorCell.pos !== s.$headCell.pos)) return null
    const c = currentCell(ed.state)
    return c && isOwn(c.table) && optionsOf(c.table).modern ? c.at : null
  }
  const textAt = (at: number) => { const c = cellAround(ed.state.doc.resolve(at + 1)); return c ? gridFrom(c.table).cells[c.row][c.col]?.text ?? '' : '' }

  const place = () => {
    queued = 0
    const at = shown && shown.at <= ed.state.doc.content.size ? shown : null, dom = at && ed.view.nodeDOM(at.at)
    if (!at || document.querySelector('.overlay,.ink-frame:not([hidden])') || (at.to === undefined && !(dom instanceof HTMLElement))) { pill.hidden = true; return }
    pill.hidden = false
    if (at.to !== undefined) {
      // sous la valeur, sans la couvrir
      const a = ed.view.coordsAtPos(at.at), z = ed.view.coordsAtPos(at.to, -1), area = $('#scroll').getBoundingClientRect(), top = z.bottom + 3
      pill.hidden = z.top < area.top || top > area.bottom - 20
      pill.style.left = `${Math.max(area.left + 6, Math.min(z.top > a.bottom ? area.left + 6 : a.left, area.right - pill.offsetWidth - 6))}px`; pill.style.top = `${top}px`
      return
    }
    const el = dom as HTMLElement, c = (el.querySelector('img') ?? el).getBoundingClientRect(), wrap = el.closest('.tableWrapper')?.getBoundingClientRect() ?? c, area = (el.closest('.scroll') ?? document.documentElement).getBoundingClientRect(), net = el.matches('.tr-media')
    const last = el.parentElement === el.closest('tbody')?.lastElementChild
    // sur un schéma : en bas à droite, jamais sous un message. Dans un tableau : à cheval sur le bas de la case ; sur la dernière ligne, au-dessus : dessous, il y a le + et les totaux
    const top = net ? Math.min(c.bottom - pill.offsetHeight / 2, area.bottom - pill.offsetHeight - 84) : last ? c.top - pill.offsetHeight / 2 : c.bottom - pill.offsetHeight / 2, left = net ? Math.max(c.left, c.right - pill.offsetWidth - 10) : Math.max(c.left, wrap.left) + 6
    pill.hidden = top < (net ? Math.max(area.top, c.top) : area.top) || top > area.bottom - 20 || c.right < wrap.left + 20 || c.left > wrap.right - 20
    pill.style.left = `${Math.min(left, area.right - pill.offsetWidth - 6)}px`; pill.style.top = `${top}px`
  }
  const soon = () => { if (shown) queued ||= requestAnimationFrame(place) }
  addEventListener('scroll', soon, true); addEventListener('resize', soon)

  const show = (x: Shown, label: string) => {
    shown = x
    let long = x.now !== undefined
    if (!long) try { long = !localStorage.getItem(HELLO); localStorage.setItem(HELLO, '1') } catch { /* stockage du navigateur refusé : l'étiquette courte suffit */ }
    pill.innerHTML = THREAD
    pill.append(h('span', { textContent: long ? label : String(x.places.length) }))
    pill.title = label; pill.setAttribute('aria-label', x.now === undefined ? label + ' : les voir' : label)
    pill.classList.remove('in'); place(); void pill.offsetWidth; pill.classList.add('in')
  }

  /** la case touchée : combien d'autres endroits ? cherché quand la main s'arrête */
  const look = (at: number) => {
    clearTimeout(timer)
    const mine = ++turn
    timer = setTimeout(() => {
      void (async () => {
        const note = app.current?.id, start = note && cellAt() === at ? startAt(ed.state.doc, at, note) : null
        if (!start || start.hidden) return
        const places = await findPlaces(app, start, () => mine === turn)
        if (!places?.length || mine !== turn || document.body.classList.contains('fil-open')) return
        show({ start, places, at }, `Vit à ${plural(places.length, 'autre endroit', 'autres endroits')}`)
      })()
    }, 260)
  }

  /** on quitte une case : sa valeur a-t-elle changé, et vivait-elle ailleurs ? */
  const leave = async (left: { at: number; text: string }) => {
    const note = app.current?.id
    if (!note || !ed.isEditable || !/^table(Cell|Header)$/.test(ed.state.doc.nodeAt(left.at)?.type.name ?? '')) return
    const now = textAt(left.at)
    if (now === left.text || !left.text.trim() || !now.trim()) return
    const start = startAt(ed.state.doc, left.at, note, left.text), next = start && replacement(start.motif, left.text, now)
    const move = start && moveFor(start, now)
    if (!start || (next === null && !move?.whole)) return
    const here = () => app.current?.id === note, places = move?.whole ? (await findNet(app, start, move, [now.split('/')[0]], here))?.places : await findPlaces(app, start, here)
    if (!worth(places) || !here()) return
    if (!places.some((p) => !p.fixed)) { if (places.veiled || !places.length) toast(places.veiled ? 'L’ancienne adresse est peut-être encore dans tes données floutées.' : `${start.hidden ? 'Cette donnée floutée' : `« ${start.motif.part(left.text)} »`} vit aussi chez ${others(places)}.`, 9000, { label: places.veiled ? 'Vérifier' : 'Voir', keys: false, run: () => void openPanel(app, start, places, now) }); return }
    if (!isPhone()) { void openPanel(app, start, places, now); return }
    // au téléphone, un panneau couvrirait la case suivante : on propose, sans rien ouvrir
    toast(`${start.hidden ? 'Cette donnée floutée' : `« ${start.motif.part(left.text)} »`} vit aussi à ${plural(places.length, 'autre endroit', 'autres endroits')}.`, 9000, { label: 'Changer aussi', keys: false, run: () => void openPanel(app, start, places, now) })
  }

  const text = followText(app, { shown: () => shown, show, hide, place, later, inCell: () => cellAt() !== null })

  ed.on('transaction', ({ transaction: tr }) => {
    if (!tr.docChanged && !tr.selectionSet) return
    if (tr.getMeta('trame-load')) { was = null; text.reset(); hide(); return }
    if (tr.getMeta('trame-fil')) { if (was) was = { at: tr.mapping.map(was.at), text: '' }; text.reset(); hide(); return } // changé par le fil : pas une nouvelle valeur à suivre
    if (was && tr.docChanged) { const m = tr.mapping.mapResult(was.at, 1); was = m.deletedAfter ? null : { at: m.pos, text: was.text } }
    if (tr.docChanged) text.map(tr)
    const at = cellAt()
    if (was && was.at !== at) { void leave(was); was = null }
    if (at === null) { text.follow(tr.docChanged); return }
    text.leave()
    if (!was) was = { at, text: textAt(at) }
    if (tr.docChanged || shown?.at !== at) hide()
    if (!shown) look(at)
  })
  ctx.valueChanged = (at, text) => void leave({ at, text })
  ed.on('blur', () => setTimeout(() => {
    if (ed.isDestroyed || ed.view.hasFocus()) return
    text.blur()
    if (!was || document.querySelector('.ctxmenu')) return
    const left = was
    was = { at: left.at, text: textAt(left.at) }
    void leave(left)
  }, 120))
  return { hide }
}
