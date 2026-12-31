/**
 * Le fil, côté note : un petit brin sous la case touchée quand sa valeur vit aussi ailleurs, et le panneau
 * (panel.ts, chargé à ce moment-là) quand on vient de la changer. Rien n'est marqué au repos.
 */
import type { Node as PMNode } from '@tiptap/pm/model'
import { CellSelection } from '@tiptap/pm/tables'
import type { App } from '../ui/app'
import { h, toast } from '../ui/dom'
import { ctx } from '../editor/context'
import { isPhone } from '../ui/phone'
import { F } from '../ui/search'
import { blurredColumns, isHead, rolesOf } from '../editor/table/dress'
import { optionsOf } from '../editor/table/edit'
import { cellAround, currentCell, gridFrom, isOwn, shownGrid } from '../editor/table/model'
import { pathOf } from './change'
import { MAX_PLACES, motifOf, placesIn, replacement, type Motif, type Origin, type Place } from './find'
import { projectOf, sameScope } from '../projets/projets'
import { strangers, type Places } from '../projets/scope'

export const THREAD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17c5 0 4-10 9-10s3 7 7 7"/><circle cx="4" cy="17" r="2.2"/><circle cx="20" cy="14" r="2.2"/></svg>'
const HELLO = 'trame-fil-vu'
export const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

export interface Start { origin: Origin; motif: Motif; /** texte entier de la case, et la valeur suivie dedans */ text: string }
/** la case à cette position est-elle de celles qu'on suit ? `text` : ce qu'elle contenait avant */
export function startAt(doc: PMNode, at: number, note: string, text?: string): Start | null {
  if (!/^table(Cell|Header)$/.test(doc.nodeAt(at)?.type.name ?? '')) return null
  const c = cellAround(doc.resolve(at + 1))
  if (!c || !isOwn(c.table) || !optionsOf(c.table).modern) return null
  const g = gridFrom(c.table), x = g.cells[c.row][c.col]
  // une donnée floutée ne se suit pas : le fil la montrerait partout où elle vit
  if (!x?.plain || x.open !== undefined || isHead(g, c.row) || blurredColumns(g, optionsOf(c.table))[c.col]) return null
  const roles = rolesOf(g, optionsOf(c.table)), key = roles.findIndex((r) => r === null || r === 'nom' || r === 'texte'), isKey = c.col === key
  const v = text ?? x.text, motif = motifOf(roles[c.col], v, isKey)
  if (!motif) return null
  const seen = shownGrid(c.table), name = (r: number) => (key < 0 ? '' : seen.cells[r][key]?.text.trim() ?? '')
  const me = isKey ? v.trim() : name(c.row)
  const others = isKey ? [] : [...new Set(g.cells.map((_, r) => (isHead(g, r) || r === c.row ? '' : name(r))))].filter((n) => n.length > 2 && n.toLowerCase() !== me.toLowerCase())
  return { origin: { note, path: pathOf(doc, at), me, isKey, others }, motif, text: v }
}

const frame = () => new Promise<void>((r) => { setTimeout(r) })
/** tous les endroits, la note ouverte d'abord ; par petits lots, l'écran ne se fige jamais. null : plus la peine */
export async function findPlaces(app: App, { motif, origin }: Start, alive: () => boolean): Promise<Places | null> {
  await app.search.whenReady()
  if (!alive()) return null
  const here = app.current, out = here ? placesIn({ id: here.id, title: here.title, doc: app.editor.getJSON() }, motif, origin) : []
  const found = app.search.containing(F(motif.needle)).filter((id) => id !== here?.id).map((id) => app.store.get(id)).filter((n) => !!n && !n.trashed).sort((a, b) => b!.updated - a!.updated)
  // le fil reste dans son projet et ceux qui lui sont liés, le sien d'abord ; ce qui vit ailleurs est dit, jamais touché
  const home = here ? projectOf(here.folder) : null, away = (n: { folder: string }) => Number(projectOf(n.folder) !== home)
  const near = here ? found.filter((n) => sameScope(here.folder, n!.folder)).sort((a, b) => away(a!) - away(b!)) : found
  let end = performance.now() + 10
  for (const n of near) {
    out.push(...placesIn(n!, motif, origin))
    if (out.length >= MAX_PLACES) break
    if (performance.now() < end) continue
    await frame()
    if (!alive()) return null
    end = performance.now() + 10
  }
  const list: Places = out.slice(0, MAX_PLACES)
  if (home) { const s = await strangers(app, home, motif, list, found.filter((n) => !sameScope(here!.folder, n!.folder)).map((n) => ({ p: projectOf(n!.folder) ?? '', k: () => placesIn(n!, motif, origin).length })), alive); if (!s) return null; Object.assign(list, s) }
  return list
}

type Panel = typeof import('./panel')
let panel: Panel | null = null
/** rien à fermer ni à annuler tant que le panneau n'a jamais servi */
export const closeThread = () => panel?.closeThread()
export const canUndoThread = () => !!panel?.canUndoThread()
export const undoThread = () => panel?.undoThread()
const openPanel = async (app: App, s: Start, places: Place[], now: string | null) => {
  try { (panel ??= await import('./panel')).openThread(app, s, places, now) } catch (e) { toast('Le fil ne s’ouvre pas : ' + (e instanceof Error ? e.message : String(e))) }
}

/** à brancher une fois l'éditeur prêt (jamais dans une fenêtre séparée : elle ne connaît que sa note) */
export function wireThread(app: App) {
  const ed = app.editor
  let was: { at: number; text: string } | null = null, turn = 0, timer: ReturnType<typeof setTimeout> | undefined, shown: { start: Start; places: Place[]; at: number } | null = null, queued = 0
  const pill = h('button', { type: 'button', class: 'fil-pill', hidden: true })
  pill.addEventListener('mousedown', (e) => e.preventDefault())
  pill.onclick = () => { const s = shown; if (!s) return; hide(); void openPanel(app, s.start, s.places, null) }
  document.body.append(pill)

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
    const dom = shown && ed.view.nodeDOM(shown.at)
    if (!(dom instanceof HTMLElement) || document.querySelector('.overlay')) { pill.hidden = true; return }
    const c = dom.getBoundingClientRect(), wrap = dom.closest('.tableWrapper')?.getBoundingClientRect() ?? c, area = (dom.closest('.scroll') ?? document.documentElement).getBoundingClientRect()
    const last = dom.parentElement === dom.closest('tbody')?.lastElementChild
    pill.hidden = false
    // à cheval sur le bas de la case ; sur la dernière ligne, au-dessus : dessous, il y a le + et les totaux
    const top = last ? c.top - pill.offsetHeight / 2 : c.bottom - pill.offsetHeight / 2, left = Math.max(c.left, wrap.left) + 6
    pill.hidden = top < area.top || top > area.bottom - 20 || c.right < wrap.left + 20 || c.left > wrap.right - 20
    pill.style.left = `${Math.min(left, area.right - pill.offsetWidth - 6)}px`; pill.style.top = `${top}px`
  }
  const soon = () => { if (shown) queued ||= requestAnimationFrame(place) }
  addEventListener('scroll', soon, true); addEventListener('resize', soon)

  /** la case touchée : combien d'autres endroits ? cherché quand la main s'arrête */
  const look = (at: number) => {
    clearTimeout(timer)
    const mine = ++turn
    timer = setTimeout(() => {
      void (async () => {
        const note = app.current?.id, start = note && cellAt() === at ? startAt(ed.state.doc, at, note) : null
        const places = start && (await findPlaces(app, start, () => mine === turn))
        if (!places?.length || !start || mine !== turn || document.body.classList.contains('fil-open')) return
        shown = { start, places, at }
        const label = `Vit à ${plural(places.length, 'autre endroit', 'autres endroits')}`
        let first = false
        try { first = !localStorage.getItem(HELLO); localStorage.setItem(HELLO, '1') } catch { /* stockage du navigateur refusé : l'étiquette courte suffit */ }
        pill.innerHTML = THREAD
        pill.append(h('span', { textContent: first ? label : String(places.length) }))
        pill.title = label; pill.setAttribute('aria-label', label + ' : les voir')
        pill.classList.remove('in'); place(); void pill.offsetWidth; pill.classList.add('in')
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
    if (!start || next === null) return
    const places = await findPlaces(app, start, () => app.current?.id === note)
    if (!places?.some((p) => !p.fixed) || app.current?.id !== note) return
    if (!isPhone()) { void openPanel(app, start, places, now); return }
    // au téléphone, un panneau couvrirait la case suivante : on propose, sans rien ouvrir
    toast(`« ${start.motif.part(left.text)} » vit aussi à ${plural(places.length, 'autre endroit', 'autres endroits')}.`, 9000, { label: 'Changer aussi', keys: false, run: () => void openPanel(app, start, places, now) })
  }

  ed.on('transaction', ({ transaction: tr }) => {
    if (!tr.docChanged && !tr.selectionSet) return
    if (tr.getMeta('trame-load')) { was = null; hide(); return }
    if (tr.getMeta('trame-fil')) { if (was) was = { at: tr.mapping.map(was.at), text: '' }; hide(); return } // changé par le fil : pas une nouvelle valeur à suivre
    if (was && tr.docChanged) { const m = tr.mapping.mapResult(was.at, 1); was = m.deletedAfter ? null : { at: m.pos, text: was.text } }
    const at = cellAt()
    if (was && was.at !== at) { void leave(was); was = null }
    if (at === null) { hide(); return }
    if (!was) was = { at, text: textAt(at) }
    if (tr.docChanged || shown?.at !== at) hide()
    if (!shown) look(at)
  })
  ctx.valueChanged = (at, text) => void leave({ at, text })
  ed.on('blur', () => setTimeout(() => {
    if (ed.isDestroyed || ed.view.hasFocus() || !was || document.querySelector('.ctxmenu')) return
    const left = was
    was = { at: left.at, text: textAt(left.at) }
    void leave(left)
  }, 120))
  return { hide }
}
