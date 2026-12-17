/**
 * Trame.exe : le coffre local est TOUJOURS synchronisé, et un endroit EN PLUS (Drive, NAS, dossier)
 * l'est aussi, l'un après l'autre, chacun avec son propre état.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { Vault } from '../src/store/vault'
import { NoteStore } from '../src/store/notes'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { NativeFolderStorage } from '../src/platform/desktop'
import { SyncManager, NATIVE_KEY, NATIVE_PLUS_KEY, LOCAL_STATE_KEY } from '../src/ui/sync'
import { STATE_KEY } from '../src/sync/engine'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const text = (n: { doc: unknown } | undefined) => JSON.stringify(n?.doc ?? '')

/** Faux exe (comme tests/desktop.test.ts) ; un dossier « @panne/… » ne répond pas (clé retirée, NAS éteint). */
class FakeExe {
  files = new Map<string, Uint8Array>()
  /** empreinte de chaque fichier (le vrai exe : date + taille), changée seulement quand il est réécrit */
  fps = new Map<string, string>()
  n = 0
  calls: string[] = []
  invoke = async (cmd: string, args: Record<string, unknown> | Uint8Array, opts?: { headers?: Record<string, string> }) => {
    this.calls.push(cmd)
    const racine = cmd === 'coffre_ecrire' ? decodeURIComponent(opts!.headers!['x-racine']) : (args as { racine?: string }).racine
    if (racine?.startsWith('@panne')) throw 'Le périphérique n’est pas prêt. (os error 21)'
    const key = (r: unknown, n: unknown) => `${r}|${n}`
    switch (cmd) {
      case 'trame_lieux': return { racine: 'E:\\Trame', coffre: '@cle/Coffre', portable: true, installe: false, version: '0.2.2' }
      case 'coffre_lister': return [...this.files.keys()].filter((k) => k.startsWith(racine + '|')).map((k) => ({ name: k.slice(racine!.length + 1), fp: this.fps.get(k)! }))
      case 'coffre_lire': {
        const f = this.files.get(key(racine, (args as { nom: string }).nom))
        if (!f) throw 'absent'
        return f.slice().buffer
      }
      case 'coffre_ecrire': {
        const k = key(racine, decodeURIComponent(opts!.headers!['x-nom']))
        this.files.set(k, (args as Uint8Array).slice()); this.fps.set(k, String(++this.n)); return String(this.n)
      }
      case 'coffre_supprimer': this.files.delete(key(racine, (args as { nom: string }).nom)); return null
      default: throw new Error('commande inconnue ' + cmd)
    }
  }
  names(root: string) { return [...this.files.keys()].filter((k) => k.startsWith(root + '|')).map((k) => k.slice(root.length + 1)).sort() }
}

/** Un PC avec Trame.exe : sa base, son coffre, et le gestionnaire de synchro de l'appli. */
class Pc {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  /** notes rechargées à l'écran après une synchro */
  refreshed: string[] = []
  sync = new SyncManager({
    store: this.store, vault: this.vault, commitEditor: () => {}, isEditing: () => false,
    refreshAfterSync: async (ids) => { this.refreshed.push(...ids) },
    banner: (msg, _kind, id) => {
      if (id) document.getElementById(id)?.remove()
      const b = document.createElement('div'); b.textContent = msg; if (id) b.id = id
      document.body.append(b); return b
    },
  })
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  /** local + endroit en plus, comme après start() */
  places(local: string, plus: string | null) {
    this.sync.local = new NativeFolderStorage(local)
    this.sync.storage = plus ? new NativeFolderStorage(plus) : null
    return this
  }
  async run() { await this.use(); await this.store.flush(); await this.sync.syncNow(); await this.sync.background; await this.store.load() }
}

let exe: FakeExe
beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  exe = new FakeExe()
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke: exe.invoke, transformCallback: () => 0 }
})
afterEach(() => { delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ })

const DRIVE = '@lecteur/Drive/Trame-coffre'

async function twoPcs() {
  const A = (await new Pc().use()).places('@cle/CoffreA', DRIVE)
  await A.vault.init(); await A.vault.create('pw'); await A.store.load()
  await A.run()
  const B = (await new Pc().use()).places('@cle/CoffreB', DRIVE)
  await B.vault.init()
  expect(await B.vault.join(JSON.parse(fromUtf8((await new NativeFolderStorage(DRIVE).read('coffre.json'))!)), 'pw')).toBe(true)
  await B.store.load()
  return { A, B }
}

describe('Trame.exe : coffre local toujours actif + un endroit en plus', () => {
  it('une note va dans le coffre local ET dans l’endroit en plus ; un autre PC la reçoit et la range chez lui', async () => {
    const { A, B } = await twoPcs()
    await A.use(); const n = A.store.create('Général', 'Switch cœur', para('vlan 20 SERVEURS')); await A.run()
    expect(A.sync.localStatus.kind).toBe('ok'); expect(A.sync.status.kind).toBe('ok')
    const noteFiles = (r: string) => exe.names(r).filter((x) => x.startsWith('n/'))
    expect(noteFiles('@cle/CoffreA')).toEqual(noteFiles(DRIVE))
    expect(noteFiles(DRIVE).length).toBe(1)
    for (const f of exe.files.values()) expect(fromUtf8(f)).not.toContain('SERVEURS')

    await B.run() // local de B (vide) puis Drive : la note arrive…
    expect(text(B.store.get(n.id))).toContain('SERVEURS')
    await B.run() // …et au tour suivant elle est aussi dans le coffre local de B
    expect(noteFiles('@cle/CoffreB')).toEqual(noteFiles(DRIVE))

    B.store.update(n.id, { doc: para('vlan 30 VOIX') }); await B.run()
    await A.run()
    expect(text(A.store.get(n.id))).toContain('VOIX')
    await A.run()
    expect(fromUtf8(exe.files.get(`@cle/CoffreA|${noteFiles('@cle/CoffreA')[0]}`)!)).not.toContain('VOIX') // chiffré
  })

  it('fermeture pendant une synchro : on attend aussi celle qui suit, la dernière modif part ; sans changement, rien n\'est relu', async () => {
    const { A } = await twoPcs()
    await A.use(); const n = A.store.create('Général', 'Fermeture', para('v1')); await A.run()
    await A.run() // passage complet après ses propres écritures
    // rien de changé : passage éclair (aucune lecture de fichier)
    const reads = () => exe.calls.filter((c) => c === 'coffre_lire').length
    exe.calls = []
    await A.sync.syncNow()
    expect(reads()).toBe(0)
    // une synchro démarre, la note change, puis on ferme
    exe.calls = []
    const first = A.sync.syncNow()
    while (!exe.calls.includes('coffre_lister')) await new Promise((r) => setTimeout(r, 0)) // elle a commencé
    A.store.update(n.id, { doc: para('v2 DERNIERE') }); await A.store.flush()
    await A.sync.syncNow() // ce qu'attend la fermeture
    expect((A.sync as unknown as { running: unknown }).running).toBeNull() // plus rien en route : tout est parti
    await first
    const f = exe.names(DRIVE).find((x) => x.startsWith('n/'))!
    const B = (await new Pc().use()).places('@cle/CoffreC', DRIVE)
    await B.vault.init(); expect(await B.vault.join(JSON.parse(fromUtf8((await new NativeFolderStorage(DRIVE).read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.run()
    expect(f).toBeTruthy()
    expect(text(B.store.get(n.id))).toContain('DERNIERE')
  })

  it('suppression propagée par l’endroit en plus jusque dans le coffre local de l’autre PC', async () => {
    const { A, B } = await twoPcs()
    await A.use(); const n = A.store.create('Général', 'À jeter', para('x')); await A.run()
    await B.run(); await B.run()
    expect(B.store.get(n.id)).toBeTruthy()
    await A.use(); await A.store.purge(n.id); await A.run()
    await B.run(); await B.run()
    expect(B.store.get(n.id)).toBeFalsy()
    expect(exe.names('@cle/CoffreB').filter((x) => x.startsWith('n/'))).toEqual([])
  })

  it('chaque endroit a son état : rien à refaire au tour suivant, et les deux états sont gardés', async () => {
    const { A } = await twoPcs()
    await A.use(); A.store.create('Général', 'Note', para('y')); await A.run()
    const before = exe.n
    await A.run()
    expect(exe.n).toBe(before) // aucune écriture
    await A.use()
    expect(await db.get('meta', LOCAL_STATE_KEY)).toBeTruthy()
    expect(await db.get('meta', STATE_KEY)).toBeTruthy()
  })

  it('l’endroit en plus en panne n’arrête pas le coffre local (et inversement)', async () => {
    const A = (await new Pc().use()).places('@cle/Coffre', '@panne/NAS')
    await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    A.store.create('Général', 'Note', para('z')); await A.run()
    expect(A.sync.localStatus.kind).toBe('ok')
    expect(A.sync.status).toMatchObject({ kind: 'error' })
    expect(exe.names('@cle/Coffre').some((x) => x.startsWith('n/'))).toBe(true)

    A.places('@panne/cle', DRIVE); await A.run()
    expect(A.sync.localStatus).toMatchObject({ kind: 'error' })
    expect(A.sync.status.kind).toBe('ok')
    expect(exe.names(DRIVE).some((x) => x.startsWith('n/'))).toBe(true)
  })

  it('coffre local qui contient un AUTRE coffre : laissé tel quel, ce coffre-ci va dans un dossier à côté', async () => {
    const old = (await new Pc().use()).places('@cle/Coffre', null)
    await old.vault.init(); await old.vault.create('ancien'); await old.store.load(); await old.run()
    const oldFiles = exe.names('@cle/Coffre')
    const A = (await new Pc().use()).places('@cle/Coffre', DRIVE)
    await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    A.store.create('Général', 'Note', para('w')); await A.run()
    expect(exe.names('@cle/Coffre')).toEqual(oldFiles)
    const root = `@cle/Coffre-${A.vault.header!.id.slice(0, 6)}`
    expect(A.sync.local!.root).toBe(root)
    expect(A.sync.localStatus.kind).toBe('ok')
    expect(exe.names(root).some((x) => x.startsWith('n/'))).toBe(true)
    await A.use(); expect(await db.get('meta', NATIVE_KEY)).toBe(root)
  })

  it('mise à jour depuis l’ancien exe (un seul endroit, le coffre local) : son état est repris, aucune relecture', async () => {
    const A = (await new Pc().use()).places('@cle/Coffre', null)
    await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    A.store.create('Général', 'Note', para('v')); await A.run()
    await A.use()
    const st = await db.get('meta', LOCAL_STATE_KEY)
    // comme l'ancien exe : l'état était rangé sous sync:state
    await db.put('meta', st, STATE_KEY); await db.del('meta', [LOCAL_STATE_KEY])
    const B = new Pc(); B.idb = A.idb; B.vault = A.vault; B.store = A.store
    B.sync = new SyncManager({ store: A.store, vault: A.vault, commitEditor: () => {}, isEditing: () => false, refreshAfterSync: async () => {}, banner: () => document.createElement('div') })
    await B.use()
    const before = exe.n
    await B.sync.start()
    await B.sync.syncNow()
    expect(B.sync.local!.root).toBe('@cle/Coffre')
    expect(B.sync.storage).toBeNull()
    expect(exe.n).toBe(before)
    // la base est reprise telle quelle (l'état range en plus l'heure du passage et l'endroit)
    const got = (await db.get<typeof st & { files: unknown; vault: string }>('meta', LOCAL_STATE_KEY))!
    expect({ vault: got.vault, files: got.files }).toEqual({ vault: (st as typeof got).vault, files: (st as typeof got).files })
    expect(await db.get('meta', STATE_KEY)).toBeUndefined()
    expect(await db.get('meta', NATIVE_PLUS_KEY)).toBeUndefined()
  })

})

describe('Trame.exe : arrêts de sécurité et synchro interrompue', () => {
  it('arrêt de sécurité : un bandeau par endroit, l’un n’efface pas l’autre', async () => {
    const { A } = await twoPcs()
    await A.use()
    for (let i = 0; i < 25; i++) A.store.create('Général', 'N' + i, para('t' + i))
    await A.run(); await A.run()
    const notes = (r: string) => exe.names(r).filter((x) => x.startsWith('n/'))
    for (const r of ['@cle/CoffreA', DRIVE]) for (const n of notes(r)) exe.files.delete(`${r}|${n}`)
    await A.run()
    expect(document.getElementById('syncSafetyLocal')?.textContent).toContain('CoffreA')
    expect(document.getElementById('syncSafety')?.textContent).toContain('Trame-coffre')
    await A.use(); await A.store.load()
    expect(A.store.active.length).toBe(25)
  })

  it('« Supprimer ces N fichiers » accepté pour le coffre local vaut aussi pour l’endroit en plus (pas de 2e confirmation)', async () => {
    const { A } = await twoPcs()
    await A.use()
    for (let i = 0; i < 25; i++) A.store.create('Général', 'N' + i, para('t' + i))
    await A.run(); await A.run()
    const notes = (r: string) => exe.names(r).filter((x) => x.startsWith('n/'))
    expect(notes(DRIVE).length).toBe(25)
    for (const n of notes('@cle/CoffreA')) exe.files.delete(`@cle/CoffreA|${n}`)
    await A.run()
    const go = [...document.getElementById('syncSafetyLocal')!.querySelectorAll('button')].find((b) => /Supprimer ces 25 fichiers/.test(b.textContent ?? ''))!
    go.click()
    await A.sync.syncNow(); await A.sync.background
    await A.sync.syncNow(); await A.sync.background
    await A.use(); await A.store.load()
    expect(A.store.active.length).toBe(0)
    expect(document.getElementById('syncSafety')).toBeNull()
    expect(document.getElementById('syncSafetyLocal')).toBeNull()
    expect(notes(DRIVE).length).toBe(0)
  })

  it('accord donné pendant qu’une synchro tourne : pas effacé par celle-ci, utilisé par la suivante', async () => {
    const { A } = await twoPcs()
    await A.use()
    for (let i = 0; i < 25; i++) A.store.create('Général', 'N' + i, para('t' + i))
    await A.run(); await A.run()
    for (const n of exe.names(DRIVE).filter((x) => x.startsWith('n/'))) exe.files.delete(`${DRIVE}|${n}`)
    await A.run()
    const go = [...document.getElementById('syncSafety')!.querySelectorAll('button')].find((b) => /Supprimer/.test(b.textContent ?? ''))!
    // une synchro est déjà en route au moment du clic
    const running = A.sync.syncNow()
    go.click()
    await running; await A.sync.syncNow(); await A.sync.background
    await A.use(); await A.store.load()
    expect(A.store.active.length).toBe(0)
    expect(document.getElementById('syncSafety')).toBeNull()
  })

  it('synchro interrompue en route : les notes déjà reçues sont quand même rechargées à l’écran', async () => {
    const { A, B } = await twoPcs()
    await A.use()
    for (let i = 0; i < 30; i++) A.store.create('Général', 'N' + i, para('contenu ' + i))
    await A.run()
    // l'endroit en plus lâche au milieu des notes (clé retirée)
    const inv = exe.invoke
    let k = 0
    exe.invoke = async (cmd, args, opts) => {
      if (cmd === 'coffre_lire' && (args as { racine: string }).racine === DRIVE && (args as { nom: string }).nom.startsWith('n/') && ++k > 10) throw 'Le périphérique n’est pas prêt.'
      return inv(cmd, args, opts)
    }
    ;(window as unknown as { __TAURI_INTERNALS__: { invoke: unknown } }).__TAURI_INTERNALS__.invoke = exe.invoke
    await B.run()
    expect(B.sync.status.kind).toBe('error')
    expect(B.refreshed.length).toBeGreaterThan(0)
    await B.use()
    for (const id of B.refreshed) expect(B.store.get(id)).toBeDefined()
  })
})
