// @vitest-environment happy-dom
/** Du tableau de réseau au schéma et à la configuration. */
import { describe, expect, it } from 'vitest'
import { dress, gridOf } from '../src/editor/table/dress'
import { build, configs, figure } from '../src/editor/table/net-figure'
import { readOptions } from '../src/editor/table/options'
import { shapesOf, type Seen } from '../src/editor/table/shapes'

const seen = (rows: string[][]): Seen => {
  const g = gridOf(rows.map((r, i) => r.map((text) => ({ text, head: !i, rows: 1, cols: 1, plain: true }))))
  return { g, d: dress(g, 'tr2'), o: readOptions('tr2') }
}
const ends = (s: Seen) => { const { doc } = build(s), name = (id?: string) => doc.els.find((e) => e.id === id)?.p?.name; return doc.els.filter((e) => e.t === 'line').map((e) => [name(e.a1), e.l1, name(e.a2)].join(' ')) }

describe('schéma d’un tableau', () => {
  it('une colonne « Switch » dit où va chaque câble', () => {
    expect(ends(seen([['Équipement', 'Adresse IP', 'Switch', 'Port', 'VLAN'], ['PC-1', '10.0.0.1/24', 'SW-A', 'Gi0/1', '10'], ['PC-2', '10.0.0.2/24', 'SW-B', 'Gi0/1', '10']]))).toEqual(['SW-A Gi0/1 PC-1', 'SW-B Gi0/1 PC-2'])
  })
  it('un switch dans la liste : les autres s’y branchent ; plusieurs : on ne devine pas', () => {
    const rows = [['Équipement', 'Adresse IP'], ['SW-01', '10.0.0.250/24'], ['PC-1', '10.0.0.1/24'], ['PC-2', '10.0.0.2/24']]
    expect(ends(seen(rows))).toEqual(['SW-01  PC-1', 'SW-01  PC-2'])
    expect(ends(seen([...rows, ['SW-02', '10.0.0.251/24']]))).toEqual([])
  })
  it('deux lignes pour une machine : une seule carte, deux câbles', () => {
    const s = seen([['Équipement', 'Adresse IP', 'Port SW1', 'VLAN'], ['SRV-1', '10.0.0.1/24', 'Gi0/1', '10'], ['SRV-1', '10.0.1.1/24', 'Gi0/2', '20'], ['PC-1', '10.0.0.5/24', 'Gi0/3', '10']])
    expect([...build(s).rows.values()]).toEqual([[1, 2], [3]])
    expect(ends(s).length).toBe(3)
  })
  it('une liste de ports d’un switch donne sa configuration', () => {
    const [c] = configs(seen([['Équipement', 'Port', 'VLAN', 'Notes'], ['SW-01', 'Gi0/1', '10', 'Accueil'], ['SW-01', 'Gi0/2', '20', '']]))
    expect(c.name).toBe('SW-01')
    expect(c.text).toMatch(/0\/1[\s\S]*vlan 10[\s\S]*0\/2[\s\S]*vlan 20/)
  })
  it('noms bizarres et cases vides ne cassent rien', () => {
    const f = figure(seen([['Équipement', 'Adresse IP', 'Port', 'VLAN'], ['PC <b>"1"', '10.0.0.1/24', 'Gi0/1', '10'], ['PC-2', '', '', ''], ['PC-3', '999.1.1.1', 'Gi0/2', '9999'], ['', '10.0.0.9/24', '', '']]), new Set([1]))
    expect(f.svg).not.toContain('<b>')
    expect(f.built.rows.size).toBe(3)
  })
  it('un plan d’adresses sans machines n’a pas de schéma', () => {
    expect(shapesOf(seen([['Réseau', 'Adresse IP'], ['', '10.0.0.0/24'], ['', '10.0.1.0/24']]))).toEqual([])
  })
})
