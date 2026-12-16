/**
 * Trame.exe : le coffre rangé par l'exe (commandes Rust simulées ici ; le côté Rust a ses propres
 * essais : cargo test dans src-tauri).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { Vault } from '../src/store/vault'
import { NoteStore } from '../src/store/notes'
import { syncOnce } from '../src/sync/engine'
import { usedAssets } from '../src/store/cleanup'
import { dataKey } from '../src/crypto/keys'
import { fromUtf8 } from '../src/crypto/bytes'
import { NativeFolderStorage, isDesktop, labelOf, routeExternalLinks } from '../src/platform/desktop'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never

/** Faux exe : mêmes commandes et mêmes réponses que src-tauri/src/coffre.rs */
class FakeExe {
  files = new Map<string, Uint8Array>()
  n = 0
  calls: string[] = []
  invoke = async (cmd: string, args: Record<string, unknown> | Uint8Array, opts?: { headers?: Record<string, string> }) => {
    this.calls.push(cmd)
    const key = (r: unknown, n: unknown) => `${r}|${n}`
    switch (cmd) {
      case 'coffre_lister': {
        const r = (args as { racine: string }).racine
        return [...this.files.keys()].filter((k) => k.startsWith(r + '|')).map((k) => ({ name: k.slice(r.length + 1), fp: String(this.n) + k.length }))
      }
      case 'coffre_lire': {
        const a = args as { racine: string; nom: string }
        const f = this.files.get(key(a.racine, a.nom))
        if (!f) throw 'absent'
        return f.slice().buffer
      }
      case 'coffre_ecrire': {
        expect(args).toBeInstanceOf(Uint8Array)
        const h = opts!.headers!
        this.files.set(key(decodeURIComponent(h['x-racine']), decodeURIComponent(h['x-nom'])), (args as Uint8Array).slice())
        return String(++this.n)
      }
      case 'coffre_supprimer': {
        const a = args as { racine: string; nom: string }
        this.files.delete(key(a.racine, a.nom)); return null
      }
      default: throw new Error('commande inconnue ' + cmd)
    }
  }
}

class Device {
  idb = new IDBFactory(); vault = new Vault(); store = new NoteStore()
  constructor() { this.vault.kdfParams = { m: 256, t: 1, p: 1 } }
  async use() {
    await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = this.idb
    db.setKey(this.vault.unlocked ? await dataKey(this.vault.masterCopy()) : null, this.vault.exists && !this.vault.unlocked)
    return this
  }
  async sync(st: NativeFolderStorage) {
    await this.use(); await this.store.flush()
    const r = await syncOnce(this.vault, st, { isDirty: (id) => this.store.isDirty(id), usedAssets: () => usedAssets() })
    await this.store.load(); return r
  }
}

let exe: FakeExe
beforeEach(() => {
  localStorage.clear()
  exe = new FakeExe()
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke: exe.invoke, transformCallback: () => 0 }
})
afterEach(() => { delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ })

describe('Trame.exe : coffre à côté de l’exe', () => {
  it('reconnaît l’exe et nomme les dossiers lisiblement', () => {
    expect(isDesktop()).toBe(true)
    expect(labelOf('@cle/Coffre')).toBe('Coffre de Trame (sur cette clé ou ce PC)')
    expect(labelOf('@lecteur/Formation TSSR/Trame-coffre')).toBe('Trame-coffre')
    expect(labelOf('C:\\Users\\moi\\SynologyDrive\\Coffre')).toBe('Coffre')
  })

  it('contrat du stockage : écriture binaire, lecture, absent = null, suppression, chemins accentués', async () => {
    const st = new NativeFolderStorage('@lecteur/Formation TSSR é/Coffre')
    expect(await st.read('n/abc')).toBeNull()
    await st.write('n/abc', new Uint8Array([1, 2, 3]))
    expect([...(await st.read('n/abc'))!]).toEqual([1, 2, 3])
    expect((await st.list()).map((f) => f.name)).toEqual(['n/abc'])
    await st.remove('n/abc')
    expect(await st.list()).toEqual([])
  })

  it('synchro entre deux PC à travers le coffre de la clé, rien en clair sur la clé', async () => {
    const st = new NativeFolderStorage('@cle/Coffre')
    const A = await new Device().use(); await A.vault.init(); await A.vault.create('pw'); await A.store.load()
    const n = A.store.create('Général', 'Switch cœur', para('vlan 20 name SERVEURS')); await A.store.flush()
    await A.sync(st)
    for (const f of exe.files.values()) expect(fromUtf8(f)).not.toContain('SERVEURS')
    const B = await new Device().use(); await B.vault.init()
    expect(await B.vault.join(JSON.parse(fromUtf8((await st.read('coffre.json'))!)), 'pw')).toBe(true)
    await B.store.load(); await B.sync(st)
    expect(JSON.stringify(B.store.get(n.id)?.doc)).toContain('SERVEURS')
    B.store.update(n.id, { doc: para('vlan 30 name VOIX') }); await B.store.flush(); await B.sync(st)
    await A.sync(st)
    expect(JSON.stringify(A.store.get(n.id)?.doc)).toContain('VOIX')
  })

  it('une erreur de l’exe (clé retirée…) remonte en erreur, pas en « fichier absent »', async () => {
    ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke: async () => { throw 'Le périphérique n’est pas prêt. (os error 21)' }, transformCallback: () => 0 }
    const st = new NativeFolderStorage('@cle/Coffre')
    await expect(st.read('coffre.json')).rejects.toThrow('périphérique')
    await expect(st.write('n/x', new Uint8Array(1))).rejects.toThrow('périphérique')
  })

  it('les liens web partent dans le navigateur de Windows, pas dans la fenêtre de Trame', async () => {
    const opened: string[] = []
    ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke: async (cmd: string, a: { url: string }) => { if (cmd === 'plugin:opener|open_url') opened.push(a.url) }, transformCallback: () => 0 }
    const before = window.open
    routeExternalLinks(window)
    expect(window.open('https://exemple.fr/doc')).toBeNull()
    document.body.innerHTML = '<a id="dehors" href="https://site.fr/">x</a><div contenteditable="true"><a id="dedans" href="https://edit.fr/">y</a></div><a id="note" href="#n1">z</a>'
    const click = (id: string) => { const e = new MouseEvent('click', { bubbles: true, cancelable: true }); document.getElementById(id)!.dispatchEvent(e); return e.defaultPrevented }
    expect(click('dehors')).toBe(true)
    expect(click('dedans')).toBe(false)
    expect(click('note')).toBe(false)
    await new Promise((r) => setTimeout(r, 50))
    // (happy-dom simule ensuite la navigation des liens non interceptés par window.open : pas un vrai navigateur)
    expect(opened.slice(0, 2)).toEqual(['https://exemple.fr/doc', 'https://site.fr/'])
    window.open = before
  })
})
