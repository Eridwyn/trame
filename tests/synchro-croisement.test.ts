/**
 * Deux appareils envoient la même note en même temps. A relève l'endroit, B envoie la sienne, puis A envoie : jusqu'à la
 * 0.3.22, la note de B était recouverte, puis remplacée chez B, et son texte n'était plus nulle part (ni versions, ni alerte).
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const tick = () => new Promise((r) => setTimeout(r, 3))
beforeEach(() => { localStorage.clear() })

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
  }
  async sync(st: MemoryStorage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => true })
    await this.store.reload(r.changedNotes)
    return r
  }
  async write(id: string, t: string) { await this.use(); this.store.update(id, { doc: para(t) }); await this.store.flush(); await tick() }
  /** tout ce que cet appareil montre de la note : son texte et ses versions */
  async all(id: string) { await this.use(); return JSON.stringify([this.store.get(id)?.doc, (await this.store.versions(id)).map((v) => v.doc)]) }
}
async function shared() {
  const st = new MemoryStorage(), A = new Device(), B = new Device()
  await A.use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  const { id } = A.store.create('Général', 'Panne', para('avant'))
  await A.sync(st)
  await B.use(); await B.vault.init()
  expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load(); await B.sync(st)
  return { st, A, B, id }
}
/** `run` passe juste avant la première écriture (`late` : après la relecture), ou le premier effacement, d'une note. */
function between(st: MemoryStorage, what: 'read' | 'write' | 'remove', run: () => Promise<unknown>) {
  const was = (st[what] as (...a: unknown[]) => Promise<unknown>).bind(st)
  let done = false
  Object.assign(st, { [what]: async (...a: unknown[]) => { if (!done && String(a[0]).startsWith('n/')) { done = true; await run() } return was(...a) } })
}

describe('deux appareils envoient la même note en même temps', () => {
  for (const last of ['A', 'B']) for (const when of ['read', 'write'] as const) it(`${last} a écrit en dernier, B envoie ${when === 'read' ? 'avant' : 'après'} la relecture de A : les deux textes restent`, async () => {
    const { st, A, B, id } = await shared()
    for (const [D, t] of last === 'A' ? [[B, 'texte de B'], [A, 'texte de A']] as const : [[A, 'texte de A'], [B, 'texte de B']] as const) await D.write(id, t)
    between(st, when, async () => { await B.sync(st); await A.use() })
    const told = (await A.sync(st)).conflicts
    for (const D of [B, A, B, A]) told.push(...(await D.sync(st)).conflicts)
    for (const D of [A, B]) {
      const seen = await D.all(id)
      expect(seen).toContain('texte de A')
      expect(seen).toContain('texte de B')
    }
    expect(told).toEqual(['Panne'])
    expect(JSON.stringify(A.store.get(id)!.doc)).toBe(JSON.stringify(B.store.get(id)!.doc))
  })

  it('supprimée sur A pendant que B envoie un nouveau texte : la modification gagne', async () => {
    const { st, A, B, id } = await shared()
    await B.write(id, 'texte de B')
    await A.use(); await A.store.purge(id)
    between(st, 'read', async () => { await B.sync(st); await A.use() })
    await A.sync(st)
    for (const D of [B, A, B]) await D.sync(st)
    for (const D of [A, B]) expect(await D.all(id)).toContain('texte de B')
  })

  it('un endroit dont l’empreinte ne bouge pas quand le contenu change : les deux textes restent, la synchro se calme', async () => {
    const { st, A, B, id } = await shared()
    const name = [...st.files.keys()].find((n) => n.startsWith('n/'))!, { v } = st.files.get(name)!
    await B.write(id, 'texte de B'); await B.sync(st)
    st.files.get(name)!.v = v
    await A.write(id, 'texte de A'); await A.sync(st)
    for (const D of [B, A]) await D.sync(st)
    for (const D of [A, B]) { const seen = await D.all(id); expect(seen).toContain('texte de A'); expect(seen).toContain('texte de B') }
    for (const D of [A, B]) expect((await D.sync(st)).postponed).toBe(0)
  })

  for (const [mine, theirs] of [['title', 'doc'], ['doc', 'title']] as const) it(`${mine} changé sur A et envoyé, ${theirs} changé sur B : les deux restent, aucune fausse alerte`, async () => {
    const { st, A, B, id } = await shared()
    const patch = (k: 'title' | 'doc', w: string) => (k === 'title' ? { title: 'titre de ' + w } : { doc: para('texte de ' + w) })
    await A.use(); A.store.update(id, patch(mine, 'A')); await A.store.flush(); await tick()
    await B.use(); B.store.update(id, patch(theirs, 'B')); await B.store.flush()
    const told: string[] = []
    for (const D of [A, B, A, B]) told.push(...(await D.sync(st)).conflicts)
    for (const D of [A, B]) {
      const n = JSON.stringify([D.store.get(id)!.title, D.store.get(id)!.doc])
      expect(n).toContain('de A')
      expect(n).toContain('de B')
    }
    expect(told).toEqual([])
  })

  it('chacun son tour, sans se croiser : aucune alerte, aucune version en plus', async () => {
    const { st, A, B, id } = await shared()
    for (let i = 0; i < 3; i++) for (const [D, E] of [[A, B], [B, A]] as const) {
      await D.write(id, `tour ${i} ${D === A ? 'A' : 'B'}`)
      expect((await D.sync(st)).conflicts).toEqual([])
      expect((await E.sync(st)).conflicts).toEqual([])
    }
    await A.use()
    expect((await A.store.versions(id)).filter((v) => !v.why.startsWith('Avant modification'))).toEqual([])
  })
})
