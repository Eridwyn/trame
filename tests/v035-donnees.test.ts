/**
 * Trame 0.3.5, lot « Données » (audit 0.3.4) : tests anti-perte.
 *  A (I1) : notes synchronisées avant la 0.3.2 (base sans empreinte des parties) : l'empreinte est complétée
 *           au premier passage, sans toucher aux notes ; la fusion partie par partie marche alors pour elles.
 *  B (I2) : « Alléger l'historique » ne retire jamais une version pas encore envoyée au stockage synchronisé.
 *  C (I3) : un en-tête venu d'ailleurs qui annule une clé de secours (ou un mot de passe) créé ici est signalé.
 *  D (M1) : le rejeu du journal de secours garde une copie de la version qu'il recouvre.
 *  G (perfs I2) : une note inchangée n'est ni redéchiffrée ni ré-empreintée par la synchro.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault, masterOf } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce, fetchVersion, forgetMemory, sentTest, syncStats, STATE_KEY } from '../src/sync/engine'
import { planLighten, applyLighten } from '../src/store/lighten'
import { usedAssets } from '../src/store/cleanup'
import { conflictMessage } from '../src/ui/sync'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import type { Note, Version } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const text = (n: { doc: unknown } | undefined) => JSON.stringify(n?.doc ?? '')
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
const LOCAL = 'sync:state:local'

beforeEach(() => { localStorage.clear(); forgetMemory() })
afterEach(() => { vi.restoreAllMocks() })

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
}
async function pair(st: Storage) {
  const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  await A.sync(st)
  const B = await new Device().use(); await B.vault.init()
  expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load()
  return { A, B }
}
type Base = { l: string; r: string; c?: string }
type State = { files: Record<string, Base> }
/** Base « comme avant la 0.3.2 » : aucune empreinte des parties. */
async function stripParts(D: Device, key = STATE_KEY) {
  await D.use()
  const s = (await db.get<State>('meta', key))!
  for (const b of Object.values(s.files)) delete b.c
  await db.put('meta', s, key)
  forgetMemory() // comme au lancement de la nouvelle version
}
const partsCount = async (D: Device, key = STATE_KEY) => {
  await D.use()
  const s = (await db.get<State>('meta', key))!
  return Object.entries(s.files).filter(([n, b]) => n.startsWith('n/') && b.c).length
}
/** Une note connue des deux appareils, synchronisée avant la 0.3.2 (base sans empreinte). */
async function oldShared(st: Storage) {
  const { A, B } = await pair(st)
  await A.use()
  const n = A.store.create('Général', 'Cours', para('v1'))
  await A.store.flush(); await A.sync(st); await B.sync(st)
  await stripParts(A); await stripParts(B)
  return { A, B, id: n.id }
}

// ------------------------------------------------------------------------------------------------ A
describe('A. notes synchronisées avant la 0.3.2 (base sans empreinte des parties)', () => {
  it('l’empreinte est complétée au premier passage, sans réécrire la note (ni texte, ni heure)', async () => {
    const st = new MemoryStorage()
    const { A, id } = await oldShared(st)
    await A.use()
    const raw = await db.rawGet('notes', id)
    const before = A.store.get(id)!
    expect(await partsCount(A)).toBe(0)
    const r = await A.sync(st)
    expect(r.up + r.down).toBe(0)
    expect(await partsCount(A)).toBe(1)
    await A.use()
    expect(await db.rawGet('notes', id)).toEqual(raw) // même enveloppe : rien n'a été réécrit
    const after = A.store.get(id)!
    expect(after.updated).toBe(before.updated)
    expect(text(after)).toBe(text(before))
  })

  it('dossier renommé sur A, texte tapé sur B : B garde son texte ET le nouveau dossier, sans conflit', async () => {
    const st = new MemoryStorage()
    const { A, B, id } = await oldShared(st)
    // lancement de la 0.3.5 sur les deux appareils : premier passage (rien d'autre n'a bougé)
    await A.sync(st); await B.sync(st)
    await B.use(); B.store.update(id, { doc: para('texte important tapé sur B') }); await B.store.flush()
    await tick()
    await A.use(); A.store.update(id, { folder: 'Réseau' }); await A.store.flush(); await A.sync(st)
    const rB = await B.sync(st)
    const onB = B.store.get(id)!
    expect(onB.folder).toBe('Réseau')
    expect(text(onB)).toContain('texte important')
    expect(rB.conflicts).toEqual([])
    expect((await B.store.versions(id)).some((v) => v.why.startsWith('Conflit'))).toBe(false)
    const rA = await A.sync(st)
    expect(rA.conflicts).toEqual([])
    expect(A.store.get(id)!.folder).toBe('Réseau')
    expect(text(A.store.get(id))).toContain('texte important')
  })

  it('« Ranger mes notes » sur A, texte tapé sur B : rangement gardé, pas de faux conflit', async () => {
    const st = new MemoryStorage()
    const { A, B, id } = await oldShared(st)
    await A.sync(st); await B.sync(st)
    await B.use(); B.store.update(id, { doc: para('tapé sur B') }); await B.store.flush()
    await tick()
    await A.use(); await A.store.move([{ id, folder: 'Rangé' }]); await A.store.flush(); await A.sync(st)
    const rB = await B.sync(st)
    expect(rB.conflicts).toEqual([])
    expect(B.store.get(id)!.folder).toBe('Rangé')
    expect(text(B.store.get(id))).toContain('tapé sur B')
    await A.sync(st)
    expect(A.store.get(id)!.folder).toBe('Rangé')
    expect(text(A.store.get(id))).toContain('tapé sur B')
  })

  it('texte modifié des deux côtés : la version perdante est dans l’historique, et le message le dit', async () => {
    const st = new MemoryStorage()
    const { A, B, id } = await oldShared(st)
    await A.sync(st); await B.sync(st)
    await B.use(); B.store.update(id, { doc: para('version B') }); await B.store.flush()
    await tick()
    await A.use(); A.store.update(id, { doc: para('version A') }); await A.store.flush(); await A.sync(st)
    const rB = await B.sync(st)
    expect(rB.conflicts).toEqual(['Cours'])
    const kept = [text(B.store.get(id)), ...(await B.store.versions(id)).map((v) => text(v))].join(' ')
    expect(kept).toContain('version A')
    expect(kept).toContain('version B')
    expect(conflictMessage(rB.conflicts)).toBe('Une version de « Cours » a été gardée dans l’historique (conflit de synchro avec un autre appareil) : 🕘 Versions pour la retrouver.')
  })
})

// ------------------------------------------------------------------------------------------------ B
/** 5 notes ; 5 versions envoyées (t 1000 à 1004), puis 3 jamais envoyées (990, 1005, 1006). */
async function unsentHistory(A: Device, B: Device, st: Storage) {
  await A.use()
  const ids: string[] = []
  for (let i = 0; i < 5; i++) ids.push(A.store.create('Général', 'N' + i, para('t' + i)).id)
  await A.store.flush()
  for (const id of ids) for (let k = 0; k < 5; k++) await db.put('versions', { noteId: id, t: 1000 + k, title: 'v', doc: para('envoyée ' + k), why: 'Avant modification' } satisfies Version)
  await A.sync(st); await B.sync(st)
  // ensuite A travaille sans synchro réussie (hors ligne, NAS injoignable, jeton expiré)
  await A.use()
  for (const id of ids) for (const t of [990, 1005, 1006]) await db.put('versions', { noteId: id, t, title: 'v', doc: para('pas envoyée ' + t), why: 'Avant modification' } satisfies Version)
  return ids
}

describe('B. alléger l’historique : jamais une version pas encore envoyée', () => {
  it('les versions pas encore envoyées restent, et se retrouvent partout après la synchro', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    const ids = await unsentHistory(A, B, st)
    await A.use()
    const p = await planLighten(5, [], await sentTest(A.vault, [STATE_KEY]))
    // sans le test, 3 par note seraient retirées (990, 1000, 1001) ; 990 n'est pas envoyée : gardée
    expect(p.waiting).toBe(5)
    expect(p.versions).toBe(10)
    expect(p.drop.every(([, t]) => t === 1000 || t === 1001)).toBe(true)
    const all = await planLighten(5)
    expect(p.versionBytes).toBeLessThan(all.versionBytes) // la place annoncée ne les compte pas
    await applyLighten(p)
    await A.sync(st)
    await B.sync(st)
    await B.use()
    for (const id of ids) {
      const ts = (await B.store.versions(id)).map((v) => v.t)
      for (const t of [990, 1000, 1001, 1002, 1003, 1004, 1005, 1006]) expect(ts).toContain(t)
    }
    await A.use()
    for (const id of ids) {
      expect((await fetchVersion(A.vault, st, id, 990))).not.toBeNull()
      expect((await fetchVersion(A.vault, st, id, 1000))).not.toBeNull() // retirée d'ici : relue là-bas
    }
  })

  it('une fois synchronisées, elles peuvent être allégées à leur tour', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await unsentHistory(A, B, st)
    await A.sync(st)
    await A.use()
    const p = await planLighten(5, [], await sentTest(A.vault, [STATE_KEY]))
    expect(p.waiting).toBe(0)
    expect(p.versions).toBe(15)
  })

  it('Trame.exe : une version envoyée à un seul des deux endroits compte comme envoyée', async () => {
    const st = new MemoryStorage(), local = new MemoryStorage()
    const { A, B } = await pair(st)
    await unsentHistory(A, B, st)
    await A.sync(local, LOCAL)
    await A.use()
    const p = await planLighten(5, [], await sentTest(A.vault, [LOCAL, STATE_KEY]))
    expect(p.waiting).toBe(0)
    expect(p.versions).toBe(15)
  })

  it('sans stockage branché : comportement inchangé', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'N', para('x')); await A.store.flush()
    for (let k = 0; k < 8; k++) await db.put('versions', { noteId: n.id, t: 1000 + k, title: 'v', doc: para('k' + k), why: 'Avant modification' } satisfies Version)
    const p = await planLighten(5)
    expect(p.waiting).toBe(0)
    expect(p.versions).toBe(3)
  })
})

// ------------------------------------------------------------------------------------------------ C
describe('C. en-tête du coffre remplacé par la synchro', () => {
  it('nouvelle clé de secours sur A, nouveau mot de passe sur B : A est prévenu que sa clé ne marche plus', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await B.sync(st)
    await A.use()
    expect(await A.vault.confirmPassword('pw')).toBe(true)
    const code = await A.vault.newRecovery()
    await tick()
    await B.use(); expect(await B.vault.changePassword('pw', 'pw2')).toBe(true)
    const rB = await B.sync(st)
    expect(rB.headerLost).toEqual([])
    const rA = await A.sync(st)
    expect(rA.headerAdopted).toBe(true)
    expect(rA.headerLost).toEqual(['recovery'])
    // c'est bien le cas : la clé montrée sur A n'ouvre plus le coffre (d'où le message), le mot de passe de B oui
    expect(await masterOf(A.vault.header!, code)).toBeNull()
    expect(await masterOf(A.vault.header!, 'pw2')).not.toBeNull()
    // le coffre de A reste ouvert et ses notes intactes
    expect(A.vault.unlocked).toBe(true)
  })

  it('mot de passe changé sur A, clé de secours sur B : A est prévenu pour le mot de passe', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await B.sync(st)
    await A.use(); expect(await A.vault.changePassword('pw', 'pwA')).toBe(true)
    await tick()
    await B.use(); expect(await B.vault.confirmPassword('pw')).toBe(true); await B.vault.newRecovery()
    await B.sync(st)
    const rA = await A.sync(st)
    expect(rA.headerLost).toEqual(['password'])
  })

  it('un seul changement, fait ailleurs : aucun avertissement', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await B.sync(st)
    await B.use(); expect(await B.vault.confirmPassword('pw')).toBe(true); await B.vault.newRecovery()
    await B.sync(st)
    const rA = await A.sync(st)
    expect(rA.headerAdopted).toBe(true)
    expect(rA.headerLost).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ D
describe('D. rejeu du journal de secours', () => {
  /**
   * audit 0.3.8 bis (M3) : la page « morte » de ces essais garde un enregistrement différé (s.update, 250 ms).
   * Laissé tel quel, il se déclenchait pendant l'essai suivant (G) et écrivait ses notes dans la base de
   * l'appareil en cours : 23 notes au lieu de 21, selon la charge. Il est annulé à la fin de chaque essai.
   */
  const dead: NoteStore[] = []
  const deadStore = () => { const s = new NoteStore(); dead.push(s); return s }
  beforeEach(async () => {
    await db.closeDB()
    ;(globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory()
    db.setKey(null)
  })
  afterEach(() => {
    for (const s of dead.splice(0)) {
      const t = (s as unknown as { timer: ReturnType<typeof setTimeout> | null }).timer
      if (t) clearTimeout(t)
      s.readOnly = true // et plus aucune écriture, même déjà en route
    }
  })

  it('une version arrivée juste avant la fermeture est gardée dans l’historique avant d’être recouverte', async () => {
    const s = deadStore(); await s.load()
    const n = s.create('Général', 'T', para('S1')); await s.flush()
    vi.spyOn(db, 'putMany').mockImplementation(() => new Promise<void>(() => {})) // la page meurt avant d'écrire
    s.update(n.id, { doc: para('S2 tapé ici') })
    expect(s.writeJournalNow()).toBe(true)
    // une version d'un autre appareil arrive dans la base (synchro) juste avant la fermeture
    const R: Note = { ...s.get(n.id)!, doc: para('R venue d’ailleurs'), updated: s.get(n.id)!.updated - 1 }
    await db.put('notes', R)
    vi.restoreAllMocks()
    await db.closeDB()
    const s2 = new NoteStore(); await s2.load() // redémarrage
    await s2.flush()
    expect(text(s2.get(n.id))).toContain('S2 tapé ici')
    const vs = await s2.versions(n.id)
    expect(vs.some((v) => text(v).includes('R venue d’ailleurs'))).toBe(true)
    // et rien n'est perdu au rechargement suivant
    await db.closeDB()
    const s3 = new NoteStore(); await s3.load()
    expect(text(s3.get(n.id))).toContain('S2 tapé ici')
    expect((await s3.versions(n.id)).some((v) => text(v).includes('R venue d’ailleurs'))).toBe(true)
  })

  it('même texte dans le journal et dans la base : pas de version inutile', async () => {
    const s = deadStore(); await s.load()
    const n = s.create('Général', 'T', para('pareil')); await s.flush()
    vi.spyOn(db, 'putMany').mockImplementation(() => new Promise<void>(() => {}))
    s.update(n.id, { pinned: true })
    expect(s.writeJournalNow()).toBe(true)
    vi.restoreAllMocks()
    await db.closeDB()
    const s2 = new NoteStore(); await s2.load(); await s2.flush()
    expect((await s2.versions(n.id)).filter((v) => v.why.startsWith('Journal'))).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ G
describe('G. la synchro ne redéchiffre pas les notes inchangées', () => {
  it('deux endroits, une note retapée : déchiffrée au plus une fois ; les autres jamais', async () => {
    const st = new MemoryStorage(), local = new MemoryStorage()
    const { A } = await pair(st)
    await A.use()
    const ids: string[] = []
    for (let i = 0; i < 20; i++) ids.push(A.store.create('Général', 'N' + i, para('texte ' + i)).id)
    await A.store.flush()
    await A.sync(local, LOCAL); await A.sync(st)
    syncStats.noteOpens = 0
    await A.use(); A.store.update(ids[3], { doc: para('retapée') }); await A.store.flush()
    await A.sync(local, LOCAL); await A.sync(st)
    expect(syncStats.noteOpens).toBeLessThanOrEqual(1)
    // relance de l'appli (mémoire oubliée) : bases complètes, rien à déchiffrer
    forgetMemory(); syncStats.noteOpens = 0
    await A.use(); A.store.create('Général', 'nouvelle', para('n')); await A.store.flush()
    await A.sync(local, LOCAL); await A.sync(st)
    expect(syncStats.noteOpens).toBeLessThanOrEqual(2) // la nouvelle note, une fois par endroit au plus
    expect(await partsCount(A)).toBe(21)
    // et le contenu est bien là-bas
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.sync(st)
    expect(text(B.store.get(ids[3]))).toContain('retapée')
    expect(B.store.notes.size).toBe(21)
  })
})
