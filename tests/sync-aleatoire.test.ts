/**
 * Synchro aléatoire à 3 appareils (graine fixe) à travers un faux NAS : créations, modifications,
 * suppressions, synchros coupées en plein passage, écran pas encore rafraîchi, horloges décalées.
 * Après convergence :
 *  - les trois appareils ont exactement les mêmes notes ;
 *  - tout texte enregistré un jour est dans la note ou dans son historique, sur chaque appareil
 *    (sauf ce qui a été supprimé exprès : texte écrit avant la suppression définitive de sa note).
 * Chaque modification AJOUTE un jeton au texte : une modification locale n'efface donc jamais rien,
 * seule la synchro pourrait faire disparaître un jeton.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { syncOnce, type SyncReport } from '../src/sync/engine'
import { WebDavStorage } from '../src/sync/webdav'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { FakeDav } from './fake-webdav'
import type { Note } from '../src/model'

/** graine fixe ; TRAME_SEED=n pour en explorer d’autres à la main */
const SEED = Number(process.env.TRAME_SEED ?? 20261216)
const OPS = 300

function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const plain = (n: Note | undefined) => (n?.doc.content?.[0]?.content?.[0]?.text as string | undefined) ?? ''

const clock = { offset: 0 }
const realNow = Date.now
beforeEach(() => { localStorage.clear(); vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clock.offset) })
afterEach(() => { vi.restoreAllMocks() })

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor(readonly name: string, readonly skew: number, readonly st: WebDavStorage) { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    clock.offset = this.skew
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  /** `reload` faux : l'écran (la mémoire) n'est pas rafraîchi après la synchro */
  async sync(reload = true): Promise<SyncReport | null> {
    await this.use(); await this.store.flush()
    let r: SyncReport | null = null
    try {
      r = await syncOnce(this.vault, this.st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => true })
    } catch (e) { if (!/réseau coupé|injoignable/i.test(String((e as Error).message))) throw e }
    if (reload) await this.store.load()
    return r
  }
}

describe('synchro aléatoire à 3 appareils', () => {
  it(`${OPS} opérations tirées au hasard (graine ${SEED}) : convergence, aucun texte perdu`, { timeout: 20_000 }, async () => {
    const rand = rng(SEED)
    const pick = <T>(a: T[]): T => a[Math.floor(rand() * a.length)]
    const dav = new FakeDav(); dav.dirs.add('/home/')
    // coupure du NAS en plein passage : la n-ième requête suivante échoue
    const cut = { left: 0 }
    const fetchCut: typeof fetch = async (...a) => { if (cut.left > 0 && --cut.left === 0) throw new TypeError('réseau coupé'); return dav.fetch(...a) }
    const mk = () => new WebDavStorage({ url: 'https://nas.local:5006/home/Trame', user: 'eridwyn', pass: 'nas-pw', via: 'direct' }, fetchCut)
    await mk().check()
    // A à l'heure, B en avance de 7 minutes, C en retard de 4 minutes
    const devs = [new Device('A', 0, mk()), new Device('B', 7 * 60_000, mk()), new Device('C', -4 * 60_000, mk())]
    const [A] = devs
    await A.use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    await A.sync()
    for (const D of devs.slice(1)) {
      await D.use(); await D.vault.init()
      expect(await D.vault.join(JSON.parse(fromUtf8((await D.st.read('coffre.json'))!)), 'pw')).toBe(true)
      await D.store.load(); await D.sync()
    }

    /** jetons écrits, par note, avec leur numéro d'opération ; dernière suppression définitive de chaque note */
    const written = new Map<string, { tok: string; at: number }[]>()
    const purged = new Map<string, number>()
    let tok = 0
    const edit = async (D: Device, id: string, op: number) => {
      const n = D.store.get(id)
      if (!n) return
      const t = `t${++tok}`
      D.store.update(id, { doc: para(`${plain(n)} ${t}`) })
      await D.store.flush()
      written.get(id)!.push({ tok: t, at: op })
    }

    for (let op = 0; op < OPS; op++) {
      const D = pick(devs)
      await D.use()
      const x = rand()
      const notes = D.store.active
      if (x < 0.1 || !notes.length) {
        const t = `t${++tok}`
        const n = D.store.create('Général', 'N' + tok, para(t)); await D.store.flush()
        written.set(n.id, [{ tok: t, at: op }])
      } else if (x < 0.5) await edit(D, pick(notes).id, op)
      else if (x < 0.54) { const id = pick(notes).id; await D.store.purge(id); purged.set(id, op) }
      else if (x < 0.62) {
        // synchro coupée au milieu, puis on continue à travailler
        cut.left = 2 + Math.floor(rand() * 40)
        await D.sync()
        cut.left = 0
      } else if (x < 0.67) {
        // la synchro reçoit des notes mais l'écran n'est pas encore rafraîchi ; on tape dans l'ancien texte
        await D.sync(false)
        const m = D.store.active
        if (m.length) await edit(D, pick(m).id, op)
        await D.use(); await D.store.load()
      } else await D.sync()
    }

    // ---------- convergence (sans coupure, horloges toujours décalées)
    let quiet = false
    for (let i = 0; i < 8 && !quiet; i++) {
      quiet = true
      for (const D of devs) {
        const r = (await D.sync())!
        if (r.up + r.down + r.deleted + r.conflicts.length + r.postponed) quiet = false
      }
    }
    expect(quiet).toBe(true)

    const snapshot = async (D: Device) => {
      await D.use(); await D.store.load()
      return JSON.stringify([...D.store.notes.values()].sort((a, b) => a.id.localeCompare(b.id)).map((n) => [n.id, n.title, n.doc, n.trashed ?? null]))
    }
    const ref = await snapshot(A)
    for (const D of devs.slice(1)) expect(await snapshot(D)).toBe(ref)

    // ---------- aucun texte perdu
    let checked = 0
    for (const D of devs) {
      await D.use()
      for (const [id, toks] of written) {
        const since = purged.get(id) ?? -1
        const must = toks.filter((t) => t.at > since)
        if (!must.length) continue
        const hay = [plain(D.store.get(id)), ...(await D.store.versions(id)).map((v) => JSON.stringify(v.doc))].join('\n')
        for (const t of must) {
          checked++
          expect(hay.split(/[^\w]+/), `${D.name} : ${t.tok} (note ${id})`).toContain(t.tok)
        }
      }
    }
    expect(checked).toBeGreaterThan(100)
  })
})
