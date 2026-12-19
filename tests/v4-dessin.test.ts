/**
 * Audit 0.3.8 v4 (données I1) : les réglages du dessin (« Mes icônes », « Ma bibliothèque ») passent par l'appli.
 * Chiffrés, vus par la synchro, refusés en lecture seule, réunis par id à la synchro et à la restauration,
 * et ceux laissés en clair par Trame ≤ 0.3.8 sont chiffrés au démarrage sans rien perdre.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { inkMeta } from '../src/drawing/bridge'
import { mergeInkList, sealLooseMeta, INK_ICONS, INK_LIB } from '../src/drawing/ink-prefs'
import { makeBackup, restoreBackup } from '../src/store/backup'
import { ctx } from '../src/editor/context'

beforeEach(() => { localStorage.clear(); ctx.readOnly = () => false })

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
async function pair(st: Storage) {
  const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  await A.sync(st)
  const B = await new Device().use(); await B.vault.init()
  expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load()
  return { A, B }
}
/** Écriture comme le faisait le dessin jusqu'en 0.3.8 : en clair, directement dans IndexedDB. */
async function oldInkWrite(k: string, v: unknown) {
  const d = await db.openDB()
  await new Promise<void>((res, rej) => { const t = d.transaction('meta', 'readwrite'); t.objectStore('meta').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error) })
}
const ic = (id: string) => ({ id, name: 'Icône ' + id, src: 'data:image/png;base64,AA==', ar: 1 })

describe('réglages du dessin par l’appli (bridge)', () => {
  it('écrits chiffrés, marque de modification changée, relus en clair', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    const before = db.changeMark('meta')
    await inkMeta({ op: 'set', k: 'inkIcons', v: [ic('a')] })
    expect(db.isSealed(await db.rawGet('meta', INK_ICONS))).toBe(true)
    expect(db.changeMark('meta')).not.toBe(before)
    expect(await inkMeta({ op: 'get', k: 'inkIcons' })).toEqual([ic('a')])
    expect(await inkMeta({ op: 'get', k: 'inkLib' })).toBeUndefined()
  })
  it('refusés en lecture seule, et clé inconnue refusée', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    ctx.readOnly = () => true
    await expect(inkMeta({ op: 'set', k: 'inkIcons', v: [ic('a')] })).rejects.toBeInstanceOf(db.ReadOnlyError)
    expect(await db.rawGet('meta', INK_ICONS)).toBeUndefined()
    await expect(inkMeta({ op: 'get', k: '../vault' })).rejects.toThrow()
    await expect(inkMeta({ op: 'get', k: 42 })).rejects.toThrow()
  })
  it('sur l’autre appareil, le dessin relit une liste (pas une enveloppe chiffrée)', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await A.use(); await inkMeta({ op: 'set', k: 'inkIcons', v: [ic('a')] })
    expect((await A.sync(st)).up).toBeGreaterThan(0)
    await B.sync(st)
    await B.use()
    expect(await inkMeta({ op: 'get', k: 'inkIcons' })).toEqual([ic('a')])
    // et rien n'est renvoyé à chaque passage
    await A.sync(st)
    expect((await A.sync(st)).up).toBe(0)
  })
})

describe('migration des réglages restés en clair', () => {
  it('chiffre ink:* sans rien perdre, laisse l’en-tête du coffre en clair, ne refait rien ensuite', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    const lib = [{ id: 'l1', name: 'Baie', u: 1, w: 10, h: 10, els: [{ t: 'rect' }], as: {} }]
    await oldInkWrite(INK_ICONS, [ic('a'), ic('b')])
    await oldInkWrite(INK_LIB, lib)
    expect(db.isSealed(await db.rawGet('meta', INK_ICONS))).toBe(false)
    expect(await sealLooseMeta()).toBe(2)
    expect(db.isSealed(await db.rawGet('meta', INK_ICONS))).toBe(true)
    expect(db.isSealed(await db.rawGet('meta', INK_LIB))).toBe(true)
    expect(db.isSealed(await db.rawGet('meta', 'vault'))).toBe(false)
    expect(await db.get('meta', INK_ICONS)).toEqual([ic('a'), ic('b')])
    expect(await db.get('meta', INK_LIB)).toEqual(lib)
    expect(await sealLooseMeta()).toBe(0)
  })
  it('coffre verrouillé : ne touche à rien', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    await oldInkWrite(INK_ICONS, [ic('a')])
    db.setKey(null, true)
    expect(await sealLooseMeta()).toBe(0)
    expect(await db.rawGet('meta', INK_ICONS)).toEqual([ic('a')])
  })
})

describe('fusion par id', () => {
  it('mergeInkList : réunit, garde celle d’ici à id égal, ne perd rien face à une valeur illisible', () => {
    expect(mergeInkList([ic('a'), { ...ic('b'), name: 'ici' }], [{ ...ic('b'), name: 'ailleurs' }, ic('c')])).toEqual([ic('a'), { ...ic('b'), name: 'ici' }, ic('c')])
    expect(mergeInkList(undefined, [ic('a')])).toEqual([ic('a')])
    expect(mergeInkList([ic('a')], { __trm: 1 })).toEqual([ic('a')])
    expect(mergeInkList({ __trm: 1 }, [ic('a')])).toEqual([ic('a')])
  })
  it('synchro : icônes ajoutées des deux côtés → les deux appareils ont les deux', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await A.use(); await inkMeta({ op: 'set', k: 'inkIcons', v: [ic('a')] })
    await A.sync(st); await B.sync(st)
    await A.use(); await inkMeta({ op: 'set', k: 'inkIcons', v: [ic('a'), ic('fromA')] })
    await B.use(); await inkMeta({ op: 'set', k: 'inkIcons', v: [ic('a'), ic('fromB')] })
    await A.sync(st); await B.sync(st); await A.sync(st); await B.sync(st)
    for (const d of [A, B]) {
      await d.use()
      const ids = ((await db.get<{ id: string }[]>('meta', INK_ICONS)) ?? []).map((x) => x.id).sort()
      expect(ids).toEqual(['a', 'fromA', 'fromB'])
    }
  })
  it('restauration : la bibliothèque d’ici est gardée, celle de la sauvegarde ajoutée', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw')
    await inkMeta({ op: 'set', k: 'inkLib', v: [{ id: 'old', name: 'Ancien' }] })
    const b = JSON.parse(JSON.stringify(await makeBackup()))
    expect(b.meta[INK_LIB]).toEqual([{ id: 'old', name: 'Ancien' }])
    await inkMeta({ op: 'set', k: 'inkLib', v: [{ id: 'new', name: 'Ajouté depuis' }] })
    await restoreBackup(b)
    expect(((await db.get<{ id: string }[]>('meta', INK_LIB)) ?? []).map((x) => x.id)).toEqual(['new', 'old'])
  })
})
