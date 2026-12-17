/**
 * Trame.exe : Google Drive avec connexion permanente (jeton de renouvellement).
 * Les commandes Rust (src-tauri/src/google.rs) sont simulées ; elles ont leurs propres essais.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { DesktopGoogleAuth } from '../src/platform/desktop-google'
import { NeedsLogin, TOKEN_KEY, CAL_TOKEN_KEY, CAL_ACCESS, DRIVE_ACCESS, REVOKE_URL, forgetToken } from '../src/sync/google-auth'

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

describe('déconnexion Google : jeton effacé et révoqué (audit 0.3.0)', () => {
  const sent: { url: string; init: RequestInit }[] = []
  let fail = false
  beforeEach(() => {
    sent.length = 0; fail = false
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => { sent.push({ url, init }); return fail ? Promise.reject(new TypeError('hors ligne')) : Promise.resolve(new Response(null)) })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('Agenda dans Trame.exe : le jeton de renouvellement disparaît (invalidate le gardait) et il est révoqué', async () => {
    const a = new DesktopGoogleAuth(CAL_ACCESS)
    await a.login()
    a.invalidate() // un 401 : on garde de quoi renouveler
    expect((await db.get<{ refresh: string }>('meta', CAL_TOKEN_KEY))!.refresh).toBe('ref-1')
    expect(await a.forget()).toBe('revoked')
    expect(await db.get('meta', CAL_TOKEN_KEY)).toBeUndefined()
    await expect(a.token()).rejects.toBeInstanceOf(NeedsLogin)
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe(REVOKE_URL) // jeton jamais dans l'adresse
    expect(sent[0].init.method).toBe('POST')
    expect(String(sent[0].init.body)).toBe('token=ref-1')
  })

  it('jeton lu dans la copie locale même si l’objet ne l’a jamais chargé ; hors ligne : rien ne bloque', async () => {
    await db.put('meta', { access_token: 'acc-9', exp: Date.now() + 1e6, refresh: 'ref-9' }, TOKEN_KEY)
    fail = true
    expect(await forgetToken(DRIVE_ACCESS)).toBe('revoked')
    expect(await db.get('meta', TOKEN_KEY)).toBeUndefined()
    expect(String(sent[0].init.body)).toBe('token=ref-9')
  })

  it('web (sans renouvellement) : le jeton d’accès est révoqué', async () => {
    await db.put('meta', { access_token: 'acc-web', exp: Date.now() + 1e6 }, CAL_TOKEN_KEY)
    expect(await forgetToken(CAL_ACCESS)).toBe('revoked')
    expect(String(sent[0].init.body)).toBe('token=acc-web')
  })

  it('l’autre accès Google est encore branché : effacé ici, mais pas de révocation (elle couperait les deux)', async () => {
    await db.put('meta', { access_token: 'd', exp: Date.now() + 1e6, refresh: 'rd' }, TOKEN_KEY)
    await db.put('meta', { access_token: 'c', exp: Date.now() + 1e6, refresh: 'rc' }, CAL_TOKEN_KEY)
    expect(await forgetToken(CAL_ACCESS)).toBe('kept')
    expect(await db.get('meta', CAL_TOKEN_KEY)).toBeUndefined()
    expect(sent).toHaveLength(0)
    expect(await forgetToken(DRIVE_ACCESS)).toBe('revoked') // le dernier des deux : révoqué
    expect(String(sent[0].init.body)).toBe('token=rd')
  })

  it('rien à effacer : rien d’envoyé', async () => {
    expect(await forgetToken(CAL_ACCESS)).toBe('none')
    expect(sent).toHaveLength(0)
  })
})
