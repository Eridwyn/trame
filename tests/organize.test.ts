import { describe, it, expect } from 'vitest'
import { candidates, buildRequest, parsePlan, MAX_NOTES } from '../src/ai/organize'
import type { Note } from '../src/model'

const n = (id: string, folder: string, title: string, text = '', updated = 1): Note => ({ id, title, folder, created: 0, updated, pinned: false, doc: { type: 'doc', content: text ? [{ type: 'paragraph', content: [{ type: 'text', text }] }] : [] } })

describe('ranger mes notes', () => {
  const notes = [n('a', 'Général', 'VLAN Cisco', 'vlan 10 name COMPTA', 3), n('b', 'Réseau', 'OSPF'), n('c', 'Modèles', 'Fiche'), n('d', 'Journal', '2026-12-17'), n('e', 'Réseau / Labo', 'TP', '', 2), n('f', 'Général', 'Vieille', '', 0)]
  it('modèles et journal ne bougent jamais ; portée = dossier et sous-dossiers', () => {
    expect(candidates(notes, null).map((x) => x.id)).toEqual(['a', 'e', 'b', 'f'])
    expect(candidates(notes, 'Réseau').map((x) => x.id)).toEqual(['e', 'b'])
    const many = Array.from({ length: MAX_NOTES + 20 }, (_, i) => n(String(i), 'X', 't' + i, '', i))
    expect(candidates(many, null)).toHaveLength(MAX_NOTES)
  })
  it('demande : titres, dossiers, début du texte', () => {
    const list = candidates(notes, null)
    const r = buildRequest(list, ['Général', 'Réseau', 'Modèles', 'Journal'], null)
    expect(r).toContain('1. [Général] VLAN Cisco — vlan 10 name COMPTA')
    expect(r).toContain('Dossiers existants : Général ; Réseau')
    expect(r).not.toContain('Modèles')
  })
  it('lit le plan, écarte l’invalide', () => {
    const list = candidates(notes, null)
    const raw = 'Voici :\n```json\n' + JSON.stringify({ explication: 'ok', dossiers: ['Réseau/Cisco', 'Modèles', 'Journal / X'], deplacements: [{ note: 1, vers: 'Réseau /Cisco' }, { note: 1, vers: 'Autre' }, { note: 3, vers: 'Réseau' }, { note: 2, vers: 'Modèles' }, { note: 42, vers: 'A' }, { note: 4, vers: '' }] }) + '\n```'
    const p = parsePlan(raw, list)
    expect(p.moves).toEqual([{ id: 'a', from: 'Général', to: 'Réseau / Cisco', title: 'VLAN Cisco' }])
    expect(p.folders).toEqual(['Réseau / Cisco'])
    expect(p.why).toBe('ok')
    expect(() => parsePlan('désolé', list)).toThrow(/illisible/)
  })
})
