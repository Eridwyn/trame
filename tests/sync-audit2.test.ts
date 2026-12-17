/**
 * Audit v0.2.17 (données et perfs de la synchro) : chaque scénario est reproduit puis doit rester
 * impossible (C1, C2, I2, I3, I4) ; les raccourcis de performance sont mesurés.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce, forgetState, forgetMemory, samePlace, reportOf, StorageEmptied, MassDeletion, STATE_KEY, type SyncHooks } from '../src/sync/engine'
import { WebDavStorage } from '../src/sync/webdav'
import { DriveStorage, Gate } from '../src/sync/gdrive'
import { SyncManager } from '../src/ui/sync'
import { usedAssets } from '../src/store/cleanup'
import { fromDataUrl } from '../src/store/assets'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { FakeDav } from './fake-webdav'
import { FakeDrive } from './fake-drive'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const text = (n: { doc: unknown } | undefined) => JSON.stringify(n?.doc ?? '')

/** Horloge de l'appareil en cours d'utilisation (décalage en ms). */
const clock = { offset: 0 }
const realNow = Date.now
beforeEach(() => { localStorage.clear(); clock.offset = 0; vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clock.offset) })
afterEach(() => { vi.restoreAllMocks() })

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor(public skew = 0) { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    clock.offset = this.skew
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  hooks(extra: Partial<SyncHooks> = {}): SyncHooks {
    return { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active), allowMassDeletion: () => false, ...extra }
  }
  async sync(st: Storage, extra: Partial<SyncHooks> = {}) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, this.hooks(extra))
    await this.store.load()
    return r
  }
}

async function pair(st: Storage, skewB = 0) {
  const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  await A.sync(st)
  const B = await new Device(skewB).use(); await B.vault.init()
  expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load()
  return { A, B }
}

const URL_NAS = 'https://nas.local:5006/home/Trame'
const dav = (d: FakeDav, url = URL_NAS, user = 'eridwyn') => new WebDavStorage({ url, user, pass: 'nas-pw', via: 'direct' }, d.fetch)
const newDav = () => { const d = new FakeDav(); d.dirs.add('/home/'); return d }

/** 30 notes avec 5 versions chacune (≈ 185 fichiers) : l'historique domine le nombre de fichiers. */
async function withHistory(D: Device) {
  await D.use()
  const ids: string[] = []
  for (let i = 0; i < 30; i++) ids.push(D.store.create('Général', 'N' + i, para('texte ' + i)).id)
  await D.store.flush()
  for (const id of ids) for (let k = 0; k < 5; k++) await db.put('versions', { noteId: id, t: 1000 + k, title: 'v', doc: para('ancien ' + k), why: 'Avant modification' })
  return ids
}

describe('C1 : garde-fou de suppression en masse par famille', () => {
  it('30 notes × 5 versions, dossier des notes vidé dans le stockage : arrêt, rien effacé ici', async () => {
    const st = new MemoryStorage()
    const { A } = await pair(st)
    await withHistory(A)
    await A.sync(st)
    for (const name of [...st.files.keys()]) if (name.startsWith('n/')) st.files.delete(name)
    const err = await A.sync(st).catch((e) => e)
    expect(err).toBeInstanceOf(MassDeletion)
    expect((err as MassDeletion).where).toBe('ici')
    await A.use(); await A.store.load()
    expect(A.store.active.length).toBe(30)
    // accord explicite : les suppressions passent
    const r = await A.sync(st, { allowMassDeletion: (n) => n >= 30 })
    expect(r.deleted).toBeGreaterThanOrEqual(30)
  })

  it('le sous-dossier n/ ABSENT du NAS (404) : stockage incomplet, arrêt de sécurité, pas une liste vide', async () => {
    const d = newDav(); const st = dav(d); await st.check()
    const { A } = await pair(st)
    await withHistory(A)
    await A.sync(st)
    for (const k of [...d.files.keys()]) if (k.startsWith('/home/Trame/n/')) d.files.delete(k)
    d.dirs.delete('/home/Trame/n/')
    const err = await A.sync(st).catch((e) => e)
    expect(err).toBeInstanceOf(StorageEmptied)
    expect((err as StorageEmptied).dir).toBe('n')
    await A.use(); await A.store.load()
    expect(A.store.active.length).toBe(30)
    // « Recopier mon coffre ici » : on repart de zéro, tout est renvoyé
    await A.use(); await forgetState(STATE_KEY)
    await st.check()
    const r = await A.sync(st)
    expect(r.up).toBeGreaterThanOrEqual(30)
  })

  it('un sous-dossier jamais créé (aucun fichier joint) ne bloque rien', async () => {
    const d = newDav(); const st = dav(d); await st.check()
    d.dirs.delete('/home/Trame/a/')
    const { A, B } = await pair(st)
    await A.use(); const n = A.store.create('Général', 'T', para('x')); await A.store.flush()
    await A.sync(st); await A.sync(st)
    await B.sync(st)
    expect(B.store.get(n.id)).toBeDefined()
  })

  it('quelques suppressions de notes passent sans rien demander, même avec peu de notes', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await withHistory(A); await A.sync(st); await B.sync(st)
    await B.use(); for (const n of B.store.active.slice(0, 5)) await B.store.purge(n.id)
    await B.sync(st)
    const r = await A.sync(st)
    expect(r.deleted).toBeGreaterThanOrEqual(5)
    expect(A.store.active.length).toBe(25)
  })
})

describe('C2 : horloge en avance sur un appareil', () => {
  it('pas de ping-pong : les deux appareils convergent, le texte perdant est dans l’historique, l’historique cesse de grossir', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st, 10 * 60_000) // B a 10 minutes d'avance
    await A.use(); const n = A.store.create('Général', 'T', para('départ')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await B.use(); B.store.update(n.id, { doc: para('écrit sur B') }); await B.store.flush(); await B.sync(st)
    // A reçoit la note, mais sa mémoire n'est pas rafraîchie ; on tape dans l'ancien texte
    await A.use(); await A.store.flush()
    await syncOnce(A.vault, st, A.hooks())
    A.store.update(n.id, { doc: para('tapé sur A') }); await A.store.flush()
    await A.sync(st)
    for (let i = 0; i < 3; i++) { await B.sync(st); await A.sync(st) }
    await B.use(); const vb = (await B.store.versions(n.id)).length
    let conflicts = 0
    for (let i = 0; i < 3; i++) { conflicts += (await B.sync(st)).conflicts.length; conflicts += (await A.sync(st)).conflicts.length }
    expect(conflicts).toBe(0)
    await B.use(); expect((await B.store.versions(n.id)).length).toBe(vb)
    await A.use(); const a = text(A.store.get(n.id))
    await B.use(); const b = text(B.store.get(n.id))
    expect(a).toBe(b)
    for (const D of [A, B]) {
      await D.use()
      const all = [text(D.store.get(n.id)), ...(await D.store.versions(n.id)).map((v) => JSON.stringify(v.doc))].join('\n')
      expect(all).toContain('tapé sur A')
      expect(all).toContain('écrit sur B')
    }
    const again = await A.sync(st)
    expect(again.up + again.down + again.conflicts.length).toBe(0)
  })

  it('conflit dont la version d’ici gagne : renvoyée sous une NOUVELLE enveloppe, plus récente que les deux', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await A.use(); const n = A.store.create('Général', 'T', para('départ')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await B.use(); B.store.update(n.id, { doc: para('B') }); await B.store.flush(); await B.sync(st)
    clock.offset = 60_000
    await A.use(); A.store.update(n.id, { doc: para('A plus récente') }); await A.store.flush()
    clock.offset = 0
    const before = (await A.use(), await db.rawGet('notes', n.id)) as Record<string, Uint8Array>
    const r = await A.sync(st)
    expect(r.conflicts).toEqual(['T'])
    await A.use()
    const after = (await db.rawGet('notes', n.id)) as Record<string, Uint8Array>
    expect([...after[db.ENC]]).not.toEqual([...before[db.ENC]])
    const bUpdated = (await B.use(), B.store.get(n.id)!.updated)
    await A.use(); expect(A.store.get(n.id)!.updated).toBeGreaterThan(bUpdated)
    await B.sync(st)
    expect(text(B.store.get(n.id))).toContain('A plus récente')
  })
})

describe('I2 : modifiée ici pendant une synchro, supprimée ailleurs', () => {
  it('la modification n’est pas effacée : remise au tour suivant, puis renvoyée', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await A.use(); const n = A.store.create('Général', 'X', para('départ')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await B.use(); await B.store.purge(n.id); await B.sync(st)
    // la synchro de A démarre ; pendant les réglages (avant les notes), on modifie X et l'enregistrement se termine
    await A.use()
    const r = await syncOnce(A.vault, st, A.hooks({
      storeDone: async (s) => { if (s === 'meta') { A.store.update(n.id, { doc: para('modifiée pendant la synchro') }); await A.store.flush() } },
    }))
    expect(r.postponed).toBeGreaterThan(0)
    await A.use(); expect(text(await db.get('notes', n.id))).toContain('modifiée pendant la synchro')
    await A.sync(st); await B.sync(st)
    expect(text(B.store.get(n.id))).toContain('modifiée pendant la synchro')
  })
})

describe('I3 : synchro interrompue', () => {
  it('les notes déjà reçues sont signalées par l’erreur (pour les montrer quand même)', async () => {
    const st = new MemoryStorage()
    const { A, B } = await pair(st)
    await A.use(); for (let i = 0; i < 30; i++) A.store.create('Général', 'N' + i, para('t' + i)); await A.store.flush()
    await A.sync(st)
    const read = st.read.bind(st); let k = 0
    st.read = async (x) => { if (x.startsWith('n/') && ++k === 12) throw new Error('réseau coupé'); return read(x) }
    await B.use()
    const err = await syncOnce(B.vault, st, B.hooks()).catch((e) => e)
    expect(err.message).toBe('réseau coupé')
    const part = reportOf(err)!
    expect(part.changedNotes.length).toBeGreaterThan(0)
    for (const id of part.changedNotes) expect(await db.get('notes', id)).toBeDefined()
  })
})

describe('I4 : reconnexion au même endroit', () => {
  it('identifiant de l’endroit : même NAS et même identifiant, oui ; autre adresse ou autre compte, non', async () => {
    const d = newDav(); const st = dav(d); await st.check()
    const { A } = await pair(st)
    await A.use()
    expect(await samePlace(dav(d, 'https://NAS.local:5006/home/Trame/'))).toBe(true)
    expect(await samePlace(dav(d, 'https://nas.local:5006/home/Autre'))).toBe(false)
    expect(await samePlace(dav(d, URL_NAS, 'autre'))).toBe(false)
    expect(await samePlace(new MemoryStorage())).toBe(false)
  })

  it('« NAS… » refait vers le même NAS : la base est gardée, une note supprimée ailleurs ne revient pas, rien n’est relu', async () => {
    const d = newDav(); const st = dav(d); await st.check()
    const { A, B } = await pair(st)
    await A.use(); const gone = A.store.create('Général', 'À supprimer', para('x')); const kept = A.store.create('Général', 'Gardée', para('y')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await B.use(); await B.store.purge(gone.id); await B.sync(st)
    await A.use()
    const mgr = new SyncManager({
      store: A.store, vault: A.vault, commitEditor: () => {}, isEditing: () => false,
      refreshAfterSync: async () => { await A.store.load() }, banner: () => document.createElement('div'),
    })
    d.requests = []
    await (mgr as unknown as { use(s: Storage, w: string): Promise<void> }).use(dav(d), 'NAS')
    expect(mgr.status.kind).toBe('ok')
    expect(d.requests.filter((x) => x.startsWith('GET')).length).toBeLessThanOrEqual(2)
    await A.store.load()
    expect(A.store.get(gone.id)).toBeUndefined()
    expect(A.store.get(kept.id)).toBeDefined()
    await B.sync(st)
    expect(B.store.get(gone.id)).toBeUndefined()
  })
})

describe('perfs de la synchro', () => {
  it('base oubliée : fichiers joints et versions jamais téléchargés ; sur Drive, notes identiques (md5) non plus', async () => {
    const fd = new FakeDrive()
    const auth = { async token() { return fd.token }, invalidate() {} }
    const st = new DriveStorage(auth, fd.fetch, async () => {})
    const { A } = await pair(st)
    await withHistory(A)
    const ref = (await fromDataUrl('data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'Z')))!
    A.store.create('Général', 'Img', { type: 'doc', content: [{ type: 'image', attrs: { src: ref } }] } as never); await A.store.flush()
    await A.sync(st)
    await A.use(); await forgetState(STATE_KEY)
    fd.calls = []
    const r = await A.sync(new DriveStorage(auth, fd.fetch, async () => {}))
    expect(r.up + r.down + r.conflicts.length).toBe(0)
    // seul coffre.json est relu (base oubliée) : ni note, ni version, ni fichier joint
    const gets = fd.calls.filter((c) => /^GET \/drive\/v3\/files\/[^/]+$/.test(c)).length
    expect(gets).toBe(1)
  })

  it('base oubliée sur le NAS : fichiers joints et versions jamais téléchargés', async () => {
    const d = newDav(); const st = dav(d); await st.check()
    const { A } = await pair(st)
    await withHistory(A); await A.sync(st)
    await A.use(); await forgetState(STATE_KEY)
    d.requests = []
    const r = await A.sync(dav(d))
    expect(r.up + r.down + r.conflicts.length).toBe(0)
    expect(d.requests.filter((x) => x.startsWith('GET /home/Trame/v/') || x.startsWith('GET /home/Trame/a/')).length).toBe(0)
  })

  it('Drive : lectures jusqu’à 12 à la fois, moitié moins dès que Google freine, puis ça remonte', async () => {
    const g = new Gate(8, 12)
    let inFlight = 0, peak = 0
    const job = () => g.run(async () => { inFlight++; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 1)); inFlight-- })
    await Promise.all(Array.from({ length: 200 }, job))
    expect(peak).toBeGreaterThan(6)
    expect(peak).toBeLessThanOrEqual(12)
    expect(g.cur).toBe(12)
    g.slowDown()
    expect(g.cur).toBe(6)
    peak = 0
    await Promise.all(Array.from({ length: 6 }, job))
    expect(peak).toBeLessThanOrEqual(6)
    // le vrai stockage : un 429 sur une lecture ralentit les suivantes
    const fd = new FakeDrive()
    const st = new DriveStorage({ async token() { return fd.token }, invalidate() {} }, fd.fetch, async () => {})
    await st.write('m/x', new Uint8Array([1]))
    fd.failNext = [429]
    await st.read('m/x')
    expect(st.reads.cur).toBe(4)
  })

  it('au lancement, les images ne sont pas relues (empreinte reprise de la base de synchro)', async () => {
    const st = new MemoryStorage()
    const { A } = await pair(st)
    await A.use()
    for (const c of 'KLMN') {
      const ref = (await fromDataUrl('data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, c)))!
      A.store.create('Général', 'Img' + c, { type: 'doc', content: [{ type: 'image', attrs: { src: ref } }] } as never)
    }
    await A.store.flush(); await A.sync(st)
    forgetMemory() // comme au redémarrage de l'appli
    await A.use(); A.store.create('Général', 'Autre', para('x')); await A.store.flush()
    const spy = vi.spyOn(db, 'rawGet')
    const r = await A.sync(st)
    expect(spy.mock.calls.filter((c) => c[0] === 'assets').length).toBe(0)
    expect(r.up).toBeGreaterThan(0)
  })

  it('au lancement, si rien n’a bougé : passage éclair (NAS : 5 petites requêtes ; Drive : 2)', async () => {
    const d = newDav(); const st = dav(d); await st.check()
    const { A } = await pair(st)
    await A.use(); A.store.create('Général', 'N', para('un')); await A.store.flush()
    await A.sync(st); await A.sync(st)
    forgetMemory()
    d.requests = []
    const r = await A.sync(dav(d)) // nouvel objet : comme après un redémarrage
    expect(r.quick).toBe(true)
    expect(d.requests.length).toBe(5)

    const fd = new FakeDrive()
    const auth = { async token() { return fd.token }, invalidate() {} }
    const { A: A2 } = await pair(new DriveStorage(auth, fd.fetch, async () => {}))
    const s2 = new DriveStorage(auth, fd.fetch, async () => {})
    await A2.use(); A2.store.create('Général', 'N', para('un')); await A2.store.flush()
    await A2.sync(s2); await A2.sync(s2)
    fd.calls = []
    const r2 = await A2.sync(new DriveStorage(auth, fd.fetch, async () => {}))
    expect(r2.quick).toBe(true)
    expect(fd.calls).toEqual(['GET /drive/v3/files', 'GET /drive/v3/changes'])
    // un changement fait ailleurs pendant l'arrêt : passage complet
    await A2.use(); const s3 = new DriveStorage(auth, fd.fetch, async () => {})
    const B2 = await new Device().use(); await B2.vault.init()
    expect(await B2.vault.join(JSON.parse(fromUtf8((await s3.read('coffre.json'))!)), 'pw')).toBe(true)
    await B2.store.load(); B2.store.create('Général', 'De B', para('b')); await B2.store.flush(); await B2.sync(s3)
    forgetMemory()
    const r3 = await A2.sync(new DriveStorage(auth, fd.fetch, async () => {}))
    expect(r3.quick).toBe(false)
    expect(A2.store.active.some((n) => n.title === 'De B')).toBe(true)
  })

  it('NAS, premier envoi : les empreintes sont relevées par dossier, pas une requête par fichier', async () => {
    const d = newDav(); const st = dav(d); await st.check()
    const { A, B } = await pair(st)
    await withHistory(A)
    d.requests = []
    await A.sync(st)
    const puts = d.requests.filter((x) => x.startsWith('PUT')).length
    const props = d.requests.filter((x) => x.startsWith('PROPFIND')).length
    expect(puts).toBeGreaterThan(150)
    expect(props).toBeLessThan(30)
    // les empreintes relevées sont les bonnes : rien n'est relu au passage suivant
    d.requests = []
    const again = await A.sync(st)
    expect(again.up + again.down).toBe(0)
    expect(d.requests.filter((x) => x.startsWith('GET')).length).toBe(0)
    await B.sync(st)
    expect(B.store.active.length).toBe(30)
  })
})
