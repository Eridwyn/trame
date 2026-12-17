/**
 * Audit 0.3.0 (données) : deux pertes de frappe/écrasements corrigés.
 * 1. Une écriture plus ancienne qui se termine ne retire plus du journal de secours une note retapée entre-temps.
 * 2. L'onglet en lecture seule n'écrit plus rien (ni note, ni dossier, ni journal) : avant, un renommage de
 *    dossier fait dans cet onglet remplaçait le texte récent par sa copie périmée.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import * as db from '../src/store/db'
import { NoteStore } from '../src/store/notes'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as never
const textOf = (d: unknown) => JSON.stringify(d)

beforeEach(async () => {
  await db.closeDB()
  db.setKey(null)
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
  localStorage.clear()
})
afterEach(() => { vi.restoreAllMocks() })

describe('journal de secours', () => {
  it('une note retapée pendant une écriture reste dans le journal jusqu’à son écriture', async () => {
    const s = new NoteStore(); await s.load()
    const n = s.create('Général', 'T'); await s.flush()
    const real = db.putMany
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    let call = 0
    vi.spyOn(db, 'putMany').mockImplementation(async (items) => {
      call++
      if (call === 1) { await gate; return real(items) } // 1re écriture (S1) lente
      return new Promise<void>(() => {}) // 2e écriture (S2) : la page est tuée avant
    })
    s.update(n.id, { doc: para('S1') })
    void s.flush()
    await new Promise((r) => setTimeout(r, 5))
    s.update(n.id, { doc: para('S2 tapé juste avant de quitter') })
    expect(s.writeJournalNow()).toBe(true) // fermeture / arrière-plan
    void s.flush()
    release()
    await new Promise((r) => setTimeout(r, 50))
    expect(localStorage.getItem('trame-journal')).toContain('S2')
    vi.restoreAllMocks()
    await db.closeDB()
    const s2 = new NoteStore(); await s2.load() // « redémarrage »
    expect(textOf(s2.get(n.id)!.doc)).toContain('S2')
  })
})

describe('onglet en lecture seule', () => {
  it('ne remplace pas le texte récent par sa copie périmée', async () => {
    const W = new NoteStore(); await W.load()
    const n = W.create('Cours', 'N', para('ancien')); await W.flush()
    const RO = new NoteStore(); RO.readOnly = true; await RO.load()
    let refused = 0
    RO.onReadOnly = () => { refused++ }
    W.update(n.id, { doc: para('NOUVEAU texte') }); await W.flush()
    RO.update(n.id, { folder: 'Cours renommé' }); await RO.flush()
    await RO.setFolders([...RO.folders, 'Autre'])
    expect(() => RO.create('Cours', 'x')).toThrow(/Lecture seule/)
    const inDb = await db.get<{ folder: string; doc: unknown }>('notes', n.id)
    expect(textOf(inDb!.doc)).toContain('NOUVEAU')
    expect(inDb!.folder).toBe('Cours')
    expect(await db.get<string[]>('meta', 'folders') ?? []).not.toContain('Autre')
    expect(refused).toBe(3)
  })

  it('ne rejoue pas le journal de secours de l’onglet qui écrit ; il le rejoue en devenant celui qui écrit', async () => {
    const W = new NoteStore(); await W.load()
    const n = W.create('Cours', 'N', para('base')); await W.flush()
    W.update(n.id, { doc: para('dans le journal') })
    expect(W.writeJournalNow()).toBe(true)
    const RO = new NoteStore(); RO.readOnly = true; await RO.load()
    expect(textOf(RO.get(n.id)!.doc)).toContain('base')
    expect(localStorage.getItem('trame-journal')).toContain('dans le journal')
    expect(RO.writeJournalNow()).toBe(true)
    RO.readOnly = false; await RO.load() // l'autre onglet s'est fermé
    expect(textOf(RO.get(n.id)!.doc)).toContain('dans le journal')
  })
})
