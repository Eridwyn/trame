/**
 * Audit 0.3.8 bis, lot « Données » (défauts mineurs).
 *  M2 : un fichier joint retiré d'ici (« Alléger ») revient quand une note d'ici en a de nouveau besoin :
 *       à la synchro (sans retélécharger les autres) et à l'affichage (relu dans le stockage, une fois).
 *  perfs M6 : WebDAV ne relit plus une note qu'il vient d'écrire quand le serveur a rendu l'ETag de ce contenu
 *       (la garde « réécrite ailleurs entre-temps » reste).
 *  M1 : l'annulation du rangement par l'IA est proposée après un rechargement, et reste propre à l'appareil.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce, forgetMemory, sentTest, STATE_KEY } from '../src/sync/engine'
import { planLighten, applyLighten } from '../src/store/lighten'
import { usedAssets } from '../src/store/cleanup'
import * as assets from '../src/store/assets'
import { SyncManager } from '../src/ui/sync'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import type { Version } from '../src/model'
import { WebDavStorage } from '../src/sync/webdav'
import { FakeDav } from './fake-webdav'
import { isLocalOnly } from '../src/store/vault-files'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const img = (...ids: string[]) => ({ type: 'doc', content: ids.map((id) => ({ type: 'image', attrs: { src: 'asset:' + id } })) }) as never

beforeEach(() => { localStorage.clear(); forgetMemory(); document.body.innerHTML = '' })
afterEach(() => { assets.setMissingFetcher(null); assets.resetCaches() })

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
/** Compte les lectures de fichiers joints (a/…) dans le stockage. */
class Counting extends MemoryStorage {
  assetReads = 0
  async read(name: string) { if (name.startsWith('a/')) this.assetReads++; return super.read(name) }
}

/**
 * Une note dont seule une ancienne version (t 1000) utilise deux images X et Y, envoyée partout, puis
 * « Alléger (garder 1) » sur A : la version et ses deux images sont retirées de A, gardées dans le stockage.
 */
async function trimmedImages(st: Counting) {
  const { A, B } = await pair(st)
  await A.use()
  const X = (await assets.fromFile(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }))).slice(6)
  const Y = (await assets.fromFile(new Blob([new Uint8Array([4, 5, 6])], { type: 'image/png' }))).slice(6)
  assets.resetCaches()
  const id = A.store.create('Général', 'N', para('texte')).id
  await A.store.flush()
  await db.put('versions', { noteId: id, t: 1000, title: 'N', doc: img(X, Y), why: 'Avant modification' } satisfies Version)
  for (let k = 1; k <= 3; k++) await db.put('versions', { noteId: id, t: 1000 + k, title: 'N', doc: para('v' + k), why: 'Avant modification' } satisfies Version)
  await A.sync(st); await B.sync(st)
  await A.use()
  const p = await planLighten(1, [], await sentTest(A.vault, [STATE_KEY]))
  expect(p.assets.sort()).toEqual([X, Y].sort())
  await applyLighten(p)
  await A.sync(st)
  await A.use()
  expect(await db.rawGet('assets', X)).toBeUndefined()
  expect([...st.files.keys()].filter((n) => n.startsWith('a/')).length).toBe(2)
  return { A, B, id, X, Y }
}

describe('M2. fichier joint retiré d’ici, de nouveau utilisé', () => {
  it('à la synchro : seul le fichier de nouveau utilisé revient, une seule fois', async () => {
    const st = new Counting()
    const { A, B, id, X, Y } = await trimmedImages(st)
    // B remet l'image X dans la note (version restaurée, image recollée…)
    await B.use(); B.store.update(id, { doc: img(X) }); await B.sync(st)
    const r1 = await A.sync(st)
    await A.use()
    expect(await db.rawGet('assets', X)).toBeDefined()
    expect(await db.rawGet('assets', Y)).toBeUndefined() // pas de retéléchargement en masse
    expect(r1.down).toBeGreaterThanOrEqual(2) // la note et X
    // pas de boucle : le passage suivant ne relit plus rien
    st.assetReads = 0
    const r2 = await A.sync(st)
    expect(r2.down).toBe(0)
    expect(st.assetReads).toBe(0)
    await A.use()
    expect(await db.rawGet('assets', Y)).toBeUndefined()
  })

  it('audit quater I1 : sans changement ici, les passages suivants ne relisent pas tout le coffre', async () => {
    const st = new Counting()
    const { A, id } = await trimmedImages(st)
    let calls = 0
    const run = async () => {
      await A.use(); await A.store.flush()
      await syncOnce(A.vault, st, { isDirty: (n) => A.store.isDirty(n), usedAssets: () => { calls++; return usedAssets(A.store.active) }, allowMassDeletion: () => false }, STATE_KEY)
      await A.store.load()
    }
    await run(); calls = 0
    await run(); await run()
    expect(calls).toBe(0)
    // une note change ici : le relevé est refait (au plus une fois par tour), puis plus rien
    await A.use(); A.store.update(id, { doc: para('autre texte') })
    await run()
    expect(calls).toBeGreaterThan(0)
    expect(calls).toBeLessThanOrEqual(2)
    calls = 0
    await run()
    expect(calls).toBe(0)
  })
  it('audit quater I1-a : le relevé gardé ne sert jamais à supprimer une image du stockage', async () => {
    const st = new Counting()
    const { A, id } = await trimmedImages(st)
    await A.use()
    const Z = (await assets.fromFile(new Blob([new Uint8Array([7, 8, 9])], { type: 'image/png' }))).slice(6)
    await A.sync(st)
    await A.use(); A.store.update(id, { doc: para('change') }); await A.sync(st)
    await A.sync(st) // relevé gardé (sans Z)
    expect([...st.files.keys()].filter((n) => n.startsWith('a/')).length).toBe(3)
    // Z effacé ici, mais une note encore en mémoire (pas écrite) l'utilise : il doit rester dans le stockage
    await A.use(); await db.del('assets', [Z])
    await syncOnce(A.vault, st, { isDirty: () => false, usedAssets: async () => { const s = await usedAssets(A.store.active); s.add(Z); return s }, allowMassDeletion: () => false }, STATE_KEY)
    await A.use()
    expect([...st.files.keys()].filter((n) => n.startsWith('a/')).length).toBe(3)
    expect(await db.rawGet('assets', Z)).toBeDefined()
  })
  it('à l’affichage : relu dans le stockage quand une note d’ici en a besoin, et demandé une seule fois s’il n’y est pas', async () => {
    const st = new Counting()
    const { A, X, Y } = await trimmedImages(st)
    await A.use()
    const sm = A.manager()
    sm.storage = st
    assets.setMissingFetcher((i) => sm.fetchAsset(i))
    st.assetReads = 0
    // deux affichages en même temps : une seule lecture
    const [a1, a2] = await Promise.all([assets.load('asset:' + X), assets.load('asset:' + X)])
    expect(a1?.size).toBe(3)
    expect(a2?.size).toBe(3)
    expect(st.assetReads).toBe(1)
    expect(await db.rawGet('assets', X)).toBeDefined()
    expect(await db.rawGet('assets', Y)).toBeUndefined() // seulement celui qu'on affiche
    // absent du stockage aussi : demandé une fois, pas à chaque affichage
    st.assetReads = 0
    const Z = 'f'.repeat(40)
    expect(await assets.load('asset:' + Z)).toBeUndefined()
    expect(await assets.load('asset:' + Z)).toBeUndefined()
    expect(st.assetReads).toBe(1)
    // pas de synchro réglée : rien n'est noté « absent », on réessaiera
    sm.storage = null
    const W = 'e'.repeat(40)
    expect(await assets.load('asset:' + W)).toBeUndefined()
    sm.storage = st; st.assetReads = 0
    expect(await assets.load('asset:' + W)).toBeUndefined()
    expect(st.assetReads).toBe(1)
  })

  it('onglet en lecture seule : rien n’est relu ni écrit', async () => {
    const st = new Counting()
    const { A, X } = await trimmedImages(st)
    await A.use()
    const sm = A.manager(); sm.storage = st
    A.store.readOnly = true
    expect(await sm.fetchAsset(X)).toBeNull()
    expect(await db.rawGet('assets', X)).toBeUndefined()
  })
})

describe('M1. annulation du rangement par l’IA', () => {
  const saved = (t: number) => ({ moves: [{ id: 'a', from: 'Général', to: 'Neuf' }], newFolders: ['Neuf'], stamps: {}, t })
  beforeEach(async () => {
    await db.closeDB()
    ;(globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory()
    db.setKey(null, false)
  })
  /** Comme un rechargement : modules relus à neuf, même base. */
  async function reload() {
    await db.closeDB()
    vi.resetModules()
    const undo = await import('../src/ai/organize-undo')
    const lazy = await import('../src/ui/lazy')
    return { undo, lazy }
  }

  it('proposée après un rechargement, sans charger le module du rangement, tant qu’elle est valable', async () => {
    const { undo } = await reload()
    await import('../src/store/db').then((d) => d.put('meta', saved(Date.now() - 864e5), undo.UNDO_KEY))
    const r = await reload()
    expect(r.lazy.canUndoOrganize()).toBe(false) // pas encore lue
    expect(await r.undo.peekUndo(true)).toBe(true)
    expect(r.lazy.canUndoOrganize()).toBe(true) // dès la 1re ouverture de la palette
    // plus de 7 jours : plus proposée
    await import('../src/store/db').then((d) => d.put('meta', saved(Date.now() - 8 * 864e5), r.undo.UNDO_KEY))
    const r2 = await reload()
    expect(await r2.undo.peekUndo(true)).toBe(false)
    expect(r2.lazy.canUndoOrganize()).toBe(false)
  })

  it('propre à l’appareil : jamais synchronisée ; l’ancienne copie synchronisée est retirée', async () => {
    const { undo } = await reload()
    expect(isLocalOnly(undo.UNDO_KEY)).toBe(true)
    const d = await import('../src/store/db')
    await d.put('meta', saved(Date.now()), undo.OLD_UNDO_KEY) // venue d'un autre appareil (≤ 0.3.8)
    // onglet en lecture seule : n'écrit rien
    expect(await undo.peekUndo(false)).toBe(false)
    expect(await d.get('meta', undo.OLD_UNDO_KEY)).toBeDefined()
    expect(await undo.peekUndo(true)).toBe(false) // l'ancienne ne sert pas ici
    expect(await d.get('meta', undo.OLD_UNDO_KEY)).toBeUndefined()
  })

  it('applyMoves la garde, undoOrganize la retire', async () => {
    const { undo, lazy } = await reload()
    const d = await import('../src/store/db')
    const { NoteStore: NS } = await import('../src/store/notes')
    const org = await import('../src/ai/organize')
    const { withParents } = await import('../src/clip/folder')
    const store = new NS(); await store.load()
    const n = store.create('Général', 'a', para('a')); await store.flush()
    const app = { store, readOnly: false, commitEditor() {}, renderSide() {}, roomToWrite: () => true, allFolders: () => withParents([...new Set([...store.folders, ...store.active.map((x) => x.folder)])]) } as never
    await org.applyMoves(app, [{ id: n.id, from: 'Général', to: 'Neuf', title: 'a' }])
    expect(lazy.canUndoOrganize()).toBe(true)
    expect((await d.get<{ moves: unknown[] }>('meta', undo.UNDO_KEY))?.moves).toHaveLength(1)
    expect(await org.undoOrganize(app)).toBe(1)
    expect(lazy.canUndoOrganize()).toBe(false)
    expect(await d.get('meta', undo.UNDO_KEY)).toBeUndefined()
  })
})

describe('WebDAV : toujours relu et comparé, même avec un ETag (audit quater M2)', () => {
  const URL_NAS = 'https://nas.local:5006/home/Trame'
  const nas = async (mode: FakeDav['apache']) => {
    const dav = new FakeDav(); dav.dirs.add('/home/'); dav.apache = mode
    const st = new WebDavStorage({ url: URL_NAS, user: 'eridwyn', pass: 'nas-pw', via: 'direct' }, dav.fetch)
    await st.check(); await st.watchStart()
    return { dav, st }
  }
  const gets = (dav: FakeDav) => dav.requests.filter((r) => r.startsWith('GET ')).length

  it('ETag fort rendu au renommage : relu quand même (un ETag « date + taille » ne prouve rien), vraie empreinte prise', async () => {
    const { dav, st } = await nas('strong')
    const names = Array.from({ length: 10 }, (_, i) => 'n/note' + i) // relevé groupé (≥ 8)
    const tmps = await Promise.all(names.map((n, i) => st.write(n, new Uint8Array([i, 1, 2]))))
    const one = await st.write('m/folders', new Uint8Array([9])) // relevé un par un
    const before = gets(dav)
    const m = await st.settle()
    expect(gets(dav) - before).toBe(11)
    expect(st.rereads).toBe(11)
    const list = new Map((await st.list()).map((f) => [f.name, f.fp]))
    names.forEach((n, i) => expect(m.get(tmps[i])).toBe(list.get(n)))
    expect(m.get(one)).toBe(list.get('m/folders'))
    await st.watchEnd(true)
  })

  it('note réécrite ailleurs (même taille) avant le relevé : relue, empreinte provisoire gardée', async () => {
    const { dav, st } = await nas('strong')
    const mine = await st.write('n/abc', new Uint8Array([1, 2, 3]))
    dav.files.set('/home/Trame/n/abc', { data: new Uint8Array([1, 2, 4]), etag: '"autre"', mtime: new Date() })
    const m = await st.settle()
    expect(st.rereads).toBe(1)
    expect(m.has(mine)).toBe(false)
    await st.watchEnd(true)
  })

  it('ETag faible, ou changé au renommage : relu et comparé comme avant', async () => {
    for (const mode of ['weak', false] as const) {
      const { st } = await nas(mode)
      const t = await st.write('n/abc', new Uint8Array([1, 2, 3]))
      const m = await st.settle()
      expect(st.rereads).toBe(1)
      expect(m.has(t)).toBe(true) // même contenu : vraie empreinte prise
      await st.watchEnd(true)
    }
  })
})
