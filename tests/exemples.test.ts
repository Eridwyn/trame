import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { issuesOf } from '../src/drawing/net/issues'
import { CASES, NETS } from '../src/drawing/net/exemples'
import { propose } from '../src/drawing/net/propose'
import type { InkDoc } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const make = (t: string) => { const d: InkDoc = { els: [], u: 1 }, r = fromText(d, kind, t); applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh)); return { d, errors: r.errors } }

describe('les exemples de l’aide-mémoire marchent', () => {
  for (const c of CASES) for (const x of c.list) it(x.t, () => { const { d, errors } = make(x.t); expect(errors).toEqual([]); expect(d.els.length).toBeGreaterThan(0) })
  it('tous à la suite dans le même schéma', () => expect(make(CASES.flatMap((c) => c.list.map((x) => x.t)).join('\n')).errors).toEqual([]))
  for (const n of NETS) it(`« ${n.name} » : rien à corriger, et stable`, () => {
    const { d, errors } = make(n.t)
    expect(errors).toEqual([])
    expect(issuesOf(d, kind).map((x) => x.msg)).toEqual([])
    const s = JSON.stringify(d.els), t = toText(d, kind)
    expect(fromText(d, kind, t, t).errors).toEqual([])
    expect(JSON.stringify(d.els)).toBe(s)
  })
})

describe('mots proposés', () => {
  const { d } = make(NETS.find((n) => n.id === 'vlan')!.t), w = (l: string) => propose(d, kind, l).tips.map((x) => x.w)
  it('suivent ce qui est écrit', () => {
    expect(w('')).toContain('vlan')
    expect(w('PC-9 > ')).toEqual(expect.arrayContaining(['SW1', 'R1']))
    expect(w('PC-9 > S')).toEqual(['SW1', 'SRV-01'])
    expect(w('PC-9 > SW1 ')[0]).toBe('Fa0/7')
    expect(w('PC-9 > SW1 Fa0/7 vlan ')).toEqual(['10', '20', '30'])
    expect(w('SW1 > SW2 trunk ')[0]).toBe('10,20,30')
    expect(w('PC-9 192.168.10.9/24 g')).toEqual(['gw'])
    expect(w('PC-9 192.168.10.9/24 gw ')).toContain('192.168.10.254')
    expect(w('PC-9 dns ')).toEqual(['192.168.30.11'])
    expect(w('HP type imp')).toEqual(['imprimante'])
    expect(w('R1 ')).toContain('route')
    expect(w('R1 route 10.0.0.0/8 ')).toEqual(['via'])
    expect(w('AP1 ')).toContain('ssid')
  })
  it('se taisent dans un commentaire ou un texte entre guillemets', () => { expect(w('# vl')).toEqual([]); expect(w('PC-1 role "s')).toEqual([]) })
})
