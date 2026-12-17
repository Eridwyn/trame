import { describe, it, expect } from 'vitest'
import { BUILTINS, templateVars, fillText, fillDoc, instantiate, initialValues, isoWeek, autoValues, userTemplates, isTemplateFolder } from '../src/templates/templates'
import type { Note } from '../src/model'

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
