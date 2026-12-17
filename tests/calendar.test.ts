import { describe, it, expect } from 'vitest'
import { dueOf, monthGrid, isoDay, parseDay, dueLabel } from '../src/calendar/dates'
import { fromApi, toApi, GCal, patchOf, inputOf } from '../src/calendar/gcal'
import { appendTask } from '../src/calendar/ui'
import { NeedsLogin } from '../src/sync/google-auth'

describe('échéances des tâches', () => {
  const today = new Date(2026, 11, 17)
  it('lit les trois écritures', () => {
    expect(dueOf('Rendre le TP 📅 2026-12-20', today)).toEqual({ due: '2026-12-20', text: 'Rendre le TP' })
    expect(dueOf('📅 20/12/2026 appeler', today)?.due).toBe('2026-12-20')
    expect(dueOf('Payer 📅 5/1', today)?.due).toBe('2027-01-05') // janvier prochain
    expect(dueOf('Bilan 📅 1/12', today)?.due).toBe('2026-12-01') // passé récent : cette année
    expect(dueOf('pas de date', today)).toBeNull()
    expect(dueOf('📅 2026-02-30', today)).toBeNull()
  })
  it('étiquettes', () => {
    expect(dueLabel('2026-12-17', today).label).toBe('aujourd’hui')
    expect(dueLabel('2026-12-18', today).label).toBe('demain')
    expect(dueLabel('2026-12-10', today).late).toBe(true)
  })
  it('grille du mois : 42 jours, lundi en premier', () => {
    const g = monthGrid(new Date(2026, 11, 1))
    expect(g).toHaveLength(42)
    expect(isoDay(g[0])).toBe('2026-11-30') // lundi
    expect(g.some((d) => isoDay(d) === '2026-12-31')).toBe(true)
    expect(parseDay('2026-13-01')).toBeNull()
  })
  it('ajoute une tâche à la fin d’une note', () => {
    const empty = appendTask({ type: 'doc', content: [{ type: 'paragraph' }] }, 'A')
    expect(empty.content).toEqual([{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }] }])
    const two = appendTask(empty, 'B')
    expect(two.content).toHaveLength(1)
    expect(two.content![0].content).toHaveLength(2)
    expect(empty.content![0].content).toHaveLength(1) // l'original n'est pas touché
  })
})

describe('Google Agenda', () => {
  it('événements de l’API → forme simple', () => {
    const day = fromApi({ id: 'a', summary: 'Salon', start: { date: '2026-12-20' }, end: { date: '2026-12-23' } }, 'c', '#f00')!
    expect(day).toMatchObject({ allDay: true, day: '2026-12-20', lastDay: '2026-12-22', start: '' })
    const t = new Date(2026, 11, 18, 9, 30), e = new Date(2026, 11, 18, 11, 0)
    const timed = fromApi({ id: 'b', start: { dateTime: t.toISOString() }, end: { dateTime: e.toISOString() } }, 'c', '#f00')!
    expect(timed).toMatchObject({ allDay: false, day: '2026-12-18', lastDay: '2026-12-18', start: '09:30', end: '11:00', title: '(sans titre)' })
    expect(fromApi({ id: 'x', status: 'cancelled', start: { date: '2026-12-01' } }, 'c', '')).toBeNull()
  })
  it('forme simple → API (fin exclusive, heure de fin corrigée)', () => {
    expect(toApi({ title: 'Congés', day: '2026-12-24', endDay: '2026-12-26', allDay: true, start: '', end: '', location: '', description: '' }))
      .toMatchObject({ summary: 'Congés', start: { date: '2026-12-24' }, end: { date: '2026-12-27' } })
    const r = toApi({ title: 'RDV', day: '2026-12-18', allDay: false, start: '14:00', end: '13:00', location: 'Salle B', description: '' }) as { start: { dateTime: string }; end: { dateTime: string }; location: string }
    expect(r.start.dateTime).toMatch(/^2026-12-18T14:00:00[+-]\d\d:\d\d$/)
    expect(r.end.dateTime).toMatch(/^2026-12-18T15:00:00/)
    expect(r.location).toBe('Salle B')
  })
  it('appels : jeton, agendas, refus → reconnexion', async () => {
    const calls: string[] = []
    let invalid = 0
    const auth = { token: async () => 'tok', invalidate: () => { invalid++ } }
    const f = (async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url.replace('https://www.googleapis.com/calendar/v3', '')}`)
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
      if (url.includes('calendarList')) return new Response(JSON.stringify({ items: [{ id: 'p', summary: 'Moi', primary: true, accessRole: 'owner', backgroundColor: '#123456' }, { id: 'f', summary: 'Fériés', accessRole: 'reader' }] }))
      if (url.includes('/events?')) return new Response(JSON.stringify({ items: [{ id: 'e1', summary: 'Cours', start: { date: '2026-12-18' }, end: { date: '2026-12-19' } }] }))
      if (init.method === 'DELETE') return new Response(null, { status: 401 })
      return new Response('{}')
    }) as unknown as typeof fetch
    const g = new GCal(auth, f)
    const cals = await g.calendars()
    expect(cals.map((c) => [c.name, c.writable])).toEqual([['Moi', true], ['Fériés', false]])
    const evs = await g.events(cals, new Date(2026, 11, 1), new Date(2027, 0, 1))
    expect(evs).toHaveLength(2) // un par agenda
    expect(evs[0]).toMatchObject({ title: 'Cours', day: '2026-12-18' })
    await g.create('p', { title: 'X', day: '2026-12-18', allDay: true, start: '', end: '', location: '', description: '' })
    expect(calls).toContain('POST /calendars/p/events')
    await expect(g.remove('p', 'e1')).rejects.toBeInstanceOf(NeedsLogin)
    expect(invalid).toBe(1)
  })
})

describe('corrections de l’audit', () => {
  it('« dd/mm » sans année : retard gardé, janvier prochain', async () => {
    const { dueOf } = await import('../src/calendar/dates')
    expect(dueOf('x 📅 05/01', new Date(2026, 11, 20))?.due).toBe('2027-01-05')
    expect(dueOf('x 📅 20/12', new Date(2027, 0, 10))?.due).toBe('2026-12-20')
    expect(dueOf('x 📅 05/01', new Date(2026, 2, 10))?.due).toBe('2026-01-05')
  })
  it('« dd/mm » sans année : règle fixe (M1) : année civile en cours, pont autour du jour de l’an', () => {
    // écrit en mars, relu en décembre : toujours en retard, jamais « juin prochain »
    expect(dueOf('x 📅 20/06', new Date(2026, 2, 10))?.due).toBe('2026-06-20')
    expect(dueOf('x 📅 20/06', new Date(2026, 11, 25))?.due).toBe('2026-06-20')
    expect(dueLabel(dueOf('x 📅 20/06', new Date(2026, 11, 25))!.due, new Date(2026, 11, 25)).late).toBe(true)
    // pont : janvier-février lus en novembre-décembre = l'an prochain ; l'inverse = l'an passé
    expect(dueOf('x 📅 15/02', new Date(2026, 10, 1))?.due).toBe('2027-02-15')
    expect(dueOf('x 📅 15/11', new Date(2027, 1, 28))?.due).toBe('2026-11-15')
    expect(dueOf('x 📅 15/03', new Date(2026, 11, 20))?.due).toBe('2026-03-15')
    // une même tâche ne change pas d'année d'un jour sur l'autre en cours d'année
    const seen = new Set<string>()
    for (let m = 2; m <= 11; m++) seen.add(dueOf('x 📅 20/06', new Date(2026, m, 1))!.due)
    expect([...seen]).toEqual(['2026-06-20'])
  })
  it('« 29/02 » garde son échéance ; année à 3 chiffres refusée', () => {
    expect(dueOf('x 📅 29/02', new Date(2026, 11, 17))?.due).toBe('2028-02-29')
    expect(dueOf('x 📅 29/02', new Date(2029, 0, 10))?.due).toBe('2028-02-29')
    expect(dueOf('x 📅 29/02', new Date(2028, 5, 1))?.due).toBe('2028-02-29')
    expect(dueOf('x 📅 29/02/2026', new Date(2026, 0, 1))).toBeNull() // date écrite en entier et fausse
    expect(dueOf('x 📅 20/12/202', new Date(2026, 0, 1))).toBeNull()
    expect(dueOf('x 📅 20/12/26', new Date(2026, 0, 1))?.due).toBe('2026-12-20')
  })
  it('modification : champs vidés et passage journée ↔ heure effacés', async () => {
    const { toApi } = await import('../src/calendar/gcal')
    const i = { title: 'A', location: '', description: '', allDay: true, day: '2026-12-17', endDay: '', start: '', end: '' }
    expect(toApi(i, true)).toMatchObject({ location: null, description: null, start: { date: '2026-12-17', dateTime: null } })
    expect(JSON.parse(JSON.stringify(toApi(i)))).not.toHaveProperty('location')
    expect(toApi({ ...i, allDay: false, start: '10:00', end: '11:00' }, true)).toMatchObject({ start: { date: null } })
  })
})

describe('Google Agenda : modifier ne raccourcit plus un rendez-vous (audit 0.3.0, C1)', () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString()
  const salon = fromApi({ id: 's', summary: 'Salon', start: { dateTime: at(14, 9), timeZone: 'America/New_York' }, end: { dateTime: at(16, 17), timeZone: 'America/New_York' } }, 'c', '#f00')!
  const nuit = fromApi({ id: 'n', summary: 'Intervention de nuit', start: { dateTime: at(14, 22) }, end: { dateTime: at(15, 2) } }, 'c', '#f00')!
  it('lecture : jour et heure de fin complets, fuseau d’origine', () => {
    expect(salon).toMatchObject({ day: '2026-12-14', lastDay: '2026-12-16', endDay: '2026-12-16', start: '09:00', end: '17:00', tz: 'America/New_York' })
    expect(nuit).toMatchObject({ day: '2026-12-14', lastDay: '2026-12-15', endDay: '2026-12-15', start: '22:00', end: '02:00' })
    // fin pile à minuit : affiché sur un seul jour, mais l'heure de fin tombe le lendemain
    const minuit = fromApi({ id: 'm', start: { dateTime: at(14, 23) }, end: { dateTime: at(15, 0) } }, 'c', '')!
    expect(minuit).toMatchObject({ lastDay: '2026-12-14', endDay: '2026-12-15', end: '00:00' })
  })
  it('renommer seulement : le PATCH ne contient que le titre', () => {
    expect(patchOf(salon, { ...inputOf(salon), title: 'Salon pro' })).toEqual({ summary: 'Salon pro' })
    expect(patchOf(nuit, { ...inputOf(nuit), title: 'Garde' })).toEqual({ summary: 'Garde' })
    expect(patchOf(nuit, inputOf(nuit))).toEqual({})
    expect(patchOf(salon, { ...inputOf(salon), location: ' Lyon ' })).toEqual({ location: 'Lyon' })
  })
  it('sans changement, début et fin recalculés redonnent les mêmes instants', () => {
    for (const ev of [salon, nuit]) {
      const r = toApi(inputOf(ev)) as { start: { dateTime: string }; end: { dateTime: string } }
      const api = ev === salon ? [at(14, 9), at(16, 17)] : [at(14, 22), at(15, 2)]
      expect([new Date(r.start.dateTime).toISOString(), new Date(r.end.dateTime).toISOString()]).toEqual(api)
    }
  })
  it('heures changées : début et fin complets, fuseau d’origine gardé', () => {
    const r = patchOf(salon, { ...inputOf(salon), end: '18:00' }) as { start: { dateTime: string; timeZone: string }; end: { dateTime: string; timeZone: string } }
    expect(new Date(r.end.dateTime).toISOString()).toBe(at(16, 18))
    expect(new Date(r.start.dateTime).toISOString()).toBe(at(14, 9))
    expect(r.end.timeZone).toBe('America/New_York')
    // nouvelle garde de nuit saisie sans « Fin le » : 22:00 → 02:00 = le lendemain, pas 23:00
    const n = toApi({ title: 'Garde', day: '2026-12-14', allDay: false, start: '22:00', end: '02:00', location: '', description: '' }) as { end: { dateTime: string } }
    expect(new Date(n.end.dateTime).toISOString()).toBe(at(15, 2))
  })
  it('l’appel : rien de changé, aucun PATCH ; sinon le corps réduit', async () => {
    const sent: { method: string; body: unknown }[] = []
    const f = (async (_u: string, init: RequestInit) => { sent.push({ method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : null }); return new Response('{}') }) as unknown as typeof fetch
    const g = new GCal({ token: async () => 't', invalidate: () => {} }, f)
    expect(await g.update(salon, inputOf(salon))).toBeNull()
    expect(sent).toHaveLength(0)
    await g.update(salon, { ...inputOf(salon), title: 'Salon 2027' })
    expect(sent).toEqual([{ method: 'PATCH', body: { summary: 'Salon 2027' } }])
  })
})
