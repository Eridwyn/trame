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

export interface GCalendar { id: string; name: string; color: string; primary: boolean; writable: boolean }
export interface GEvent {
  id: string
  calId: string
  title: string
  /** jour de début « AAAA-MM-JJ » */
  day: string
  /** jour de fin inclus (événement sur plusieurs jours) */
  lastDay: string
  allDay: boolean
  /** « 09:30 » (vide pour la journée entière) */
  start: string
  end: string
  location: string
  description: string
  link: string
  color: string
}
export interface EventInput { title: string; day: string; allDay: boolean; start: string; end: string; location: string; description: string; endDay?: string }

interface ApiEvent {
  id: string; summary?: string; location?: string; description?: string; htmlLink?: string; status?: string
  start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string }
}

export class GCalError extends Error { constructor(msg: string, readonly status = 0) { super(msg); this.name = 'GCalError' } }

const hm = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }

/** Événement de l'API → forme simple (dates locales). */
export function fromApi(e: ApiEvent, calId: string, color: string): GEvent | null {
  if (e.status === 'cancelled' || !e.start) return null
  const allDay = !!e.start.date
  let day: string, lastDay: string
  if (allDay) {
    day = e.start.date!
    // fin exclusive chez Google pour les journées entières
    const end = e.end?.date ? parseDay(e.end.date) : null
    lastDay = end ? isoDay(addDays(end, -1)) : day
    if (lastDay < day) lastDay = day
  } else {
    if (!e.start.dateTime) return null
    day = isoDay(new Date(e.start.dateTime))
    lastDay = e.end?.dateTime ? isoDay(new Date(new Date(e.end.dateTime).getTime() - 1)) : day
    if (lastDay < day) lastDay = day
  }
  return {
    id: e.id, calId, title: e.summary || '(sans titre)', day, lastDay, allDay,
    start: allDay ? '' : hm(e.start.dateTime!), end: allDay || !e.end?.dateTime ? '' : hm(e.end.dateTime),
    location: e.location ?? '', description: e.description ?? '', link: e.htmlLink ?? '', color,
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

/** Forme simple → corps de l'API. Une fin avant le début est ramenée à une heure après. */
export function toApi(i: EventInput, patch = false): Record<string, unknown> {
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
  let e = at(i.endDay && i.endDay >= i.day ? i.endDay : i.day, i.end || '')
  if (!i.end || e.getTime() <= s.getTime()) e = new Date(s.getTime() + 3600_000)
  const fmt = (d: Date) => `${isoDay(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00${offset(d)}`
  const tz = localZone()
  const clear = patch ? { date: null } : {}
  return { ...base, start: { dateTime: fmt(s), ...(tz ? { timeZone: tz } : {}), ...clear }, end: { dateTime: fmt(e), ...(tz ? { timeZone: tz } : {}), ...clear } }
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

  /** Événements de [from, to[ (jours locaux) des agendas donnés, récurrences dépliées. */
  async events(cals: GCalendar[], from: Date, to: Date): Promise<GEvent[]> {
    const q = `singleEvents=true&orderBy=startTime&maxResults=2500&timeMin=${encodeURIComponent(from.toISOString())}&timeMax=${encodeURIComponent(to.toISOString())}`
    const lists = await Promise.all(cals.map(async (c) => {
      const r = await this.call<{ items?: ApiEvent[] }>('GET', `/calendars/${encodeURIComponent(c.id)}/events?${q}`)
      return (r.items ?? []).map((e) => fromApi(e, c.id, c.color)).filter((e): e is GEvent => !!e)
    }))
    return lists.flat().sort((a, b) => a.day.localeCompare(b.day) || Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start))
  }

  create(calId: string, i: EventInput) { return this.call<ApiEvent>('POST', `/calendars/${encodeURIComponent(calId)}/events`, toApi(i)) }
  update(calId: string, id: string, i: EventInput) { return this.call<ApiEvent>('PATCH', `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(id)}`, toApi(i, true)) }
  remove(calId: string, id: string) { return this.call<void>('DELETE', `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(id)}`) }
}
