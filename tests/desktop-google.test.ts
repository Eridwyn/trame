/**
 * Trame.exe : Google Drive avec connexion permanente (jeton de renouvellement).
 * Les commandes Rust (src-tauri/src/google.rs) sont simulées ; elles ont leurs propres essais.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { DesktopGoogleAuth } from '../src/platform/desktop-google'
import { NeedsLogin, TOKEN_KEY } from '../src/sync/google-auth'

let calls: string[] = []
let refreshAnswer: () => unknown = () => ({ access_token: 'acc-2', expires_in: 3600 })

beforeEach(async () => {
  await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); db.setKey(null, false)
  calls = []
  refreshAnswer = () => ({ access_token: 'acc-2', expires_in: 3600 })
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    transformCallback: () => 0,
    invoke: async (cmd: string, args: { refreshToken?: string }) => {
      calls.push(cmd)
      if (cmd === 'google_connexion') return { access_token: 'acc-1', expires_in: 3600, refresh_token: 'ref-1' }
      if (cmd === 'google_rafraichir') { expect(args.refreshToken).toBe('ref-1'); await new Promise((r) => setTimeout(r, 10)); return refreshAnswer() }
      throw new Error('commande inconnue ' + cmd)
    },
  }
})
afterEach(() => { delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ })

describe('Trame.exe : Google Drive permanent', () => {
  it('connexion une fois, puis jeton renouvelé tout seul (sans fenêtre), même au redémarrage', async () => {
    const a = new DesktopGoogleAuth()
    await expect(a.token()).rejects.toBeInstanceOf(NeedsLogin)
    await a.login()
    expect(await a.token()).toBe('acc-1')
    expect(a.expiresAt()).toBe(Number.MAX_SAFE_INTEGER) // jamais de « reconnecter » sur un clic
    // une heure plus tard (jeton expiré), Trame relancée : nouvel objet, relu depuis la copie locale
    await db.put('meta', { ...(await db.get<object>('meta', TOKEN_KEY)), exp: Date.now() - 1 }, TOKEN_KEY)
    const b = new DesktopGoogleAuth()
    const [t1, t2] = await Promise.all([b.token(), b.token()])
    expect([t1, t2]).toEqual(['acc-2', 'acc-2'])
    expect(calls.filter((c) => c === 'google_rafraichir')).toHaveLength(1) // un seul renouvellement
    expect(calls.filter((c) => c === 'google_connexion')).toHaveLength(1)
    expect((await db.get<{ refresh: string }>('meta', TOKEN_KEY))!.refresh).toBe('ref-1')
  })

  it('jeton refusé par Drive : on en redemande un sans perdre la connexion', async () => {
    const a = new DesktopGoogleAuth()
    await a.login()
    a.invalidate()
    expect(await a.token()).toBe('acc-2')
  })

  it('connexion retirée dans le compte Google : il faut se reconnecter (et pas de boucle)', async () => {
    const a = new DesktopGoogleAuth()
    await a.login()
    a.invalidate()
    refreshAnswer = () => { throw 'invalid_grant' }
    await expect(a.token()).rejects.toBeInstanceOf(NeedsLogin)
    expect(await db.get('meta', TOKEN_KEY)).toBeUndefined()
    await expect(a.token()).rejects.toBeInstanceOf(NeedsLogin)
  })
})
