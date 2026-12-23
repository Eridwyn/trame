import { beforeEach, describe, expect, it } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore, type SaveMsg } from '../src/store/notes'
import { SoloStore } from '../src/store/solo-store'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })
const text = (n?: { doc: unknown }) => JSON.stringify(n?.doc)

beforeEach(async () => {
  await db.closeDB()
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
  localStorage.clear()
})

/** Fenêtre principale + fenêtre séparée d'une note, reliées comme dans l'appli (messages copiés). */
async function pair() {
  const main = new NoteStore(); await main.load()
  const n = main.create('Général', 'Titre')
  main.update(n.id, { doc: para('départ') })
  await main.flush()
  const sent: SaveMsg[] = []
  const link = {
    down: false,
    save: async (m: SaveMsg) => { if (link.down) throw new Error('fenêtre principale occupée'); sent.push(m); return structuredClone(await main.receive(structuredClone(m))) },
    call: async <T,>(): Promise<T> => undefined as T,
  }
  const solo = new SoloStore(link); await solo.load()
  return { main, solo, id: n.id, link, sent }
}

describe('note ouverte dans sa propre fenêtre', () => {
  it('n’envoie que ce qui a changé, la fenêtre principale l’enregistre', async () => {
    const { main, solo, id, sent } = await pair()
    solo.update(id, { title: 'Nouveau titre' }); await solo.flush()
    expect(Object.keys(sent[0].patch!)).toEqual(['title'])
    expect(main.get(id)!.title).toBe('Nouveau titre')
    expect(text(main.get(id))).toContain('départ')
    expect(solo.isDirty(id)).toBe(false)
    const again = new NoteStore(); await again.load()
    expect(again.get(id)!.title).toBe('Nouveau titre')
  })

  it('rangée ailleurs pendant qu’on écrit : les deux changements restent', async () => {
    const { main, solo, id } = await pair()
    main.update(id, { pinned: true }); await main.flush()
    solo.update(id, { doc: para('texte tapé') }); await solo.flush()
    expect(main.get(id)!.pinned).toBe(true)
    expect(text(main.get(id))).toContain('texte tapé')
    expect(solo.get(id)!.pinned).toBe(true)
  })

  it('texte changé des deux côtés : l’autre texte est gardé dans les versions', async () => {
    const { main, solo, id } = await pair()
    main.update(id, { doc: para('venu d’un autre appareil') }); await main.flush()
    solo.update(id, { doc: para('tapé ici') }); await solo.flush()
    expect(text(main.get(id))).toContain('tapé ici')
    expect((await main.versions(id)).some((v) => text(v)!.includes('venu d’un autre appareil'))).toBe(true)
  })

  it('enregistrement refusé : la note reste à enregistrer, puis passe', async () => {
    const { main, solo, id, link } = await pair()
    link.down = true
    solo.update(id, { doc: para('précieux') }); await solo.flush()
    expect(solo.state.kind).toBe('error')
    expect(solo.isDirty(id)).toBe(true)
    link.down = false
    await solo.flush()
    expect(solo.state.kind).toBe('saved')
    expect(text(main.get(id))).toContain('précieux')
  })

  it('note supprimée pour de bon pendant la frappe : elle revient entière', async () => {
    const { main, solo, id } = await pair()
    await main.purge(id)
    solo.update(id, { doc: para('toujours là') }); await solo.flush()
    expect(main.get(id)!.title).toBe('Titre')
    expect(text(main.get(id))).toContain('toujours là')
  })
})
