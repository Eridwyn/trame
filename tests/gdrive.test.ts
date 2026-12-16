import { describe, it, expect } from 'vitest'
import { DriveStorage } from '../src/sync/gdrive'
import { FakeDrive } from './fake-drive'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { Vault } from '../src/store/vault'
import { NoteStore } from '../src/store/notes'
import { syncOnce } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: DriveStorage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets() })
    await this.store.load(); return r
  }
}
const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never

const auth = (d: FakeDrive) => {
  let tok = d.token
  return { invalidated: 0, async token() { return tok }, invalidate() { this.invalidated++; tok = d.token } }
}
const noWait = async () => {}

describe('Google Drive', () => {
  it('contrat du stockage : dossier Trame-coffre, création, remplacement, liste paginée, lecture, corbeille', async () => {
    const d = new FakeDrive()
    const st = new DriveStorage(auth(d), d.fetch, noWait)
    await st.check(); await st.check()
    expect([...d.files.values()].filter((f) => f.name === 'Trame-coffre').length).toBe(1)
    const fp1 = await st.write('n/abc', new Uint8Array([1, 2, 3]))
    for (let i = 0; i < 5; i++) await st.write(`a/f${i}`, new Uint8Array([i]))
    await st.write('coffre.json', new TextEncoder().encode('{}'))
    const names = (await st.list()).map((f) => f.name).sort()
    expect(names).toEqual(['a/f0', 'a/f1', 'a/f2', 'a/f3', 'a/f4', 'coffre.json', 'n/abc'])
    expect([...d.files.values()].some((f) => f.name === 'n_abc')).toBe(true)
    const fp2 = await st.write('n/abc', new Uint8Array([4, 5]))
    expect(fp2).not.toBe(fp1)
    expect([...d.files.values()].filter((f) => f.name === 'n_abc').length).toBe(1)
    expect([...(await st.read('n/abc'))!]).toEqual([4, 5])
    await st.remove('n/abc')
    expect(await st.read('n/abc')).toBeNull()
    expect([...d.files.values()].find((f) => f.name === 'n_abc')!.trashed).toBe(true) // dans la corbeille, pas détruit
    // un 2e appareil retrouve le même dossier
    const st2 = new DriveStorage(auth(d), d.fetch, noWait)
    expect((await st2.list()).length).toBe(6)
  })

  it('jeton expiré : redemandé une fois ; limite de débit : on attend et on réessaie', async () => {
    const d = new FakeDrive()
    const a = auth(d)
    const st = new DriveStorage(a, d.fetch, noWait)
    await st.check()
    d.token = 'nouveau-jeton'
    await st.write('m/x', new Uint8Array([1]))
    expect(a.invalidated).toBe(1)
    d.failNext = [429, 503, 403]
    expect([...(await st.read('m/x'))!]).toEqual([1])
  })

  it('synchro entre deux appareils à travers Drive, rien en clair sur Drive', async () => {
    const d = new FakeDrive()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'ACL', para('access-list 10 permit 10.1.1.0')); await A.store.flush()
    await A.sync(new DriveStorage(auth(d), d.fetch, noWait))
    for (const f of d.files.values()) expect(new TextDecoder('latin1').decode(f.data)).not.toContain('access-list')
    const stB = new DriveStorage(auth(d), d.fetch, noWait)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(JSON.parse(fromUtf8((await stB.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.sync(stB)
    expect(JSON.stringify(B.store.get(n.id)?.doc)).toContain('access-list 10')
    await B.use(); await B.store.purge(n.id); await B.sync(stB)
    await A.sync(new DriveStorage(auth(d), d.fetch, noWait))
    expect(A.store.get(n.id)).toBeUndefined()
    // la note supprimée est encore dans la corbeille du Drive
    expect([...d.files.values()].some((f) => f.name.startsWith('n_') && f.trashed)).toBe(true)
  })

  it('première synchro : plusieurs envois à la fois, notes avant l\'historique, avancement', async () => {
    const d = new FakeDrive()
    let inFlight = 0, peak = 0
    const slow: typeof fetch = async (...a) => { inFlight++; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 5)); try { return await d.fetch(...a) } finally { inFlight-- } }
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    for (let i = 0; i < 30; i++) A.store.create('Général', 'Note ' + i, para('texte ' + i))
    await A.store.flush()
    await A.sync(new DriveStorage(auth(d), slow, noWait))
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(6)
    const B = await new Device().use(); await B.vault.init()
    const stB = new DriveStorage(auth(d), d.fetch, noWait)
    expect(await B.vault.join(JSON.parse(fromUtf8((await stB.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.use(); await B.store.flush()
    const steps: string[] = []; let last = [0, 0]
    await syncOnce(B.vault, stB, { isDirty: () => false, usedAssets: () => usedAssets(), progress: (a, b) => { last = [a, b] }, storeDone: (s) => { steps.push(s) } })
    expect(steps.indexOf('notes')).toBeLessThan(steps.indexOf('versions'))
    expect(last[0]).toBe(last[1])
    expect(last[1]).toBeGreaterThanOrEqual(30)
    await B.store.load()
    expect(B.store.get([...A.store.notes.keys()][0])).toBeDefined()
  })

  it('rien de changé : une seule requête, rien relu ; un changement d\'ailleurs est vu tout de suite', async () => {
    const d = new FakeDrive()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'VLAN', para('vlan 10')); await A.store.flush()
    const stA = new DriveStorage(auth(d), d.fetch, noWait)
    await A.sync(stA)
    const stB = new DriveStorage(auth(d), d.fetch, noWait)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(JSON.parse(fromUtf8((await stB.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.sync(stB)
    // passage complet suivant sur A (ses propres envois ne comptent pas comme « changé ailleurs »)
    await A.sync(stA)
    await A.use()
    d.calls.length = 0
    let busy = 0
    const r = await syncOnce(A.vault, stA, { isDirty: () => false, usedAssets: () => usedAssets(), busy: () => busy++ })
    expect(r.quick).toBe(true)
    expect(d.calls).toEqual(['GET /drive/v3/changes'])
    expect(busy).toBe(0)
    // B modifie la note : A le voit au passage suivant
    await B.use(); B.store.update(n.id, { doc: para('vlan 20') }); await B.sync(stB)
    const r2 = await A.sync(stA)
    expect(r2.quick).toBe(false)
    expect(JSON.stringify(A.store.get(n.id)?.doc)).toContain('vlan 20')
    // une modif ici : passage complet aussi
    await A.use(); A.store.update(n.id, { doc: para('vlan 30') }); await A.store.flush()
    let busyA = 0
    const r3 = await syncOnce(A.vault, stA, { isDirty: () => false, usedAssets: () => usedAssets(), busy: () => busyA++ })
    expect(r3.quick).toBe(false)
    expect(r3.up).toBeGreaterThan(0)
    expect(busyA).toBe(1)
    await B.sync(stB)
    expect(JSON.stringify(B.store.get(n.id)?.doc)).toContain('vlan 30')
  })
})
