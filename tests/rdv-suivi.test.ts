import { describe, it, expect } from 'vitest'
import { Tally, merge, estimate, page, FLUSH_EVERY } from '../rdv/src/stats'
import { Room, type RoomIO, type Sock, type Stat } from '../rdv/src/room'

describe('suivi du déploiement (compteurs anonymes)', () => {
  it('Tally : envoi groupé une fois par minute, rien perdu si l’envoi rate', () => {
    const t = new Tally()
    t.add('ouverture'); t.add('ouverture'); t.add('lien_cree', 3)
    const a = t.take(FLUSH_EVERY + 1)!
    expect(a).toEqual({ ouverture: 2, lien_cree: 3 })
    t.add('revoque')
    expect(t.take(FLUSH_EVERY + 2)).toBeNull() // trop tôt
    t.putBack(a)
    expect(t.take(FLUSH_EVERY + 2, true)).toEqual({ revoque: 1, ouverture: 2, lien_cree: 3 })
  })
  it('merge ignore ce qui n’est pas un nombre positif', () => {
    expect(merge({ ouverture: 1 }, { ouverture: 2, revoque: -4, complet: NaN } as never)).toEqual({ ouverture: 3 })
  })
  it('estimation : messages comptés à 1 pour 20', () => {
    expect(estimate({ req_worker: 10, req_salon: 10, msg_salon: 40, req_compteur: 5, req_suivi: 1 })).toEqual({ worker: 10, objets: 18 })
  })
  it('la page s’affiche, sans script, et échappe les noms de version', () => {
    const html = page({ days: [{ day: '2026-12-19', c: { ouverture: 4, complet: 2, req_worker: 9, req_salon: 8 } }], official: null,
      downloads: [{ tag: 'v0.3.8<b>', date: '2026-12-19', files: [{ name: 'Trame-setup.exe', n: 5 }, { name: 'Trame-windows.zip', n: 2 }, { name: 'SHA256SUMS.version.sig', n: 1 }] }],
      now: Date.parse('2026-12-19T12:00:00Z') })
    expect(html).not.toContain('<script')
    expect(html).toContain('v0.3.8&lt;b&gt;')
    expect(html).toContain('7 téléchargements')
  })
  it('le salon compte les liens créés et les révocations, sans rien retenir d’autre', async () => {
    const counts: Partial<Record<Stat, number>> = {}
    const halves = new Map<string, { k: string; until: number | null }>()
    const io: RoomIO = {
      hosts: () => [], reader: () => undefined, setReaderSid: () => undefined, setHost: () => undefined, isHost: () => true, flag: () => false,
      subs: { list: async () => [], add: async () => undefined, remove: async () => undefined },
      revoked: { list: async () => [], has: async () => false, some: async () => new Set(), add: async () => undefined },
      halves: { get: async (s) => halves.get(s), getMany: async (ss) => new Map(ss.flatMap((s) => halves.has(s) ? [[s, halves.get(s)!]] : [])), put: async (r) => { for (const x of r) halves.set(x.share, x) }, del: async () => undefined },
      seen: async () => false, push: async () => true, now: () => 1000, later: () => undefined,
      count: (k, n = 1) => { counts[k] = (counts[k] ?? 0) + n },
    }
    const room = new Room('a'.repeat(32), io)
    const s: Sock = { send: () => undefined, close: () => undefined }
    const share = 'b'.repeat(32), k = 'A'.repeat(43)
    await room.onHostMessage(s, JSON.stringify({ t: 'keys', list: [{ share, k, until: null }] }))
    await room.onHostMessage(s, JSON.stringify({ t: 'keys', list: [{ share, k, until: null }] })) // reconnexion : pas un nouveau lien
    await room.onHostMessage(s, JSON.stringify({ t: 'revoke', shares: [{ share, until: null }] }))
    expect(counts).toEqual({ lien_cree: 1, revoque: 1 })
  })
})
