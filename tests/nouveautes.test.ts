/** Mises à jour visibles (0.3.8) : « Quoi de neuf » une fois après chaque mise à jour, badge de version. */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const shown: string[] = []
vi.mock('../src/ui/dom', async (orig) => ({
  ...(await orig<typeof import('../src/ui/dom')>()),
  dialog: vi.fn(async (o: { title: string }) => { shown.push(o.title); return 'ok' }),
}))

const { cmpVersion, newsSince, whatsNewOnStart, updateBadge, SEEN, appVersion } = await import('../src/ui/whatsnew')
const list = (await import('virtual:nouveautes')).default

beforeEach(() => { shown.length = 0; localStorage.clear() })

describe('quoi de neuf', () => {
  it('compare les versions comme des nombres', () => {
    expect(cmpVersion('0.3.10', '0.3.9')).toBe(1)
    expect(cmpVersion('0.3.8', '0.3.8')).toBe(0)
    expect(cmpVersion('0.2.23', '0.3.0')).toBe(-1)
    expect(cmpVersion('1.0.0', '0.9.99')).toBe(1)
  })

  it('les nouveautés viennent de CHANGELOG.md, version en cours comprise', () => {
    expect(list[0].v).toBe(appVersion)
    expect(list.every((x) => !/en bref/i.test(x.md))).toBe(true)
    const all = [{ v: '0.4.0', md: 'a' }, { v: '0.3.9', md: 'b' }, { v: '0.3.8', md: 'c' }, { v: '0.3.7', md: 'd' }]
    expect(newsSince('0.3.7', '0.3.9', all).map((x) => x.v)).toEqual(['0.3.9', '0.3.8'])
    expect(newsSince('0.3.9', '0.3.9', all)).toEqual([])
  })

  it('tout premier lancement : rien de montré, la version est notée', async () => {
    expect(await whatsNewOnStart()).toBe(false)
    expect(localStorage.getItem(SEEN)).toBe(appVersion)
    expect(shown).toEqual([])
  })

  it('tout premier lancement (coffre neuf) : rien, même sans trame-vu', async () => {
    expect(await whatsNewOnStart(false)).toBe(false)
    expect(shown).toEqual([])
  })

  it('mise à jour depuis la 0.3.7 (pas de trame-vu, coffre déjà là) : montré depuis la 0.3.7, une fois', async () => {
    expect(localStorage.getItem(SEEN)).toBeNull()
    expect(await whatsNewOnStart(true)).toBe(true)
    expect(shown[0]).toContain(appVersion)
    expect(localStorage.getItem(SEEN)).toBe(appVersion)
    expect(await whatsNewOnStart(true)).toBe(false)
    expect(shown.length).toBe(1)
  })

  it('après une mise à jour : montré une fois, puis plus', async () => {
    localStorage.setItem(SEEN, '0.3.6')
    expect(await whatsNewOnStart()).toBe(true)
    expect(shown[0]).toContain(appVersion)
    expect(await whatsNewOnStart()).toBe(false)
    expect(shown.length).toBe(1)
  })

  it('retour à une version plus ancienne : rien de montré', async () => {
    localStorage.setItem(SEEN, '9.9.9')
    expect(await whatsNewOnStart()).toBe(false)
  })

  it('badge : affiché avec le numéro, ou sans (web), puis retiré', () => {
    document.body.innerHTML = '<button id="majBadge" hidden></button>'
    const b = document.getElementById('majBadge') as HTMLButtonElement
    const run = vi.fn()
    updateBadge('0.3.9', run)
    expect(b.hidden).toBe(false)
    expect(b.textContent).toContain('0.3.9')
    b.click()
    expect(run).toHaveBeenCalled()
    updateBadge('')
    expect(b.textContent).toContain('Nouvelle version')
    updateBadge(null)
    expect(b.hidden).toBe(true)
  })
})
