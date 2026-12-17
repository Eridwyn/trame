/**
 * Google Agenda : liste des agendas, événements d'une période, création, modification, suppression.
 * Appelé directement depuis la page (l'API Google accepte les appels d'une page avec un jeton).
 * Rien n'est écrit sur le disque : les événements restent en mémoire, le jeton est chiffré dans le coffre
 * local (« sync:… », jamais synchronisé).
 */
import type { TokenProvider } from '../sync/gdrive'
import { NeedsLogin } from '../sync/google-auth'
import { isoDay, parseDay, addDays } from './dates'

const API = 'https://www.googleapis.com/calendar/v3'
/** Pages lues au plus par agenda et par mois (20 × 2 500 événements : un garde-fou, pas une coupure réelle). */
const MAX_PAGES = 20

export interface GCalendar { id: string; name: string; color: string; primary: boolean; writable: boolean }
export interface GEvent {
  id: string
  calId: string
  title: string
  /** jour de début « AAAA-MM-JJ » */
  day: string
  /** jour de fin inclus (événement sur plusieurs jours) */
  lastDay: string
  /** jour où tombe l'heure de fin (« 22:00 → 02:00 » : le lendemain) ; = lastDay pour la journée entière */
  endDay: string
  allDay: boolean
  /** « 09:30 » (vide pour la journée entière) */
  start: string
  end: string
  location: string
  description: string
  link: string
  color: string
  /** fuseau d'origine de l'événement (gardé à la modification) */
  tz?: string
}
export interface EventInput { title: string; day: string; allDay: boolean; start: string; end: string; location: string; description: string; endDay?: string }

interface ApiEvent {
  id: string; summary?: string; location?: string; description?: string; htmlLink?: string; status?: string
  start?: { date?: string; dateTime?: string; timeZone?: string }; end?: { date?: string; dateTime?: string; timeZone?: string }
}

export class GCalError extends Error { constructor(msg: string, readonly status = 0) { super(msg); this.name = 'GCalError' } }

const hm = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }

/** Événement de l'API → forme simple (dates locales). */
export function fromApi(e: ApiEvent, calId: string, color: string): GEvent | null {
  if (e.status === 'cancelled' || !e.start) return null
  const allDay = !!e.start.date
  let day: string, lastDay: string, endDay: string
  if (allDay) {
    day = e.start.date!
    // fin exclusive chez Google pour les journées entières
    const end = e.end?.date ? parseDay(e.end.date) : null
    lastDay = end ? isoDay(addDays(end, -1)) : day
    if (lastDay < day) lastDay = day
    endDay = lastDay
  } else {
    if (!e.start.dateTime) return null
    day = isoDay(new Date(e.start.dateTime))
    lastDay = e.end?.dateTime ? isoDay(new Date(new Date(e.end.dateTime).getTime() - 1)) : day
    if (lastDay < day) lastDay = day
    endDay = e.end?.dateTime ? isoDay(new Date(e.end.dateTime)) : day
    if (endDay < day) endDay = day
  }
  const tz = e.start.timeZone || e.end?.timeZone
  return {
    id: e.id, calId, title: e.summary || '(sans titre)', day, lastDay, endDay, allDay,
    start: allDay ? '' : hm(e.start.dateTime!), end: allDay || !e.end?.dateTime ? '' : hm(e.end.dateTime),
    location: e.location ?? '', description: e.description ?? '', link: e.htmlLink ?? '', color,
    ...(tz ? { tz } : {}),
  }
}

/** Décalage local « +01:00 » d'une date. */
function offset(d: Date) {
  const m = -d.getTimezoneOffset()
  const s = m >= 0 ? '+' : '-'
  const a = Math.abs(m)
  return `${s}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`
}
const localZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return undefined } }

/**
 * Forme simple → corps de l'API. Rendez-vous à heures : la fin tombe le jour `endDay` (le jour du début s'il
 * manque) ; une fin avant le début le même jour passe au lendemain si cela fait une nuit (« 22:00 → 02:00 », au plus 12 h) ;
 * sinon, comme sans heure de fin : une heure.
 * `tz` : fuseau à indiquer (celui d'origine de l'événement modifié ; sinon celui de l'appareil).
 */
export function toApi(i: EventInput, patch = false, tz = localZone()): Record<string, unknown> {
  // modification (PATCH) : null efface un champ vidé, et passer de « toute la journée » à une heure (ou l'inverse)
  // doit effacer l'autre forme, sinon Google garde l'ancienne valeur
  const empty = patch ? null : undefined
  const base = { summary: i.title.trim() || '(sans titre)', location: i.location.trim() || empty, description: i.description.trim() || empty }
  if (i.allDay) {
    const last = parseDay(i.endDay && i.endDay >= i.day ? i.endDay : i.day)!
    const clear = patch ? { dateTime: null, timeZone: null } : {}
    return { ...base, start: { date: i.day, ...clear }, end: { date: isoDay(addDays(last, 1)), ...clear } }
  }
  const at = (day: string, t: string) => {
    const d = parseDay(day)!
    const [h, m] = (t || '09:00').split(':').map(Number)
    d.setHours(h || 0, m || 0, 0, 0)
    return d
  }
  const s = at(i.day, i.start)
  const sameDay = !i.endDay || i.endDay <= i.day
  let e = at(sameDay ? i.day : i.endDay!, i.end || '')
  if (i.end && sameDay && e.getTime() <= s.getTime()) {
    // « 22:00 → 02:00 » : une nuit (au plus 12 h), pas une faute de frappe comme « 14:00 → 13:00 »
    const next = at(isoDay(addDays(parseDay(i.day)!, 1)), i.end)
    if (next.getTime() - s.getTime() <= 12 * 3600_000) e = next
  }
  if (!i.end || e.getTime() <= s.getTime()) e = new Date(s.getTime() + 3600_000)
  const fmt = (d: Date) => `${isoDay(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00${offset(d)}`
  const clear = patch ? { date: null } : {}
  return { ...base, start: { dateTime: fmt(s), ...(tz ? { timeZone: tz } : {}), ...clear }, end: { dateTime: fmt(e), ...(tz ? { timeZone: tz } : {}), ...clear } }
}

/** Ce que le formulaire montre d'un événement existant (point de comparaison des modifications). */
export function inputOf(ev: GEvent): EventInput {
  return { title: ev.title, day: ev.day, endDay: ev.allDay ? ev.lastDay : ev.endDay, allDay: ev.allDay, start: ev.start, end: ev.end, location: ev.location, description: ev.description }
}

/**
 * Corps du PATCH d'une modification : SEULEMENT ce qui a changé dans le formulaire. Renommer un salon de trois
 * jours ou une garde de nuit ne renvoie ni début ni fin (Google les garde tels quels) ; si les dates ou heures
 * changent, le fuseau d'origine de l'événement est gardé. Objet vide : rien à envoyer.
 */
export function patchOf(ev: GEvent, i: EventInput): Record<string, unknown> {
  const was = inputOf(ev)
  const full = toApi(i, true, ev.tz ?? localZone())
  const out: Record<string, unknown> = {}
  const same = (a: string | undefined, b: string | undefined) => (a ?? '').trim() === (b ?? '').trim()
  if (!same(i.title, was.title === '(sans titre)' && !i.title.trim() ? '' : was.title)) out.summary = full.summary
  if (!same(i.location, was.location)) out.location = full.location
  if (!same(i.description, was.description)) out.description = full.description
  const when = i.allDay !== was.allDay || i.day !== was.day || (i.endDay || i.day) !== (was.endDay || was.day) ||
    (!i.allDay && (i.start !== was.start || i.end !== was.end))
  if (when) { out.start = full.start; out.end = full.end }
  return out
}

export class GCal {
  constructor(private auth: TokenProvider & { invalidate(): void }, private doFetch: typeof fetch = (...a) => fetch(...a)) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await this.auth.token()
    let r: Response
    try {
      r = await this.doFetch(API + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch { throw new GCalError('Google Agenda injoignable (connexion internet ?)') }
    if (r.status === 401) { this.auth.invalidate(); throw new NeedsLogin() }
    if (r.status === 204) return undefined as T
    if (!r.ok) {
      let msg = ''
      try { msg = ((await r.json()) as { error?: { message?: string } }).error?.message ?? '' } catch { /* rien */ }
      if (r.status === 403 && /has not been used|disabled/i.test(msg)) throw new GCalError('L’API Google Calendar n’est pas activée dans le projet Google de Trame.', 403)
      if (r.status === 403 && /insufficient/i.test(msg)) { this.auth.invalidate(); throw new NeedsLogin() }
      throw new GCalError(`Google Agenda refuse (${r.status})${msg ? ' : ' + msg : ''}`, r.status)
    }
    return (await r.json()) as T
  }

  async calendars(): Promise<GCalendar[]> {
    const out: GCalendar[] = []
    let page = ''
    do {
      const r = await this.call<{ items?: { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; accessRole?: string; hidden?: boolean }[]; nextPageToken?: string }>(
        'GET', `/users/me/calendarList?maxResults=250${page ? '&pageToken=' + encodeURIComponent(page) : ''}`)
      for (const c of r.items ?? []) {
        if (c.hidden) continue
        out.push({ id: c.id, name: c.summaryOverride || c.summary || c.id, color: c.backgroundColor || '#4343bf', primary: !!c.primary, writable: c.accessRole === 'owner' || c.accessRole === 'writer' })
      }
      page = r.nextPageToken ?? ''
    } while (page)
    return out.sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name, 'fr'))
  }

  /** Événements de [from, to[ (jours locaux) des agendas donnés, récurrences dépliées, toutes les pages. */
  async events(cals: GCalendar[], from: Date, to: Date): Promise<GEvent[]> {
    const q = `singleEvents=true&orderBy=startTime&maxResults=2500&timeMin=${encodeURIComponent(from.toISOString())}&timeMax=${encodeURIComponent(to.toISOString())}`
    const lists = await Promise.all(cals.map(async (c) => {
      const out: GEvent[] = []
      let page = ''
      // un agenda chargé (récurrences dépliées, agendas partagés) dépasse une page : on suit nextPageToken
      for (let n = 0; n < MAX_PAGES; n++) {
        const r = await this.call<{ items?: ApiEvent[]; nextPageToken?: string }>('GET', `/calendars/${encodeURIComponent(c.id)}/events?${q}${page ? '&pageToken=' + encodeURIComponent(page) : ''}`)
        for (const e of r.items ?? []) { const g = fromApi(e, c.id, c.color); if (g) out.push(g) }
        page = r.nextPageToken ?? ''
        if (!page) break
      }
      return out
    }))
    return lists.flat().sort((a, b) => a.day.localeCompare(b.day) || Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start))
  }

  create(calId: string, i: EventInput) { return this.call<ApiEvent>('POST', `/calendars/${encodeURIComponent(calId)}/events`, toApi(i)) }
  /** Modification : seuls les champs changés partent (voir patchOf) ; rien de changé, rien d'envoyé. */
  async update(ev: GEvent, i: EventInput): Promise<ApiEvent | null> {
    const body = patchOf(ev, i)
    if (!Object.keys(body).length) return null
    return this.call<ApiEvent>('PATCH', `/calendars/${encodeURIComponent(ev.calId)}/events/${encodeURIComponent(ev.id)}`, body)
  }
  remove(calId: string, id: string) { return this.call<void>('DELETE', `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(id)}`) }
}
