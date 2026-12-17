import { describe, it, expect } from 'vitest'
import { BUILTINS } from '../src/templates/builtins'
import { templateVars, fillText, fillDoc, instantiate, initialValues, isoWeek, autoValues, userTemplates, isTemplateFolder, noteTitle } from '../src/templates/templates'
import type { Note } from '../src/model'
import type { App } from '../src/ui/app'

describe('modèles de note', () => {
  it('trouve les champs du titre et du texte, sans doublon', () => {
    const tp = BUILTINS.find((t) => t.id === 'builtin:tp')!
    const names = templateVars(tp).map((v) => v.name)
    expect(names.slice(0, 2)).toEqual(['sujet', 'date'])
    expect(names).toContain('objectif')
    expect(new Set(names).size).toBe(names.length)
  })
  it('remplit les champs ; un champ vide ou du code qui y ressemble reste tel quel', () => {
    expect(fillText('Hôte {hôte}, salle {salle=B2}', { hôte: 'SW1', salle: '' })).toBe('Hôte SW1, salle {salle=B2}')
    expect(fillText('Get-Item {Get-Item} {{x}}', {})).toBe('Get-Item {Get-Item} {{x}}')
  })
  it('remplit le document sans toucher au modèle', () => {
    const eq = BUILTINS.find((t) => t.id === 'builtin:equipement')!
    const before = JSON.stringify(eq.doc)
    const { title, doc } = instantiate(eq, { hôte: 'SW-CORE', ip: '10.0.0.1', type: 'Switch' })
    expect(title).toBe('SW-CORE')
    expect(JSON.stringify(doc)).toContain('10.0.0.1')
    expect(JSON.stringify(doc)).toContain('{vlan}')
    expect(JSON.stringify(eq.doc)).toBe(before)
  })
  it('ne laisse jamais de nœud texte vide', () => {
    const d = fillDoc({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '{a}' }] }] }, { a: 'x' })
    expect(d.content![0].content![0].text).toBe('x')
  })
  it('valeurs de départ : défaut du champ, sinon valeur automatique', () => {
    const d = new Date(2026, 11, 17, 9, 5)
    const v = initialValues([{ name: 'date', def: '', choices: null }, { name: 'salle', def: 'B2', choices: null }, { name: 'état', def: 'En cours', choices: ['En cours', 'Fait'] }], d)
    expect(v).toEqual({ date: '17/12/2026', salle: 'B2', état: 'En cours' })
    expect(autoValues(d)['note-du-jour']).toBe('2026-12-17 · jeudi 17 décembre')
    expect(isoWeek(new Date(2026, 0, 1))).toBe(1)
    expect(isoWeek(new Date(2027, 0, 1))).toBe(53)
  })
  it('modèles de l’utilisateur = notes du dossier Modèles', () => {
    const n = (folder: string, title: string, extra: Partial<Note> = {}): Note => ({ id: title, title, folder, doc: { type: 'doc' }, created: 0, updated: 0, pinned: false, ...extra })
    const list = userTemplates([n('Modèles', 'B'), n('Modèles / Réseau', 'A', { tplFolder: 'Formation', tplTitle: '{hôte}' }), n('Cours', 'C'), n('Modèles', 'D', { trashed: 1 })])
    expect(list.map((t) => t.name)).toEqual(['A', 'B'])
    expect(list[0]).toMatchObject({ folder: 'Formation', title: '{hôte}' })
    expect(isTemplateFolder('Modèles2')).toBe(false)
  })
})

import { Node as PMNode } from '@tiptap/pm/model'
import { noteSchema } from '../src/migration/legacy'
describe('modèles fournis', () => {
  it('sont des documents valides pour l’éditeur', () => {
    const schema = noteSchema()
    for (const t of BUILTINS) {
      const n = PMNode.fromJSON(schema, t.doc)
      expect(() => n.check(), t.name).not.toThrow()
      const filled = PMNode.fromJSON(schema, instantiate(t, initialValues(templateVars(t))).doc)
      expect(() => filled.check(), t.name).not.toThrow()
    }
  })
})

describe('modèles : corrections de l’audit 0.3.0', () => {
  const para = (...content: object[]) => ({ type: 'paragraph', content })
  const txt = (text: string, bold = false) => ({ type: 'text', text, ...(bold ? { marks: [{ type: 'bold' }] } : {}) })
  it('un champ coupé par une mise en forme est trouvé et rempli', () => {
    const doc = { type: 'doc', content: [para(txt('Hôte : '), txt('{hô', true), txt('te} fin'))] }
    expect(templateVars({ title: '', doc }).map((v) => v.name)).toEqual(['hôte'])
    const d = fillDoc(doc, { hôte: 'SW1' })
    expect(d.content![0].content).toEqual([txt('Hôte : '), txt('SW1', true), txt(' fin')])
    // champ vide : le texte et sa mise en forme restent tels quels
    expect(fillDoc(doc, { hôte: '' })).toEqual(doc)
  })
  it('du code dans un bloc de code n’est pas un champ ; un vrai champ y est rempli', () => {
    const doc = { type: 'doc', content: [
      para(txt('Salle {salle}')),
      { type: 'codeBlock', attrs: { language: 'powershell' }, content: [txt('Get-ChildItem | %{Get-Item} ; echo ${HOSTNAME} {PATH}\nhostname {salle}\nping {cible}')] },
    ] }
    expect(templateVars({ title: '', doc }).map((v) => v.name)).toEqual(['salle', 'cible'])
    const code = fillDoc(doc, { salle: 'B204', cible: '10.0.0.1', HOSTNAME: 'x', PATH: 'y', 'Get-Item': 'z' }).content![1].content![0].text
    expect(code).toBe('Get-ChildItem | %{Get-Item} ; echo ${HOSTNAME} {PATH}\nhostname B204\nping 10.0.0.1')
  })
  it('{Date}, {DATE}, {Année} remplis avec les valeurs automatiques (note du jour)', () => {
    const d = new Date(2026, 11, 17)
    const doc = { type: 'doc', content: [para(txt('{Date} / {DATE} / {Année} / {date-iso}'))] }
    expect(fillDoc(doc, autoValues(d)).content![0].content![0].text).toBe('17/12/2026 / 17/12/2026 / 2026 / 2026-12-17')
    expect(fillText('{Date}', autoValues(d))).toBe('17/12/2026')
    expect(initialValues([{ name: 'Date', def: '', choices: null }], d)).toEqual({ Date: '17/12/2026' })
  })
  it('titre : un champ laissé vide ne reste pas en accolades', () => {
    const eq = BUILTINS.find((t) => t.id === 'builtin:equipement')!
    expect(instantiate(eq, { hôte: '' }).title).toBe('Sans titre — Fiche équipement')
    const tp = BUILTINS.find((t) => t.id === 'builtin:tp')!
    expect(instantiate(tp, { sujet: '', date: '17/12/2026' }).title).toBe('TP · 17/12/2026')
    const pr = BUILTINS.find((t) => t.id === 'builtin:procedure')!
    expect(instantiate(pr, { sujet: '' }).title).toBe('Procédure')
    expect(noteTitle({ title: '{a} {{b}}', name: 'X' }, { a: 'A' })).toBe('A {{b}}')
  })
  it('fillDoc ne touche pas au modèle (une seule copie)', () => {
    const doc = { type: 'doc', content: [para(txt('{a}', true))] }
    const before = JSON.stringify(doc)
    const d = fillDoc(doc, { a: 'x' })
    expect(JSON.stringify(doc)).toBe(before)
    expect(d.content![0].content![0]).not.toBe(doc.content[0].content[0])
  })
})

describe('créer un modèle ou la note « À faire » : pas de version inutile', () => {
  it('personnaliser, enregistrer comme modèle, première tâche : aucune version « Avant modification »', async () => {
    const db = await import('../src/store/db')
    const { NoteStore } = await import('../src/store/notes')
    const { customize } = await import('../src/templates/ui')
    const { addTask } = await import('../src/calendar/ui')
    await db.closeDB()
    await new Promise<void>((r) => { const q = indexedDB.deleteDatabase(db.DB_NAME); q.onsuccess = q.onerror = () => r() })
    const store = new NoteStore(); await store.load()
    await store.setFolders(['Général'])
    const app = {
      store, readOnly: false, atHome: true, current: null,
      roomToWrite: () => true, commitEditor: () => {}, open: () => {},
      allFolders: () => store.folders, home: { render: () => {} },
    } as unknown as App
    await customize(app, BUILTINS.find((t) => t.id === 'builtin:journal')!)
    expect(await addTask(app, 'Rendre le TP', '2026-12-20')).toBe(true)
    await store.flush()
    const tpl = store.active.find((n) => n.folder === 'Modèles')!
    expect(tpl).toMatchObject({ title: 'Journal du jour', tplTitle: '{note-du-jour}', tplFolder: 'Journal' })
    const todo = store.active.find((n) => n.title === 'À faire')!
    expect(JSON.stringify(todo.doc)).toContain('Rendre le TP 📅 2026-12-20')
    expect(await db.getAll('versions')).toHaveLength(0)
    // relu depuis la base : les réglages du modèle ont bien été écrits avec la création
    await db.closeDB()
    const s2 = new NoteStore(); await s2.load()
    expect(s2.get(tpl.id)).toMatchObject({ tplTitle: '{note-du-jour}', tplFolder: 'Journal' })
  })
})
