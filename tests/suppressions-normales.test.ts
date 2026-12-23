/**
 * Garde-fou des suppressions en masse : l'historique éclairci et les notes supprimées exprès passent sans rien
 * demander ; une vraie disparition arrête toujours la synchro.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce, MassDeletion, type SyncReport } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { massDeletionText } from '../src/ui/sync'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const MIN = 60_000, HOUR = 60 * MIN

let now = 0
beforeEach(() => { localStorage.clear(); now = new Date('2026-12-21T09:00:00').getTime(); vi.spyOn(Date, 'now').mockImplementation(() => now) })
afterEach(() => { vi.restoreAllMocks() })

class Device {
  idb = new IDBFactory()
  vault = new Vault()
  store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB()
    ;(globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: MemoryStorage): Promise<SyncReport> {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: (w) => usedAssets([...this.store.notes.values()], w), allowMassDeletion: () => false })
    await this.store.load()
    return r
  }
  /** `n` modifications espacées de 6 minutes : autant de versions */
  async type(id: string, n: number) {
    for (let i = 0; i < n; i++) { now += 6 * MIN; this.store.update(id, { doc: para(`frappe ${now}`) }); await this.store.flush() }
  }
}
async function two() {
  const st = new MemoryStorage()
  const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load(); await A.sync(st)
  const B = await new Device().use(); await B.vault.init()
  expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load()
  return { st, A, B }
}
const names = (st: MemoryStorage, d: string) => [...st.files.keys()].filter((n) => n.startsWith(d))
const stopped = async (p: Promise<unknown>) => { const e = await p.catch((x) => x); expect(e).toBeInstanceOf(MassDeletion); return e as MassDeletion }
const image = (i: number) => ({ id: i.toString(16).padStart(40, '0'), mime: 'image/png', size: 3, created: now, data: new Uint8Array([1, 2, i]).buffer })
const withImage = (id: string) => ({ type: 'doc', content: [{ type: 'image', attrs: { src: `asset:${id}` } }] }) as never

/** Longue journée d'écriture, synchronisée sur A et B, puis éclaircie sur A deux jours plus tard. */
async function longDay() {
  const d = await two(), { st, A, B } = d
  await A.use()
  const n = A.store.create('Général', 'Cours', para('v0'))
  await A.type(n.id, 52); await A.sync(st); await B.sync(st)
  expect(names(st, 'v/').length).toBeGreaterThan(50)
  now += 48 * HOUR
  await A.use(); A.store.update(n.id, { doc: para('surlendemain') }); await A.store.flush()
  await vi.waitFor(async () => expect((await A.store.versions(n.id)).length).toBeLessThan(5))
  return { ...d, n }
}

describe('suppressions normales : rien à confirmer', () => {
  it('historique éclairci : ici, puis sur l’autre appareil', async () => {
    const { st, A, B, n } = await longDay()
    expect((await A.sync(st)).deleted).toBeGreaterThan(40)
    expect(names(st, 'v/').length).toBeLessThan(5)
    expect((await B.sync(st)).deleted).toBeGreaterThan(40)
    expect(JSON.stringify(B.store.get(n.id)!.doc)).toContain('surlendemain')
    await B.use(); expect((await B.store.versions(n.id)).length).toBeGreaterThan(0)
  })

  it('note de la corbeille supprimée définitivement avec tout son historique', async () => {
    const { st, A, B } = await two()
    await A.use()
    const keep = A.store.create('Général', 'Gardée', para('ok')), n = A.store.create('Général', 'Cours', para('v0'))
    await A.type(n.id, 50); A.store.update(n.id, { trashed: now }); await A.sync(st); await B.sync(st)
    await A.use(); await A.store.purge(n.id)
    expect((await A.sync(st)).deleted).toBeGreaterThan(45)
    expect((await B.sync(st)).deleted).toBeGreaterThan(45)
    expect(B.store.get(n.id)).toBeUndefined(); expect(B.store.get(keep.id)).toBeDefined()
  })

  it('supprimée ici sans passer par la corbeille synchronisée : l’appareil s’en souvient', async () => {
    const { st, A } = await two()
    await A.use()
    const n = A.store.create('Général', 'Cours', para('v0'))
    await A.type(n.id, 50); await A.sync(st)
    await A.use(); await A.store.purge(n.id)
    expect((await A.sync(st)).deleted).toBeGreaterThan(45)
  })

  it('images que plus rien n’utilise', async () => {
    const { st, A } = await two()
    await A.use()
    await db.putMany(Array.from({ length: 30 }, (_, i) => ({ store: 'assets' as const, value: image(i) })))
    await A.sync(st); expect(names(st, 'a/')).toHaveLength(30)
    await A.use(); await db.del('assets', Array.from({ length: 30 }, (_, i) => image(i).id))
    expect((await A.sync(st)).deleted).toBe(30)
  })
})

describe('vraies disparitions : la synchro s’arrête toujours', () => {
  const many = async (A: Device, count: number, trashed = 0) => {
    await A.use()
    for (let i = 0; i < count + trashed; i++) { const n = A.store.create('Général', 'N' + i, para('t' + i)); if (i >= count) A.store.update(n.id, { trashed: now }) }
    await A.store.flush()
  }

  it('des notes disparaissent du stockage : rien n’est effacé ici', async () => {
    const { st, A } = await two()
    await many(A, 30); await A.sync(st)
    for (const f of names(st, 'n/')) st.files.delete(f)
    const e = await stopped(A.sync(st))
    expect([e.where, e.by.n]).toEqual(['ici', 30])
    expect(A.store.active).toHaveLength(30)
  })

  it('des notes disparaissent d’ici sans avoir été supprimées : elles restent dans le stockage', async () => {
    const { st, A } = await two()
    await many(A, 30); await A.sync(st)
    await A.use(); await db.del('notes', [...A.store.notes.keys()].slice(0, 20)); await A.store.load()
    const e = await stopped(A.sync(st))
    expect([e.where, e.by.n]).toEqual(['là-bas', 20])
    expect(names(st, 'n/')).toHaveLength(30)
  })

  it('peu de notes vivantes et une grosse corbeille : la corbeille ne les cache pas', async () => {
    const { st, A } = await two()
    await many(A, 5, 20); await A.sync(st)
    for (const f of names(st, 'n/')) st.files.delete(f)
    await stopped(A.sync(st))
    expect(A.store.active).toHaveLength(5)
  })

  it('une seule note perdue, avec son historique', async () => {
    const { st, A } = await two()
    await A.use(); const n = A.store.create('Général', 'Cours', para('v0'))
    await A.type(n.id, 50); await A.sync(st)
    for (const f of [...names(st, 'n/'), ...names(st, 'v/')]) st.files.delete(f)
    await stopped(A.sync(st))
    expect(A.store.get(n.id)).toBeDefined()
  })

  it('historique entier disparu (même ancien) : pas pris pour un éclaircissement', async () => {
    const { st, A } = await two()
    await A.use(); const n = A.store.create('Général', 'Cours', para('v0'))
    await A.type(n.id, 50); await A.sync(st)
    now += 48 * HOUR
    for (const f of names(st, 'v/')) st.files.delete(f)
    const e = await stopped(A.sync(st))
    expect(e.by.n).toBeUndefined()
    await A.use(); expect((await A.store.versions(n.id)).length).toBeGreaterThan(45)
  })

  it('images encore utilisées disparues du stockage', async () => {
    const { st, A } = await two()
    await A.use()
    await db.putMany(Array.from({ length: 30 }, (_, i) => ({ store: 'assets' as const, value: image(i) })))
    for (let i = 0; i < 30; i++) A.store.create('Général', 'I' + i, withImage(image(i).id))
    await A.sync(st)
    for (const f of names(st, 'a/')) st.files.delete(f)
    expect((await stopped(A.sync(st))).by).toEqual({ a: 30 })
  })

  it('historique éclairci et notes disparues en même temps : arrêt', async () => {
    const { st, A, B } = await longDay()
    await many(B, 20); await B.sync(st); await A.sync(st)
    const live = names(st, 'n/')
    for (const f of live) st.files.delete(f)
    expect((await stopped(B.sync(st))).by.n).toBe(live.length)
  })

  it('lecture impossible (réseau) : l’erreur est rendue telle quelle, rien n’est effacé', async () => {
    const { st, A } = await longDay()
    const before = names(st, 'v/').length
    vi.spyOn(st, 'read').mockRejectedValue(new Error('réseau coupé'))
    await expect(A.sync(st)).rejects.toThrow('réseau coupé')
    expect(names(st, 'v/')).toHaveLength(before)
  })
})

describe('message', () => {
  it('dit ce que sont les fichiers et quoi vérifier', () => {
    const there = massDeletionText(new MassDeletion(50, 'là-bas', { v: 50 }), 'Coffre')
    expect(there).toContain('50 fichiers (50 anciennes versions ; aucune note) à cet endroit')
    expect(there).toContain('Vérifie d’abord que tes notes sont toutes là')
    expect(massDeletionText(new MassDeletion(13, 'ici', { n: 12, a: 1 }), 'NAS')).toContain('13 fichiers (12 notes, 1 image ou fichier joint) sur cet appareil')
  })
})
