/**
 * Audit 0.3.0 (I5) : une note modifiée des deux côtés est fusionnée partie par partie.
 * Déplacée (ou épinglée, mise à la corbeille) d'un côté et retapée de l'autre : la note garde les deux,
 * sans conflit. Texte modifié des deux côtés : le plus récent gagne, l'autre va dans l'historique.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce, type SyncHooks } from '../src/sync/engine'
import { fingerprint, mergeNotes } from '../src/sync/merge'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import type { Note } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const text = (n: { doc: unknown } | undefined) => JSON.stringify(n?.doc ?? '')
const tick = () => new Promise((r) => setTimeout(r, 5))

beforeEach(() => { localStorage.clear() })
afterEach(() => { vi.restoreAllMocks() })

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  hooks(): SyncHooks { return { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => false } }
  async sync(st: Storage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, this.hooks())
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
/** Une note connue des deux appareils (synchronisée). */
async function shared(st: Storage) {
  const { A, B } = await pair(st)
  await A.use()
  const n = A.store.create('Général', 'Cours', para('v1'))
  await A.store.flush(); await A.sync(st); await B.sync(st)
  return { A, B, id: n.id }
}

describe('fusion partie par partie', () => {
  it('rangée sur A, retapée sur B (pas encore synchronisée) : B garde son texte ET le nouveau dossier', async () => {
    const st = new MemoryStorage()
    const { A, B, id } = await shared(st)
    await B.use(); B.store.update(id, { doc: para('texte important tapé sur B') }); await B.store.flush()
    await tick()
    await A.use(); A.store.update(id, { folder: 'Réseau' }); await A.store.flush(); await A.sync(st)
    const rB = await B.sync(st)
    const onB = B.store.get(id)!
    expect(onB.folder).toBe('Réseau')
    expect(text(onB)).toContain('texte important')
    expect(rB.conflicts).toEqual([])
    expect((await B.store.versions(id)).some((v) => v.why.startsWith('Conflit'))).toBe(false)
    // et A reçoit le mélange
    const rA = await A.sync(st)
    expect(rA.conflicts).toEqual([])
    const onA = A.store.get(id)!
    expect(onA.folder).toBe('Réseau')
    expect(text(onA)).toContain('texte important')
  })

  it('retapée sur A, rangée et épinglée sur B : les deux gardés, dans les deux sens', async () => {
    const st = new MemoryStorage()
    const { A, B, id } = await shared(st)
    await A.use(); A.store.update(id, { doc: para('nouveau texte A'), title: 'Cours (A)' }); await A.store.flush()
    await tick()
    await B.use(); B.store.update(id, { folder: 'Système', pinned: true }); await B.store.flush()
    await A.sync(st)
    const rB = await B.sync(st)
    expect(rB.conflicts).toEqual([])
    await A.sync(st)
    for (const D of [A, B]) {
      await D.use()
      const n = D.store.get(id)!
      expect(n.title).toBe('Cours (A)')
      expect(text(n)).toContain('nouveau texte A')
      expect(n.folder).toBe('Système')
      expect(n.pinned).toBe(true)
    }
  })

  it('texte modifié des deux côtés : le plus récent gagne, l’autre va dans l’historique (règle inchangée)', async () => {
    const st = new MemoryStorage()
    const { A, B, id } = await shared(st)
    await A.use(); A.store.update(id, { doc: para('texte de A') }); await A.store.flush()
    await tick()
    await B.use(); B.store.update(id, { doc: para('texte de B, plus récent'), folder: 'Réseau' }); await B.store.flush()
    await A.sync(st)
    const rB = await B.sync(st)
    expect(rB.conflicts).toEqual(['Cours'])
    await B.use()
    expect(text(B.store.get(id))).toContain('texte de B')
    const vs = await B.store.versions(id)
    expect(vs.some((v) => v.why === 'Conflit de synchro : version de l’autre appareil' && text(v).includes('texte de A'))).toBe(true)
    await A.sync(st)
    await A.use()
    expect(text(A.store.get(id))).toContain('texte de B')
    expect(A.store.get(id)!.folder).toBe('Réseau')
  })

  it('mise à la corbeille d’un côté, retapée de l’autre : texte gardé, note dans la corbeille', async () => {
    const st = new MemoryStorage()
    const { A, B, id } = await shared(st)
    await B.use(); B.store.update(id, { doc: para('ajout de B') }); await B.store.flush()
    await tick()
    await A.use(); A.store.update(id, { trashed: Date.now() }); await A.store.flush(); await A.sync(st)
    const rB = await B.sync(st)
    expect(rB.conflicts).toEqual([])
    await B.use()
    expect(B.store.get(id)!.trashed).toBeTruthy()
    expect(text(B.store.get(id))).toContain('ajout de B')
  })
})

describe('mergeNotes (pure)', () => {
  const base: Note = { id: 'x', title: 'T', folder: 'A', doc: para('base'), created: 1, updated: 10, pinned: false }
  it('reprend de chaque côté la partie qu’il a changée', () => {
    const mine = { ...base, doc: para('ici'), updated: 20 }
    const theirs = { ...base, folder: 'B', tplFolder: 'Z', updated: 15 }
    const r = mergeNotes(mine, theirs, fingerprint(base), false)
    expect(r.lost).toBeNull()
    expect(r.note).not.toBe(mine); expect(r.note).not.toBe(theirs)
    expect(r.note.folder).toBe('B'); expect(r.note.tplFolder).toBe('Z')
    expect(text(r.note)).toContain('ici')
    expect(r.note.updated).toBe(20)
  })
  it('tout vient d’un côté : rend cette note telle quelle', () => {
    const mine = { ...base, folder: 'B', updated: 20 }
    const theirs = { ...base, folder: 'B', pinned: true, updated: 15 }
    expect(mergeNotes(mine, theirs, fingerprint(base), false).note).toBe(theirs)
  })
  it('texte changé des deux côtés : le gagnant décide, le perdant est rendu', () => {
    const mine = { ...base, doc: para('ici'), updated: 20 }
    const theirs = { ...base, doc: para('là'), updated: 25 }
    const r = mergeNotes(mine, theirs, fingerprint(base), true)
    expect(r.note).toBe(theirs); expect(r.lost).toBe(mine)
  })
  it('l’ordre des clés du document ne compte pas', () => {
    const a = { ...base, doc: { type: 'doc', content: [{ content: [{ text: 'base', type: 'text' }], type: 'paragraph' }] } as never }
    expect(fingerprint(a)).toBe(fingerprint(base))
  })
})
