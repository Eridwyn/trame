/**
 * Audit 0.2.17, lot « Données » : chaque test échoue sans son correctif.
 * Rapports : audit2-rapports/donnees.md (C2, I1, M1, M2) et code.md (I1-I4, M3, tests 2, 3, 4).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Editor, type JSONContent } from '@tiptap/core'
import * as db from '../src/store/db'
import { NoteStore, JOURNAL_ORPHAN, type TextCrypt } from '../src/store/notes'
import { versionsToDrop, VersionSlots } from '../src/store/versions'
import { makeZipBackup, openZipBackup, restoreParts } from '../src/store/backup'
import { Vault } from '../src/store/vault'
import { schemaExtensions } from '../src/editor/schema'
import { canRead, loadDoc } from '../src/editor/editor'
import { EMPTY_DOC, type Note, type Version } from '../src/model'

const para = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }) as JSONContent
const DAY = 864e5
async function wipe() {
  await db.closeDB()
  db.setKey(null)
  await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
}
/** Les magasins ouverts par un essai : leur enregistrement différé (250 ms) ne doit pas tomber dans la base de l'essai suivant. */
const stores: NoteStore[] = []
const newStore = () => { const s = new NoteStore(); stores.push(s); return s }
beforeEach(async () => { await wipe(); localStorage.clear() })
afterEach(async () => { for (const s of stores.splice(0)) { s.readOnly = false; await s.flush() } })
afterEach(() => { vi.restoreAllMocks() })

/** Chiffrement factice : « E: » + texte ; tout le reste est illisible (autre coffre). */
const fakeCrypt = (tag = 'A'): TextCrypt => ({
  sealText: async (s) => `${tag}:${s}`,
  openText: async (s) => { if (!s.startsWith(`${tag}:`)) throw new Error('autre coffre'); return s.slice(tag.length + 1) },
})

describe('voie de sauvetage pendant la frappe (C2, M2)', () => {
  it('horloge en avance ailleurs : la note écrite ici est quand même plus récente', async () => {
    const s = newStore(); await s.load()
    const n = s.create('Général', 'T', para('départ')); await s.flush()
    // un autre appareil, horloge 10 min en avance, a écrit la note (synchro) sans que la mémoire le sache
    const there: Note = { ...s.get(n.id)!, doc: para('écrit sur B'), updated: Date.now() + 10 * 60_000 }
    await db.put('notes', there)
    s.update(n.id, { doc: para('tapé sur A') }); await s.flush()
    const stored = (await db.get<Note>('notes', n.id))!
    expect(stored.updated).toBeGreaterThan(there.updated)
    expect(s.get(n.id)!.updated).toBe(stored.updated)
    expect((await s.versions(n.id)).some((v) => JSON.stringify(v.doc).includes('écrit sur B'))).toBe(true)
  })

  it('corbeille, dossier, épingle changés ailleurs (et pas ici) sont gardés', async () => {
    const s = newStore(); await s.load()
    const n = s.create('Général', 'T', para('départ')); await s.flush()
    const t = Date.now()
    await db.put('notes', { ...s.get(n.id)!, folder: 'Ailleurs', trashed: t, pinned: true, updated: s.get(n.id)!.updated + 5 } satisfies Note)
    s.update(n.id, { doc: para('tapé ici') }); await s.flush()
    const stored = (await db.get<Note>('notes', n.id))!
    expect([stored.folder, stored.trashed, stored.pinned]).toEqual(['Ailleurs', t, true])
    expect(JSON.stringify(stored.doc)).toContain('tapé ici')
    expect(s.get(n.id)!.trashed).toBe(t)
  })

  it('un changement fait ici l’emporte sur celui d’ailleurs', async () => {
    const s = newStore(); await s.load()
    const n = s.create('Général', 'T', para('départ')); await s.flush()
    await db.put('notes', { ...s.get(n.id)!, folder: 'Ailleurs', updated: s.get(n.id)!.updated + 5 } satisfies Note)
    s.update(n.id, { folder: 'Ici' }); await s.flush()
    expect((await db.get<Note>('notes', n.id))!.folder).toBe('Ici')
  })
})

describe('rechargement après synchro pendant la frappe (I1)', () => {
  it('la note en cours de frappe n’est pas remplacée ; la version d’ailleurs va dans l’historique', async () => {
    const s = newStore(); await s.load()
    const n = s.create('Général', 'T', para('départ')); await s.flush()
    // la synchro apporte la version de B pendant que A tape (frappe pas encore copiée dans la mémoire)
    await db.put('notes', { ...s.get(n.id)!, doc: para('écrit sur B'), updated: Date.now() + 1000 } satisfies Note)
    let typing = true
    s.isEditing = (id) => typing && id === n.id
    await s.reload([n.id])
    expect(JSON.stringify(s.get(n.id)!.doc)).toContain('départ')
    // la frappe arrive (basée sur l'ancien texte)
    typing = false
    s.update(n.id, { doc: para('départ + frappe de A') }); await s.flush()
    const all = JSON.stringify((await s.versions(n.id)).map((v) => v.doc)) + JSON.stringify((await db.get<Note>('notes', n.id))!.doc)
    expect(all).toContain('écrit sur B')
    expect(all).toContain('frappe de A')
  })
})

describe('journal de secours (code.md I1, I2, test 4)', () => {
  it('un journal chiffré d’un autre coffre survit à un enregistrement réussi, mis de côté et signalé', async () => {
    localStorage.setItem('trame-journal-enc', 'B:{"x":"modif de l’autre coffre"}')
    const s = newStore(); s.crypt = fakeCrypt('A')
    const seen = vi.fn(); s.onOrphan = seen
    await s.load()
    const n = s.create('Général', 'T', para('a')); await s.flush()
    s.update(n.id, { doc: para('b') }); await s.flush()
    expect(s.state.kind).toBe('saved')
    expect(localStorage.getItem(JOURNAL_ORPHAN)).toBe('B:{"x":"modif de l’autre coffre"}')
    expect(s.orphanJournals()).toEqual([JOURNAL_ORPHAN])
    expect(seen).toHaveBeenCalled()
  })

  it('un journal en clair abîmé n’est jamais effacé', async () => {
    localStorage.setItem('trame-journal', '{abîmé')
    const s = newStore(); await s.load()
    const n = s.create('Général', 'T', para('a')); await s.flush()
    s.update(n.id, { doc: para('b') }); await s.flush()
    expect(localStorage.getItem(JOURNAL_ORPHAN)).toBe('{abîmé')
  })

  it('rejeu : si la version ne peut pas être écrite, le journal est gardé et l’erreur affichée', async () => {
    const s = newStore(); await s.load()
    const n = s.create('Général', 'T', para('dans la base')); await s.flush()
    const old: Note = { ...s.get(n.id)!, doc: para('journal précieux'), updated: s.get(n.id)!.updated - 1000 }
    localStorage.setItem('trame-journal', JSON.stringify({ [n.id]: old }))
    const spy = vi.spyOn(db, 'put').mockRejectedValue(new Error('quota'))
    const s2 = newStore(); await s2.load()
    spy.mockRestore()
    expect(localStorage.getItem('trame-journal')).toContain('journal précieux')
    expect(s2.state.kind).toBe('error')
    // au lancement suivant, ça passe : la version est écrite et le journal vidé
    const s3 = newStore(); await s3.load()
    expect((await s3.versions(n.id)).some((v) => JSON.stringify(v.doc).includes('journal précieux'))).toBe(true)
    expect(localStorage.getItem('trame-journal')).toBeNull()
  })

  it('rejeu : une version déjà présente à la même heure n’est pas écrasée', async () => {
    const s = newStore(); await s.load()
    const n = s.create('Général', 'T', para('dans la base')); await s.flush()
    const t = s.get(n.id)!.updated - 1000
    await db.put('versions', { noteId: n.id, t, title: 'T', doc: para('version existante'), why: 'Avant modification' } satisfies Version)
    localStorage.setItem('trame-journal', JSON.stringify({ [n.id]: { ...s.get(n.id)!, doc: para('journal'), updated: t } }))
    const s2 = newStore(); await s2.load()
    const vs = JSON.stringify((await s2.versions(n.id)).map((v) => v.doc))
    expect(vs).toContain('version existante')
    expect(vs).toContain('journal')
  })

  it('fermeture, coffre ouvert : le journal chiffré préparé est écrit sans attendre', async () => {
    const s = newStore(); s.crypt = fakeCrypt('A'); await s.load()
    const n = s.create('Général', 'T', para('a')); await s.flush()
    vi.spyOn(db, 'putMany').mockImplementation(() => new Promise(() => {})) // l'écriture ne finit jamais
    s.update(n.id, { doc: para('tapé avant de fermer') })
    await new Promise((r) => setTimeout(r, 20)) // le temps de préparer (chiffrer) le journal
    expect(s.writeJournalNow()).toBe(true)
    expect(localStorage.getItem('trame-journal-enc')).toContain('tapé avant de fermer')
    expect(localStorage.getItem('trame-journal-enc')!.startsWith('A:')).toBe(true)
  })
})

describe('note venue d’une version plus récente de Trame (code.md I4, test 2)', () => {
  const futur: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'texte gardé' }] }, { type: 'blocDuFutur', attrs: { x: 1 } }] }
  let ed: Editor
  beforeEach(() => { ed = new Editor({ extensions: schemaExtensions() }) })
  afterEach(() => ed.destroy())

  it('l’éditeur ne la vide pas : copie lisible affichée, signalée comme illisible', () => {
    expect(canRead(ed.schema, futur)).toBe(false)
    expect(loadDoc(ed, futur)).toBe(false)
    const shown = JSON.stringify(ed.getJSON())
    expect(shown).toContain('texte gardé')
    expect(shown).toContain('blocDuFutur')
    expect(loadDoc(ed, para('normal'))).toBe(true)
  })

  it('le store refuse un document vide par-dessus elle', async () => {
    const s = newStore(); await s.load()
    s.unreadable = (d) => !canRead(ed.schema, d)
    const n = s.create('Général', 'T', futur); await s.flush()
    s.update(n.id, { doc: EMPTY_DOC }); await s.flush()
    expect(JSON.stringify((await db.get<Note>('notes', n.id))!.doc)).toContain('blocDuFutur')
    // une note lisible, elle, peut être vidée
    const m = s.create('Général', 'U', para('x')); await s.flush()
    s.update(m.id, { doc: EMPTY_DOC }); await s.flush()
    expect((await db.get<Note>('notes', m.id))!.doc).toEqual(EMPTY_DOC)
  })
})

describe('restauration d’un .zip dans un navigateur vierge (code.md I2, I3, test 3)', () => {
  const FAST = { m: 256, t: 1, p: 1 }
  const newVault = async () => { const v = new Vault(); v.kdfParams = FAST; await v.init(); return v }

  it('retrouve partages, modules, modèles, journal des dossiers et dessins', async () => {
    const v = await newVault(); await v.create('pw')
    const s = newStore(); await s.load()
    s.create('Général', 'A', para('a')); await s.flush()
    const meta: Record<string, unknown> = {
      partages: { list: [{ id: 'l1', host: 'h', src: 's', updated: 1 }] },
      modules: { profile: 'perso', on: ['web'], t: 5 },
      templates: { list: [{ id: 't1', name: 'Modèle', body: 'x', updated: 3 }] },
      'folders:log': { Vieux: { t: 9, del: true } },
      'ink:inkLib': { a: 1 },
    }
    for (const [k, x] of Object.entries(meta)) await db.put('meta', x, k)
    const bytes = await (await makeZipBackup(v)).arrayBuffer()
    await wipe(); localStorage.clear()
    const other = await newVault(); await other.create('autre')
    const c = await openZipBackup(new Blob([bytes]), other, 'pw')
    if (typeof c === 'string') throw new Error(c)
    await c.restore()
    for (const [k, x] of Object.entries(meta)) expect(await db.get('meta', k)).toEqual(x)
  })

  it('fusionne avec les réglages déjà là au lieu de les remplacer', async () => {
    await db.put('meta', { list: [{ id: 'ici', host: 'h', src: 's', updated: 1 }] }, 'partages')
    await restoreParts({ notes: [], versions: [], assets: [], folders: [], meta: { partages: { list: [{ id: 'là', host: 'h', src: 's', updated: 1 }] } } })
    const ids = (await db.get<{ list: { id: string }[] }>('meta', 'partages'))!.list.map((l) => l.id).sort()
    expect(ids).toEqual(['ici', 'là'])
  })

  it('une version déjà présente à la même heure n’est pas écrasée', async () => {
    await db.put('versions', { noteId: 'n1', t: 100, title: 'ici', doc: para('version d’ici'), why: 'Avant modification' } satisfies Version)
    await restoreParts({ notes: [], versions: [{ noteId: 'n1', t: 100, title: 'zip', doc: para('version du zip'), why: 'Avant modification' }], assets: [], folders: [], meta: {} })
    const vs = JSON.stringify(await db.getAllByIndex<Version>('versions', 'byNote', 'n1'))
    expect(vs).toContain('version d’ici')
    expect(vs).toContain('version du zip')
    // restaurer deux fois la même sauvegarde n'ajoute rien
    await restoreParts({ notes: [], versions: [{ noteId: 'n1', t: 100, title: 'zip', doc: para('version du zip'), why: 'Avant modification' }], assets: [], folders: [], meta: {} })
    expect((await db.getAllByIndex<Version>('versions', 'byNote', 'n1')).length).toBe(2)
  })
})

describe('historique éclairci automatiquement', () => {
  const now = new Date(2026, 11, 16, 12).getTime()
  const v = (ageDays: number, why = 'Avant modification', saved?: number): Version => ({ noteId: 'n', t: now - ageDays * DAY, title: '', doc: para(String(ageDays)), why, ...(saved ? { saved } : {}) })
  const kept = (list: Version[]) => { const drop = new Set(versionsToDrop(list, now)); return list.filter((x) => !drop.has(x)) }

  it('tout sur 24 h, un par jour jusqu’à 1 mois, un par semaine jusqu’à 3 mois, rien au-delà', () => {
    const recent = [0.01, 0.2, 0.5, 0.9].map((d) => v(d))
    const sameDay = [3.1, 3.2, 3.3].map((d) => v(d)) // trois versions le même jour (il y a 3 jours)
    const sameWeek = [45, 45.5, 46].map((d) => v(d))
    const old = [100, 200, 400].map((d) => v(d))
    const k = kept([...recent, ...sameDay, ...sameWeek, ...old])
    for (const x of recent) expect(k).toContain(x)
    expect(k.filter((x) => sameDay.includes(x))).toEqual([sameDay[0]]) // la plus récente du jour
    expect(k.filter((x) => sameWeek.includes(x)).length).toBe(1)
    expect(k.filter((x) => old.includes(x))).toEqual([])
  })

  it('versions de sauvetage gardées 30 jours (date d’enregistrement, pas l’heure de la note)', () => {
    const conflicts = [2.1, 2.2, 2.3].map((d) => v(d, 'Conflit avec un autre appareil'))
    const fromBackup = v(400, 'Depuis une sauvegarde', now - 5 * DAY) // note vieille de 400 jours, sauvée il y a 5 jours
    const oldRescue = [40.1, 40.2].map((d) => v(d, 'Conflit'))
    const k = kept([v(0.1), ...conflicts, fromBackup, ...oldRescue])
    for (const x of conflicts) expect(k).toContain(x)
    expect(k).toContain(fromBackup)
    expect(k.filter((x) => oldRescue.includes(x)).length).toBe(1) // au-delà de 30 jours : règle normale
  })

  it('la version la plus récente de la note est toujours gardée', () => {
    const only = [v(300), v(500)]
    expect(kept(only)).toEqual([only[0]])
  })

  it('heures libres : jamais deux versions sur la même clé', () => {
    const s = new VersionSlots([v(1)])
    const t = now - DAY
    expect(s.take('n', t)).toBe(t + 1)
    expect(s.take('n', t)).toBe(t + 2)
    expect(s.take('autre', t)).toBe(t)
  })
})
