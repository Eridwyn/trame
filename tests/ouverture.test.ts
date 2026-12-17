/**
 * Ouvrir une note ne la modifie pas : sans vrai changement, ni date, ni version d'historique, ni synchro.
 * Sinon un appareil qui n'a pas encore reçu une modif faite ailleurs gagnerait la synchro avec son ancien contenu.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore, sameJSON, unchanged } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { createEditor, loadDoc } from '../src/editor/editor'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const text = (n: { doc: unknown } | undefined) => JSON.stringify(n?.doc ?? '')

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB()
    ;(globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: MemoryStorage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active) })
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

/**
 * Ce que fait l'appli en ouvrant une note (app.ts : showDoc, applyEditable, commitEditor) : l'afficher, la rendre
 * modifiable, puis copier l'éditeur dans la note seulement si son contenu a bougé depuis l'affichage.
 */
function openInEditor(store: NoteStore, id: string, edit?: string) {
  const host = document.createElement('div'); document.body.append(host)
  const ed = createEditor(host, () => {})
  let updates = 0
  ed.on('update', () => updates++)
  loadDoc(ed, store.get(id)!.doc)
  const shown = ed.state.doc
  ed.setEditable(false, false); ed.setEditable(true, false)
  if (edit) ed.commands.insertContent(edit)
  if (!ed.state.doc.eq(shown)) store.update(id, { doc: ed.getJSON() })
  // titre et dossier renvoyés tels quels (champ titre, liste des dossiers) : rien ne change non plus
  store.update(id, { title: store.get(id)!.title, folder: store.get(id)!.folder })
  ed.destroy(); host.remove()
  return updates
}

beforeEach(() => { localStorage.clear() })

describe('ouvrir une note ne la modifie pas', () => {
  it('rien de changé : ni date, ni version, ni enregistrement en attente', async () => {
    const A = await new Device().use(); await A.store.load()
    const n = A.store.create('Général', 'Lue', para('contenu')); await A.store.flush()
    const before = A.store.get(n.id)!.updated
    await new Promise((r) => setTimeout(r, 5))
    expect(openInEditor(A.store, n.id)).toBe(0)
    A.store.update(n.id, { pinned: false, trashed: undefined })
    expect(A.store.get(n.id)!.updated).toBe(before)
    expect(A.store.isDirty(n.id)).toBe(false)
    await A.store.flush()
    expect(await A.store.versions(n.id)).toEqual([])
    // une vraie modif, elle, compte
    expect(openInEditor(A.store, n.id, 'ajout ')).toBeGreaterThan(0)
    expect(A.store.get(n.id)!.updated).toBeGreaterThan(before)
    expect(A.store.isDirty(n.id)).toBe(true)
  })

  it('A modifie, B ouvre la note sans la toucher, synchro : la modif de A gagne partout', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'Partagée', para('départ')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await A.use(); A.store.update(n.id, { doc: para('modif de A') }); await A.store.flush()
    await A.sync(st)
    // B n'a pas encore reçu la modif ; il ouvre la note (plus tard que A) sans rien changer
    await new Promise((r) => setTimeout(r, 5))
    await B.use(); openInEditor(B.store, n.id)
    expect(B.store.isDirty(n.id)).toBe(false)
    await B.store.flush()
    const r = await B.sync(st)
    expect(r.conflicts).toEqual([])
    await A.sync(st)
    for (const d of [A, B]) {
      await d.use()
      expect(text(d.store.get(n.id))).toContain('modif de A')
    }
  })
})

describe('comparaison du contenu', () => {
  it('ordre des clés et champs absents ne comptent pas ; une différence, si', () => {
    expect(sameJSON({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true)
    expect(sameJSON({ a: 1, x: undefined }, { a: 1 })).toBe(true)
    expect(sameJSON({ a: [1, 2] }, { a: [2, 1] })).toBe(false)
    expect(sameJSON({ a: null }, { a: 0 })).toBe(false)
    const n = { id: 'x', title: 'T', folder: 'F', doc: para('a'), created: 1, updated: 1, pinned: false }
    expect(unchanged(n, { title: 'T', doc: para('a') })).toEqual({})
    expect(unchanged(n, { title: 'U', doc: para('a') })).toEqual({ title: 'U' })
  })
})
