/**
 * Audit 0.3.8 v4 (code-perfs I1) : le mini-graphe du tableau de bord attend la fin de l'indexation par lots
 * du démarrage (Search.whenReady) au lieu d'appeler sync(), qui indexait tout d'un coup (gel de 0,6 à 1,7 s).
 */
import { describe, it, expect, vi } from 'vitest'
import { Search } from '../src/ui/search'
import type { Note } from '../src/model'

// une vue de graphe factice : jsdom n'a pas de canevas
const drawn: number[] = []
vi.mock('../src/graph/view', () => ({
  DEFAULT_LOOK: {}, PALETTE: ['#000'],
  GraphView: class { onOpen = () => {}; tagsOf = () => []; center = null; look = {}; set(g: { nodes: unknown[] }) { drawn.push(g.nodes.length) } destroy() {} },
}))

const notes = (n: number): Note[] => Array.from({ length: n }, (_, i) => ({
  id: 'g' + i, title: 'Note ' + i, folder: '', created: 0, updated: 1,
  doc: { type: 'doc', content: Array.from({ length: 15 }, () => ({ type: 'paragraph', content: [{ type: 'text', text: `texte de la note ${i} avec [[Note ${(i + 1) % n}]] et encore des mots pour indexer` }] })) },
} as Note))

describe('index de recherche : whenReady', () => {
  it('se résout tout de suite sans lot en cours', async () => {
    const s = new Search()
    await expect(s.whenReady()).resolves.toBeUndefined()
  })

  it('attend la fin des lots, sans tout indexer d’un coup', async () => {
    const s = new Search()
    const all = notes(400)
    s.syncSoon(all, () => {})
    expect(s.ready).toBe(false) // un premier lot de ~12 ms ne suffit pas pour 400 notes
    const spy = vi.spyOn(s, 'sync')
    await s.whenReady()
    expect(s.ready).toBe(true)
    expect(spy).not.toHaveBeenCalled()
    expect(s.run('indexer')?.hits.length).toBe(400)
  })

  it('se résout aussi si sync() termine l’index (recherche tapée entre-temps)', async () => {
    const s = new Search()
    const all = notes(300)
    s.syncSoon(all, () => {})
    const w = s.whenReady()
    s.sync(all)
    await expect(w).resolves.toBeUndefined()
  })
})

describe('mini-graphe du tableau de bord', () => {
  it('ne dessine (et n’appelle sync) qu’une fois l’index prêt', async () => {
    const { miniGraph } = await import('../src/graph/page')
    const s = new Search()
    const all = notes(400)
    const store = { notes: new Map(all.map((n) => [n.id, n])), active: all, get: (id: string) => all.find((n) => n.id === id) }
    const app = { search: s, store, lastNoteId: () => null }
    s.syncSoon(all, () => {})
    const sync = vi.spyOn(s, 'sync')
    const host = document.createElement('div')
    document.body.append(host)
    drawn.length = 0
    miniGraph(app as never, host)
    expect(sync).not.toHaveBeenCalled()
    expect(drawn).toEqual([])
    expect(host.dataset.loading).toBe('1')
    await s.whenReady()
    await Promise.resolve()
    expect(drawn.length).toBe(1)
    expect(host.dataset.loading).toBeUndefined()
  })
})
