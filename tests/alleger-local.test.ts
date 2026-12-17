/**
 * Audit 0.3.0 (I4) : « Alléger l'historique » n'allège QUE cet appareil.
 *  - les versions retirées restent dans le stockage synchronisé et sur les autres appareils ;
 *  - la synchro ne les retélécharge pas ici (même base oubliée) ;
 *  - leurs fichiers joints ne sont pas effacés du stockage ;
 *  - une version retirée se relit dans le stockage synchronisé ;
 *  - une note supprimée définitivement emporte quand même ses versions partout.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce, fetchVersion, forgetState } from '../src/sync/engine'
import { planLighten, applyLighten } from '../src/store/lighten'
import { trimmedOf } from '../src/store/trimmed'
import { usedAssets, cleanOrphans } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import type { Version } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const img = (id: string) => ({ type: 'doc', content: [{ type: 'image', attrs: { src: 'asset:' + id } }] }) as never

beforeEach(() => { localStorage.clear() })

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: Storage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => true })
    await this.store.load()
    return r
  }
}
async function pair(st: Storage) {
  const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  await A.sync(st)
  const B = await new Device().use(); await B.vault.init()
  expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load()
  return { A, B }
}
const count = async (D: Device, store: db.StoreName) => { await D.use(); return (await db.rawKeys(store)).length }
const remote = async (st: Storage, dir: string) => (await st.list()).filter((f) => f.name.startsWith(dir + '/')).length

/** 5 notes × 8 versions, dont une image utilisée seulement par une ancienne version. */
async function history(A: Device) {
  await A.use()
  const ids: string[] = []
  for (let i = 0; i < 5; i++) ids.push(A.store.create('Général', 'N' + i, para('t' + i)).id)
  await A.store.flush()
  const asset = 'a'.repeat(40)
  await db.put('assets', { id: asset, type: 'image/png', size: 3, data: new Uint8Array([1, 2, 3]).buffer, created: 0 })
  for (const id of ids) for (let k = 0; k < 8; k++) await db.put('versions', { noteId: id, t: 1000 + k, title: 'v', doc: k === 0 && id === ids[0] ? img(asset) : para('ancien ' + k), why: 'Avant modification' } satisfies Version)
  return { ids, asset }
}

describe('alléger : cet appareil seulement', () => {
  it('les autres appareils et le stockage gardent tout l’historique', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    const { ids, asset } = await history(A)
    await A.sync(st); await B.sync(st)
    const onB = await count(B, 'versions'), inStorage = await remote(st, 'v')
    await A.use(); const p = await planLighten(5); const r = await applyLighten(p)
    expect(r.versions).toBe(15)
    expect(r.assets).toBe(1)
    const rA = await A.sync(st)
    expect(rA.deleted).toBe(0)
    expect(await remote(st, 'v')).toBe(inStorage)
    expect(await remote(st, 'a')).toBe(1) // l'image d'une version retirée reste dans le stockage
    const rB = await B.sync(st)
    expect(rB.deleted).toBe(0)
    expect(await count(B, 'versions')).toBe(onB)
    // A reste allégé, même après plusieurs synchros et une base oubliée (reconnexion)
    await A.sync(st)
    expect(await count(A, 'versions')).toBe(onB - 15)
    await A.use(); await forgetState()
    await A.sync(st)
    expect(await count(A, 'versions')).toBe(onB - 15)
    expect(await count(A, 'assets')).toBe(0)
    // et le ménage des fichiers joints d'ici n'efface rien du stockage
    await A.use(); await cleanOrphans(0, [...A.store.notes.values()])
    await A.sync(st)
    expect(await remote(st, 'a')).toBe(1)
    // la version retirée est listée ici, et se relit dans le stockage (avec son image)
    await A.use()
    const away = await trimmedOf(ids[0])
    expect(away.map((x) => x.t)).toContain(1000)
    const v = await fetchVersion(A.vault, st, ids[0], 1000)
    expect(JSON.stringify(v?.doc)).toContain(asset)
    expect(await db.rawGet('assets', asset)).toBeDefined()
  })

  it('une note supprimée définitivement emporte aussi ses versions retirées du stockage', async () => {
    const st = new MemoryStorage()
    const { A } = await pair(st)
    const { ids } = await history(A)
    await A.sync(st)
    await A.use(); await applyLighten(await planLighten(5)); await A.sync(st)
    const before = await remote(st, 'v')
    await A.use(); await A.store.purge(ids[1])
    await A.sync(st)
    expect(await remote(st, 'v')).toBe(before - 8)
    await A.use(); expect(await trimmedOf(ids[1])).toEqual([])
  })

  it('version absente du stockage : null (message clair côté interface)', async () => {
    const st = new MemoryStorage()
    const { A } = await pair(st)
    await A.use()
    expect(await fetchVersion(A.vault, st, 'inconnue', 1)).toBeNull()
  })
})
