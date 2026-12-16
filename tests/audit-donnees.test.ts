/**
 * Pertes de données trouvées par l'audit du 16/12 (v0.2.15) : chaque scénario est reproduit puis
 * doit rester impossible.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce, StorageEmptied, MassDeletion, type SyncHooks } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const FAST = { m: 256, t: 1, p: 1 }
const text = (n: { doc: unknown } | undefined) => JSON.stringify(n?.doc ?? '')

class Device {
  idb = new IDBFactory()
  vault = new Vault()
  store = new NoteStore()
  constructor() { this.vault.kdfParams = FAST }
  async use() {
    await db.closeDB()
    ;(globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  hooks(extra: Partial<SyncHooks> = {}): SyncHooks {
    return { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), ...extra }
  }
  async sync(st: MemoryStorage, extra: Partial<SyncHooks> = {}) {
    await this.use()
    await this.store.flush()
    const r = await syncOnce(this.vault, st, this.hooks(extra))
    await this.store.load()
    return r
  }
}

async function twoDevices() {
  const st = new MemoryStorage()
  const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  const B = await new Device().use(); await B.vault.init()
  await A.sync(st)
  await B.use()
  expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load()
  return { st, A, B }
}

beforeEach(() => { localStorage.clear(); vi.restoreAllMocks() })

describe('stockage qui paraît vide', () => {
  it('stockage vidé (lecteur non monté, dossier Drive déplacé) : synchro arrêtée, rien effacé ici', async () => {
    const { st, A } = await twoDevices()
    await A.use()
    const n = A.store.create('Général', 'Précieuse', para('contenu')); await A.store.flush()
    await A.sync(st)
    st.files.clear()
    await expect(A.sync(st)).rejects.toBeInstanceOf(StorageEmptied)
    expect(text(A.store.get(n.id))).toContain('contenu')
  })

  it('stockage à moitié vide (dossier des notes absent) : suppressions en masse refusées sans accord', async () => {
    const { st, A } = await twoDevices()
    await A.use()
    for (let i = 0; i < 30; i++) A.store.create('Général', 'N' + i, para('texte ' + i))
    await A.store.flush()
    await A.sync(st)
    for (const name of [...st.files.keys()]) if (name.startsWith('n/')) st.files.delete(name)
    const err = await A.sync(st).catch((e) => e)
    expect(err).toBeInstanceOf(MassDeletion)
    expect(A.store.active.length).toBe(30)
    // la personne confirme : les suppressions passent
    const r = await A.sync(st, { allowMassDeletion: (n) => n >= 30 })
    expect(r.deleted).toBe(30)
  })

  it('quelques vraies suppressions passent sans rien demander', async () => {
    const { st, A, B } = await twoDevices()
    await A.use()
    const ids = Array.from({ length: 5 }, (_, i) => A.store.create('Général', 'N' + i, para('t')).id)
    await A.store.flush(); await A.sync(st); await B.sync(st)
    await B.use(); await B.store.purge(ids[0]); await B.sync(st)
    await A.sync(st)
    expect(A.store.get(ids[0])).toBeUndefined()
  })
})

describe('horloges décalées', () => {
  it('A en avance d’une heure : la correction faite ensuite sur B n’est pas écrasée par l’ancien texte', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'T', para('départ')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    const real = Date.now
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 3600_000)
    await A.use(); A.store.update(n.id, { doc: para('texte A') }); await A.store.flush()
    await A.sync(st)
    vi.restoreAllMocks()
    await B.sync(st)
    await B.use(); B.store.update(n.id, { doc: para('correction récente B') }); await B.store.flush()
    await B.sync(st)
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 3600_000)
    await A.sync(st)
    vi.restoreAllMocks()
    await B.sync(st)
    expect(text(A.store.get(n.id))).toContain('correction récente B')
    expect(text(B.store.get(n.id))).toContain('correction récente B')
  })
})

describe('historique', () => {
  it('la version perdante d’un conflit survit au ménage de l’historique', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'T', para('départ')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await A.use(); A.store.update(n.id, { doc: para('version A perdante') }); await A.store.flush()
    await new Promise((r) => setTimeout(r, 5))
    await B.use(); B.store.update(n.id, { doc: para('version B') }); await B.store.flush()
    await B.sync(st)
    expect((await A.sync(st)).conflicts.length).toBe(1)
    const has = async () => (await A.store.versions(n.id)).some((v) => JSON.stringify(v.doc).includes('perdante'))
    expect(await has()).toBe(true)
    const real = Date.now; let off = 0
    vi.spyOn(Date, 'now').mockImplementation(() => real() + off)
    await A.use()
    for (let i = 0; i < 32; i++) { off += 6 * 60_000; A.store.update(n.id, { doc: para('edit ' + i) }); await A.store.flush(); await new Promise((r) => setTimeout(r, 20)) }
    vi.restoreAllMocks()
    expect(await has()).toBe(true)
  })
})

describe('frappe pendant une synchro', () => {
  it('une version arrivée d’ailleurs pendant qu’on tapait va dans l’historique au lieu d’être écrasée', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'T', para('départ')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await B.use(); B.store.update(n.id, { doc: para('écrit sur le téléphone') }); await B.store.flush(); await B.sync(st)
    // A télécharge la note, mais l'écran (la mémoire) n'est pas encore rafraîchi…
    await A.use(); await A.store.flush()
    await syncOnce(A.vault, st, A.hooks())
    // … et la personne tape dans l'ancien texte
    A.store.update(n.id, { doc: para('tapé sur le PC') }); await A.store.flush()
    const vs = await A.store.versions(n.id)
    expect(vs.some((v) => JSON.stringify(v.doc).includes('écrit sur le téléphone'))).toBe(true)
  })
})

describe('en-tête du coffre authentifié', () => {
  it('un coffre.json forgé (plus récent, sans la clé maître) est ignoré : le mot de passe ouvre toujours', async () => {
    const { st, A } = await twoDevices()
    await A.use(); await A.sync(st)
    const h = JSON.parse(fromUtf8((await st.read('coffre.json'))!))
    expect(h.mac).toBeTruthy() // scellé
    // quelqu'un qui peut écrire sur le NAS pose un en-tête « plus récent » avec SON mot de passe
    const forged = { ...h, changed: Date.now() + 60_000, pw: { iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJDREVGR0hJSktMTU5PUA==' }, mac: 'faux' }
    await st.write('coffre.json', new TextEncoder().encode(JSON.stringify(forged)))
    const r = await A.sync(st)
    expect(r.headerAdopted).toBe(false)
    expect(r.rejected).toContain('coffre.json')
    expect(A.vault.header!.pw).toEqual(h.pw)
  })

  it('réglages Argon2 démesurés : refusés sans rien calculer', async () => {
    const { passwordKey, kdfOk } = await import('../src/crypto/keys')
    const k = { alg: 'argon2id' as const, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', m: 1 << 30, t: 3, p: 1 }
    expect(kdfOk(k)).toBe(false)
    await expect(passwordKey('x', k)).rejects.toThrow()
  })
})
