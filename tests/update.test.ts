/** Trame.exe : la nouvelle version est proposée toute seule (au démarrage, puis toutes les 3 h). */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { updateCheck, watchUpdates } from '../src/ui/update'

let latest = '0.2.9'
let calls = 0
const app = {
  commitEditor: () => {}, store: { flush: async () => {} }, sync: { syncNow: async () => {} },
  banner(msg: string, _k: string, id?: string) {
    if (id) document.getElementById(id)?.remove()
    const b = document.createElement('div'); b.textContent = msg; if (id) b.id = id
    document.body.append(b); return b
  },
}
const ver = (s: string) => s.split('.').map(Number).reduce((a, n) => a * 1000 + n, 0)

beforeEach(() => {
  document.body.innerHTML = ''
  calls = 0
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    transformCallback: () => 0,
    invoke: async (cmd: string) => {
      if (cmd !== 'maj_verifier') throw new Error(cmd)
      calls++
      return { actuelle: '0.2.8', derniere: latest, plusRecente: ver(latest) > ver('0.2.8'), notes: '', url: 'https://x/Trame-setup.exe' }
    },
  }
})
afterEach(() => { delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; vi.useRealTimers() })

const banner = () => document.getElementById('majBanner')

describe('mise à jour proposée', () => {
  it('bandeau « Mettre à jour » ; « Plus tard » ne le remontre pas pour la même version, mais oui pour une plus récente', async () => {
    latest = '0.2.9'
    await updateCheck(app)
    expect(banner()?.textContent).toContain('Trame 0.2.9 est disponible (tu as la 0.2.8)')
    ;[...banner()!.querySelectorAll('button')].find((b) => b.textContent === 'Plus tard')!.click()
    expect(banner()).toBeNull()
    await updateCheck(app)
    expect(banner()).toBeNull()
    latest = '0.3.0'
    await updateCheck(app)
    expect(banner()?.textContent).toContain('0.3.0')
  })

  it('rien quand Trame est à jour', async () => {
    latest = '0.2.8'
    await updateCheck(app)
    expect(banner()).toBeNull()
    expect(calls).toBe(1)
  })

  it('vérifie au démarrage, même si une vérification a eu lieu il y a peu, puis toutes les 3 h', async () => {
    localStorage.setItem('trame:maj:last', String(Date.now()))
    vi.useFakeTimers()
    latest = '0.2.8'
    watchUpdates(app, 20_000)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(calls).toBe(1)
    await vi.advanceTimersByTimeAsync(3 * 3600_000)
    expect(calls).toBe(2)
    latest = '0.4.0'
    await vi.advanceTimersByTimeAsync(3 * 3600_000)
    expect(banner()?.textContent).toContain('0.4.0')
  })
})
