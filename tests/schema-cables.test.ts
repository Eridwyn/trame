// Câbles entre des équipements posés à la main : ils partent du côté où est l'autre, et les ports manquants se remplissent d'un clic.
import { describe, it, expect } from 'vitest'
import { fromText } from '../src/drawing/net/saisie'
import { cableStyle, layout, type Layout } from '../src/drawing/net/look'
import { Graph, portLabel } from '../src/drawing/net/graph'
import { genConfig } from '../src/drawing/net/config'
import { namePorts, unnamed } from '../src/drawing/net/fix'
import { applyPlaces, spaced, tidy } from '../src/drawing/net/tidy'
import { follow, framesOf, reframe } from '../src/drawing/net/cadres'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
/** écrit le réseau, puis pose chaque carte à la main, son coin en haut à gauche à cet endroit */
function posed(text: string, at: Record<string, [number, number]>, pin = true): InkDoc {
  const d: InkDoc = { els: [], u: 1 }
  expect(fromText(d, kind, text, '').errors).toEqual([])
  for (const [n, [x, y]] of Object.entries(at)) { const e = node(d, n), b = layout(d, kind).B.get(e.id!)!; e.x! += x - b.x; e.y! += y - b.y; if (pin) e.pin = 1; else delete e.pin }
  return d
}
/** côté de départ et d'arrivée du câble entre deux équipements */
const sides = (L: Layout, a: string, b: string) => { const e = L.E.find((x) => [L.g.name(x.l.a), L.g.name(x.l.b)].sort().join() === [a, b].sort().join())!; return L.g.name(e.l.a) === a ? e.sa + e.sb : e.sb + e.sa }

const PVE = `NAT type routeur
SWA type switch
SWB type switch
NAT 10.10.20.254/24 > SWA
pve-01 eth0 10.10.20.253/24 > SWA
pve-02 eth0 10.10.20.252/24 > SWA
pve-03 eth0 10.10.20.251/24 > SWA
pve-01 eth1 10.10.30.1/24 > SWB
pve-02 eth1 10.10.30.2/24 > SWB
pve-03 eth1 10.10.30.3/24 > SWB
pbs-01 10.10.20.250/24 > SWA
pdm-01 10.10.20.249/24 > SWA
truenas 10.10.30.5/24 > SWB`
const PLACE: Record<string, [number, number]> = { NAT: [40, 161], SWA: [33, 366], SWB: [974, 283], 'pve-01': [590, 152], 'pve-02': [590, 304], 'pve-03': [570, 473], 'pbs-01': [68, 623], 'pdm-01': [281, 623], truenas: [1038, 598] }

describe('côté des câbles', () => {
  it('trois serveurs empilés entre deux switchs : tous arrivent par les côtés', () => {
    const L = layout(posed(PVE, PLACE), kind)
    for (const n of ['pve-01', 'pve-02', 'pve-03']) { expect(sides(L, 'SWA', n), n).toBe('rl'); expect(sides(L, n, 'SWB'), n).toBe('rl') }
    // ceux qui sont au-dessus ou en dessous gardent le haut et le bas
    expect(sides(L, 'NAT', 'SWA')).toBe('bt')
    for (const n of ['pbs-01', 'pdm-01']) expect(sides(L, 'SWA', n), n).toBe('bt')
    expect(sides(L, 'SWB', 'truenas')).toBe('bt')
  })
  it('voisin : des postes alignés sous leur switch gardent tous l’arrivée par le haut, même loin sur le côté', () => {
    const L = layout(posed('PC-1..6 > SW1', { SW1: [500, 100], 'PC-1': [0, 260], 'PC-2': [160, 260], 'PC-3': [320, 260], 'PC-4': [480, 260], 'PC-5': [640, 260], 'PC-6': [800, 260] }), kind)
    for (const n of [1, 2, 3, 4, 5, 6]) expect(sides(L, 'SW1', 'PC-' + n)).toBe('bt')
  })
  it('voisin : un schéma ordinaire rangé par Trame ne change pas', () => {
    const L = layout(posed('SW1 type switch\nPC-1 > SW1\nPC-2 > SW1', { SW1: [33, 366], 'PC-1': [590, 152], 'PC-2': [590, 20] }, false), kind)
    expect(sides(L, 'SW1', 'PC-1')).toBe('tb')
  })
})

describe('câbles sans port', () => {
  it('chacun reçoit un port libre ; ceux qui en ont un le gardent', () => {
    const d = posed(PVE, PLACE), sw = node(d, 'SWA'), keep = d.els.find((c) => c.a1 === node(d, 'pve-01').id && c.a2 === sw.id)!
    for (const c of d.els) if (c.a2 === sw.id && c !== keep) { delete c.i2; delete c.l2 }
    sw.ifs = sw.ifs!.filter((f) => f.id === keep.i2)
    const was = keep.l2
    expect(unnamed(new Graph(d, kind), sw).length).toBe(5)
    namePorts(d, kind, sw)
    const g = new Graph(d, kind), P = g.linksOf(sw).map((l) => portLabel(l, l.a === sw ? 'a' : 'b'))
    expect(P.every(Boolean)).toBe(true)
    expect(new Set(P).size).toBe(6)
    expect(keep.l2).toBe(was)
    expect(unnamed(g, sw)).toEqual([])
  })
})

/** rangé, puis la carte de chacun */
const tidied = (text: string) => { const d = posed(text, {}, false); applyPlaces(d, kind, tidy(d, kind)); const L = layout(d, kind); return { d, L, at: (n: string) => L.B.get(node(d, n).id!)! } }
const over = (L: Layout) => { const B = [...L.B.values()]; return B.some((a, i) => B.some((b, j) => j > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)) }
/** les deux câbles se coupent-ils ? */
const cross = (L: Layout) => {
  const S = L.E.map((e) => e.P.slice(1).map((q, i) => [e.P[i], q] as const))
  return S.some((A, i) => S.some((B, j) => j > i && A.some(([a, b]) => B.some(([c, d]) => {
    const h = Math.abs(a[1] - b[1]) < 1, k = Math.abs(c[1] - d[1]) < 1
    if (h === k) return false
    const [p, q, r, s] = h ? [a, b, c, d] : [c, d, a, b]
    return Math.min(p[0], q[0]) < r[0] - 1 && r[0] + 1 < Math.max(p[0], q[0]) && Math.min(r[1], s[1]) < p[1] - 1 && p[1] + 1 < Math.max(r[1], s[1])
  }))))
}

describe('ranger des machines reliées à deux réseaux', () => {
  it('un switch de chaque côté, les machines communes empilées au milieu, aucun câble croisé', () => {
    const { L, at } = tidied(PVE), x = (n: string) => at(n).cx
    for (const n of ['NAT', 'pbs-01', 'pdm-01']) expect(x(n), n).toBeLessThan(x('SWA'))
    for (const n of ['pve-01', 'pve-02', 'pve-03']) { expect(x('SWA')).toBeLessThan(x(n)); expect(x(n)).toBeLessThan(x('SWB')); expect(Math.abs(x(n) - x('pve-01'))).toBeLessThan(2) }
    expect(x('SWB')).toBeLessThan(x('truenas'))
    expect(over(L)).toBe(false)
    expect(cross(L)).toBe(false)
  })
  it('la sortie vers Internet se lit à gauche, dans quelque ordre qu’on ait écrit', () => {
    const { at } = tidied(PVE.replace('SWA type switch\nSWB type switch', 'SWB type switch\nSWA type switch'))
    expect(at('NAT').cx).toBeLessThan(at('truenas').cx)
  })
  it('ranger deux fois ne change plus rien', () => {
    const { d } = tidied(PVE), was = JSON.stringify(d.els)
    applyPlaces(d, kind, tidy(d, kind))
    expect(JSON.stringify(d.els)).toBe(was)
  })
  it('voisin : deux switchs qui se secourent dans un même réseau gardent les rangées', () => {
    const { at } = tidied('SWA type switch\nSWB type switch\nS1 bond0 10.0.0.1/24 > SWA\nS2 bond0 10.0.0.2/24 > SWA\nS1 > SWB\nS2 > SWB')
    expect(Math.abs(at('SWA').y - at('SWB').y)).toBeLessThan(2)
    expect(at('S1').y).toBeGreaterThan(at('SWA').y + at('SWA').h)
  })
  it('voisin : deux switchs reliés entre eux gardent les rangées', () => {
    const { at } = tidied(PVE + '\nSWA > SWB')
    expect(at('pve-01').y).toBeGreaterThan(at('SWA').y + at('SWA').h)
    expect(Math.abs(at('pve-01').y - at('pve-03').y)).toBeLessThan(2)
  })
})

describe('deux réseaux et des cadres de VLAN', () => {
  /** équipements recouverts par un cadre qui n'est pas le leur */
  const covered = (L: Layout) => L.Z.flatMap((z) => L.g.nodes.filter((n) => { const b = L.B.get(n.id!)!; return n.zn !== z.z.id && z.x < b.x + b.w && b.x < z.x + z.w && z.y < b.y + b.h && b.y < z.y + z.h }).map((n) => `${L.g.name(n)} dans ${z.name}`))
  const BASE = `vlan 10 Compta 192.168.10.0/24
vlan 20 Serveurs 192.168.20.0/24
Internet > R1 Gi0/0
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.20 192.168.20.254/24
R1 Gi0/1 > SW1 Gi0/24 trunk 10,20
PC-1 192.168.10.20/24 gw 192.168.10.254 > SW1 vlan 10
PVE-1 vmbr0 192.168.20.71/24 gw 192.168.20.254 > SW1 vlan 20
PVE-2 vmbr0 192.168.20.72/24 gw 192.168.20.254 > SW1 vlan 20
PVE-1 eth1 10.99.0.1/24 > STO
PVE-2 eth1 10.99.0.2/24 > STO
STO type switch`
  const facing = (at: (n: string) => { cx: number }) => at('SW1').cx < at('PVE-1').cx && at('PVE-1').cx < at('STO').cx
  it('un serveur du même VLAN de l’autre côté du switch : aucun cadre ne passe sur les autres, et le stockage reste hors du VLAN', () => {
    const { d, L } = tidied(BASE + '\nSRV-1 192.168.20.11/24 gw 192.168.20.254 > SW1 vlan 20')
    expect(covered(L)).toEqual([])
    for (const q of L.Z) Object.assign(q.z, { x1: q.x, y1: q.y, x2: q.x + q.w, y2: q.y + q.h })
    const g = new Graph(d, kind)
    expect(g.zone(node(d, 'STO'))).toBeUndefined()
    // ses ports ne prennent pas le VLAN des serveurs, ni ses câbles leur couleur
    expect(genConfig(d, node(d, 'STO'))).not.toMatch(/vlan 20/i)
    expect(genConfig(d, node(d, 'SW1'))).toMatch(/vlan 20/i)
    const sto = L.E.filter((e) => [e.l.a, e.l.b].some((n) => n === node(d, 'STO')))
    expect(sto.map((e) => cableStyle(L.g, e, L.look, L.g.zones).zone)).toEqual([undefined, undefined])
  })
  it('voisin : le VLAN des machines du milieu n’est qu’au milieu, un switch reste de chaque côté', () => {
    const { L, at } = tidied(BASE)
    expect(facing(at)).toBe(true)
    expect(covered(L)).toEqual([])
  })
  it('des machines d’un même VLAN du côté du routeur : leur cadre ne le prend pas avec elles', () => {
    const { L, at } = tidied(BASE + '\nPC-2 192.168.10.21/24 gw 192.168.10.254 > SW1 vlan 10\nPC-3 192.168.10.22/24 gw 192.168.10.254 > SW1 vlan 10')
    expect(facing(at)).toBe(true)
    expect(covered(L)).toEqual([])
  })
})

describe('câbles d’un schéma chargé', () => {
  const NET = `vlan 10 "Compta site A" 172.16.10.0/24
vlan 20 Ventes 172.16.20.0/24
vlan 30 "Serveurs site A" 172.16.30.0/24
Internet > R1 Gi0/0
R1 Gi0/1.10 172.16.10.254/24
R1 Gi0/1.20 172.16.20.254/24
R1 Gi0/1.30 172.16.30.254/24
R1 Gi0/1 > SW1 Gi0/24 trunk 10,20,30
SW1 Gi1/4 > SW2 Gi1/1 trunk 10,20,30
SW1 Gi1/6..7 > SW3 Gi1/1..2 lacp trunk 10,20,30
SW3 Gi1/8 > SW4 Gi1/1 trunk 10,20,30
PC-01..03 172.16.10.20..22/24 gw 172.16.10.254 > SW1 Fa0/1..3 vlan 10
PC-04..07 172.16.10.30..33/24 gw 172.16.10.254 > SW2 Fa0/1..4 vlan 10
PC-08..11 172.16.10.40..43/24 gw 172.16.10.254 > SW3 Fa0/1..4 vlan 10
PC-12..15 172.16.20.20..23/24 gw 172.16.20.254 > SW1 Fa0/4..7 vlan 20
PC-16..17 172.16.20.40..41/24 gw 172.16.20.254 > SW3 Fa0/5..6 vlan 20
PC-18..19 172.16.20.50..51/24 gw 172.16.20.254 > SW4 Fa0/1..2 vlan 20
PC-20..22 172.16.30.30..32/24 gw 172.16.30.254 > SW2 Fa0/5..7 vlan 30
PC-23 172.16.30.40/24 gw 172.16.30.254 > SW3 Fa0/7 vlan 30
PC-24..26 172.16.30.50..52/24 gw 172.16.30.254 > SW4 Fa0/3..5 vlan 30
SRV-01 172.16.30.11/24 gw 172.16.30.254 dns 172.16.30.11,9.9.9.9 role "AD, DNS" os "Windows Server 2022" > SW3 vlan 30
NAS-01 bond0 172.16.30.60/24 gw 172.16.30.254
NAS-01 eth0..1 > SW1 Gi0/22..23 lacp vlan 30`
  it('aucun câble ne passe sur la carte d’un autre équipement', () => {
    const { L } = tidied(NET), bad: string[] = []
    for (const e of L.E) for (const [id, b] of L.B) if (id !== e.l.a.id && id !== e.l.b.id) for (let i = 1; i < e.P.length; i++) {
      const [p, q] = [e.P[i - 1], e.P[i]]
      if (Math.max(p[0], q[0]) > b.x && Math.min(p[0], q[0]) < b.x + b.w && Math.max(p[1], q[1]) > b.y && Math.min(p[1], q[1]) < b.y + b.h) bad.push(`${L.g.name(e.l.a)}-${L.g.name(e.l.b)} sur ${L.g.name(L.g.byId.get(id))}`)
    }
    expect(bad).toEqual([])
  })
})

describe('adresse au bout de son câble', () => {
  const tags = (d: InkDoc) => layout(d, kind).T.map((t) => t.s)
  it('écrite quand la machine a plusieurs cartes sans nom', () => {
    const d = posed(PVE, PLACE)
    expect(tags(d)).not.toContain('10.10.30.1')
    for (const f of node(d, 'pve-01').ifs!) f.name = ''
    for (const c of d.els) if (c.a1 === node(d, 'pve-01').id) delete c.l1
    expect(tags(d)).toEqual(expect.arrayContaining(['10.10.20.253', '10.10.30.1']))
    // une seule carte : la carte le dit déjà
    for (const f of node(d, 'truenas').ifs!) f.name = ''
    expect(tags(d)).not.toContain('10.10.30.5')
  })
})

describe('ancien schéma : la disposition est gardée', () => {
  const OLD: Record<string, [number, number]> = { NAT: [64, 302], 'pdm-01': [180, 143], 'pbs-01': [180, 432], SWA: [299, 302], SWB: [841, 302], 'pve-01': [570, 122], 'pve-02': [570, 302], 'pve-03': [570, 484], truenas: [1047, 302] }
  const old = (text: string, at: Record<string, [number, number]>) => { const d = posed(text, {}, false); for (const [n, [x, y]] of Object.entries(at)) { const e = node(d, n); e.x = x - e.s! / 2; e.y = y - e.s! / 2 } return d }
  it('écartée juste assez pour les cartes, chacun reste du même côté des autres', () => {
    const d = old(PVE, OLD), P = spaced(d, kind)!
    expect(P).toBeTruthy()
    applyPlaces(d, kind, P)
    const L = layout(d, kind), at = (n: string) => L.B.get(node(d, n).id!)!
    expect(over(L)).toBe(false)
    for (const a in OLD) for (const b in OLD) {
      if (OLD[b][0] - OLD[a][0] > 60) expect(at(b).cx, a + ' ' + b).toBeGreaterThan(at(a).cx)
      if (OLD[b][1] - OLD[a][1] > 60) expect(at(b).cy, a + ' ' + b).toBeGreaterThan(at(a).cy)
    }
  })
  it('voisin : tout empilé au même endroit, on range', () => {
    expect(spaced(old('PC-1..3 > SW1', { SW1: [100, 100], 'PC-1': [100, 100], 'PC-2': [100, 100], 'PC-3': [104, 100] }), kind)).toBeNull()
  })
})

describe('cadre dessiné à la main', () => {
  const box = (x: number, y: number) => ({ x, y, X: x + 100, Y: y + 50 }), n = (id: string): InkEl => ({ t: 'stamp', id })
  it('il entoure toujours ses machines, avec ses marges ; son titre garde sa distance au bord', () => {
    const z: InkEl = { t: 'rect', x1: 80, y1: 30, x2: 230, y2: 400 }, a = n('a'), b = n('b'), c = n('c')
    const [f] = framesOf({ els: [z] }, [[a, box(100, 50)], [b, box(100, 300)], [c, box(500, 50)]])
    expect(f.N).toEqual([a, b])
    const is = { x: 1000, y: 0, X: 1100, Y: 500 }, r = reframe(f, { x: 100, y: 50, X: 200, Y: 350 }, is, 14)
    expect(r).toEqual({ x: 980, y: -20, X: 1130, Y: 550 })
    expect(follow([155, 420], f.b, r)).toEqual([1055, 570])
  })
  it('voisin : une zone du schéma ou un cadre autour d’une seule machine n’en est pas un', () => {
    const N = [[n('a'), box(100, 50)], [n('b'), box(100, 300)]] as const
    expect(framesOf({ els: [{ t: 'rect', ns: 1, x1: 0, y1: 0, x2: 900, y2: 900 }, { t: 'rect', x1: 90, y1: 40, x2: 210, y2: 110 }] }, N)).toEqual([])
  })
})
