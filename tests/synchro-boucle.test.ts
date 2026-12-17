/**
 * Audit 0.3.0 (I6 données, I3 code-perfs) : la synchro ne repart qu'après une VRAIE écriture.
 *  - une note neuve sans titre laissait une photo « Avant modification » vide en attente pour toujours :
 *    chaque enregistrement (même sans rien à écrire) annonçait « enregistré » et relançait la synchro ;
 *  - pendant une frappe continue, la synchro repartait environ chaque seconde.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { SyncManager } from '../src/ui/sync'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeEach(async () => {
  localStorage.clear()
  await db.closeDB()
  ;(globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory()
  db.setKey(null, false)
})
afterEach(() => { vi.restoreAllMocks() })

describe('photo vide d’une note neuve', () => {
  it('n’est jamais laissée en attente : un enregistrement sans rien à écrire n’annonce rien', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général'); await s.flush()
    s.update(n.id, { doc: para('a') }); await s.flush()
    let saved = 0
    s.onState(() => { if (s.state.kind === 'saved') saved++ })
    const w = s.writes
    for (let i = 0; i < 5; i++) await s.flush()
    expect(saved).toBe(0)
    expect(s.writes).toBe(w)
    expect(s.memoryDocs().length).toBe(1) // aucune photo en attente
  })
  it('une note qui a du contenu garde bien sa photo « Avant modification »', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'Titre', para('avant')); await s.flush()
    s.update(n.id, { doc: para('après') }); await s.flush()
    const vs = await s.versions(n.id)
    expect(vs.map((v) => v.why)).toEqual(['Avant modification'])
    expect(JSON.stringify(vs[0].doc)).toContain('avant')
  })
})

async function setup() {
  const st = new MemoryStorage()
  const vault = new Vault(); vault.kdfParams = { m: 256, t: 1, p: 1 }
  await vault.init(); await vault.create('pw')
  db.setKey(await dataKey(vault.masterCopy()), false)
  const store = new NoteStore(); await store.load()
  await syncOnce(vault, st, { isDirty: () => false, usedAssets: () => usedAssets(store.active) })
  let lists = 0
  const orig = st.list.bind(st); st.list = async () => { lists++; return orig() }
  const sm = new SyncManager({ store, vault, commitEditor: () => {}, isEditing: () => false, refreshAfterSync: async () => {}, banner: () => document.createElement('div') } as never)
  sm.storage = st
  return { st, store, sm, lists: () => lists }
}

describe('synchro relancée après un enregistrement', () => {
  it('note neuve sans titre : pas de synchro en boucle sans rien taper', async () => {
    const { store, sm, lists } = await setup()
    const n = store.create('Général'); await store.flush()
    store.update(n.id, { doc: para('x') }); await store.flush()
    await sm.start()
    await wait(4500)
    // la synchro du démarrage, au plus une autre : plus une relance chaque seconde
    expect(lists()).toBeLessThan(3)
  }, 10000)

  it('après une vraie écriture, la synchro part vite (environ 1 s)', async () => {
    const { store, sm, lists } = await setup()
    await sm.start(); await wait(300)
    const before = lists()
    store.create('Général', 'Nouvelle', para('texte')); await store.flush()
    await wait(1600)
    expect(lists()).toBeGreaterThan(before)
  }, 10000)

  it('pendant une frappe continue, au plus une synchro toutes les 4 s environ', async () => {
    const { store, sm, lists } = await setup()
    const n = store.create('Général', 'Frappe', para('début')); await store.flush()
    await sm.start(); await wait(300)
    const before = lists()
    const end = Date.now() + 6000
    for (let i = 0; Date.now() < end; i++) { store.update(n.id, { doc: para('texte ' + i) }); await wait(150) }
    await store.flush()
    // avant : environ une par seconde (6 ou plus) ; maintenant : la première vers 1 s, puis toutes les 4 s
    expect(lists() - before).toBeLessThanOrEqual(3)
    expect(lists() - before).toBeGreaterThanOrEqual(1)
  }, 15000)
})
