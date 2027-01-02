import { describe, it, expect, beforeEach, vi } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })
const textOf = (d: { content?: { content?: { text?: string }[] }[] }) => d.content?.[0]?.content?.[0]?.text

beforeEach(async () => {
  await db.closeDB()
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
  localStorage.clear()
})

describe('enregistrement des notes', () => {
  it("une modification est relue après redémarrage", async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'Titre')
    s.update(n.id, { doc: para('bonjour') })
    await s.flush()
    expect(s.state.kind).toBe('saved')
    await db.closeDB()
    const s2 = new NoteStore(); await s2.load()
    expect(textOf(s2.get(n.id)!.doc as never)).toBe('bonjour')
  })

  it("une version vient d'être gardée : la modification qui suit n'en ajoute pas une seconde, identique", async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'T'); s.update(n.id, { doc: para('un') }); await s.flush()
    const s2 = new NoteStore(); await s2.load()
    await s2.snapshot(n.id, 'Avant « changer partout »')
    s2.update(n.id, { doc: para('deux') }); await s2.flush()
    expect((await s2.versions(n.id)).filter((v) => textOf(v.doc as never) === 'un').map((v) => v.why)).toEqual(['Avant « changer partout »'])
  })

  it("si l'écriture échoue : erreur visible, note gardée en mémoire et dans le journal", async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'T')
    await s.flush()
    const spy = vi.spyOn(db, 'putMany').mockRejectedValue(new Error('QuotaExceededError'))
    s.update(n.id, { doc: para('précieux') })
    await s.flush()
    expect(s.state.kind).toBe('error')
    expect(s.isDirty(n.id)).toBe(true)
    expect(localStorage.getItem('trame-journal')).toContain('précieux')
    // relire la base ne doit PAS remplacer la version non enregistrée
    spy.mockRestore()
    await s.load()
    expect(textOf(s.get(n.id)!.doc as never)).toBe('précieux')
    await s.flush()
    expect(s.state.kind).toBe('saved')
    expect(localStorage.getItem('trame-journal')).toBeNull()
  })

  it('le journal de secours est rejoué au démarrage suivant', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'T')
    await s.flush()
    const spy = vi.spyOn(db, 'putMany').mockRejectedValue(new Error('fermeture'))
    s.update(n.id, { doc: para('tapé juste avant de fermer') })
    await s.flush()
    spy.mockRestore()
    await db.closeDB()
    const s2 = new NoteStore(); await s2.load()
    expect(textOf(s2.get(n.id)!.doc as never)).toBe('tapé juste avant de fermer')
    await db.closeDB()
    const s3 = new NoteStore(); await s3.load()
    expect(textOf(s3.get(n.id)!.doc as never)).toBe('tapé juste avant de fermer')
  })

  it('une frappe pendant une écriture reste à enregistrer', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'T')
    await s.flush()
    const real = db.putMany
    const spy = vi.spyOn(db, 'putMany').mockImplementationOnce(async (items) => {
      s.update(n.id, { doc: para('ab') }) // l'utilisateur tape pendant l'écriture de « a »
      return real(items)
    })
    s.update(n.id, { doc: para('a') })
    await s.flush()
    spy.mockRestore()
    expect(s.isDirty(n.id)).toBe(true)
    await s.flush()
    expect(s.isDirty(n.id)).toBe(false)
    await db.closeDB()
    const s2 = new NoteStore(); await s2.load()
    expect(textOf(s2.get(n.id)!.doc as never)).toBe('ab')
  })

  it("une version est photographiée avant la première modification, et on peut la restaurer", async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'T', para('original') as never)
    s.update(n.id, { doc: para('modifié') })
    await s.flush()
    const v = await s.versions(n.id)
    expect(v.length).toBe(1)
    expect(textOf(v[0].doc as never)).toBe('original')
    await s.restore(v[0])
    expect(textOf(s.get(n.id)!.doc as never)).toBe('original')
    const v2 = await s.versions(n.id)
    expect(v2.some((x) => x.why === 'Avant restauration' && textOf(x.doc as never) === 'modifié')).toBe(true)
  })

  it('pas de nouvelle version à chaque pause de frappe', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'T', para('0') as never)
    for (let i = 1; i < 5; i++) { s.update(n.id, { doc: para(String(i)) }); await s.flush() }
    expect((await s.versions(n.id)).length).toBe(1)
  })
})
