/**
 * Calendrier du tableau de bord : le mois avec tes rendez-vous Google Agenda et les tâches à échéance
 * de tes notes. Clic sur un jour : ses rendez-vous (modifiables), ses tâches, « ＋ Rendez-vous »,
 * « ＋ Tâche », et la note de ce jour.
 *
 * Google Agenda est facultatif : sans connexion, le calendrier montre les tâches seulement. L'accès
 * (voir et modifier les événements de tes agendas) n'est demandé qu'au clic sur « Connecter Google Agenda ».
 */
import type { App } from '../ui/app'
import type { JSONContent } from '@tiptap/core'
import { h, toast, dialog } from '../ui/dom'
import * as db from '../store/db'
import { GoogleAuth, NeedsLogin, CAL_ACCESS, builtInClientId } from '../sync/google-auth'
import { isDesktop } from '../platform/desktop'
import { GCal, GCalError, type GCalendar, type GEvent, type EventInput } from './gcal'
import { isoDay, parseDay, monthGrid, addDays, longDay, dueOf, dueMark, daysBetween } from './dates'
import { openTasks } from '../ui/dashboard'
import { isTemplateFolder } from '../templates/templates'
import { withParents } from '../clip/folder'

const ON_KEY = 'sync:gcal-on'
const CALS_KEY = 'sync:gcal-cals'
export const TODO_TITLE = 'À faire'

// ------------------------------------------------------------------ tâches à échéance
export interface DueTask { noteId: string; noteTitle: string; text: string; due: string | null; path: number[]; raw: string }

type Parsed = { text: string; due: string | null; path: number[]; raw: string }
/** Tâches lues d'un document, avec leur échéance, pour un jour donné (un document modifié est un nouvel objet). */
const parsedMemo = new WeakMap<JSONContent, { day: string; list: Parsed[] }>()

/** Toutes les cases non cochées (hors modèles), avec leur échéance s'il y en a une. */
export function allTasks(app: App, today = new Date()): DueTask[] {
  const out: DueTask[] = []
  const day = isoDay(today)
  for (const n of app.store.active) {
    if (isTemplateFolder(n.folder)) continue
    let m = n.doc ? parsedMemo.get(n.doc) : undefined
    if (!m || m.day !== day) {
      m = { day, list: openTasks(n.doc).map((t) => { const d = dueOf(t.text, today); return { text: d ? d.text : t.text, due: d?.due ?? null, path: t.path, raw: t.text } }) }
      if (n.doc) parsedMemo.set(n.doc, m)
    }
    const noteTitle = n.title || 'Sans titre'
    for (const t of m.list) out.push({ noteId: n.id, noteTitle, ...t })
  }
  return out
}
/** En retard d'abord, puis par échéance, puis sans échéance (ordre des notes gardé : le widget « À faire » met ensuite les plus récentes d'abord). */
export function sortTasks(list: DueTask[]): DueTask[] {
  return [...list].sort((a, b) => (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0))
}

const taskItem = (text: string): JSONContent => ({ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

/** Ajoute une tâche à la fin d'un document (dans sa dernière liste de cases si elle termine le document). */
export function appendTask(doc: JSONContent, text: string): JSONContent {
  const d = structuredClone(doc)
  const content = (d.content ??= [])
  const last = content[content.length - 1]
  if (last?.type === 'taskList') (last.content ??= []).push(taskItem(text))
  else {
    // un paragraphe vide final (note neuve) est remplacé
    if (last?.type === 'paragraph' && !last.content?.length) content.pop()
    content.push({ type: 'taskList', content: [taskItem(text)] })
  }
  return d
}

/** Ajoute une tâche dans la note « À faire » (créée au besoin), avec son échéance. */
export async function addTask(app: App, text: string, due: string | null): Promise<boolean> {
  const t = text.trim()
  if (!t) return false
  if (app.readOnly) { toast('Lecture seule'); return false }
  if (!app.roomToWrite()) return false
  const full = due ? `${t} ${dueMark(due)}` : t
  app.commitEditor()
  const note = app.store.active.find((n) => n.title === TODO_TITLE && !isTemplateFolder(n.folder))
  if (!note) {
    // note créée directement avec sa tâche (créer puis modifier ferait une version « Avant modification » inutile)
    const folder = app.store.folders.find((f) => !isTemplateFolder(f)) ?? 'Général'
    if (!app.allFolders().includes(folder)) await app.store.setFolders(withParents([...app.store.folders, folder]))
    app.store.create(folder, TODO_TITLE, appendTask({ type: 'doc', content: [] }, full))
  } else if (app.current?.id === note.id && !app.atHome) {
    if (app.newer) { toast('La note « À faire » vient d’une version plus récente de Trame : mets Trame à jour pour la modifier.'); return false }
    // note ouverte : on passe par l'éditeur (il a la main sur son contenu). Toujours tout en bas, au premier
    // niveau : dans la dernière liste de tâches si la note finit par une (jamais en sous-tâche), sinon une nouvelle liste
    const ed = app.editor
    const doc = ed.state.doc
    const last = doc.lastChild
    if (last?.type.name === 'taskList') ed.chain().insertContentAt(doc.content.size - 1, taskItem(full)).run()
    else ed.chain().insertContentAt(doc.content.size, { type: 'taskList', content: [taskItem(full)] }).run()
    app.commitEditor()
  } else app.store.update(note.id, { doc: appendTask(note.doc, full) })
  // tableau de bord affiché : la tâche apparaît tout de suite (widget « À faire » et calendrier)
  if (app.atHome) app.home.render()
  return true
}

// ------------------------------------------------------------------ Google Agenda
let auth: GoogleAuth | null | undefined
let api: GCal | null = null
let cals: GCalendar[] | null = null
const cache = new Map<string, { t: number; events: GEvent[] }>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((f) => f())

/** Connexion propre au calendrier (jeton distinct de celui de Drive). null : pas de connexion Google dans cette version. */
async function getAuth(): Promise<GoogleAuth | null> {
  if (auth !== undefined) return auth
  if (isDesktop()) {
    const m = await import('../platform/desktop-google')
    auth = (await m.desktopGoogleAvailable()) ? new m.DesktopGoogleAuth(CAL_ACCESS) : null
  } else {
    const id = builtInClientId()
    auth = id ? new GoogleAuth(id, CAL_ACCESS) : null
  }
  api = auth ? new GCal(auth) : null
  return auth
}

/** Oublie tout ce qui est en mémoire (verrouillage). */
export function forgetCalendar() { cache.clear(); cals = null; auth = undefined; api = null }

/**
 * Google Agenda en ESSAI : tant que Google n'a pas validé l'appli (écran « appli non validée » sinon),
 * la connexion n'est proposée que sur un appareil où l'option d'essai est cochée (⚙ Modules, ou /google-agenda-essai).
 * Propre à l'appareil, jamais synchronisée. Sans elle : calendrier avec les tâches seulement.
 */
export const GCAL_TRIAL_KEY = 'trame-gcal-essai'
export const gcalTrial = () => localStorage.getItem(GCAL_TRIAL_KEY) === '1'
export function setGcalTrial(on: boolean) {
  if (on) localStorage.setItem(GCAL_TRIAL_KEY, '1'); else localStorage.removeItem(GCAL_TRIAL_KEY)
  cache.clear(); changed()
}

export async function calendarOn(): Promise<boolean> { return gcalTrial() && !!(await db.get<boolean>('meta', ON_KEY).catch(() => false)) }

/** À appeler depuis un clic : fenêtre Google, puis liste des agendas. */
export async function connectCalendar(): Promise<boolean> {
  const a = await getAuth()
  if (!a) { toast('Google Agenda n’est pas disponible dans cette version de Trame'); return false }
  try {
    await a.login('', false)
    await db.put('meta', true, ON_KEY)
    cals = null; cache.clear()
    changed()
    toast('Google Agenda connecté')
    return true
  } catch (e) { toast(e instanceof Error ? e.message : String(e), 7000); return false }
}

export async function disconnectCalendar() {
  const a = await getAuth()
  a?.invalidate()
  await db.del('meta', [ON_KEY, CALS_KEY]).catch(() => {})
  forgetCalendar(); changed()
}

async function shownCalendars(): Promise<GCalendar[]> {
  if (!api) return []
  cals ??= await api.calendars()
  const sel = await db.get<string[]>('meta', CALS_KEY).catch(() => undefined)
  return sel ? cals.filter((c) => sel.includes(c.id)) : cals
}

export type CalState = { kind: 'off' } | { kind: 'unavailable' } | { kind: 'login' } | { kind: 'error'; msg: string } | { kind: 'ok'; events: GEvent[] }

/** Événements du mois affiché (et des jours voisins de la grille), gardés 5 minutes en mémoire. */
export async function monthEvents(month: Date, force = false): Promise<CalState> {
  if (!(await calendarOn())) return { kind: 'off' }
  if (!(await getAuth()) || !api) return { kind: 'unavailable' }
  const grid = monthGrid(month)
  const key = isoDay(grid[0])
  const c = cache.get(key)
  if (c && !force && Date.now() - c.t < 5 * 60_000) return { kind: 'ok', events: c.events }
  try {
    const events = await api.events(await shownCalendars(), grid[0], addDays(grid[41], 1))
    cache.set(key, { t: Date.now(), events })
    return { kind: 'ok', events }
  } catch (e) {
    if (e instanceof NeedsLogin) return { kind: 'login' }
    return { kind: 'error', msg: e instanceof Error ? e.message : String(e) }
  }
}

export const onCalendar = (f: () => void) => { listeners.add(f); return () => listeners.delete(f) }

/** Événements qui touchent un jour (début, fin, ou au milieu d'un événement sur plusieurs jours). */
export const eventsOn = (events: GEvent[], day: string) => events.filter((e) => e.day <= day && e.lastDay >= day)

// ------------------------------------------------------------------ fenêtres
/** Pastille de la couleur d'un agenda (couleur venue de Google : seulement une couleur CSS #rrggbb). */
function dot(color: string, tag: 'span' | 'i' = 'span'): HTMLElement {
  const el = h(tag, { class: 'cal-dot' })
  if (/^#[0-9a-f]{3,8}$/i.test(color)) el.style.background = color
  return el
}
/** Fenêtre d'un rendez-vous : création (ev null) ou modification. Rend true si quelque chose a changé. */
export async function editEvent(day: string, ev: GEvent | null): Promise<boolean> {
  if (!api) return false
  let list: GCalendar[]
  try { list = (cals ??= await api.calendars()).filter((c) => c.writable || c.id === ev?.calId) } catch (e) { toast(e instanceof NeedsLogin ? 'Reconnecte Google Agenda' : String(e instanceof Error ? e.message : e)); return false }
  const inp = (v: string, type = 'text', ph = '') => h('input', { class: 'dlg-in', value: v, type, placeholder: ph }) as HTMLInputElement
  const title = inp(ev?.title ?? '', 'text', 'Titre : Réunion, TP réseau, dentiste…')
  const date = inp(ev?.day ?? day, 'date')
  // jour de fin : dernier jour pour la journée entière, jour de l'heure de fin sinon (« 22:00 → 02:00 » : le lendemain)
  const endDate = inp(ev ? (ev.allDay ? ev.lastDay : ev.endDay) : day, 'date')
  const allDay = h('input', { type: 'checkbox', checked: ev ? ev.allDay : false }) as HTMLInputElement
  const start = inp(ev?.start || '09:00', 'time')
  const end = inp(ev?.end || '10:00', 'time')
  const loc = inp(ev?.location ?? '', 'text', 'Lieu (facultatif)')
  const desc = h('textarea', { class: 'dlg-in', rows: 3, value: ev?.description ?? '', placeholder: 'Notes (facultatif)' }) as HTMLTextAreaElement
  const cal = h('select', { class: 'dlg-in', disabled: !!ev }) as HTMLSelectElement
  for (const c of list) cal.append(h('option', { value: c.id, textContent: (c.primary ? '★ ' : '') + c.name }))
  cal.value = ev?.calId ?? list.find((c) => c.primary)?.id ?? list[0]?.id ?? ''
  const times = h('div', { class: 'cal-times' }, h('label', {}, 'de ', start), h('label', {}, ' à ', end))
  const endsLabel = h('span', { textContent: 'Jusqu’au (inclus)' })
  const ends = h('label', { class: 'lock-field' }, endsLabel, endDate)
  const sync = () => { times.hidden = allDay.checked; endsLabel.textContent = allDay.checked ? 'Jusqu’au (inclus)' : 'Fin le' }
  allDay.onchange = sync; sync()
  // changer le jour de début décale aussi la fin : la durée (plusieurs jours, nuit) est gardée
  let prevDay = date.value
  date.onchange = () => {
    const a = parseDay(prevDay), b = parseDay(date.value), e = parseDay(endDate.value)
    if (a && b && e) endDate.value = isoDay(addDays(e, daysBetween(a, b)))
    if (b) prevDay = date.value
  }
  const msg = h('p', { class: 'lock-msg', role: 'alert' })
  const del = ev ? h('button', { type: 'button', class: 'btn danger small', textContent: '🗑 Supprimer le rendez-vous' }) : null
  let deleted = false
  const body = h('div', { class: 'cal-form' },
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Titre' }), title),
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Jour' }), date),
    h('label', { class: 'lock-check' }, allDay, ' toute la journée'), times, ends,
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Lieu' }), loc),
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Notes' }), desc),
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Agenda' }), cal),
    ev?.link && /^https:\/\//.test(ev.link) ? h('p', { class: 'small' }, h('a', { href: ev.link, target: '_blank', rel: 'noopener noreferrer', textContent: 'Ouvrir dans Google Agenda ↗' })) : '',
    del ?? '', msg)
  if (del) del.onclick = async () => {
    if (!(await dialog({ title: 'Supprimer ce rendez-vous ?', body: `« ${ev!.title} » sera supprimé de ton Google Agenda (il reste dans sa corbeille 30 jours).`, ok: 'Supprimer', danger: true }))) return
    try { await api!.remove(ev!.calId, ev!.id); deleted = true; (body.closest('.dlg')?.querySelector('.dlg-btns .btn:not(.primary)') as HTMLButtonElement | null)?.click() } catch (e) { msg.textContent = e instanceof Error ? e.message : String(e) }
  }
  // champ à corriger : le focus y retourne quand la fenêtre se rouvre
  let focusOn: HTMLElement | null = title
  for (;;) {
    const p = dialog({ title: ev ? '📆 Rendez-vous' : '📆 Nouveau rendez-vous', body, ok: ev ? 'Enregistrer' : 'Ajouter à Google Agenda', wide: true })
    focusOn?.focus(); focusOn = null
    const ok = await p
    if (deleted) { cache.clear(); changed(); toast('Rendez-vous supprimé'); return true }
    if (!ok) return false
    if (!title.value.trim()) { msg.textContent = 'Donne un titre au rendez-vous.'; focusOn = title; continue }
    if (!parseDay(date.value)) { msg.textContent = 'Choisis un jour.'; focusOn = date; continue }
    if (parseDay(endDate.value) && endDate.value < date.value) { msg.textContent = 'La fin est avant le début.'; focusOn = endDate; continue }
    const input: EventInput = { title: title.value, day: date.value, endDay: parseDay(endDate.value) ? endDate.value : undefined, allDay: allDay.checked, start: start.value, end: end.value, location: loc.value, description: desc.value }
    msg.textContent = 'Enregistrement…'
    try {
      if (ev) await api.update(ev, input)
      else await api.create(cal.value, input)
      cache.clear(); changed()
      toast(ev ? 'Rendez-vous modifié' : 'Rendez-vous ajouté à Google Agenda')
      return true
    } catch (e) { msg.textContent = e instanceof NeedsLogin ? 'Connexion Google expirée : ferme cette fenêtre et clique « Reconnecter » sur le calendrier.' : e instanceof GCalError || e instanceof Error ? e.message : String(e) }
  }
}

/** Choix des agendas affichés. */
export async function pickCalendars() {
  if (!api) return
  let list: GCalendar[]
  try { list = cals ??= await api.calendars() } catch (e) { toast(e instanceof Error ? e.message : String(e)); return }
  const sel = new Set((await db.get<string[]>('meta', CALS_KEY).catch(() => undefined)) ?? list.map((c) => c.id))
  const rows = list.map((c) => {
    const cb = h('input', { type: 'checkbox', checked: sel.has(c.id) }) as HTMLInputElement
    cb.onchange = () => { if (cb.checked) sel.add(c.id); else sel.delete(c.id) }
    return h('label', { class: 'lock-check' }, cb, dot(c.color), ' ' + c.name + (c.writable ? '' : ' (lecture seule)'))
  })
  const disc = h('button', { type: 'button', class: 'btn small', textContent: 'Déconnecter Google Agenda' })
  let gone = false
  disc.onclick = async () => { await disconnectCalendar(); gone = true; (disc.closest('.dlg')?.querySelector('.dlg-btns .btn:not(.primary)') as HTMLButtonElement | null)?.click() }
  const ok = await dialog({ title: '📆 Agendas affichés', body: h('div', {}, ...rows, h('p', { class: 'muted small', textContent: 'Trame lit et modifie tes rendez-vous directement dans Google Agenda ; rien n’est copié dans ton coffre.' }), disc), ok: 'Enregistrer' })
  if (gone || !ok) return
  await db.put('meta', [...sel], CALS_KEY)
  cache.clear(); changed()
}

/** Fenêtre d'un jour : rendez-vous, tâches à échéance, ajouts, note du jour. */
export async function openDay(app: App, day: string, events: GEvent[], refresh: () => void) {
  const d = parseDay(day)!
  let close = () => {}
  let next: (() => Promise<unknown> | void) | null = null
  const body = h('div', { class: 'cal-day' })
  const evs = eventsOn(events, day)
  if (evs.length) {
    body.append(h('div', { class: 'section-label', textContent: 'Rendez-vous' }))
    for (const e of evs) {
      const b = h('button', { type: 'button', class: 'cal-ev' }, dot(e.color), h('b', { textContent: e.allDay ? 'Journée' : `${e.start}–${e.end}` }), ' ' + e.title + (e.location ? ` · ${e.location}` : ''))
      b.onclick = () => { next = async () => { if (await editEvent(day, e)) refresh() }; close() }
      body.append(b)
    }
  }
  const tasks = allTasks(app).filter((t) => t.due === day)
  if (tasks.length) {
    body.append(h('div', { class: 'section-label', textContent: 'À faire ce jour-là' }))
    for (const t of tasks) {
      const b = h('button', { type: 'button', class: 'cal-ev' }, h('span', { textContent: '☐' }), ' ' + t.text, h('small', { class: 'muted', textContent: ` · ${t.noteTitle}` }))
      b.onclick = () => { close(); app.open(t.noteId) }
      body.append(b)
    }
  }
  if (!evs.length && !tasks.length) body.append(h('p', { class: 'muted', textContent: 'Rien de prévu.' }))
  const acts = h('div', { class: 'cal-acts' })
  if (api && await calendarOn()) {
    const addEv = h('button', { type: 'button', class: 'btn small primary', textContent: '＋ Rendez-vous' })
    addEv.onclick = () => { next = async () => { if (await editEvent(day, null)) refresh() }; close() }
    acts.append(addEv)
  }
  const addT = h('button', { type: 'button', class: 'btn small', textContent: '＋ Tâche ce jour-là', disabled: app.readOnly })
  addT.onclick = () => {
    next = async () => {
      const t = await dialog({ title: `☐ Tâche pour ${longDay(d)}`, input: '', placeholder: 'Rendre le TP, appeler le fournisseur…', ok: 'Ajouter' })
      if (t && await addTask(app, t, day)) { toast(`Tâche ajoutée dans « ${TODO_TITLE} »`); if (!app.atHome) refresh() }
    }
    close()
  }
  const note = h('button', { type: 'button', class: 'btn small', textContent: '📅 Note de ce jour' })
  note.onclick = () => { close(); app.dailyNote(d) }
  acts.append(addT, note)
  body.append(acts)
  const p = dialog({ title: longDay(d).replace(/^./, (c) => c.toUpperCase()), body, ok: 'Fermer', cancel: false })
  close = () => (body.closest('.dlg')?.querySelector('.dlg-btns .btn') as HTMLButtonElement | null)?.click()
  await p
  await (next as (() => Promise<unknown> | void) | null)?.()
}

// ------------------------------------------------------------------ le widget
let shown = new Date()
/** Jour à qui rendre le focus au prochain dessin (après la fenêtre d'un jour, même si le tableau de bord a été refait). */
let refocus: string | null = null
/** Jour qui porte le seul arrêt Tab de la grille (tabindex itinérant). */
let focusDay: string | null = null

const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']

/** Dessine le calendrier dans `body`. Rend une fonction de nettoyage. `fetchMonth` : remplaçable pour les essais. */
export function calendarWidget(app: App, body: HTMLElement, fetchMonth: (month: Date, force: boolean) => Promise<CalState> = monthEvents): () => void {
  let alive = true
  // en-tête construit une fois : ‹ › et « Aujourd'hui » gardent le focus d'un mois à l'autre
  const label = h('b', { class: 'cal-month', id: `cal-m-${Math.random().toString(36).slice(2, 8)}` })
  label.setAttribute('aria-live', 'polite')
  const prev = h('button', { type: 'button', class: 'cal-nav', textContent: '‹', title: 'Mois précédent' })
  const nextB = h('button', { type: 'button', class: 'cal-nav', textContent: '›', title: 'Mois suivant' })
  const todayB = h('button', { type: 'button', class: 'btn small', textContent: 'Aujourd’hui' })
  prev.setAttribute('aria-label', 'Mois précédent'); nextB.setAttribute('aria-label', 'Mois suivant')
  const head = h('div', { class: 'cal-head' }, prev, label, nextB, todayB)
  const grid = h('div', { class: 'cal-grid', role: 'grid' })
  grid.setAttribute('aria-labelledby', label.id)
  const foot = h('div', { class: 'cal-foot' })
  body.append(head, grid, foot)
  let events: GEvent[] = []
  let tasks = new Map<string, DueTask[]>()
  let state: CalState | null = null
  /** numéro de la dernière demande : une réponse plus ancienne (clics rapides sur ›) est ignorée */
  let req = 0

  const monthOf = () => new Date(shown.getFullYear(), shown.getMonth(), 1)
  const cellOf = (k: string) => grid.querySelector<HTMLElement>(`[data-day="${k}"]`)
  const goMonth = (d: Date, day?: string) => {
    shown = new Date(d.getFullYear(), d.getMonth(), 1)
    focusDay = day ?? null
    load()
  }
  prev.onclick = () => { const m = monthOf(); goMonth(new Date(m.getFullYear(), m.getMonth() - 1, 1)) }
  nextB.onclick = () => { const m = monthOf(); goMonth(new Date(m.getFullYear(), m.getMonth() + 1, 1)) }
  todayB.onclick = () => goMonth(new Date(), isoDay(new Date()))

  /** Flèches, Début/Fin (semaine), Pg préc./suiv. (mois) : un seul arrêt Tab pour toute la grille. */
  grid.addEventListener('keydown', (e) => {
    const k = (e.target as HTMLElement).dataset?.day
    const d = k ? parseDay(k) : null
    if (!d) return
    const wd = (d.getDay() + 6) % 7
    const to = e.key === 'ArrowRight' ? addDays(d, 1) : e.key === 'ArrowLeft' ? addDays(d, -1)
      : e.key === 'ArrowDown' ? addDays(d, 7) : e.key === 'ArrowUp' ? addDays(d, -7)
      : e.key === 'Home' ? addDays(d, -wd) : e.key === 'End' ? addDays(d, 6 - wd)
      : e.key === 'PageDown' || e.key === 'PageUp' ? (() => {
        const m = new Date(d.getFullYear(), d.getMonth() + (e.key === 'PageDown' ? 1 : -1), 1)
        return new Date(m.getFullYear(), m.getMonth(), Math.min(d.getDate(), new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()))
      })() : null
    if (!to) return
    e.preventDefault()
    const t = isoDay(to)
    if (to.getMonth() !== monthOf().getMonth() || to.getFullYear() !== monthOf().getFullYear()) { goMonth(to, t); return }
    focusDay = t
    for (const c of grid.querySelectorAll<HTMLElement>('[data-day]')) c.tabIndex = c.dataset.day === t ? 0 : -1
    cellOf(t)?.focus()
  })

  const drawGrid = () => {
    const month = monthOf()
    label.textContent = month.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
    const today = isoDay(new Date())
    const days = monthGrid(month)
    const inMonth = (d: Date) => d.getMonth() === month.getMonth()
    // l'arrêt Tab : le jour choisi s'il est dans ce mois, sinon aujourd'hui, sinon le 1er
    const keys = days.filter(inMonth).map(isoDay)
    if (!focusDay || !keys.includes(focusDay)) focusDay = keys.includes(today) ? today : keys[0]
    const hadFocus = grid.contains(document.activeElement)
    const rows: HTMLElement[] = [h('div', { class: 'cal-row', role: 'row' }, ...WEEKDAYS.map((x) => {
      const c = h('span', { class: 'cal-wd', role: 'columnheader', textContent: x.slice(0, 3) })
      c.setAttribute('aria-label', x)
      return c
    }))]
    let row: HTMLElement | null = null
    days.forEach((d, i) => {
      if (i % 7 === 0) rows.push(row = h('div', { class: 'cal-row', role: 'row' }))
      const k = isoDay(d)
      const evs = eventsOn(events, k)
      const ts = tasks.get(k) ?? []
      const late = k < today && ts.length > 0
      const cell = h('button', { type: 'button', role: 'gridcell', class: 'cal-day-cell' + (inMonth(d) ? '' : ' out') + (k === today ? ' today' : '') + (late ? ' late' : '') })
      cell.dataset.day = k
      cell.tabIndex = k === focusDay ? 0 : -1
      if (k === today) cell.setAttribute('aria-current', 'date')
      cell.append(h('span', { class: 'cal-n', textContent: String(d.getDate()) }))
      const marks = h('span', { class: 'cal-marks' })
      for (const e of evs.slice(0, 3)) marks.append(dot(e.color, 'i'))
      if (ts.length) marks.append(h('i', { class: 'cal-task', textContent: '☐' + (ts.length > 1 ? ts.length : '') }))
      cell.append(marks)
      const what = [...evs.map((e) => (e.allDay ? '' : e.start + ' ') + e.title), ...ts.map((t) => '☐ ' + t.text)]
      // « en retard » dit en texte (pas seulement en rouge)
      const lateTxt = late ? (ts.length > 1 ? `${ts.length} tâches en retard` : 'tâche en retard') : ''
      cell.title = [...what, lateTxt].filter(Boolean).join('\n')
      cell.setAttribute('aria-label', `${longDay(d)}${k === today ? ', aujourd’hui' : ''}${late ? ', ' + lateTxt : ''}${what.length ? ' : ' + what.join(', ') : ''}`)
      cell.onclick = () => {
        focusDay = k; refocus = k
        void openDay(app, k, events, () => load(true)).finally(() => {
          // la fenêtre fermée (et le tableau de bord peut-être refait) : le focus revient sur ce jour
          if (refocus === k) { refocus = null; if (!document.activeElement || document.activeElement === document.body) liveFocusFn?.(k) }
        })
      }
      row!.append(cell)
    })
    grid.replaceChildren(...rows)
    const want = refocus && (!document.activeElement || document.activeElement === document.body) ? refocus : hadFocus ? focusDay : null
    if (want) cellOf(want)?.focus()
  }

  const drawFoot = () => {
    foot.replaceChildren()
    const st = state?.kind
    if (st === 'off' && gcalTrial()) {
      const c = h('button', { type: 'button', class: 'btn small', textContent: '🔗 Connecter Google Agenda' })
      c.onclick = async () => { if (await connectCalendar()) load(true) }
      foot.append(c)
    } else if (st === 'login') {
      const c = h('button', { type: 'button', class: 'btn small primary', textContent: '🔗 Reconnecter Google Agenda' })
      c.onclick = async () => { if (await connectCalendar()) load(true) }
      foot.append(c)
    } else if (st === 'error') foot.append(h('small', { class: 'bad', textContent: '⚠ ' + (state as { msg: string }).msg }))
    else if (st === 'ok') {
      const set = h('button', { type: 'button', class: 'btn small', textContent: '⚙ Agendas' })
      set.onclick = () => void pickCalendars()
      const ref = h('button', { type: 'button', class: 'btn small', textContent: '↻', title: 'Relire Google Agenda' })
      ref.setAttribute('aria-label', 'Relire Google Agenda')
      ref.onclick = () => load(true)
      foot.append(set, ref)
    }
  }

  const apply = (id: number, st: CalState) => {
    if (!alive || id !== req) return // réponse périmée : un autre mois a été demandé depuis
    state = st
    // les événements affichés sont toujours ceux de la réponse en cours (pas ceux d'un autre mois ni d'avant une erreur)
    events = st.kind === 'ok' ? st.events : []
    drawGrid(); drawFoot()
  }
  const load = (force = false) => {
    if (!alive) return
    const id = ++req
    // tâches lues une seule fois par affichage (et réutilisées quand les rendez-vous arrivent)
    tasks = new Map()
    for (const t of allTasks(app)) if (t.due) { const l = tasks.get(t.due); if (l) l.push(t); else tasks.set(t.due, [t]) }
    drawGrid()
    void fetchMonth(shown, force).then((st) => apply(id, st)).catch((e) => apply(id, { kind: 'error', msg: String(e) }))
  }
  const focusHere = (k: string) => { if (alive) cellOf(k)?.focus() }
  liveFocusFn = focusHere
  load()
  const off = onCalendar(() => load())
  return () => { alive = false; off(); if (liveFocusFn === focusHere) liveFocusFn = null }
}
/** Le calendrier affiché en dernier (pour rendre le focus à un jour après sa fenêtre). */
let liveFocusFn: ((k: string) => void) | null = null
