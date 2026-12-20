/**
 * Audit 0.3.8, lot « Données » : tests anti-perte.
 *  A (I1) : « Alléger » pendant une synchro n'efface jamais du stockage (ni des autres appareils) les versions
 *           retirées d'ici seulement ; la synchro est mise en pause le temps d'alléger.
 *  B (I2) : un onglet en lecture seule ne peut ni alléger ni supprimer ; le test « déjà envoyée » se fonde sur
 *           les réglages de synchro enregistrés, pas sur la synchro démarrée dans l'onglet.
 *  C (M1) : Trame.exe avec un endroit en plus : une version envoyée au seul coffre local n'est pas « envoyée ».
 *  D (M2) : WebDAV : une note réécrite ailleurs avec la même taille garde son empreinte provisoire.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce, forgetMemory, sentTest, STATE_KEY } from '../src/sync/engine'
import { planLighten, applyLighten, freeAssets } from '../src/store/lighten'
import { usedAssets } from '../src/store/cleanup'
import { SyncManager, WEBDAV_KEY, LOCAL_STATE_KEY } from '../src/ui/sync'
import { openSpace } from '../src/ui/space'
import { WebDavStorage } from '../src/sync/webdav'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { FakeDav } from './fake-webdav'
import type { Version } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))

beforeEach(() => { localStorage.clear(); forgetMemory(); document.body.innerHTML = '' })

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: Storage, key = STATE_KEY) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => false }, key)
    await this.store.load()
    return r
  }
  manager() {
    return new SyncManager({ store: this.store, vault: this.vault, commitEditor: () => {}, isEditing: () => false, refreshAfterSync: async () => {}, banner: () => document.createElement('div') })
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
/** Une note avec 8 versions (t 1000 à 1007), envoyées partout. */
async function eightVersions(A: Device, B: Device, st: Storage) {
  await A.use()
  const id = A.store.create('Général', 'N', para('texte')).id
  await A.store.flush()
  for (let k = 0; k < 8; k++) await db.put('versions', { noteId: id, t: 1000 + k, title: 'v', doc: para('version ' + k), why: 'Avant modification' } satisfies Version)
  await A.sync(st); await B.sync(st)
  return id
}
const versionsIn = (st: MemoryStorage) => [...st.files.keys()].filter((n) => n.startsWith('v/')).length

/** Stockage qui s'arrête dans `placeId()` (avant l'en-tête et le relevé d'ici) tant qu'on ne le libère pas. */
class Gated extends MemoryStorage {
  gate: Promise<void> | null = null
  private open: (() => void) | null = null
  reached: Promise<void>
  private hit!: () => void
  constructor() { super(); this.reached = new Promise((r) => { this.hit = r }) }
  hold() { this.gate = new Promise((r) => { this.open = r }); this.reached = new Promise((r) => { this.hit = r }) }
  release() { const o = this.open; this.gate = null; this.open = null; o?.() }
  async placeId() {
    const g = this.gate
    if (g) { this.hit(); await g }
    return 'gated'
  }
}

// ------------------------------------------------------------------------------------------------ A
describe('A. alléger pendant une synchro', () => {
  it('les versions retirées pendant le passage restent dans le stockage et sur les autres appareils', async () => {
    const st = new Gated()
    const { A, B } = await pair(st)
    const id = await eightVersions(A, B, st)
    const before = versionsIn(st)
    expect(before).toBe(8)
    // A synchronise ; pendant le passage (en-tête, fichiers joints…), la personne allège
    st.hold()
    const running = A.sync(st)
    await st.reached
    const p = await planLighten(5, [], await sentTest(A.vault, [STATE_KEY]))
    expect(p.versions).toBe(3)
    await applyLighten(p)
    st.release()
    await running
    // rien n'est effacé du stockage…
    expect(versionsIn(st)).toBe(before)
    // … ni de l'autre appareil
    await B.sync(st)
    await B.use()
    expect((await B.store.versions(id)).length).toBe(8)
    // et le passage suivant de A n'y touche pas non plus
    await A.sync(st)
    expect(versionsIn(st)).toBe(before)
  })

  it('« Alléger » attend la synchro en cours, et la suivante attend la fin de l’allègement', async () => {
    const st = new Gated()
    const { A, B } = await pair(st)
    await eightVersions(A, B, st)
    await A.use()
    const sm = A.manager()
    sm.storage = st
    st.hold()
    const order: string[] = []
    // chaque passage du gestionnaire est noté
    const mgr = sm as unknown as { run: (auto: boolean) => Promise<void> }
    const run = mgr.run.bind(sm)
    mgr.run = (auto) => { order.push('passage'); return run(auto) }
    const first = sm.syncNow().then(() => order.push('synchro'))
    await st.reached
    const light = sm.paused(async () => {
      order.push('alléger')
      void sm.syncNow() // demandée pendant l'allègement : attend la fin
      await tick(20)
      order.push('fin')
    })
    await tick(20)
    expect(order).toEqual(['passage']) // l'allègement attend le passage en cours
    st.release()
    await first; await light
    for (let i = 0; i < 100 && order.length < 5; i++) await tick()
    // aucun passage pendant l'allègement ; celui demandé entre-temps repart juste après
    expect(order).toEqual(['passage', 'synchro', 'alléger', 'fin', 'passage'])
    await sm.syncNow()
  })
})

// ------------------------------------------------------------------------------------------------ B
describe('B. onglet en lecture seule, synchro réglée mais pas démarrée', () => {
  it('le magasin en lecture seule refuse d’alléger et de supprimer des fichiers joints', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'N', para('x')); await A.store.flush()
    for (let k = 0; k < 8; k++) await db.put('versions', { noteId: n.id, t: 1000 + k, title: 'v', doc: para('k' + k), why: 'Avant modification' } satisfies Version)
    const p = await planLighten(5)
    expect(p.versions).toBe(3)
    await expect(applyLighten(p, [], { readOnly: true })).rejects.toThrow(/Lecture seule/)
    await expect(freeAssets(['0'.repeat(40)], [], { readOnly: true })).rejects.toThrow(/Lecture seule/)
    expect((await A.store.versions(n.id)).length).toBe(8)
  })

  it('synchro réglée (NAS) mais pas démarrée dans cet onglet : les versions pas encore envoyées sont gardées', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    const id = await eightVersions(A, B, st)
    await A.use()
    for (const t of [990, 1010]) await db.put('versions', { noteId: id, t, title: 'v', doc: para('pas envoyée ' + t), why: 'Avant modification' } satisfies Version)
    await db.put('meta', { url: 'https://nas.local/Trame', user: 'u', pass: 'p', via: 'direct' }, WEBDAV_KEY)
    const sm = A.manager() // jamais démarré (onglet en lecture seule)
    expect(await sm.configured()).toBe(true)
    const test = await sm.sentTest()
    expect(test).toBeDefined()
    const p = await planLighten(5, [], test)
    expect(p.waiting).toBe(1) // 990 n'est que sur cet appareil
    expect(p.drop.some(([, t]) => t === 990)).toBe(false)
  })

  it('la fenêtre « Libérer de la place » d’un onglet en lecture seule n’offre ni « Alléger » ni « Supprimer… »', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'Lourde', para('x')); await A.store.flush()
    for (let k = 0; k < 8; k++) await db.put('versions', { noteId: n.id, t: 1000 + k, title: 'v', doc: para('k' + k), why: 'Avant modification' } satisfies Version)
    A.store.readOnly = true
    let lightened = false
    const app = {
      readOnly: true,
      space: { check: async () => {}, full: true, level: 'full', info: { usage: 100, quota: 100 } },
      store: A.store,
      sync: { configured: async () => false, sentTest: async () => undefined, paused: async (f: () => Promise<unknown>) => { lightened = true; return f() } },
      retrySpace: async () => {}, purgeNote: async () => { throw new Error('interdit') }, open: () => {},
    }
    const shown = openSpace(app as never)
    for (let i = 0; i < 200 && !document.querySelector('.space-heavy .space-list'); i++) await tick()
    await tick(20)
    const dlg = document.querySelector('.dlg')!
    expect(dlg.textContent).toMatch(/Ferme l’autre onglet de Trame/)
    const lighten = [...dlg.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.startsWith('Alléger'))!
    expect(lighten.disabled).toBe(true)
    lighten.disabled = false; lighten.click(); await tick(20)
    expect(lightened).toBe(false)
    const del = [...dlg.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Supprimer…')!
    expect(del.disabled).toBe(true)
    expect((await A.store.versions(n.id)).length).toBe(8)
    ;(dlg.querySelector('.dlg-btns .btn') as HTMLButtonElement).click()
    await shown
  })
})

// ------------------------------------------------------------------------------------------------ C
describe('C. Trame.exe : coffre local et endroit en plus', () => {
  it('une version envoyée au seul coffre local n’est pas comptée comme envoyée', async () => {
    const st = new MemoryStorage(), local = new MemoryStorage()
    const { A, B } = await pair(st)
    const id = await eightVersions(A, B, st)
    await A.use()
    await db.put('versions', { noteId: id, t: 990, title: 'v', doc: para('vieille, jamais partie vers Drive'), why: 'Avant modification' } satisfies Version)
    await A.sync(local, LOCAL_STATE_KEY) // Drive injoignable, le coffre local est à jour
    await A.use()
    const sm = A.manager()
    sm.local = local as never; sm.storage = st
    const p = await planLighten(5, [], await sm.sentTest())
    expect(p.drop.some(([, t]) => t === 990)).toBe(false)
    expect(p.waiting).toBe(1)
    expect(p.versions).toBe(3)
  })
})

// ------------------------------------------------------------------------------------------------ D
describe('D. WebDAV : empreinte relevée après une écriture', () => {
  const URL_NAS = 'https://nas.local:5006/home/Trame'
  it('note réécrite ailleurs avec la même taille avant le relevé : l’empreinte provisoire est gardée', async () => {
    const dav = new FakeDav(); dav.dirs.add('/home/')
    const st = new WebDavStorage({ url: URL_NAS, user: 'eridwyn', pass: 'nas-pw', via: 'direct' }, dav.fetch)
    await st.check()
    await st.watchStart()
    const mine = await st.write('n/abc', new Uint8Array([1, 2, 3]))
    const ok = await st.write('n/def', new Uint8Array([7, 8]))
    // un autre appareil écrit la même note juste après, même taille, autre contenu
    dav.files.set('/home/Trame/n/abc', { data: new Uint8Array([1, 2, 4]), etag: '"autre"', mtime: new Date() })
    const m = await st.settle()
    expect(m.has(mine)).toBe(false)
    expect(m.get(ok)).toBe((await st.list()).find((f) => f.name === 'n/def')!.fp)
    await st.watchEnd(true)
  })
})
