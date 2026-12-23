/**
 * Audit 0.3.8 (bis), lot « Données », point important : l'onglet en lecture seule (2e onglet de Trame sur le même
 * coffre) ne règle ni ne lance la synchro, et ne change pas les réglages du coffre ; le moteur n'utilise jamais
 * la base d'un AUTRE endroit (sinon une note pas encore envoyée était effacée de l'appareil).
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'
import { Vault } from '../src/store/vault'
import { MemoryStorage, type Storage } from '../src/sync/storage'
import { syncOnce, forgetMemory, forgetState, STATE_KEY } from '../src/sync/engine'
import { usedAssets, cleanOrphans } from '../src/store/cleanup'
import { SyncManager, WEBDAV_KEY, GDRIVE_KEY, FOLDER_KEY } from '../src/ui/sync'
import { openVaultSettings } from '../src/ui/lock'
import { WebDavStorage } from '../src/sync/webdav'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))

beforeEach(() => { localStorage.clear(); forgetMemory(); document.body.innerHTML = '' })

/** Un stockage en mémoire qui sait dire de quel endroit il s'agit (comme Drive, NAS, dossier). */
class Place extends MemoryStorage {
  constructor(private id: string) { super() }
  async placeId() { return this.id }
}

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
const notesIn = async (st: MemoryStorage) => (await st.list()).filter((f) => f.name.startsWith('n/')).length

describe('moteur : la base d’un autre endroit n’est jamais utilisée', () => {
  it('reproduction : une note pas encore envoyée n’est plus effacée de l’appareil', async () => {
    const drive = new Place('drive:abc'), dossier = new Place('dossier:Trame')
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    for (let i = 0; i < 12; i++) A.store.create('Général', `N${i}`, para('t' + i))
    await A.sync(drive)
    const z = A.store.create('Général', 'Z', para('pas encore envoyée')); await A.store.flush()
    // ce que faisait l'onglet en lecture seule : endroit changé, base oubliée puis refaite pour le dossier
    await forgetState(STATE_KEY)
    await A.sync(dossier)
    expect((await db.get<{ place?: string }>('meta', STATE_KEY))?.place).toBe('dossier:Trame')
    // l'onglet qui écrit continue avec Drive : avant, `deleted: 1` et Z disparaissait d'ici
    const r = await A.sync(drive)
    expect(r.deleted).toBe(0)
    expect(A.store.get(z.id)).toBeDefined()
    expect(await notesIn(drive)).toBe(await notesIn(dossier)) // Z est aussi partie vers Drive
    expect((await db.get<{ place?: string }>('meta', STATE_KEY))?.place).toBe('drive:abc')
  })

  it('une base d’avant (sans marque d’endroit) reste celle de l’endroit réglé : une suppression faite ailleurs passe', async () => {
    const drive = new Place('drive:abc')
    const { A, B } = await pair(drive)
    await A.use()
    const n = A.store.create('Général', 'À supprimer', para('x')); await A.store.flush()
    await A.sync(drive)
    await B.sync(drive)
    expect(B.store.get(n.id)).toBeDefined()
    // base rangée par une Trame d'avant : pas de marque d'endroit
    await A.use()
    const s = await db.get<Record<string, unknown>>('meta', STATE_KEY)
    delete s!.place; await db.put('meta', s, STATE_KEY)
    await B.use(); await B.store.purge(n.id); await B.store.flush()
    await B.sync(drive)
    const r = await A.sync(drive)
    expect(r.deleted).toBeGreaterThan(0)
    expect(A.store.get(n.id)).toBeUndefined() // base utilisée : la note ne revient pas
    expect((await db.get<{ place?: string }>('meta', STATE_KEY))?.place).toBe('drive:abc') // marquée maintenant
  })

  it('le moteur refuse de tourner dans l’onglet en lecture seule', async () => {
    const st = new Place('drive:abc')
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    A.vault.isReadOnly = () => true
    await expect(A.sync(st)).rejects.toBeInstanceOf(db.ReadOnlyError)
    expect((await st.list()).length).toBe(0)
    expect(await db.get('meta', STATE_KEY)).toBeUndefined()
  })
})

describe('SyncManager dans l’onglet en lecture seule', () => {
  it('reproduction : use() ne range plus dans la base une note venue du stockage', async () => {
    const st = new Place('dossier:Trame')
    const { A, B } = await pair(st)
    await A.use()
    const n = A.store.create('Général', 'De A', para('a')); await A.store.flush()
    await A.sync(st)
    await B.use()
    B.store.readOnly = true
    const sm = B.manager()
    await (sm as unknown as { use(st: Storage, what: string): Promise<void> }).use(st, 'Dossier')
    await sm.syncNow()
    await B.store.load()
    expect(B.store.get(n.id)).toBeUndefined()
    expect(sm.storage).toBeNull()
  })

  it('choisir ou arrêter un endroit ne touche pas aux réglages de l’autre onglet', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    await db.put('meta', { clientId: 'x.apps.googleusercontent.com' }, GDRIVE_KEY)
    await db.put('meta', { files: {}, vault: A.vault.header!.id, place: 'drive:abc' }, STATE_KEY)
    A.store.readOnly = true
    const sm = A.manager()
    await sm.choose(); await sm.chooseWebDav(); await sm.chooseDrive(); await sm.disconnect(); await sm.offerFirstSync()
    expect(await db.get('meta', GDRIVE_KEY)).toEqual({ clientId: 'x.apps.googleusercontent.com' })
    expect(await db.get('meta', WEBDAV_KEY)).toBeUndefined()
    expect(await db.get('meta', FOLDER_KEY)).toBeUndefined()
    expect((await db.get<{ place: string }>('meta', STATE_KEY))?.place).toBe('drive:abc')
    expect(document.querySelector('.overlay')).toBeNull() // aucune fenêtre de réglage ouverte
  })

  it('le panneau ☁ dit où la synchro est réglée, qu’elle tourne dans l’autre onglet, et n’a aucun bouton qui écrit', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const cfg = { url: 'https://nas.local/Trame', user: 'u', pass: 'p', via: 'direct' as const }
    await db.put('meta', cfg, WEBDAV_KEY)
    A.store.readOnly = true
    const shown = A.manager().openPanel()
    for (let i = 0; i < 100 && !document.querySelector('.dlg'); i++) await tick()
    const dlg = document.querySelector('.dlg')!
    expect(dlg.textContent).toMatch(/La synchro tourne dans l’autre onglet de Trame : ferme-le pour changer ces réglages/)
    expect(dlg.textContent).toContain(`NAS « ${new WebDavStorage(cfg).label} »`)
    expect(dlg.textContent).not.toMatch(/Pas de synchro/)
    expect([...dlg.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Fermer'])
    ;(dlg.querySelector('.dlg-btns .btn') as HTMLButtonElement).click()
    await shown
  })

  it('le bouton ☁ ne dit pas « pas de dossier choisi » et ne propose pas « Une seule copie »', async () => {
    document.body.innerHTML = '<div class="brand"><button id="syncBtn"></button></div>'
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    A.store.readOnly = true
    const sm = A.manager()
    sm.render()
    expect(document.getElementById('syncBtn')!.title).toBe('Synchro : gérée par l’autre onglet de Trame')
    expect(document.getElementById('oneCopy')).toBeNull()
  })

  it('le ménage des fichiers joints est refusé', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    await db.put('assets', { id: 'a'.repeat(40), mime: 'image/png', size: 3, data: new Uint8Array([1, 2, 3]), created: 0 })
    await expect(cleanOrphans(0, [], { readOnly: true })).rejects.toBeInstanceOf(db.ReadOnlyError)
    expect(await db.get('assets', 'a'.repeat(40))).toBeDefined()
  })
})

describe('réglages du coffre dans l’onglet en lecture seule', () => {
  it('mot de passe, clé de secours, PIN, empreinte : refusés par le coffre lui-même', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    expect(await A.vault.confirmPassword('pw')).toBe(true)
    await A.vault.setPin('123456')
    const header = JSON.stringify(await db.get('meta', 'vault'))
    A.vault.isReadOnly = () => true
    await expect(A.vault.changePassword('pw', 'nouveau-mot-de-passe')).rejects.toBeInstanceOf(db.ReadOnlyError)
    expect(await A.vault.confirmPassword('pw')).toBe(true)
    await expect(A.vault.newRecovery()).rejects.toBeInstanceOf(db.ReadOnlyError)
    await expect(A.vault.setPin('654321')).rejects.toBeInstanceOf(db.ReadOnlyError)
    await expect(A.vault.removePin()).rejects.toBeInstanceOf(db.ReadOnlyError)
    await expect(A.vault.removeBio()).rejects.toBeInstanceOf(db.ReadOnlyError)
    await expect(A.vault.resetPassword('autre-mot-de-passe')).rejects.toBeInstanceOf(db.ReadOnlyError)
    expect(JSON.stringify(await db.get('meta', 'vault'))).toBe(header)
    expect(await A.vault.hasPin()).toBe(true)
  })

  it('la fenêtre « Coffre et sécurité » grise ce qui écrit et le dit', async () => {
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    A.store.readOnly = true
    A.vault.isReadOnly = () => A.store.readOnly
    const shown = openVaultSettings({ commitEditor: () => {}, store: A.store }, A.vault)
    for (let i = 0; i < 100 && !document.querySelector('.dlg'); i++) await tick()
    const dlg = document.querySelector('.dlg')!
    expect(dlg.textContent).toMatch(/ferme-le pour changer le mot de passe/)
    // 0.3.10 : une ligne par réglage (titre à gauche, bouton à droite)
    const btn = (row: RegExp) => [...dlg.querySelectorAll<HTMLElement>('.sx-row')].find((r) => row.test(r.querySelector('b')!.textContent!))!.querySelector('button')!
    for (const t of [/Mot de passe/, /PIN/, /Clé de secours/]) expect(btn(t).disabled).toBe(true)
    expect(btn(/Verrouiller maintenant/).disabled).toBe(false)
    ;(dlg.querySelector('.dlg-btns .btn') as HTMLButtonElement).click()
    await shown
  })
})
