/**
 * Audit 0.3.0 (code-perfs I2, données M1/M2) : « Ranger mes notes ».
 *  - un déplacement ne crée pas de version « Avant modification » et ne change pas la date « modifiée » ;
 *  - la synchro le propage quand même ;
 *  - « N dossiers créés » ne compte pas double ;
 *  - l'annulation ne retire pas un dossier (re)créé entre-temps ailleurs ;
 *  - Ctrl+Z pendant le message annule, même depuis la note ouverte (tant que rien n'y a été tapé).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { applyMoves, undoOrganize, type Move } from '../src/ai/organize'
import { LOG_KEY, type FolderLog } from '../src/store/folder-log'
import { withParents } from '../src/clip/folder'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { toast } from '../src/ui/dom'
import type { App } from '../src/ui/app'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never

beforeEach(async () => {
  localStorage.clear()
  await db.closeDB()
  ;(globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory()
  db.setKey(null, false)
})

const fakeApp = (store: NoteStore) => ({
  store, readOnly: false, commitEditor() {}, renderSide() {}, roomToWrite: () => true,
  allFolders: () => withParents([...new Set([...store.folders, ...store.active.map((n) => n.folder)])]),
}) as unknown as App
const moveOf = (id: string, from: string, to: string): Move => ({ id, from, to, title: id })

describe('ranger sans modifier', () => {
  it('ni version « Avant modification », ni nouvelle date « modifiée », une seule écriture', async () => {
    const store = new NoteStore(); await store.load()
    const ids = ['a', 'b', 'c'].map((t) => store.create('Général', t, para('texte ' + t)).id)
    await store.flush()
    const before = new Map(ids.map((id) => [id, store.get(id)!.updated]))
    await new Promise((r) => setTimeout(r, 5))
    const w = store.writes
    let emits = 0
    store.onChange(() => emits++)
    const app = fakeApp(store)
    const u = await applyMoves(app, ids.map((id) => moveOf(id, 'Général', 'Réseau / VLAN')))
    expect(u.moves).toHaveLength(3)
    for (const id of ids) {
      const n = (await db.get<{ folder: string; updated: number; moved?: number }>('notes', id))!
      expect(n.folder).toBe('Réseau / VLAN')
      expect(n.updated).toBe(before.get(id))
      expect(n.moved).toBeGreaterThan(before.get(id)!)
      expect(await store.versions(id)).toEqual([])
    }
    expect(store.writes - w).toBe(1) // les trois notes d'un coup
    expect(emits).toBeLessThanOrEqual(2) // déplacement + dossiers, pas une fois par note
    // dossiers créés : « Réseau / VLAN » et « Réseau », sans doublon (3 notes vers le même dossier)
    expect([...u.newFolders].sort()).toEqual(['Réseau', 'Réseau / VLAN'])
  })

  it('annuler remet les notes et retire les dossiers créés, sans dater les notes', async () => {
    const store = new NoteStore(); await store.load()
    const n = store.create('Général', 'a', para('a')); await store.flush()
    const upd = store.get(n.id)!.updated
    const app = fakeApp(store)
    await applyMoves(app, [moveOf(n.id, 'Général', 'Neuf')])
    expect(await undoOrganize(app)).toBe(1)
    expect(store.get(n.id)!.folder).toBe('Général')
    expect(store.get(n.id)!.updated).toBe(upd)
    expect(store.folders).not.toContain('Neuf')
    expect(await store.versions(n.id)).toEqual([])
  })

  it('l’annulation garde un dossier du même nom recréé entre-temps sur un autre appareil', async () => {
    const store = new NoteStore(); await store.load()
    const n = store.create('Général', 'a', para('a')); await store.flush()
    const app = fakeApp(store)
    await applyMoves(app, [moveOf(n.id, 'Général', 'Projets')])
    // la synchro apporte « Projets » créé plus tard ailleurs (journal des dossiers plus récent)
    const log = (await db.get<FolderLog>('meta', LOG_KEY))!
    await db.put('meta', { ...log, Projets: { t: log.Projets.t + 1000 } }, LOG_KEY)
    await store.reload([''])
    expect(await undoOrganize(app)).toBe(1)
    expect(store.folders).toContain('Projets')
    const after = (await db.get<FolderLog>('meta', LOG_KEY))!
    expect(after.Projets.del).toBeUndefined()
  })
})

describe('le rangement voyage quand même', () => {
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
      const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => false })
      await this.store.load()
      return r
    }
  }
  it('rangée sur A : B reçoit le dossier, la date « modifiée » ne bouge pas', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'Cours', para('v1')); await A.store.flush()
    await A.sync(st)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.sync(st)
    const upd = B.store.get(n.id)!.updated
    await A.use(); await applyMoves(fakeApp(A.store), [moveOf(n.id, 'Général', 'Réseau')])
    const rA = await A.sync(st)
    expect(rA.up).toBeGreaterThan(0)
    const rB = await B.sync(st)
    expect(rB.conflicts).toEqual([])
    expect(B.store.get(n.id)!.folder).toBe('Réseau')
    expect(B.store.get(n.id)!.updated).toBe(upd)
  })

  it('rangée sur A pendant que B retape la note hors ligne : B garde son texte et le nouveau dossier', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'Cours', para('v1')); await A.store.flush()
    await A.sync(st)
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.sync(st)
    await B.use(); B.store.update(n.id, { doc: para('tapé sur B') }); await B.store.flush()
    await A.use(); await applyMoves(fakeApp(A.store), [moveOf(n.id, 'Général', 'Réseau')]); await A.sync(st)
    const rB = await B.sync(st)
    expect(rB.conflicts).toEqual([])
    expect(B.store.get(n.id)!.folder).toBe('Réseau')
    expect(JSON.stringify(B.store.get(n.id)!.doc)).toContain('tapé sur B')
    await A.sync(st)
    expect(A.store.get(n.id)!.folder).toBe('Réseau')
    expect(JSON.stringify(A.store.get(n.id)!.doc)).toContain('tapé sur B')
  })

  it('un autre onglet qui tape dans la note garde le rangement arrivé entre-temps', async () => {
    const s1 = new NoteStore(); await s1.load()
    const n = s1.create('Général', 'Cours', para('v1')); await s1.flush()
    const s2 = new NoteStore(); await s2.load()
    // s2 (la synchro, un autre onglet) range la note discrètement ; s1 tape sans l'avoir relue
    await s2.move([{ id: n.id, folder: 'Réseau' }])
    s1.update(n.id, { doc: para('v2') }); await s1.flush()
    const got = (await db.get<{ folder: string; doc: unknown }>('notes', n.id))!
    expect(got.folder).toBe('Réseau')
    expect(JSON.stringify(got.doc)).toContain('v2')
  })
})

describe('Ctrl+Z pendant le message', () => {
  const press = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
  it('depuis la note ouverte : annule, tant que rien n’y a été tapé', () => {
    const ed = document.createElement('div'); ed.contentEditable = 'true'; ed.tabIndex = 0; document.body.append(ed)
    Object.defineProperty(ed, 'isContentEditable', { value: true })
    ed.focus()
    const run = vi.fn()
    toast('3 notes rangées', 12000, { label: 'Annuler', run, anywhere: true })
    press()
    expect(run).toHaveBeenCalledTimes(1)
  })
  it('après une frappe dans la note : Ctrl+Z redevient celui du texte', () => {
    const ed = document.createElement('div'); ed.contentEditable = 'true'; ed.tabIndex = 0; document.body.append(ed)
    Object.defineProperty(ed, 'isContentEditable', { value: true })
    ed.focus()
    const run = vi.fn()
    toast('3 notes rangées', 12000, { label: 'Annuler', run, anywhere: true })
    ed.dispatchEvent(new Event('input', { bubbles: true }))
    press()
    expect(run).not.toHaveBeenCalled()
  })
})
