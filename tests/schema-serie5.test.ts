// Défauts trouvés à la cinquième relecture de la 0.3.17 : chacun a son essai, pour ne pas revenir.
import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { portName } from '../src/drawing/net/texte'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { layout } from '../src/drawing/net/look'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { fixAll, issuesOf } from '../src/drawing/net/issues'
import { applyConf, diffConf, readConf } from '../src/drawing/net/conf'
import { genConfig } from '../src/drawing/net/config'
import { shareNets } from '../src/share/net'
import { fromDataUrl, isAssetRef } from '../src/store/assets'
import type { Note } from '../src/model'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const L = (...x: string[]) => x.join('\n')
const place = (d: InkDoc, fresh: Set<string>) => { applyPlaces(d, kind, tidy(d, kind, undefined, fresh)); for (const q of layout(d, kind).Z) Object.assign(q.z, { x1: q.x, y1: q.y, x2: q.x + q.w, y2: q.y + q.h }) }
/** écrit les textes l'un après l'autre, comme à l'écran ; un texte en erreur laisse une dette, réglée ensuite */
const make = (...T: string[]) => {
  const d: InkDoc = { els: [], u: 1 }
  let was = '', owed: string[] = [], errors: { line: number; msg: string }[] = []
  for (const t of T) { const r = fromText(d, kind, t, was, owed); errors = r.errors; owed = errors.length ? [...owed, was] : []; was = t; place(d, r.fresh) }
  return { d, errors }
}
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
const port = (d: InkDoc, n: string, p: string) => node(d, n).ifs?.find((f) => f.name === p)
const run = (d: InkDoc, a: string, b: string) => new Sim(new Graph(d, kind)).run(node(d, a).id!, node(d, b).id!)!
const lost = (d: InkDoc, off: string) => Sim.impact(new Graph(d, kind), new Set([node(d, off).id!])).hit.map((x) => x.n.p!.name)
const red = (d: InkDoc) => issuesOf(d, kind).filter((i) => !i.tip).map((i) => i.msg)
/** tout ce que le schéma dit, sans les identifiants ni les places */
const said = (d: InkDoc) => {
  const g = new Graph(d, kind)
  return [
    ...g.nodes.map((n) => JSON.stringify([g.name(n), n.k, Object.entries(n.p || {}).filter(([k, v]) => v && k !== 'note').sort(), n.routes, (n.ifs || []).map((f) => JSON.stringify(Object.entries(f).filter(([k, v]) => v && k !== 'id').sort())).sort(), g.zone(n)?.lb])),
    ...g.links.map((l) => [[g.name(l.a), l.fa?.name], [g.name(l.b), l.fb?.name]].map(String).sort().join(' > ') + l.c.cb),
    ...g.zones.map((z) => 'zone ' + z.lb),
  ].sort()
}

/** « Tout corriger », jusqu'à ce qu'il n'y ait plus rien à faire */
const repair = (d: InkDoc) => { for (let i = 0; i < 5; i++) fixAll(d, kind) }
/** change le nom (donc le numéro) ou le réseau d'une zone */
const relabel = (d: InkDoc, from: string, to: string) => { const z = d.els.find((e) => e.t === 'rect' && String(e.lb).includes(from))!; z.lb = String(z.lb).replace(from, to) }
const conf = (d: InkDoc, n: string, t?: Parameters<typeof genConfig>[2]) => genConfig(d, node(d, n), t)

describe('écrire au clavier', () => {
  it('« réglé deux fois » : retirer le réglage du câble rend au port celui de sa ligne', () => {
    const D = L('SW1 Fa0/1..8 vlan 10', 'PC-01 192.168.10.1/24 > SW1 Fa0/1')
    for (const T of [[D, D + ' vlan 20', D], [D + ' vlan 20', D]]) expect(port(make(...T).d, 'SW1', 'Fa0/1')?.vlan).toBe('10')
    const T = L('SW1 Gi0/1 trunk 10,20', 'SW1 Gi0/1 > SW2 Gi0/1')
    expect(port(make(T, T + ' trunk 10,30', T).d, 'SW1', 'Gi0/1')?.trunk).toBe('10,20')
  })
  it('préciser les ports d’un câble entre deux switchs garde le trunk', () => {
    const N = L('vlan 10 Compta 192.168.10.0/24', 'vlan 20 Ventes 192.168.20.0/24', 'SW1 > SW2', 'PC-01 192.168.10.1/24 > SW1 Fa0/1 vlan 10', 'PC-02 192.168.10.2/24 > SW2 Fa0/1 vlan 10')
    const { d } = make(N, N.replace('SW1 > SW2', 'SW1 Gi0/1 > SW2 Gi0/1'))
    expect(new Graph(d, kind).links.find((l) => l.fa?.name === 'Gi0/1')?.trunk).toBe(true)
    expect(red(d)).toEqual([]); expect(run(d, 'PC-01', 'PC-02').ok).toBe(true)
  })
  it('un agrégat écrit d’un seul côté, ou des deux, revient tel quel dans le texte', () => {
    for (const t of ['SW1 Gi0/1..2 > SW2 Gi0/1..2 lacp 2 trunk 10', L('SW1 Gi0/1 lacp', 'SW1 Gi0/2 lacp', 'SW1 Gi0/1..2 > SW2 Gi0/1..2 trunk 10')]) {
      const a = make(t).d, b = make(toText(a, kind)).d
      expect(port(a, 'SW1', 'Gi0/2')?.lag).toBeTruthy()
      for (const s of ['SW1', 'SW2']) for (const p of ['Gi0/1', 'Gi0/2']) expect(port(b, s, p)?.lag).toBe(port(a, s, p)?.lag)
    }
  })
  it('un natif retiré du câble part des deux côtés', () => {
    const { d } = make('SW1 Gi0/1 > SW2 Gi0/1 trunk 10,20 natif 99', 'SW1 Gi0/1 > SW2 Gi0/1 trunk 10,20')
    expect([port(d, 'SW1', 'Gi0/1')?.native, port(d, 'SW2', 'Gi0/1')?.native]).toEqual([undefined, undefined])
  })
  it('un routeur renommé d’un nom qui ne dit rien reste un routeur', () => {
    const t = L('R1 Gi0/0 192.168.10.254/24 > SW1 Gi0/1', 'PC-01 192.168.10.1/24 > SW1 Fa0/1')
    expect(node(make(t, t.replace('R1', 'PARIS')).d, 'PARIS').k).toBe('router')
  })
  it('renommer à côté d’une ligne fautive ne perd pas la remarque', () => {
    const a = L('PC-01 192.168.10.1/24 > SW1 Fa0/1', 'PC-02 192.168.10.2/24 > SW1 Fa0/2'), d = make(a).d
    node(d, 'PC-01').p!.note = 'à garder'
    const bad = L('PC-9 192.168.10.1/24 > SW1 Fa0/1', 'PC-02 192.168.10.2/24 > SW1 Fa0/2 vlna 10'), r = fromText(d, kind, bad, a, [])
    expect(r.errors).toHaveLength(1)
    fromText(d, kind, bad.replace('vlna', 'vlan'), bad, [a])
    expect(node(d, 'PC-9').p?.note).toBe('à garder')
  })
  it('machine à deux câbles : l’adresse reste sur sa carte dans le texte', () => {
    const d = make(L('SRV-1 eth1 > SW1 Gi0/3', 'SRV-1 eth0 10.0.10.5/24 gw 10.0.10.1 > SW1 Gi0/2')).d
    expect(toText(d, kind)).toContain('SRV-1 eth0 10.0.10.5/24 gw 10.0.10.1 > SW1 Gi0/2')
    expect(said(make(toText(d, kind)).d)).toEqual(said(d))
  })
  it('hyperviseur : la zone se relit même quand sa carte sans adresse passe en premier', () => {
    const d = make(L('vlan 10 SRV 10.0.10.0/24', 'HV1 type hyperviseur', 'HV1 eth1 > SW1 Gi0/3 vlan 10', 'HV1 eth0 dhcp > SW1 Gi0/2', 'HV1 zone SRV')).d
    expect(said(make(toText(d, kind)).d)).toEqual(said(d))
  })
})

describe('A joint Internet ?', () => {
  const l3 = L('vlan 10 Postes 10.0.10.0/24', 'Internet > FW1 Gi0/0', 'FW1 type pare-feu', 'FW1 Gi0/0 203.0.113.2/29', 'FW1 gw 203.0.113.1', 'C1 type switch-l3', 'C1 vlan10 10.0.10.254/24', 'SW1 Gi0/1 > C1 Gi1/0/1 trunk 10', 'FW1 Gi0/1 10.0.254.1/30 > C1 Gi1/0/48 10.0.254.2/30', 'C1 gw 10.0.254.1', 'PC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10')
  it('un switch de niveau 3 ne fait pas de NAT : sans route de retour, c’est non, et c’est dit', () => {
    const { d } = make(l3)
    expect(run(d, 'PC-1', 'Internet').ok).toBe(false)
    expect(issuesOf(d, kind).map((i) => i.msg).join()).toMatch(/route/)
    repair(d)
    expect(run(d, 'PC-1', 'Internet').ok).toBe(true)
  })
  it('réseau sans étiquette et mauvais VLAN natif sur le switch : signalé', () => {
    const { d } = make(L('vlan 10 LAN 192.168.1.0/24', 'vlan 20 Invites 192.168.20.0/24', 'Internet > FW1 Gi0/0', 'FW1 type pare-feu', 'FW1 Gi0/1 192.168.1.254/24', 'FW1 Gi0/1.20 192.168.20.254/24', 'FW1 Gi0/1 > SW1 Gi0/1 trunk 10,20', 'PC-1 192.168.1.11/24 gw 192.168.1.254 > SW1 vlan 10', 'PC-3 192.168.20.11/24 gw 192.168.20.254 > SW1 vlan 20'))
    expect(red(d).join()).toMatch(/natif/)
    expect(run(d, 'PC-1', 'Internet').ok).toBe(false)
    repair(d)
    expect(red(d)).toEqual([]); expect(run(d, 'PC-1', 'Internet').ok).toBe(true)
  })
})

describe('vérifier et corriger', () => {
  const site = L('vlan 10 Postes 10.0.10.0/24', 'Internet > R1 Gi0/0', 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10', 'PC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10')
  it('hyperviseur dont la carte des machines est en accès : elles sont dans ce VLAN, et la coupure les compte', () => {
    const { d } = make(L('vlan 99 Admin 10.0.99.0/24', site, 'R1 Gi0/1.99 10.0.99.254/24', 'HV1 type hyperviseur', 'HV1 eth0 10.0.99.21/24 gw 10.0.99.254 > SW1 Gi0/2 vlan 99', 'HV1 eth1 > SW1 Gi0/3 vlan 10', 'VM-1 type serveur', 'VM-1 10.0.10.12/24 gw 10.0.10.254 > HV1 vlan 10'))
    expect(red(d).filter((m) => /VM-1/.test(m))).toEqual([])
    expect(run(d, 'PC-1', 'VM-1').ok).toBe(true)
    expect(lost(d, 'SW1')).toContain('VM-1')
  })
  it('un stockage isolé exprès reste isolé, même si le NAS n’a qu’une carte', () => {
    const { d } = make(L(site, 'vlan 40 iSCSI 10.0.40.0/24', 'HV1 type hyperviseur', 'HV1 eth0 10.0.10.21/24 gw 10.0.10.254 > SW1 Gi0/2 vlan 10', 'HV1 eth2 10.0.40.21/24 > SWS Gi0/1 vlan 40', 'NAS-1 10.0.40.10/24 > SWS Gi0/2 vlan 40', 'PC-9 10.0.10.90/24 gw 10.0.10.25 > SW1 vlan 10'))
    repair(d)
    expect(node(d, 'PC-9').p?.gw).toBe('10.0.10.254')
    expect(port(d, 'SW1', 'Gi0/1')?.trunk).toBe('10')
    expect(node(d, 'R1').ifs!.some((f) => /^10\.0\.40\./.test(f.ip || ''))).toBe(false)
  })
  it('numéro d’un VLAN changé puis « Tout corriger » : Wi-Fi, voix et routeur de secours suivent', () => {
    const { d } = make(L('vlan 10 Postes 10.0.10.0/24', 'R1 Gi0/1.10 10.0.10.252/24 hsrp 10.0.10.254 prio 110', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10', 'R2 Gi0/1.10 10.0.10.253/24 hsrp 10.0.10.254', 'R2 Gi0/1 > SW1 Gi0/2 trunk 10', 'PC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 Fa0/1 vlan 10', 'AP1 > SW1 Gi0/5 vlan 10', 'AP1 ssid Bureau vlan 10'))
    relabel(d, 'VLAN 10', 'VLAN 100'); repair(d)
    for (const r of ['R1', 'R2']) expect(node(d, r).ifs!.find((f) => f.ip)?.name).toBe('Gi0/1.100')
    expect(node(d, 'AP1').ssid![0].vlan).toBe('100')
    expect(red(d)).toEqual([])
    const v = make(L('vlan 10 Data 10.0.10.0/24', 'vlan 20 Voix 10.0.20.0/24', 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', 'TEL-1 10.0.20.5/24 gw 10.0.20.254 > SW1 Fa0/1 vlan 10 voix 20')).d
    relabel(v, 'VLAN 20', 'VLAN 200'); repair(v)
    expect(port(v, 'SW1', 'Fa0/1')).toMatchObject({ vlan: '10', voice: '200' })
  })
  it('réseau changé puis « Tout corriger » : les postes suivent la nouvelle adresse du serveur DNS', () => {
    const { d } = make(L('vlan 10 Postes 10.0.10.0/24', 'vlan 30 Serveurs 10.0.30.0/24', 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.30 10.0.30.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,30', 'SRV-DNS 10.0.30.5/24 gw 10.0.30.254 > SW1 Gi0/2 vlan 30', 'PC-1 10.0.10.11/24 gw 10.0.10.254 dns 10.0.30.5,9.9.9.9 > SW1 Fa0/1 vlan 10'))
    relabel(d, '10.0.30.0/24', '10.5.30.0/24'); repair(d)
    const ip = node(d, 'SRV-DNS').ifs![0].ip!
    expect(ip).toMatch(/^10\.5\.30\./)
    expect(node(d, 'PC-1').ifs![0].dns).toBe(ip + ',9.9.9.9')
  })
})

describe('configurations', () => {
  it('les ports à deux chiffres d’un petit switch ne se mélangent pas', () => {
    for (const [a, b] of [['GigabitEthernet10', 'Gi10'], ['gigabitethernet21', 'Gi21'], ['TenGigabitEthernet1/0/11', 'Te1/0/11'], ['TwentyFiveGigE1/0/12', 'Twe1/0/12']]) expect(portName(a)).toBe(b)
    const c = readConf(L('hostname SW1', '!', ...Array.from({ length: 24 }, (_, i) => `interface GigabitEthernet${i + 1}\n switchport mode access\n switchport access vlan ${i < 12 ? 10 : 20}\n!`), 'end'))!
    const { d } = make('PC-1 > SW1 Gi1'); applyConf(d, kind, c)
    expect(node(d, 'SW1').ifs!.filter((f) => /^Gi\d+$/.test(f.name || ''))).toHaveLength(24)
    expect(port(d, 'SW1', 'Gi21')?.vlan).toBe('20')
  })
  it('« allowed vlan remove » : tout sauf ce qui est retiré, pas tout', () => {
    const c = readConf(L('hostname SW1', 'interface Gi0/1', ' switchport mode trunk', ' switchport trunk allowed vlan remove 20', 'end'))!, { d } = make('SW1 Gi0/1 > SW2 Gi0/1'); applyConf(d, kind, c)
    expect(port(d, 'SW1', 'Gi0/1')?.trunk).toBe('1-19,21-4094')
  })
  it('un port sans nom dont l’adresse a changé est mis à jour, pas doublé', () => {
    const { d } = make('R1 192.168.1.1/24 > SW1 Gi0/1'), c = readConf(L('version 15.2', 'hostname R1', 'interface GigabitEthernet0/0', ' ip address 192.168.1.254 255.255.255.0', 'end'))!
    expect(diffConf(d, kind, c).lines.join()).toMatch(/192\.168\.1\.1\/24 sur le schéma, 192\.168\.1\.254\/24/)
    applyConf(d, kind, c)
    expect(node(d, 'R1').ifs!.map((f) => [f.name, f.ip])).toEqual([['Gi0/0', '192.168.1.254']])
  })
  it('un extrait avec « router rip / version 2 » et « end » ne retire rien', () => {
    expect(readConf(L('interface GigabitEthernet0/0', ' ip address 10.0.0.1 255.255.255.252', 'router rip', ' version 2', 'end'))?.full).toBeFalsy()
  })
  it('Proxmox : chaque pont a sa carte, l’adresse part dans son VLAN, les liens réunis le sont des deux côtés', () => {
    const Z = L('vlan 10 LAN 10.1.10.0/24', 'vlan 20 DMZ 10.1.20.0/24', 'vlan 30 Srv 10.1.30.0/24', 'PVE1 type hyperviseur')
    const two = conf(make(L(Z, 'PVE1 vmbr0 10.1.30.20/24 gw 10.1.30.1', 'PVE1 vmbr1 10.1.20.20/24', 'PVE1 eno1 > SW1 Gi0/1 vlan 30', 'PVE1 eno2 > SW1 Gi0/2 vlan 20')).d, 'PVE1')
    expect(two.match(/bridge-ports .*/g)).toEqual(['bridge-ports eno1', 'bridge-ports eno2'])
    const tag = conf(make(L(Z, 'PVE1 vmbr0 10.1.30.20/24', 'PVE1 eno1 > SW1 Gi0/1 trunk 10,30')).d, 'PVE1')
    expect(tag).toMatch(/iface vmbr0 inet manual[^]*bridge-vlan-aware yes[^]*iface vmbr0\.30 inet static\n {4}address 10\.1\.30\.20\/24/)
    const lag = conf(make(L(Z, 'PVE1 eno1 10.1.30.20/24 > SW1 Gi0/1 vlan 30', 'PVE1 eno3..4 > SW1 Gi0/3..4 lacp trunk 10,20')).d, 'PVE1')
    expect(lag).toMatch(/bond-slaves eno3 eno4\n[^]*bond-mode 802\.3ad/); expect(lag).toMatch(/iface vmbr1[^]*bridge-ports bond0/)
    // une machine branchée sur le pont n'est pas sa carte réseau
    expect(conf(make(L(Z, 'PVE1 vmbr0 10.1.30.20/24', 'PVE1 eno1 > SW1 Gi0/1 trunk 10,30', 'VM-1 10.1.10.5/24 > PVE1 vmbr0')).d, 'PVE1')).toMatch(/iface vmbr0 inet manual\n {4}bridge-ports eno1/)
  })
  it('Windows au bout d’un trunk : le VLAN est réglé', () => {
    const w = (type: string) => conf(make(L('vlan 30 Srv 10.1.30.0/24', `SRV-1 type ${type}`, 'SRV-1 os "Windows Server 2022"', 'SRV-1 10.1.30.20/24 > SW1 Gi0/1 trunk 10,30')).d, 'SRV-1')
    expect(w('serveur')).toMatch(/Set-NetAdapter .* -VlanID 30/)
    expect(w('hyperviseur')).toMatch(/Set-VMNetworkAdapterVlan -ManagementOS -Access -VlanId 30/)
  })
})

describe('partage', () => {
  it('un schéma en SVG déposé comme image, rangé à part, part sans ses données', async () => {
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='9' height='9'><metadata id='inkdata'>${JSON.stringify({ els: [{ t: 'stamp', p: { name: 'PC', role: 'SECRET' } }], u: 1 })}</metadata><rect width='9' height='9'/></svg>`
    const ref = (await fromDataUrl('data:image/svg+xml;base64,' + btoa(svg)))!
    expect(isAssetRef(ref)).toBe(true)
    const n = { id: 'a', title: 't', folder: 'f', updated: 1, doc: { type: 'doc', content: [{ type: 'image', attrs: { src: ref } }] } } as unknown as Note
    for (let i = 0; i < 2; i++) { const src = decodeURIComponent((await shareNets([n]))[0].doc.content![0].attrs!.src); expect(src).toContain('<rect'); expect(src).not.toMatch(/SECRET|inkdata/) }
  })
})
