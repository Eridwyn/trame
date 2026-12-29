import { describe, expect, it } from 'vitest'
import { gridOf, rolesOf } from '../src/editor/table/dress'
import { readOptions } from '../src/editor/table/options'
import { checksOf, fillBelow, nextValue } from '../src/editor/table/network'

const make = (...rows: string[][]) => { const g = gridOf(rows.map((r, i) => r.map((text) => ({ text, head: !i, rows: 1, cols: 1, plain: true })))); return { g, roles: rolesOf(g, readOptions('tr2')) } }
const next = (row: number, col: number, ...rows: string[][]) => { const { g, roles } = make(...rows); return nextValue(g, roles, [], row, col) }
const checks = (...rows: string[][]) => { const { g, roles } = make(...rows); return checksOf(g, roles).map((c) => [c.row, c.title, c.fix?.value ?? null]) }
const H = ['Équipement', 'Adresse IP', 'Port', 'VLAN']

describe('valeur suivante, en gris', () => {
  const rows = [H, ['SRV-1', '192.168.10.11/24', 'Gi0/1', '10'], ['PC-02', '192.168.20.2/24', 'Gi0/2', '20'], ['SRV-2', '', '', ''], ['', '', '', '']]
  it('suit les machines de la même famille, et le port libre', () => {
    expect([1, 2].map((c) => next(3, c, ...rows))).toEqual(['192.168.10.12/24', 'Gi0/3'])
    expect(next(4, 0, ...rows)).toBe('SRV-3')
    expect(next(4, 1, ...rows.slice(0, 3), ['SRV-2', '192.168.10.12/24', '', ''], ['', '', '', ''])).toBe('192.168.10.13/24')
  })
  it('le VLAN vient du réseau de la ligne', () => expect(next(3, 3, ...rows.slice(0, 3), ['X', '192.168.10.40/24', 'Gi0/3', ''])).toBe('10'))
  it('saute les adresses prises, s’arrête quand le réseau est plein', () => {
    expect(next(3, 0, ['IP'], ['10.0.0.1/30'], ['10.0.0.2/30'], [''])).toBeNull()
    expect(next(3, 0, ['IP'], ['10.0.0.1'], ['10.0.0.2'], [''])).toBe('10.0.0.3')
  })
  it('hors réseau : seulement une suite nette, jamais une note, un prix ou un nom', () => {
    expect(next(3, 0, ['Séance', 'Sujet'], ['TP 1', 'a'], ['TP 2', 'b'], ['', ''])).toBe('TP 3')
    expect(next(3, 0, ['N°', 'Sujet'], ['1', 'a'], ['2', 'b'], ['', ''])).toBe('3')
    for (const [t, a, b] of [['Note', '12', '13'], ['Prix', '10 €', '11 €'], ['Élève', 'Léa', 'Karim'], ['Matière', 'Maths', 'Maths']]) expect(next(3, 0, [t, 'x'], [a, 'x'], [b, 'x'], ['', '']), t).toBeNull()
    expect(next(2, 0, ['Séance', 'x'], ['TP 1', 'x'], ['', ''])).toBeNull()
  })
})

it('remplir en dessous : jusqu’à la prochaine case remplie, sans reprendre une adresse', () => {
  const { g, roles } = make(H, ['PC-1', '10.0.0.20/24', '', ''], ['PC-2', '10.0.0.11/24', '', ''], ['', '', '', ''], ['', '', '', ''], ['SRV-1', '10.0.0.12/24', '', ''])
  expect(fillBelow(g, roles, [], 1)).toEqual([{ row: 3, text: '10.0.0.13/24' }, { row: 4, text: '10.0.0.14/24' }])
  expect(fillBelow(g, roles, [], 2)).toEqual([])
})

describe('points à vérifier', () => {
  it('même adresse, adresse impossible, même port, mauvais VLAN', () => {
    expect(checks(H, ['SRV-1', '192.168.10.11/24', 'Gi0/1', '10'], ['SRV-2', '192.168.10.11/24', 'Gi0/2', '10'], ['PC-1', '192.168.10.300/24', 'Gi0/2', '10'], ['PC-2', '192.168.10.20/24', 'Gi0/4', '20'])).toEqual([
      [2, 'SRV-2 et SRV-1 ont la même adresse', '192.168.10.12/24'], [3, 'L’adresse de PC-1 n’existe pas', null], [3, 'PC-1 et SRV-2 sont sur le même port', 'Gi0/3'], [4, 'PC-2 n’est pas dans le bon VLAN', '10'],
    ])
  })
  it('pas de fausse alerte', () => {
    // un port par ligne, sur deux switchs
    expect(checks(['Switch', 'Port', 'VLAN'], ['SW1', 'Gi0/1', '10'], ['SW1', 'Gi0/2', '10'], ['SW2', 'Gi0/1', '20'])).toEqual([])
    expect(checks(['Équipement', 'Switch', 'Port'], ['PC-1', 'SW1', 'Gi0/1'], ['PC-2', 'SW2', 'Gi0/1'])).toEqual([])
    // la passerelle est la même pour tous, un réseau n'est pas une machine
    expect(checks(['Poste', 'Adresse IP', 'Passerelle'], ['PC-1', '10.0.0.1/24', '10.0.0.254'], ['PC-2', '10.0.0.2/24', '10.0.0.254'])).toEqual([])
    expect(checks(['Réseau', 'VLAN'], ['10.0.0.0/24', '10'], ['10.0.0.0/24', '20'])).toEqual([])
    // un contre un : on ne sait pas lequel a raison
    expect(checks(H, ['PC-1', '10.0.0.1/24', 'Gi0/1', '10'], ['PC-2', '10.0.0.2/24', 'Gi0/2', '20'])).toEqual([])
    expect(checks(['Article', 'Prix'], ['a', '10'], ['a', '10'])).toEqual([])
  })
})
