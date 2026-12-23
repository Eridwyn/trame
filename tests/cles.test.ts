/**
 * 0.3.10 « Changer toutes les clés » : nouvelle clé maître, tout rechiffré, ancien coffre effacé des stockages,
 * les autres appareils rejoignent le nouveau sans rien perdre.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault, masterOf } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce, VaultMismatch } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey, type VaultHeader } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { readVaultFiles } from '../src/store/vault-files'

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
  async sync(st: MemoryStorage) {
    await this.use()
    await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active) })
    await this.store.load()
    return r
  }
}
const header = async (st: MemoryStorage) => JSON.parse(fromUtf8((await st.read('coffre.json'))!)) as VaultHeader

beforeEach(() => { localStorage.clear() })

describe('Changer toutes les clés', () => {
  it('mauvais mot de passe : rien ne change', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const id = A.vault.header!.id
    expect(await A.vault.rotate('faux')).toBeNull()
    expect(A.vault.header!.id).toBe(id)
  })

  it('tout est rechiffré : l’ancienne clé n’ouvre plus rien, le mot de passe (gardé ou nouveau) et la nouvelle clé de secours oui', async () => {
    const A = await new Device().use(); await A.vault.init(); const oldRec = await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'Plan', para('secret 10.0.0.1')); await A.store.flush()
    await db.put('meta', { url: 'https://nas' }, 'sync:webdav')
    const oldHeader = A.vault.header!, oldMaster = A.vault.masterCopy()
    const rec = await A.vault.rotate('pw', 'nouveau-mdp')
    expect(rec).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{1,4})+$/)
    const h = A.vault.header!
    expect(h.id).not.toBe(oldHeader.id)
    expect(h.from).toBe(oldHeader.id)
    // l'ancienne clé n'ouvre plus les enregistrements
    const raw = await db.rawEntries('notes')
    await expect(db.openRecord('notes', raw[0].rec, undefined, await dataKey(oldMaster))).rejects.toThrow()
    // la base relue avec la nouvelle clé : la note est là, le réglage de synchro aussi
    await A.store.load()
    expect(text(A.store.get(n.id))).toContain('10.0.0.1')
    expect(await db.get('meta', 'sync:webdav')).toEqual({ url: 'https://nas' })
    // ouvertures : ancien mot de passe et ancienne clé de secours refusés, nouveaux acceptés
    expect(await masterOf(h, 'pw')).toBeNull()
    expect(await masterOf(h, oldRec)).toBeNull()
    expect(await masterOf(h, 'nouveau-mdp')).not.toBeNull()
    expect(await masterOf(h, rec!)).not.toBeNull()
    A.vault.lock(); await A.vault.init()
    expect(await A.vault.unlockPassword('nouveau-mdp')).toBe(true)
  })

  it('stockage : l’ancien coffre est effacé et remplacé ; l’autre appareil rejoint et garde ses notes non envoyées', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const a1 = A.store.create('Général', 'De A', para('note A')); await A.store.flush()
    await A.sync(st)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(await header(st), 'pw')).toBe(true); await B.store.load()
    await B.sync(st)
    const oldNames = new Set([...st.files.keys()])
    // B écrit une note sans synchroniser
    await B.use(); const b1 = B.store.create('Général', 'De B', para('note B pas envoyée')); await B.store.flush()

    await A.sync(st) // synchro d'abord (comme le fait l'appli)
    await A.use(); const rec = await A.vault.rotate('pw')
    expect(rec).toBeTruthy()
    // gardée (chiffrée, ici seulement) jusqu'à ce qu'elle ait été montrée : coupé avant, elle l'est à la réouverture
    expect(await A.vault.pendingRecovery()).toBe(rec)
    const rep = await A.sync(st)
    expect(rep.replaced).toBe(true)
    const h = await header(st)
    expect(h.id).toBe(A.vault.header!.id)
    // plus aucun fichier de l'ancien coffre
    for (const name of st.files.keys()) expect(oldNames.has(name) && name !== 'coffre.json').toBe(false)
    // tout se relit avec la nouvelle clé
    const files = [...st.files].map(([name, f]) => ({ name, data: f.data }))
    const c = await readVaultFiles(files, h, A.vault.masterCopy())
    expect(c.rejected).toEqual([])
    expect(c.notes.map((x) => x.id)).toContain(a1.id)
    expect(Object.keys(c.meta)).not.toContain('rec:pending')
    await A.use(); await A.vault.clearPendingRecovery()
    expect(await A.vault.pendingRecovery()).toBeNull()

    // B : autre coffre à cet endroit → il rejoint le nouveau, avec le même mot de passe
    await expect(B.sync(st)).rejects.toBeInstanceOf(VaultMismatch)
    await B.use()
    expect(h.from).toBe(B.vault.header!.id)
    expect(await B.vault.join(h, 'pw')).toBe(true); await B.store.load()
    await B.sync(st)
    await A.sync(st)
    expect(text(A.store.get(b1.id))).toContain('note B pas envoyée')
    expect(text(B.store.get(a1.id))).toContain('note A')
  })

  it('effacement coupé en route : le passage suivant le termine', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    for (let i = 0; i < 5; i++) A.store.create('Général', 'N' + i, para('x' + i))
    await A.store.flush(); await A.sync(st)
    await A.use(); await A.vault.rotate('pw')
    // panne au 3e effacement
    const real = st.remove.bind(st)
    let k = 0
    st.remove = async (n: string) => { if (++k === 3) throw new Error('réseau coupé'); return real(n) }
    await expect(A.sync(st)).rejects.toThrow('réseau coupé')
    st.remove = real
    expect((await header(st)).id).not.toBe(A.vault.header!.id) // l'ancien en-tête est encore là
    const rep = await A.sync(st)
    expect(rep.replaced).toBe(true)
    expect((await header(st)).id).toBe(A.vault.header!.id)
    const files = [...st.files].map(([name, f]) => ({ name, data: f.data }))
    const c = await readVaultFiles(files, await header(st), A.vault.masterCopy())
    expect(c.rejected).toEqual([])
    expect(c.notes.length).toBe(5)
  })

  it('un AUTRE coffre (pas l’ancien) n’est jamais effacé', async () => {
    const st = new MemoryStorage()
    const X = await new Device().use(); await X.vault.init(); await X.vault.create('autre'); await X.store.load()
    X.store.create('Général', 'X', para('x')); await X.store.flush(); await X.sync(st)
    const before = st.files.size
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    await A.vault.rotate('pw')
    await expect(A.sync(st)).rejects.toBeInstanceOf(VaultMismatch)
    expect(st.files.size).toBe(before)
  })
})
