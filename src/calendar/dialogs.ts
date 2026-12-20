/**
 * Fenêtres du calendrier : un jour (rendez-vous, tâches, ajouts), un rendez-vous (création, modification),
 * choix des agendas. Chargées au premier clic (audit 0.3.0, M9).
 */
import type { App } from '../ui/app'
import { h, toast, dialog } from '../ui/dom'
import * as db from '../store/db'
import { NeedsLogin } from '../sync/google-auth'
import { tellForgot } from '../ui/google-forgot'
import { GCalError, type GCalendar, type GEvent, type EventInput } from './gcal'
import { isoDay, parseDay, addDays, longDay, daysBetween } from './dates'
import { gcalApi, allCalendars, calendarChanged, calendarOn, disconnectCalendar, eventsOn, allTasks, addTask, dot, TODO_TITLE, CALS_SELECTED_KEY } from './ui'

/** Fenêtre d'un rendez-vous : création (ev null) ou modification. Rend true si quelque chose a changé. */
async function editEvent(day: string, ev: GEvent | null): Promise<boolean> {
  const api = gcalApi()
  if (!api) return false
  let list: GCalendar[]
  try { list = (await allCalendars()).filter((c) => c.writable || c.id === ev?.calId) } catch (e) { toast(e instanceof NeedsLogin ? 'Reconnecte Google Agenda' : String(e instanceof Error ? e.message : e)); return false }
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
    try { await api.remove(ev!.calId, ev!.id); deleted = true; (body.closest('.dlg')?.querySelector('.dlg-btns .btn:not(.primary)') as HTMLButtonElement | null)?.click() } catch (e) { msg.textContent = e instanceof Error ? e.message : String(e) }
  }
  // champ à corriger : le focus y retourne quand la fenêtre se rouvre
  let focusOn: HTMLElement | null = title
  for (;;) {
    const p = dialog({ title: ev ? '📆 Rendez-vous' : '📆 Nouveau rendez-vous', body, ok: ev ? 'Enregistrer' : 'Ajouter à Google Agenda', wide: true })
    focusOn?.focus(); focusOn = null
    const ok = await p
    if (deleted) { calendarChanged(); toast('Rendez-vous supprimé'); return true }
    if (!ok) return false
    if (!title.value.trim()) { msg.textContent = 'Donne un titre au rendez-vous.'; focusOn = title; continue }
    if (!parseDay(date.value)) { msg.textContent = 'Choisis un jour.'; focusOn = date; continue }
    if (parseDay(endDate.value) && endDate.value < date.value) { msg.textContent = 'La fin est avant le début.'; focusOn = endDate; continue }
    const input: EventInput = { title: title.value, day: date.value, endDay: parseDay(endDate.value) ? endDate.value : undefined, allDay: allDay.checked, start: start.value, end: end.value, location: loc.value, description: desc.value }
    msg.textContent = 'Enregistrement…'
    try {
      if (ev) await api.update(ev, input)
      else await api.create(cal.value, input)
      calendarChanged()
      toast(ev ? 'Rendez-vous modifié' : 'Rendez-vous ajouté à Google Agenda')
      return true
    } catch (e) { msg.textContent = e instanceof NeedsLogin ? 'Connexion Google expirée : ferme cette fenêtre et clique « Reconnecter » sur le calendrier.' : e instanceof GCalError || e instanceof Error ? e.message : String(e) }
  }
}

/** Choix des agendas affichés. */
export async function pickCalendars() {
  if (!gcalApi()) return
  let list: GCalendar[]
  try { list = await allCalendars() } catch (e) { toast(e instanceof Error ? e.message : String(e)); return }
  const sel = new Set((await db.get<string[]>('meta', CALS_SELECTED_KEY).catch(() => undefined)) ?? list.map((c) => c.id))
  const rows = list.map((c) => {
    const cb = h('input', { type: 'checkbox', checked: sel.has(c.id) }) as HTMLInputElement
    cb.onchange = () => { if (cb.checked) sel.add(c.id); else sel.delete(c.id) }
    return h('label', { class: 'lock-check' }, cb, dot(c.color), ' ' + c.name + (c.writable ? '' : ' (lecture seule)'))
  })
  const disc = h('button', { type: 'button', class: 'btn small', textContent: 'Déconnecter Google Agenda' })
  let gone = false
  disc.onclick = async () => {
    const f = await disconnectCalendar(); gone = true; (disc.closest('.dlg')?.querySelector('.dlg-btns .btn:not(.primary)') as HTMLButtonElement | null)?.click()
    void tellForgot(f, 'agenda') // audit 0.3.8 : dit si l'accès reste ouvert chez Google, et comment le retirer
  }
  const ok = await dialog({ title: '📆 Agendas affichés', body: h('div', {}, ...rows, h('p', { class: 'muted small', textContent: 'Trame lit et modifie tes rendez-vous directement dans Google Agenda ; rien n’est copié dans ton coffre.' }), disc), ok: 'Enregistrer' })
  if (gone || !ok) return
  await db.put('meta', [...sel], CALS_SELECTED_KEY)
  calendarChanged()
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
  if (gcalApi() && await calendarOn()) {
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

