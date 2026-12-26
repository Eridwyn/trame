// Défauts trouvés à la septième relecture de la 0.3.17 : chacun a son essai, pour ne pas revenir.
import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { beside } from '../src/drawing/net/texte'
import { propose } from '../src/drawing/net/propose'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { layout } from '../src/drawing/net/look'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { connect, fixAll, issuesOf } from '../src/drawing/net/issues'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const L = (...x: string[]) => x.join('\n')
const place = (d: InkDoc, fresh: Set<string>) => { applyPlaces(d, kind, tidy(d, kind, undefined, fresh)); for (const q of layout(d, kind).Z) Object.assign(q.z, { x1: q.x, y1: q.y, x2: q.x + q.w, y2: q.y + q.h }) }
/** écrit les textes l'un après l'autre, avec un clic ailleurs entre chaque */
const make = (...T: string[]) => {
  const d: InkDoc = { els: [], u: 1 }
  let was = ''
  for (const t of T) { const r = fromText(d, kind, t, was); expect(r.errors).toEqual([]); was = t; place(d, r.fresh) }
  return d
}
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
const port = (d: InkDoc, n: string, p: string) => node(d, n).ifs?.find((f) => f.name === p)
const run = (d: InkDoc, a: string, b: string, off: string[] = []) => new Sim(new Graph(d, kind), new Set(off)).run(node(d, a).id!, node(d, b).id!)!
const all = (d: InkDoc) => issuesOf(d, kind)
const msgs = (d: InkDoc) => all(d).map((i) => i.msg)
const fix = (d: InkDoc, re: RegExp) => { const i = all(d).find((x) => re.test(x.msg)); expect(i?.fix, re.source).toBeTruthy(); i!.fix!.run() }
const relabel = (d: InkDoc, from: string, to: string) => { const z = d.els.find((e) => e.t === 'rect' && String(e.lb).includes(from))!; z.lb = String(z.lb).replace(from, to) }
const V2 = L('vlan 10 Postes 10.0.10.0/24', 'vlan 20 Serveurs 10.0.20.0/24')
const WAN = L('Internet > R1 Gi0/0', 'R1 Gi0/0 203.0.113.2/29', 'R1 gw 203.0.113.1')

describe('agrégats', () => {
  const T = L('vlan 10 A 172.20.10.0/24', 'vlan 40 B 172.20.40.0/24', 'SWC type l3', 'SWC vlan10 172.20.10.1/24', 'SWC vlan40 172.20.40.1/24', 'SWC Gi1/0/46..47 > SWE Gi1..2 lacp trunk 10', 'PC-01 172.20.10.11/24 gw 172.20.10.1 > SWE Gi3 vlan 10', 'CAM-01 172.20.40.11/24 gw 172.20.40.1 > SWE Gi12 vlan 40')
  it('« Autoriser le VLAN » règle tous les câbles', () => {
    const d = make(T)
    fix(d, /VLAN 40 s'arrête/)
    expect(['Gi1/0/46', 'Gi1/0/47'].map((p) => port(d, 'SWC', p)!.trunk)).toEqual(['10,40', '10,40'])
    expect(['Gi1', 'Gi2'].map((p) => port(d, 'SWE', p)!.trunk)).toEqual(['10,40', '10,40'])
    expect(all(d)).toEqual([])
    expect(run(d, 'CAM-01', 'PC-01', [d.els.find((e) => e.cb === 'lacp')!.id!]).ok).toBe(true)
  })
  it('deux câbles réglés différemment : signalé, et corrigé', () => {
    const d = make(T)
    port(d, 'SWC', 'Gi1/0/46')!.trunk = port(d, 'SWE', 'Gi1')!.trunk = '10,40'
    fix(d, /n'ont pas les mêmes VLAN/)
    expect(port(d, 'SWC', 'Gi1/0/47')!.trunk).toBe('10,40')
    expect(all(d)).toEqual([])
  })
  it('« Passer ce lien en trunk » aussi', () => {
    const d = make(L(V2, WAN, 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', 'SRV-2 bond0.20 10.0.20.40/24 gw 10.0.20.254', 'SRV-2 eth0 > SW1 Gi0/9 lacp vlan 20', 'SRV-2 eth1 > SW1 Gi0/10 lacp vlan 20', 'PC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10'))
    fix(d, /doit être un trunk/)
    expect(['Gi0/9', 'Gi0/10'].map((p) => port(d, 'SW1', p)!.trunk)).toEqual(['20', '20'])
    expect(all(d)).toEqual([])
    expect(run(d, 'SRV-2', 'PC-1').ok).toBe(true)
  })
  it('sous-interfaces d’un agrégat : Po1.10 et bond0.20 sont joignables', () => {
    const d = make(L(V2, 'Internet > FW1 Gi0/0', 'FW1 type pare-feu', 'FW1 Gi0/0 203.0.113.2/29', 'FW1 gw 203.0.113.1', 'FW1 Po1.10 10.0.10.254/24', 'FW1 Po1.20 10.0.20.254/24', 'FW1 Gi0/1 > SW1 Gi0/1 lacp trunk 10,20', 'FW1 Gi0/2 > SW1 Gi0/2 lacp trunk 10,20', 'PC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10', 'SRV-1 bond0.20 10.0.20.11/24 gw 10.0.20.254', 'SRV-1 eth0..1 > SW1 Gi0/3..4 lacp trunk 20'))
    expect(all(d)).toEqual([])
    expect(run(d, 'PC-1', 'Internet').ok).toBe(true)
    expect(run(d, 'PC-1', 'SRV-1').ok).toBe(true)
  })
})
describe('contrôles', () => {
  it('numéro d’un VLAN sans machine changé : routeur, trunks et Wi-Fi suivent', () => {
    const d = make(L('vlan 10 Bureau 192.168.10.0/24', 'vlan 30 Invites 192.168.30.0/24', 'vlan 99 Admin 192.168.99.0/24', 'Internet > R1 Gi0/0', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.30 192.168.30.254/24', 'R1 Gi0/1.99 192.168.99.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,30,99', 'SW1 vlan99 192.168.99.11/24 gw 192.168.99.254', 'AP1 > SW1 Gi0/2 trunk 10,30', 'AP1 ssid Bureau vlan 10', 'AP1 ssid Invites vlan 30', 'PC-01 192.168.10.11/24 gw 192.168.10.254 > SW1 Fa0/3 vlan 10'))
    expect(all(d)).toEqual([])
    relabel(d, 'VLAN 30', 'VLAN 130'); relabel(d, 'VLAN 99', 'VLAN 199')
    expect(all(d).length).toBeGreaterThan(1)
    fixAll(d, kind)
    expect(all(d)).toEqual([])
    expect(port(d, 'SW1', 'Gi0/1')!.trunk).toBe('10,130,199')
    expect(node(d, 'AP1').ssid![1].vlan).toBe('130')
    expect(port(d, 'SW1', 'vlan199')?.ip).toBe('192.168.99.11')
  })
  it('zone d’administration d’un site : l’autre site n’est pas signalé', () => {
    const S = (i: number, n: string) => L(`Internet > R${i} Gi0/0`, `R${i} Gi0/0 203.0.113.${i * 8 + 2}/29`, `R${i} Gi0/1.99 ${n}.254/24`, `R${i} Gi0/1 > SW${i} Gi0/1 trunk 99`, `SW${i} vlan99 ${n}.2/24 gw ${n}.254`)
    expect(all(make(L('vlan 99 Admin 10.1.99.0/24', S(1, '10.1.99'), S(2, '10.2.99'))))).toEqual([])
  })
  it('routeur à deux adresses et un seul câble : signalé, et corrigé sur demande', () => {
    const d = make(L(V2, 'R1 Gi0/0 10.0.10.254/24', 'R1 Gi0/1 10.0.20.254/24', 'R1 > SW1 Gi0/1', 'PC-01 10.0.10.11/24 gw 10.0.10.254 > SW1 Gi0/2 vlan 10', 'PC-02 10.0.20.11/24 gw 10.0.20.254 > SW1 Gi0/3 vlan 20'))
    expect(msgs(d)).toEqual(['R1 Gi0/1 n\'a pas de câble'])
    expect(run(d, 'PC-01', 'PC-02').ok).toBe(false)
    fix(d, /pas de câble/)
    expect(node(d, 'R1').ifs!.map((f) => f.name)).toEqual(['Gi0/0.10', 'Gi0/0.20', 'Gi0/0'])
    expect(all(d)).toEqual([])
    expect(run(d, 'PC-01', 'PC-02').ok).toBe(true)
  })
  it('routeur dont le port vers l’opérateur n’est pas dessiné : rien à signaler', () => {
    expect(all(make(L('vlan 10 A 10.0.10.0/24', 'R1 Gi0/0 203.0.113.2/29', 'R1 Gi0/1 10.0.10.254/24', 'R1 > SW1', 'PC-01 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10')))).toEqual([])
  })
  it('Proxmox rangé dans une zone, deuxième carte étiquetée', () => {
    const d = make(L('vlan 10 Admin 10.0.10.0/24', 'vlan 50 Stockage 10.0.50.0/24', 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,50', 'PVE1 type hyperviseur', 'PVE1 vmbr0 10.0.10.11/24 gw 10.0.10.254', 'PVE1 vmbr0.50 10.0.50.11/24', 'PVE1 eno1 > SW1 Gi0/11 trunk 10,50 natif 10 zone "VLAN 10 Admin"', 'NAS-1 10.0.50.20/24 > SW1 Gi0/20 vlan 50'))
    expect(run(d, 'PVE1', 'NAS-1').ok).toBe(true)
  })
  const D = L(V2, 'vlan 30 Infra 10.0.30.0/24', WAN, 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1.30 10.0.30.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20,30', 'PC-1..2 10.0.10.11..12/24 gw 10.0.10.254 dns 10.0.20.53 > SW1 vlan 10', 'SRV-3 10.0.30.11/24 gw 10.0.30.254 > SW1 vlan 30', 'SRV-DNS 10.0.20.53/24 gw 10.0.20.254 > SW1 Gi0/20 vlan 20')
  const shift = (d: InkDoc) => { const g = new Graph(d, kind); node(d, 'SRV-DNS').zn = g.zones.find((z) => g.zoneVlan(z) === '30')!.id; port(d, 'SW1', 'Gi0/20')!.vlan = '30' }
  it('serveur DNS passé dans un autre VLAN : les postes suivent', () => {
    const d = make(D)
    shift(d)
    fix(d, /SRV-DNS n'est pas dans le bon réseau/)
    expect(node(d, 'PC-1').ifs![0].dns).toBe(node(d, 'SRV-DNS').ifs![0].ip)
    const e = make(D)
    shift(e); Object.assign(node(e, 'SRV-DNS').ifs![0], { ip: '10.0.30.53' }); node(e, 'SRV-DNS').p!.gw = '10.0.30.254'
    fix(e, /DNS 10\.0\.20\.53 n'est sur aucun/)
    expect(node(e, 'PC-2').ifs![0].dns).toBe('10.0.30.53')
  })
  it('PC mal rangé pris pour un serveur DNS : les autres gardent le leur', () => {
    const d = make(L('vlan 10 Postes 10.0.10.0/24', 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10', 'PC-1 10.0.10.11/24 gw 10.0.10.254 dns 10.0.20.53 > SW1 vlan 10', 'PC-9 10.0.20.53/24 gw 10.0.10.254 > SW1 vlan 10'))
    fix(d, /PC-9 n'est pas dans le bon réseau/)
    expect(node(d, 'PC-1').ifs![0].dns).toBe('10.0.20.53')
  })
  it('HSRP : trunk du secours sans le VLAN', () => {
    const H = (i: number) => [`R${i} Gi0/1.10 10.0.10.25${i}/24 hsrp 10.0.10.254${i === 1 ? ' prio 110' : ''}`, `R${i} Gi0/1.20 10.0.20.25${i}/24 hsrp 10.0.20.254`]
    const d = make(L(V2, ...H(1), ...H(2), 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', 'R2 Gi0/1 > SW1 Gi0/2 trunk 20', 'PC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10', 'SRV-1 10.0.20.11/24 gw 10.0.20.254 > SW1 vlan 20'))
    expect(msgs(d)).toEqual(['Le VLAN 10 n\'arrive pas à R2, le routeur de secours'])
    fixAll(d, kind)
    expect(all(d)).toEqual([])
    expect(run(d, 'PC-1', 'SRV-1', [node(d, 'R1').id!]).ok).toBe(true)
  })
  it('box sans adresse et deux VLAN : jamais dans « Tout corriger »', () => {
    const d = make(L(V2, 'Internet > BOX', 'BOX type box', 'BOX > SW1', 'PC-1 10.0.10.11/24 > SW1 vlan 10', 'PC-2 10.0.20.11/24 > SW1 vlan 20'))
    fixAll(d, kind)
    expect((node(d, 'BOX').ifs || []).some((f) => f.ip)).toBe(false)
  })
  it('« Relier » deux routeurs ne prend pas leurs ports du réseau local', () => {
    const R = (i: number) => [`R${i} Gi0/0 10.9.0.${i}/30`, `R${i} Gi0/1 10.0.10.25${i}/24`]
    const d = make(L('vlan 10 A 10.0.10.0/24', ...R(1), ...R(2), 'PC-1 10.0.10.11/24 > SW1 vlan 10'))
    const c = connect(d, kind, node(d, 'R1').id!, node(d, 'R2').id!)!
    expect([c.l1, c.l2]).toEqual(['Gi0/0', 'Gi0/0'])
  })
})
describe('écrire au clavier', () => {
  it('ligne sans passerelle recopiée, celle du dessus corrigée en deux fois', () => {
    const V = L('vlan 10 A 192.168.10.0/24', 'R1 Gi0/1 192.168.10.254/24 > SW1 Gi0/1 vlan 10'), A = 'PC-01 192.168.10.1/24 > SW1 Fa0/1 vlan 10'
    for (const x of ['192.168.10.2/24', 'dhcp']) {
      const d = make(L(V, A), L(V, `PC-01 ${x} > SW1 Fa0/1 vlan 10`, A), L(V, `PC-02 ${x} > SW1 Fa0/2 vlan 10`, A))
      expect(node(d, 'PC-01').ifs!.map((f) => [f.ip, f.dhcp])).toEqual([['192.168.10.1', undefined]])
      expect(node(d, 'PC-02').ifs).toHaveLength(1)
    }
  })
  it('un exemple ne change pas l’adresse d’un poste du même nom', () => {
    const T = L('vlan 20 S 192.168.20.0/24', 'PC-20 192.168.20.20/24 > SW2 Fa0/2 vlan 20', 'PC-10 192.168.20.10/24 > SW2 Fa0/3 vlan 20')
    expect(beside(T, 'PC-20 dhcp > SW1 Fa0/12 vlan 10')).toEqual({ text: 'PC-21 dhcp > SW1 Fa0/12 vlan 10', renamed: [['PC-20', 'PC-21']] })
    expect(beside(T, 'PC-10..15 192.168.10.10..15/24 > SW1 Fa0/5..10 vlan 10').text).toBe('PC-21..26 192.168.10.10..15/24 > SW1 Fa0/5..10 vlan 10')
    expect(beside('', 'PC-10..15 192.168.10.10..15/24 > SW1').renamed).toEqual([])
  })
  it('second câble entre deux équipements : un port libre', () => {
    const d = make(L('SW1 Gi0/1 > SW2 Gi0/1 trunk', 'SRV-1 eth0 > SW1 Fa0/1'))
    const p = (s: string) => propose(d, kind, s).tips[0].w
    expect(p('SW1 Gi0/2 > SW2 ')).toBe('Gi0/2')
    expect(p('SRV-1 eth1 > SW1 ')).toBe('Fa0/2')
    expect(p('SRV-1 eth0 > SW1 ')).toBe('Fa0/1')
  })
  it('switch de niveau 3, deux adresses sans interface : chacune son VLAN', () => {
    const d = make(L(V2, 'SW1 type l3', 'SW1 10.0.10.254/24', 'SW1 10.0.20.254/24'))
    expect(node(d, 'SW1').ifs!.map((f) => [f.name, f.ip])).toEqual([['vlan10', '10.0.10.254'], ['vlan20', '10.0.20.254']])
    expect(fromText(d, kind, toText(d, kind)).errors).toEqual([])
  })
  it('« R1 hsrp … » sur sa propre ligne va sur la carte de ce réseau', () => {
    const d = make(L('R1 Gi0/0 10.0.20.252/24', 'R1 Gi0/1 10.0.10.252/24', 'R1 hsrp 10.0.10.254 prio 110'))
    expect(port(d, 'R1', 'Gi0/1')).toMatchObject({ vip: '10.0.10.254', vprio: '110' })
  })
})
