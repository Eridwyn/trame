/**
 * Audit 0.3.0 (M3) : « Ranger le coffre local ailleurs » (Trame.exe). Un dossier qui contient déjà une copie
 * de ce coffre (ancienne clé USB) ferait réapparaître les notes supprimées depuis : on prévient avant, et
 * « Annuler » ne change rien.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { Vault } from '../src/store/vault'
import { NoteStore } from '../src/store/notes'
import { dataKey } from '../src/crypto/keys'
import { NativeFolderStorage } from '../src/platform/desktop'
import { SyncManager, NATIVE_KEY, LOCAL_STATE_KEY } from '../src/ui/sync'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never

class FakeExe {
  files = new Map<string, Uint8Array>()
  fps = new Map<string, string>()
  n = 0
  picked = ''
  invoke = async (cmd: string, args: Record<string, unknown> | Uint8Array, opts?: { headers?: Record<string, string> }) => {
    const racine = cmd === 'coffre_ecrire' ? decodeURIComponent(opts!.headers!['x-racine']) : (args as { racine?: string }).racine
    const key = (r: unknown, n: unknown) => `${r}|${n}`
    const has = (r: string) => [...this.files.keys()].some((k) => k.startsWith(r + '|coffre.json'))
    switch (cmd) {
      case 'trame_lieux': return { racine: 'E:\\Trame', coffre: '@cle/Coffre', portable: true, installe: false, version: '0.3.1' }
      case 'choisir_dossier': return { chemin: this.picked, coffre: has(this.picked), vide: !has(this.picked) }
      case 'dossier_info': { const c = (args as { chemin: string }).chemin; return { chemin: c, coffre: has(c), vide: !has(c) } }
      case 'coffre_lister': return [...this.files.keys()].filter((k) => k.startsWith(racine + '|')).map((k) => ({ name: k.slice(racine!.length + 1), fp: this.fps.get(k)! }))
      case 'coffre_lire': { const f = this.files.get(key(racine, (args as { nom: string }).nom)); if (!f) throw 'absent'; return f.slice().buffer }
      case 'coffre_ecrire': { const k = key(racine, decodeURIComponent(opts!.headers!['x-nom'])); this.files.set(k, (args as Uint8Array).slice()); this.fps.set(k, String(++this.n)); return String(this.n) }
      case 'coffre_supprimer': this.files.delete(key(racine, (args as { nom: string }).nom)); return null
      default: throw new Error('commande inconnue ' + cmd)
    }
  }
  copy(from: string, to: string) { for (const [k, v] of [...this.files]) if (k.startsWith(from + '|')) { const n = to + k.slice(from.length); this.files.set(n, v.slice()); this.fps.set(n, String(++this.n)) } }
}

let exe: FakeExe
beforeEach(() => {
  localStorage.clear(); document.body.innerHTML = ''
  exe = new FakeExe()
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke: exe.invoke, transformCallback: () => 0 }
})
afterEach(() => { delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ })

async function pc() {
  const idb = new IDBFactory(); await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = idb
  const vault = new Vault(); vault.kdfParams = { m: 256, t: 1, p: 1 }
  await vault.init(); await vault.create('pw')
  db.setKey(await dataKey(vault.masterCopy()), false)
  const store = new NoteStore(); await store.load()
  const sync = new SyncManager({ store, vault, commitEditor: () => {}, isEditing: () => false, refreshAfterSync: async () => {}, banner: () => document.createElement('div') })
  sync.local = new NativeFolderStorage('@cle/Coffre')
  await db.put('meta', '@cle/Coffre', NATIVE_KEY)
  return { store, sync }
}
const answer = async (ok: boolean) => {
  for (let i = 0; i < 200 && !document.querySelector('.dlg'); i++) await new Promise((r) => setTimeout(r, 5))
  const dlg = document.querySelector('.dlg')!
  const title = dlg.querySelector('h3')!.textContent
  const [no, yes] = [...dlg.querySelectorAll<HTMLButtonElement>('.dlg-btns .btn')]
  ;(ok ? yes : no).click()
  return title
}

describe('ranger le coffre local ailleurs', () => {
  it('dossier avec une ancienne copie du coffre : prévenir ; Annuler ne change rien', async () => {
    const { store, sync } = await pc()
    const a = store.create('Général', 'Gardée', para('a')), b = store.create('Général', 'Supprimée', para('b'))
    await store.flush(); await sync.syncNow()
    exe.copy('@cle/Coffre', '@cle/Ancien') // l'ancienne clé USB
    await store.purge(b.id); await sync.syncNow()
    exe.picked = '@cle/Ancien'
    const moving = sync.moveLocal()
    expect(await answer(false)).toMatch(/contient déjà un coffre/)
    await moving
    expect(sync.local!.root).toBe('@cle/Coffre')
    expect(await db.get('meta', NATIVE_KEY)).toBe('@cle/Coffre')
    expect(await db.get('meta', LOCAL_STATE_KEY)).toBeDefined()
    expect(store.get(a.id)).toBeDefined()
  })

  it('dossier vide : pas de question, le coffre y est recopié', async () => {
    const { store, sync } = await pc()
    store.create('Général', 'N', para('n')); await store.flush(); await sync.syncNow()
    exe.picked = '@cle/Neuf'
    await sync.moveLocal()
    expect(document.querySelector('.dlg')).toBeNull()
    expect(sync.local!.root).toBe('@cle/Neuf')
    expect([...exe.files.keys()].some((k) => k.startsWith('@cle/Neuf|n/'))).toBe(true)
  })
})
