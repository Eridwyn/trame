/** Le même texte changé sur deux appareils : celui qui a écrit le texte perdant est prévenu, lui seul, une seule fois. */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { fingerprint, textPart, textPrint } from '../src/sync/merge'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import type { Note, Version } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const tick = () => new Promise((r) => setTimeout(r, 5))
beforeEach(() => { localStorage.clear() })

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor(readonly st: MemoryStorage) { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async write(id: string, change: Partial<Note>) { await tick(); await this.use(); this.store.update(id, change); await this.store.flush() }
  /** les textes perdants annoncés à cet appareil : [le texte, écrit ici ?] */
  async sync() {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, this.st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => false })
    await this.store.load()
    return Promise.all(r.lost.map(async (x) => {
      const v = (await db.get<Version>('versions', [x.id, x.t]))!
      return [(v.doc.content![0].content![0] as { text: string }).text, x.here] as const
    }))
  }
}
async function devices(n: number) {
  const st = new MemoryStorage()
  const A = await new Device(st).use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  const id = A.store.create('Général', 'Cours', para('départ')).id
  await A.sync()
  const all = [A]
  while (all.length < n) {
    const D = await new Device(st).use(); await D.vault.init()
    expect(await D.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
    await D.store.load(); await D.sync(); all.push(D)
  }
  return { all, id }
}

describe('le même texte changé sur deux appareils', () => {
  it('l’autre, plus récent, gagne chez lui : A l’apprend en recevant la version, une seule fois', async () => {
    const { all: [A, B], id } = await devices(2)
    await A.write(id, { doc: para('de A') }); await B.write(id, { doc: para('de B') })
    expect(await A.sync()).toEqual([])
    expect(await B.sync()).toEqual([['de A', false]])
    expect(await A.sync()).toEqual([['de A', true]])
    expect(await A.sync()).toEqual([]); expect(await B.sync()).toEqual([])
  })
  it('le texte d’ici, plus ancien, perd ici même : dit tout de suite, et pas à l’autre', async () => {
    const { all: [A, B], id } = await devices(2)
    await A.write(id, { doc: para('de A') }); await B.write(id, { doc: para('de B') })
    expect(await B.sync()).toEqual([])
    expect(await A.sync()).toEqual([['de A', true]])
    expect(await B.sync()).toEqual([]); expect(await A.sync()).toEqual([])
  })
  it('un troisième appareil, qui n’a fait que recevoir ou ranger la note, n’est pas dérangé', async () => {
    const { all: [A, B, C], id } = await devices(3)
    await A.write(id, { doc: para('de A') }); await A.sync(); await C.sync()
    await C.write(id, { folder: 'Réseau' }); await C.sync()
    await B.write(id, { doc: para('de B') }); await B.sync()
    expect(await C.sync()).toEqual([])
    expect(await A.sync()).toEqual([['de A', true]])
  })
  it('la note arrive avant les versions, et A continue à écrire : il est prévenu aussitôt, et une seule fois', async () => {
    const { all: [A, B], id } = await devices(2)
    await A.write(id, { doc: para('de A') }); await B.write(id, { doc: para('de B') })
    await A.sync(); await B.sync()
    // l'historique n'est pas encore arrivé dans le dossier recopié : seule la note l'est
    const list = A.st.list.bind(A.st)
    A.st.list = async () => (await list()).filter((f) => !f.name.startsWith('v/'))
    expect(await A.sync()).toEqual([['de A', true]])
    await A.write(id, { doc: para('de B, suite de A') }); await A.sync()
    A.st.list = list
    expect(await A.sync()).toEqual([])
  })
  it('texte de A arrivé chez B pendant que B tape : B le remplace et le dit, A est prévenu', async () => {
    const { all: [A, B], id } = await devices(2)
    await A.write(id, { doc: para('de A') }); await A.sync()
    const said: string[] = []
    await tick(); await B.use(); B.store.onReplaced = (x) => said.push(x)
    // la synchro écrit le texte de A dans la base avant que B n'ait commencé à taper ; B l'enregistre ensuite, sans l'avoir vu
    await syncOnce(B.vault, B.st, { isDirty: () => false, usedAssets: () => usedAssets(B.store.active) })
    B.store.update(id, { doc: para('tapé sur B') }); await B.store.flush()
    expect(said).toEqual([id])
    expect(await B.sync()).toEqual([])
    expect(await A.sync()).toEqual([['de A', true]])
  })
  it('chacun son champ (titre ici, texte là-bas) : personne n’est prévenu', async () => {
    const { all: [A, B], id } = await devices(2)
    await A.write(id, { title: 'Nouveau titre' }); await B.write(id, { doc: para('de B') })
    for (const D of [A, B, A, B]) expect(await D.sync()).toEqual([])
  })
  it('l’empreinte du texte d’une version est celle de la note', () => {
    const n = { id: 'x', title: 'T', doc: para('a'), folder: 'F', pinned: false, updated: 1 } as unknown as Note
    expect(textPart(fingerprint(n))).toBe(textPrint({ title: 'T', doc: para('a') }))
  })
})
