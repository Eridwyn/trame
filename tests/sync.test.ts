import { describe, it, expect, beforeEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage } from '../src/sync/storage'
import { syncOnce, VaultMismatch } from '../src/sync/engine'
import { fromDataUrl, load } from '../src/store/assets'
import { usedAssets, cleanOrphans, findOrphans } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import type { Asset } from '../src/store/assets'
import { loadTemplates, saveTemplate, forgetTemplates, visible, newTemplate } from '../src/modules/commandes'
import { loadModules, saveModules, current } from '../src/modules/modules'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const FAST = { m: 256, t: 1, p: 1 }
const text = (n: { doc: unknown } | undefined) => JSON.stringify(n?.doc ?? '')

/** Un « appareil » = sa propre base IndexedDB, son coffre, ses notes. */
class Device {
  idb = new IDBFactory()
  vault = new Vault()
  store = new NoteStore()
  constructor() { this.vault.kdfParams = FAST }
  async use() {
    await db.closeDB()
    ;(globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: MemoryStorage) {
    await this.use()
    await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets(this.store.active) })
    await this.store.load()
    return r
  }
}

async function twoDevices() {
  const st = new MemoryStorage()
  const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  const B = await new Device().use(); await B.vault.init()
  // B rejoint le coffre de A (premier lancement sur un 2e PC)
  await A.sync(st)
  await B.use()
  const h = JSON.parse(fromUtf8((await st.read('coffre.json'))!))
  expect(await B.vault.join(h, 'faux')).toBe(false)
  expect(await B.vault.join(h, 'pw')).toBe(true)
  await B.store.load()
  return { st, A, B }
}

beforeEach(() => { localStorage.clear() })

describe('synchro entre deux appareils', () => {
  it('une note créée sur A arrive sur B, une modif sur B revient sur A, rien en clair dans le stockage', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'Plan IP', para('10.0.0.0/8 secret')); await A.store.flush()
    await A.sync(st)
    for (const f of st.files.values()) expect(fromUtf8(f.data)).not.toContain('10.0.0.0')
    expect((await B.sync(st)).down).toBeGreaterThan(0)
    expect(text(B.store.get(n.id))).toContain('10.0.0.0/8')
    B.store.update(n.id, { doc: para('modifié sur B') }); await B.store.flush()
    await B.sync(st)
    await A.sync(st)
    expect(text(A.store.get(n.id))).toContain('modifié sur B')
    // rien à faire au tour suivant
    const again = await A.sync(st)
    expect(again.up + again.down + again.deleted).toBe(0)
  })

  it('conflit : la plus récente gagne partout, l’autre est dans l’historique des deux côtés', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'T', para('départ')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await A.use(); A.store.update(n.id, { doc: para('version A') }); await A.store.flush()
    await new Promise((r) => setTimeout(r, 5))
    await B.use(); B.store.update(n.id, { doc: para('version B plus récente') }); await B.store.flush()
    await B.sync(st)
    const r = await A.sync(st)
    expect(r.conflicts).toEqual(['T'])
    expect(text(A.store.get(n.id))).toContain('version B plus récente')
    await B.sync(st)
    for (const d of [A, B]) {
      await d.use()
      expect(text(d.store.get(n.id))).toContain('version B plus récente')
      const vs = await d.store.versions(n.id)
      expect(vs.some((v) => JSON.stringify(v.doc).includes('version A'))).toBe(true)
    }
  })

  it('suppression : propagée ; mais modifiée ailleurs entre-temps, la modification gagne', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const a = A.store.create('Général', 'A', para('a')); const b = A.store.create('Général', 'B', para('b')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await A.use(); await A.store.purge(a.id); await A.store.purge(b.id)
    await B.use(); B.store.update(b.id, { doc: para('b modifiée sur B') }); await B.store.flush()
    await A.sync(st); await B.sync(st); await A.sync(st)
    for (const d of [A, B]) {
      await d.use()
      expect(d.store.get(a.id)).toBeUndefined()
      expect(text(d.store.get(b.id))).toContain('b modifiée sur B')
    }
  })

  it('une note en cours de modification n’est jamais écrasée par la synchro', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'T', para('x')); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await A.use(); A.store.update(n.id, { doc: para('de A') }); await A.store.flush(); await A.sync(st)
    await B.use(); B.store.update(n.id, { doc: para('frappe en cours sur B') }) // pas encore écrit
    const r = await syncOnce(B.vault, st, { isDirty: (id) => B.store.isDirty(id), usedAssets: () => usedAssets() })
    expect(r.postponed).toBeGreaterThan(0)
    expect(text(B.store.get(n.id))).toContain('frappe en cours sur B')
    await B.store.flush()
    await B.sync(st)
    expect(text(B.store.get(n.id))).toContain('frappe en cours sur B') // plus récente
    expect((await B.store.versions(n.id)).some((v) => JSON.stringify(v.doc).includes('de A'))).toBe(true)
  })

  it('fichier modifié ou mis là à la main dans le stockage : refusé, rien d’écrit ici', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'T', para('x')); await A.store.flush(); await A.sync(st)
    const [name, f] = [...st.files].find(([k]) => k.startsWith('n/'))!
    f.data[f.data.length - 2] ^= 1; f.v = 999
    const r = await B.sync(st)
    expect(r.rejected).toContain(name)
    expect(B.store.get(n.id)).toBeUndefined()
  })

  it('le stockage remet une version PLUS ANCIENNE d’une note : elle ne remplace pas la récente, elle va dans l’historique', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'T', para('ancienne')); await A.store.flush(); await A.sync(st)
    const [name, f] = [...st.files].find(([k]) => k.startsWith('n/'))!
    const old = f.data.slice()
    await new Promise((r) => setTimeout(r, 5))
    A.store.update(n.id, { doc: para('récente') }); await A.store.flush(); await A.sync(st)
    await st.write(name, old) // le NAS « restaure » l'ancien fichier
    await A.sync(st)
    expect(text(A.store.get(n.id))).toContain('récente')
    await B.sync(st)
    expect(text(B.store.get(n.id))).toContain('récente')
  })

  it('copie « en conflit » de SynologyDrive : lue, versée dans l’historique, puis effacée', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'T', para('version 1')); await A.store.flush(); await A.sync(st)
    const [name, f] = [...st.files].find(([k]) => k.startsWith('n/'))!
    const old = f.data.slice()
    A.store.update(n.id, { doc: para('version 2') }); await A.store.flush(); await A.sync(st)
    await st.write(`${name}_Conflict_PC-BUREAU_2026-12-14`, old)
    const r = await B.sync(st)
    expect(r.conflicts).toEqual(['T'])
    expect([...st.files.keys()].some((k) => k.includes('Conflict'))).toBe(false)
    expect((await B.store.versions(n.id)).some((v) => JSON.stringify(v.doc).includes('version 1'))).toBe(true)
  })

  it('images : transmises ; supprimées ailleurs mais encore utilisées ici → gardées', async () => {
    const { st, A, B } = await twoDevices()
    await A.use()
    const ref = (await fromDataUrl('data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'B')))!
    const n = A.store.create('Général', 'Img', { type: 'doc', content: [{ type: 'image', attrs: { src: ref } }] } as never); await A.store.flush()
    await A.sync(st); await B.sync(st)
    await B.use(); expect((await load(ref))?.size).toBeGreaterThan(100)
    // sur A on retire l'image et le ménage la supprime ; sur B une note s'en sert toujours
    await A.use(); A.store.update(n.id, { doc: para('sans image') }); await A.store.flush()
    await db.del('versions', (await A.store.versions(n.id)).map((v) => [v.noteId, v.t]))
    expect((await cleanOrphans(0)).removed).toBe(1)
    await A.sync(st)
    await B.use(); B.store.create('Général', 'Garde', { type: 'doc', content: [{ type: 'image', attrs: { src: ref } }] } as never); await B.store.flush()
    await B.sync(st)
    await B.use(); expect(await load(ref)).toBeTruthy()
    await A.sync(st)
    await A.use(); expect(await db.get('assets', ref.slice(6))).toBeTruthy()
  })

  it('mot de passe changé sur A : B reprend le nouvel en-tête (l’ancien mot de passe ne marche plus sur B)', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); expect(await A.vault.changePassword('pw', 'nouveau')).toBe(true); await A.sync(st)
    expect((await B.sync(st)).headerAdopted).toBe(true)
    const B2 = new Device(); B2.idb = B.idb; await B2.use(); await B2.vault.init()
    expect(await B2.vault.unlockPassword('pw')).toBe(false)
    expect(await B2.vault.unlockPassword('nouveau')).toBe(true)
  })

  it('autre coffre dans le stockage : refusé tant qu’on ne l’a pas rejoint ; en le rejoignant, les notes d’ici sont gardées et envoyées', async () => {
    const st = new MemoryStorage()
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pwA'); await A.store.load()
    const a = A.store.create('Général', 'De A', para('a')); await A.store.flush(); await A.sync(st)
    const C = await new Device().use(); await C.vault.init(); await C.vault.create('pwC'); await C.store.load()
    await C.store.setFolders(['Général', 'Perso']); const c = C.store.create('Perso', 'De C', para('c')); await C.store.flush()
    await expect(C.sync(st)).rejects.toBeInstanceOf(VaultMismatch)
    await C.use()
    const h = JSON.parse(fromUtf8((await st.read('coffre.json'))!))
    expect(await C.vault.join(h, 'pwA')).toBe(true)
    await C.store.load()
    expect(text(C.store.get(c.id))).toContain('"c"')
    await C.sync(st); await A.sync(st)
    expect(A.store.get(c.id)?.title).toBe('De C')
    expect(C.store.get(a.id)?.title).toBe('De A')
    expect(A.store.folders).toContain('Perso')
    // C s'ouvre maintenant avec le mot de passe de A
    const C2 = new Device(); C2.idb = C.idb; await C2.use(); await C2.vault.init()
    expect(await C2.vault.unlockPassword('pwC')).toBe(false)
    expect(await C2.vault.unlockPassword('pwA')).toBe(true)
  })
})

describe('synchro rapide quand rien ne change', () => {
  it('rien relu ni envoyé ; une modif ici, là-bas, ou un fichier abîmé à la main relance un passage complet', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); const n = A.store.create('Général', 'Plan', para('v1')); await A.store.flush()
    await A.sync(st); await B.sync(st); await A.sync(st)
    let reads = 0
    const read = st.read.bind(st); st.read = async (x) => { reads++; return read(x) }
    expect((await A.sync(st)).quick).toBe(true)
    expect(reads).toBe(0)
    // modif sur B → A ne passe pas en rapide et la reçoit
    await B.use(); B.store.update(n.id, { doc: para('v2') }); await B.sync(st)
    let r = await A.sync(st)
    expect(r.quick).toBe(false)
    expect(text(A.store.get(n.id))).toContain('v2')
    await A.sync(st)
    expect((await A.sync(st)).quick).toBe(true)
    // fichier modifié à la main dans le stockage : vu (et refusé)
    const name = [...st.files.keys()].find((k) => k.startsWith('n/'))!
    st.files.set(name, { data: new Uint8Array([1, 2, 3]), v: 999 })
    r = await A.sync(st)
    expect(r.quick).toBe(false)
    expect(r.rejected.length).toBe(1)
    // modif ici
    await A.use(); A.store.update(n.id, { doc: para('v3') }); await A.store.flush()
    r = await A.sync(st)
    expect(r.quick).toBe(false)
    expect(r.up).toBeGreaterThan(0)
  })
})

describe('examen de la base mémorisé', () => {
  it('images non relues quand rien n\'y a été écrit, mais renvoyées (relues à ce moment-là) si effacées ailleurs', async () => {
    const { st, A } = await twoDevices()
    await A.use()
    const ref = (await fromDataUrl('data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'C')))!
    A.store.create('Général', 'Img', { type: 'doc', content: [{ type: 'image', attrs: { src: ref } }] } as never); await A.store.flush()
    await A.sync(st); await A.sync(st)
    const aName = [...st.files.keys()].find((k) => k.startsWith('a/'))!
    const before = st.files.get(aName)!.data
    // une note change ici (les images, non) : le magasin des images n'est pas relu
    const spy = vi.spyOn(db, 'rawEntries')
    try {
      await A.use(); A.store.create('Général', 'Autre', para('x')); await A.store.flush()
      st.files.delete(aName) // supprimée ailleurs, encore utilisée ici
      const r = await A.sync(st)
      expect(spy.mock.calls.filter((c) => c[0] === 'assets').length).toBe(0)
      expect(spy.mock.calls.filter((c) => c[0] === 'notes').length).toBeGreaterThan(0)
      expect(r.up).toBeGreaterThanOrEqual(2)
    } finally { spy.mockRestore() }
    expect([...st.files.get(aName)!.data]).toEqual([...before])
  })

  it('images : seules les NOUVELLES sont relues ; une ajoutée puis une supprimée sont bien vues des deux côtés', async () => {
    const { st, A, B } = await twoDevices()
    await A.use()
    const img = (r: string) => ({ type: 'doc', content: [{ type: 'image', attrs: { src: r } }] }) as never
    const r1 = (await fromDataUrl('data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'D')))!
    A.store.create('Général', 'Img1', img(r1)); await A.store.flush()
    await A.sync(st); await B.sync(st)
    const aFiles = () => [...st.files.keys()].filter((k) => k.startsWith('a/')).length
    expect(aFiles()).toBe(1)
    // une image ajoutée : magasin relu par ses clés, seule la nouvelle est lue
    await A.use()
    const r2 = (await fromDataUrl('data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'E')))!
    const n2 = A.store.create('Général', 'Img2', img(r2)); await A.store.flush()
    const entries = vi.spyOn(db, 'rawEntries'), one = vi.spyOn(db, 'rawGet')
    try {
      const r = await A.sync(st)
      expect(entries.mock.calls.filter((c) => c[0] === 'assets').length).toBe(0)
      const readAssets = one.mock.calls.filter((c) => c[0] === 'assets').map((c) => c[1])
      expect(readAssets).toContain(r2.slice(6))
      expect(readAssets.filter((k) => k === r1.slice(6)).length).toBe(0) // l'ancienne n'est pas relue
      expect(r.up).toBeGreaterThanOrEqual(2)
    } finally { entries.mockRestore(); one.mockRestore() }
    expect(aFiles()).toBe(2)
    await B.sync(st)
    await B.use(); expect((await load(r2))?.size).toBeGreaterThan(100)
    // une image supprimée ici (ménage) : effacée du stockage, puis de l'autre appareil
    await A.use(); A.store.update(n2.id, { doc: para('plus d’image') }); await A.store.flush()
    await db.del('versions', (await A.store.versions(n2.id)).map((v) => [v.noteId, v.t]))
    await db.del('assets', [r2.slice(6)])
    const r = await A.sync(st)
    expect(r.deleted).toBeGreaterThanOrEqual(1)
    expect(aFiles()).toBe(1)
    await B.use(); B.store.update(n2.id, { doc: para('plus d’image') }); await B.store.flush()
    await db.del('versions', (await B.store.versions(n2.id)).map((v) => [v.noteId, v.t]))
    await B.sync(st)
    await B.use(); expect(await db.get('assets', r2.slice(6))).toBeUndefined()
    // A reçoit la modification de B, puis plus rien à faire
    await A.sync(st)
    const again = await A.sync(st)
    expect(again.up + again.down + again.deleted).toBe(0)
  })
})

describe('dossiers supprimés', () => {
  it('un dossier supprimé sur A pendant que B en crée un autre ne revient pas ; un renommage non plus', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); await A.store.setFolders(['Général', 'Vieux', 'Réseau'])
    await A.sync(st); await B.sync(st)
    expect(B.store.folders).toContain('Vieux')
    // en même temps : A supprime « Vieux » et renomme « Réseau », B crée « Nouveau »
    await A.use(); await A.store.setFolders(['Général', 'Réseaux'])
    await B.use(); await B.store.setFolders([...B.store.folders, 'Nouveau'])
    await A.sync(st); await B.sync(st); await A.sync(st); await B.sync(st)
    for (const d of [A, B]) expect([...d.store.folders].sort()).toEqual(['Général', 'Nouveau', 'Réseaux'])
  })
  it('liste affichée pas encore rafraîchie après une synchro : le dossier supprimé ailleurs ne revient pas', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); await A.store.setFolders(['Général', 'Vieux'])
    await A.sync(st); await B.sync(st)
    await A.use(); await A.store.setFolders(['Général']); await A.sync(st)
    // B reçoit la suppression, mais son écran montre encore l'ancienne liste
    await B.use(); await syncOnce(B.vault, st, { isDirty: () => false, usedAssets: async () => new Set() })
    expect(B.store.folders).toContain('Vieux')
    await B.store.setFolders([...B.store.folders, 'Clip'])
    expect(B.store.folders).not.toContain('Vieux')
    await B.sync(st); await A.sync(st)
    expect([...A.store.folders].sort()).toEqual(['Clip', 'Général'])
  })
})

describe('synchro coupée', () => {
  it('coupée au milieu (stockage débranché) : la suivante termine, rien de perdu ni de doublé', async () => {
    const { st, A, B } = await twoDevices()
    await A.use()
    const ids = Array.from({ length: 30 }, (_, i) => A.store.create('Général', 'N' + i, para('contenu ' + i)).id)
    await A.store.flush()
    const write = st.write.bind(st)
    let k = 0
    st.write = async (n, d) => { if (++k === 12) throw new Error('clé USB retirée'); return write(n, d) }
    await expect(A.sync(st)).rejects.toThrow('clé USB retirée')
    st.write = write
    await A.sync(st); await B.sync(st)
    for (const id of ids) expect(text(B.store.get(id))).toContain('contenu')
    const r = await A.sync(st)
    expect(r.up + r.down + r.conflicts.length).toBe(0)
    expect((await A.store.versions(ids[0])).length).toBe(0)
  })
})

describe('synchro des modules et des modèles de commandes', () => {
  it('modules : le dernier choix gagne ; modèles créés des deux côtés : tous gardés', async () => {
    const { st, A, B } = await twoDevices()
    await A.use(); forgetTemplates(); await loadTemplates(); await saveModules(['reseau'])
    await saveTemplate(newTemplate('Sur A', 'ping {ip}'))
    await A.sync(st)
    await B.use(); forgetTemplates(); await loadTemplates()
    await saveTemplate(newTemplate('Sur B', 'ssh {hôte}'))
    await new Promise((r) => setTimeout(r, 5))
    await saveModules(['dessin', 'pdf'])
    await B.sync(st); await B.sync(st)
    await A.sync(st)
    for (const D of [A, B]) {
      await D.use(); forgetTemplates(); await loadModules()
      expect(current().on).toEqual(['dessin', 'pdf'])
      const names = visible(await loadTemplates()).map((t) => t.name)
      expect(names).toContain('Sur A'); expect(names).toContain('Sur B')
    }
    // rien en clair dans le stockage
    for (const f of await st.list()) { const d = await st.read(f.name); expect(fromUtf8(d!)).not.toContain('ping') }
  })
})

describe('ménage des fichiers orphelins', () => {
  it('ne supprime que ce qui n’est utilisé nulle part et a plus de 7 jours', async () => {
    const D = await new Device().use(); await D.vault.init(); await D.vault.create('pw'); await D.store.load()
    const mk = async (c: string) => (await fromDataUrl('data:image/png;base64,' + c.repeat(200)))!.slice(6)
    const inNote = await mk('AAAA'), inVersion = await mk('BBBB'), inTrash = await mk('CCCC'), orphanOld = await mk('DDDD'), orphanNew = await mk('EEEE')
    const img = (id: string) => ({ type: 'doc', content: [{ type: 'image', attrs: { src: 'asset:' + id } }] }) as never
    D.store.create('Général', 'n', img(inNote))
    const v = D.store.create('Général', 'v', img(inVersion)); await D.store.flush()
    D.store.update(v.id, { doc: para('plus d’image') })
    const t = D.store.create('Général', 't', img(inTrash)); await D.store.flush()
    D.store.update(t.id, { trashed: Date.now() }); await D.store.flush()
    // tout a « 10 jours » sauf orphanNew
    for (const id of [inNote, inVersion, inTrash, orphanOld]) { const a = (await db.get<Asset>('assets', id))!; a.created -= 10 * 864e5; await db.put('assets', a) }
    expect((await findOrphans()).map((a) => a.id)).toEqual([orphanOld])
    expect((await cleanOrphans()).removed).toBe(1)
    for (const id of [inNote, inVersion, inTrash, orphanNew]) expect(await db.get('assets', id)).toBeTruthy()
  })
})
