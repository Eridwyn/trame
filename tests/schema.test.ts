import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { readConf, diffConf, applyConf } from '../src/drawing/net/conf'
import { issuesOf, fixAll } from '../src/drawing/net/issues'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { layout, pieces, svgOf } from '../src/drawing/net/look'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { reduce } from '../src/drawing/net/figure'
import {  } from '../src/share/net'
import { bareSvg } from '../src/secret/ink'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const LAN = `vlan 10 Compta 192.168.10.0/24
vlan 20 Serveurs 192.168.20.0/24
R1 Gi0/0 203.0.113.2/30
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.20 192.168.20.254/24
Internet > R1 Gi0/0
R1 Gi0/1 > SW1 Gi0/1 trunk 10,20
SW1 Gi0/2 > SW2 Gi0/1 trunk 10,20
PC-01 192.168.10.11/24 > SW1 Fa0/1 vlan 10
PC-02 192.168.10.12/24 > SW1 Fa0/2 vlan 10
SRV-01 192.168.20.11/24 > SW2 Fa0/1 vlan 20`
const make = (t = LAN) => { const d: InkDoc = { els: [], u: 1 }, r = fromText(d, kind, t); applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh)); return { d, r } }
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!

describe('schéma écrit au clavier', () => {
  it('crée équipements, zones, câbles, ports et passerelles', () => {
    const { d, r } = make()
    expect(r.errors).toEqual([])
    expect(d.els.filter((e) => e.t === 'stamp').map((e) => e.k).sort()).toEqual(['globe', 'pc', 'pc', 'router', 'server', 'switch', 'switch'])
    expect(node(d, 'PC-01').p!.gw).toBe('192.168.10.254')
    expect(new Graph(d, kind).links.filter((l) => l.trunk)).toHaveLength(2)
  })
  it('relire le texte produit ne change rien', () => {
    const { d } = make(), t = toText(d, kind), b = JSON.stringify(d.els.map((e) => e.id).sort())
    expect(fromText(d, kind, t).errors).toEqual([])
    expect(toText(d, kind)).toBe(t)
    expect(JSON.stringify(d.els.map((e) => e.id).sort())).toBe(b)
  })
  it('une plage crée une machine par numéro, adresses et ports libres', () => {
    const { d, r } = make(LAN + '\nPC-03..05 > SW1 vlan 10')
    expect(r.errors).toEqual([])
    expect(['PC-03', 'PC-04', 'PC-05'].map((n) => node(d, n).ifs![0].ip)).toEqual(['192.168.10.13', '192.168.10.14', '192.168.10.15'])
    expect(new Set(node(d, 'SW1').ifs!.map((f) => f.name)).size).toBe(node(d, 'SW1').ifs!.length)
    expect(issuesOf(d, kind)).toEqual([])
  })
  it('une ligne incomprise est signalée, le reste est fait', () => {
    const { r, d } = make(LAN + '\nPC-09 machin > SW1\nPC-10 192.168.10.300 > SW1')
    expect(r.errors.map((e) => e.line)).toEqual([11, 12])
    expect(node(d, 'PC-01')).toBeTruthy()
  })
  it('garde ce que le texte ne dit pas : textes, traits, adresse MAC, remarques', () => {
    const { d } = make()
    node(d, 'PC-01').p!.note = 'sous le bureau'; node(d, 'PC-01').ifs![0].mac = 'aa:bb'
    d.els.push({ t: 'text', id: 'tx' }, { t: 'line', id: 'libre', x1: 0, y1: 0, x2: 9, y2: 9 })
    fromText(d, kind, toText(d, kind).replace('192.168.10.11', '192.168.10.50'))
    expect(node(d, 'PC-01').ifs![0]).toMatchObject({ ip: '192.168.10.50', mac: 'aa:bb' })
    expect(node(d, 'PC-01').p!.note).toBe('sous le bureau')
    expect(d.els.some((e) => e.id === 'tx') && d.els.some((e) => e.id === 'libre')).toBe(true)
  })
})

describe('vérification et corrections', () => {
  it('un réseau juste ne donne aucun point', () => { expect(issuesOf(make().d, kind)).toEqual([]) })
  const cases: [string, (d: InkDoc) => void, RegExp][] = [
    ['adresse en double', (d) => { node(d, 'PC-02').ifs![0].ip = '192.168.10.11' }, /même adresse/],
    ['mauvais réseau', (d) => { node(d, 'PC-02').ifs![0].ip = '192.168.20.12' }, /pas dans le bon réseau/],
    ['passerelle absente', (d) => { delete node(d, 'PC-02').p!.gw }, /pas de passerelle/],
    ['masque faux', (d) => { node(d, 'PC-02').ifs![0].mask = '/16' }, /masque/i],
    ['VLAN coupé', (d) => { node(d, 'SW2').ifs!.find((f) => f.trunk)!.trunk = '10' }, /VLAN 20 s'arrête/],
    ['port dans le mauvais VLAN', (d) => { node(d, 'SW1').ifs!.find((f) => f.name === 'Fa0/1')!.vlan = '20' }, /pas dans le VLAN 10/],
    ['nom en double', (d) => { node(d, 'PC-02').p!.name = 'PC-01' }, /Deux équipements/],
  ]
  for (const [t, brk, re] of cases) it(t + ' : trouvé une fois, puis corrigé', () => {
    const { d } = make()
    brk(d)
    const L = issuesOf(d, kind)
    expect(L.map((i) => i.msg).join('|')).toMatch(re)
    expect(L).toHaveLength(1)
    expect(L[0].fix).toBeTruthy()
    fixAll(d, kind)
    expect(issuesOf(d, kind)).toEqual([])
  })
  it('un équipement pas encore relié n’est qu’un conseil', () => {
    const { d } = make(LAN + '\nPC-20 192.168.10.60/24 vlan 10')
    expect(issuesOf(d, kind).map((i) => [i.tip, !!i.fix])).toEqual([[true, true]])
  })
})

describe('corrections proposées', () => {
  it('hors de toute zone : une adresse en double reçoit la suivante du même réseau', () => {
    const { d } = make('PC-A 192.168.20.12/24 > SW1\nPC-B 192.168.20.13/24 > SW1')
    node(d, 'PC-B').ifs![0].ip = '192.168.20.12'
    const i = issuesOf(d, kind).find((x) => x.fix)!
    expect(i.fix!.t).toMatch(/Donner 192\.168\.20\.11\/24/)
    i.fix!.run()
    expect(issuesOf(d, kind)).toEqual([])
  })
  it('zone sans passerelle : la créer sur le routeur la rend joignable', () => {
    const { d } = make(LAN.replace('R1 Gi0/1.20 192.168.20.254/24\n', ''))
    const i = issuesOf(d, kind).find((x) => /pas de passerelle/.test(x.msg))!
    i.fix!.run()
    expect(node(d, 'R1').ifs!.some((f) => f.name === 'Gi0/1.20' && f.ip === '192.168.20.254')).toBe(true)
    expect(issuesOf(d, kind).some((x) => /pas de passerelle/.test(x.msg))).toBe(false)
  })
})

describe('ce qui part dans un partage', () => {
  it('ce qui n’est pas gardé disparaît du dessin lui-même', () => {
    const { d } = make()
    node(d, 'SRV-01').p = { name: 'SRV-01', role: 'ROLE-X', note: 'PRIVE', os: 'Debian' }
    expect(reduce(d, { ip: false, port: false, role: false, note: false }, ['name', 'ip'])).toBe(true)
    const t = JSON.stringify(d.els.filter((e) => e.t === 'stamp' || e.a1))
    expect(t).not.toMatch(/192\.168|203\.0|Gi0\/|Fa0\/|ROLE-X|PRIVE|Debian/)
    expect(t).toMatch(/SRV-01/)
  })
  it('l’image partagée n’a plus les données modifiables', () => {
    const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><metadata id="inkdata">{"note":"PRIVE"}</metadata><rect width="4" height="4"/></svg>')
    const r = decodeURIComponent(bareSvg(src))
    expect(r).not.toMatch(/PRIVE|inkdata/)
    expect(r).toMatch(/<rect/)
  })
})

describe('simulation', () => {
  it('A joint B à travers le routeur, et le dit quand un trunk coupe', () => {
    const { d } = make(), s = new Sim(new Graph(d, kind))
    expect(s.run(node(d, 'PC-01').id!, node(d, 'SRV-01').id!)!.ok).toBe(true)
    node(d, 'SW2').ifs!.find((f) => f.trunk)!.trunk = '10'
    const r = new Sim(new Graph(d, kind)).run(node(d, 'PC-01').id!, node(d, 'SRV-01').id!)!
    expect(r.ok).toBe(false)
    expect(r.fix).toBeTruthy()
  })
})

describe('configuration collée', () => {
  const CONF = `hostname SW1
interface GigabitEthernet0/1
 switchport trunk allowed vlan 10,20,30
 switchport mode trunk
interface FastEthernet0/3
 shutdown
interface Vlan99
 ip address 10.0.99.2 255.255.255.0
ip default-gateway 10.0.99.1`
  it('lit un switch et montre les écarts avec le schéma', () => {
    const c = readConf(CONF)!, { d } = make()
    expect(c).toMatchObject({ name: 'SW1', kind: 'switch', gw: '10.0.99.1' })
    expect(c.ifs.map((f) => f.name)).toEqual(['Gi0/1', 'Fa0/3', 'Vlan99'])
    expect(diffConf(d, kind, c).lines).toHaveLength(4)
    const n = d.els.length, r = applyConf(d, kind, c)
    expect(r.added).toBe(false)
    expect(d.els).toHaveLength(n)
    expect(diffConf(d, kind, c).lines).toEqual([])
  })
  it('ajoute un équipement inconnu, refuse un texte quelconque', () => {
    const { d } = make()
    expect(applyConf(d, kind, readConf(CONF.replace('SW1', 'SW9'))!).added).toBe(true)
    expect(readConf('bonjour')).toBeNull()
  })
})

describe('rendu', () => {
  const over = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  /** cartes qui se chevauchent, bouts de câble qui traversent la carte d'un autre équipement */
  const faults = (L: ReturnType<typeof layout>) => {
    const B = [...L.B]
    let cards = 0, cut = 0
    B.forEach(([, a], i) => B.slice(i + 1).forEach(([, b]) => { if (over(a, b)) cards++ }))
    for (const e of L.E) for (let i = 1; i < e.P.length; i++) for (const [id, b] of B) {
      if (id === e.l.a.id || id === e.l.b.id) continue
      const [p, q] = [e.P[i - 1], e.P[i]]
      if (over({ x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]), h: Math.abs(p[1] - q[1]) }, b)) cut++
    }
    return [cards, cut]
  }
  it('rangé : aucune carte ne se chevauche, aucun câble ne traverse une carte', () => {
    const { d } = make(LAN + '\nPC-03..09 > SW1 vlan 10\nSRV-02..04 > SW2 vlan 20')
    expect(faults(layout(d, kind))).toEqual([0, 0])
  })
  it('gros réseau : rangé en colonnes, lisible, sans chevauchement ni câble qui traverse une carte', () => {
    const { d, r } = make(`vlan 10 Compta 192.168.10.0/24
vlan 20 Atelier 192.168.20.0/24
vlan 30 Serveurs 192.168.30.0/24
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.20 192.168.20.254/24
R1 Gi0/1.30 192.168.30.254/24
Internet > R1
R1 Gi0/1 > COEUR trunk 10,20,30
COEUR > ET1 trunk 10,20
COEUR > ET2 trunk 10,20
PC-C01..18 > ET1 vlan 10
PC-A01..24 > ET2 vlan 20
SRV-01..10 > COEUR vlan 30`)
    expect(r.errors).toEqual([])
    const L = layout(d, kind)
    expect(d.els.some((e) => e.sq)).toBe(true)
    expect(faults(L)).toEqual([0, 0])
    const B = [...L.B.values()], w = Math.max(...B.map((b) => b.x + b.w)) - Math.min(...B.map((b) => b.x)), h = Math.max(...B.map((b) => b.y + b.h)) - Math.min(...B.map((b) => b.y))
    expect(w / h).toBeLessThan(3)
    expect(issuesOf(d, kind).map((i) => i.msg)).toEqual([])
  })
  it('une adresse tapée n’est écrite qu’une fois : sur la carte, pas au bout du câble', () => {
    const { d } = make('SRV-AD 192.168.30.10/24 > SW-COEUR vlan 30')
    d.els.find((e) => e.a1)!.l1 = '192.168.30.10' // ce que l'outil y range pour un Trame plus ancien
    expect(svgOf(pieces(layout(d, kind)), () => '').split('192.168.30.10').length - 1).toBe(1)
  })
  it('un switch au nom libre est reconnu à ses liaisons', () => {
    const { d } = make('R1 > COEUR trunk 10,20\nPC-01..04 > ETAGE\nETAGE > COEUR')
    expect([node(d, 'COEUR').k, node(d, 'ETAGE').k, node(d, 'PC-01').k]).toEqual(['switch', 'switch', 'pc'])
  })
  it('les textes sont échappés dans l’image', () => {
    const { d } = make()
    node(d, 'PC-01').p!.name = "<b>l'été</b>"
    const s = svgOf(pieces(layout(d, kind)), () => '')
    expect(s).toContain('&lt;b&gt;l&apos;été')
    expect(s).not.toContain('<b>')
  })
})
