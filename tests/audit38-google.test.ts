/**
 * audit 0.3.8 (suite de l'audit 0.3.4, sécurité n°1) : « Déconnecter » Google Agenda ou Drive dit quand
 * l'accès n'a pas pu être retiré chez Google, et comment le retirer soi-même.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import * as db from '../src/store/db'
import { TOKEN_KEY, CAL_TOKEN_KEY } from '../src/sync/google-auth'
import { forgotNotice, tellForgot, GOOGLE_ACCESS_URL } from '../src/ui/google-forgot'

beforeEach(async () => {
  await db.closeDB(); (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); db.setKey(null, false)
  document.body.innerHTML = ''
})

describe('audit 0.3.8 : déconnexion Google sans révocation, dite', () => {
  it('accès gardé chez Google (l’autre est branché) : on le dit, avec la marche à suivre', () => {
    const a = forgotNotice('kept', 'agenda')!
    expect(a).toContain('PAS été retiré')
    expect(a).toContain(GOOGLE_ACCESS_URL)
    expect(a).toContain('Google Drive')
    expect(forgotNotice('kept', 'drive')).toContain('Google Agenda')
  })
  it('révoqué en ligne, ou rien à révoquer : rien de plus à dire ; hors ligne : marche à suivre', () => {
    expect(forgotNotice('revoked', 'drive', true)).toBeNull()
    expect(forgotNotice('none', 'agenda', true)).toBeNull()
    expect(forgotNotice('revoked', 'agenda', false)).toContain(GOOGLE_ACCESS_URL)
  })
  it('Google Agenda déconnecté alors que Drive est branché : fenêtre qui le dit', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'essai.apps.googleusercontent.com')
    vi.resetModules()
    const { disconnectCalendar } = await import('../src/calendar/ui')
    await db.put('meta', { access_token: 'd', exp: Date.now() + 1e6 }, TOKEN_KEY)
    await db.put('meta', { access_token: 'c', exp: Date.now() + 1e6 }, CAL_TOKEN_KEY)
    const f = await disconnectCalendar()
    expect(f).toBe('kept')
    expect(await db.get('meta', CAL_TOKEN_KEY)).toBeUndefined()
    void tellForgot(f, 'agenda')
    await new Promise((r) => setTimeout(r, 0))
    expect(document.body.textContent).toContain('Accès Google encore ouvert')
    expect(document.body.textContent).toContain(GOOGLE_ACCESS_URL)
    vi.unstubAllEnvs()
  })
})
