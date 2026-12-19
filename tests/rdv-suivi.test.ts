import { describe, it, expect } from 'vitest'
import { Tally, merge, estimate, ORDER, FLUSH_EVERY } from '../rdv/src/stats'
import { Room, type RoomIO, type Sock, type Stat } from '../rdv/src/room'

describe('suivi du déploiement (compteurs anonymes)', () => {
  it('Tally : tout part à chaque événement (rien ne reste en mémoire), rien perdu si l’envoi rate', () => {
    expect(FLUSH_EVERY).toBe(0)
    const t = new Tally()
    t.add('ouverture'); t.add('ouverture'); t.add('lien_cree', 3)
    const a = t.take(1)!
    expect(a).toEqual({ ouverture: 2, lien_cree: 3 })
    expect(t.take(2)).toBeNull() // plus rien
    t.add('revoque'); t.putBack(a)
    expect(t.take(3)).toEqual({ revoque: 1, ouverture: 2, lien_cree: 3 })
  })
  it('merge ignore ce qui n’est pas un nombre positif', () => {
    expect(merge({ ouverture: 1 }, { ouverture: 2, revoque: -4, complet: NaN } as never)).toEqual({ ouverture: 3 })
  })
  it('estimation : messages comptés à 1 pour 20', () => {
    expect(estimate({ req_worker: 10, req_salon: 10, msg_salon: 40, req_compteur: 5 })).toEqual({ worker: 10, objets: 17 })
  })
  it('ordre des colonnes figé (les relevés passés en dépendent)', () => {
    expect(ORDER.slice(0, 6)).toEqual(['req_worker', 'req_salon', 'msg_salon', 'req_compteur', 'lien_cree', 'ouverture'])
    expect(new Set(ORDER).size).toBe(ORDER.length)
    expect(ORDER.length).toBeLessThanOrEqual(20) // limite d'Analytics Engine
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
