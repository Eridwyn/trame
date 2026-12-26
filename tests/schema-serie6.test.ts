// Défauts trouvés à la sixième relecture de la 0.3.17 : chacun a son essai, pour ne pas revenir.
import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { beside } from '../src/drawing/net/texte'
import { propose } from '../src/drawing/net/propose'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { layout } from '../src/drawing/net/look'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { connect, fixAll, issuesOf } from '../src/drawing/net/issues'
import { genConfig } from '../src/drawing/net/config'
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
const run = (d: InkDoc, a: string, b: string) => new Sim(new Graph(d, kind)).run(node(d, a).id!, node(d, b).id!)!
const all = (d: InkDoc) => issuesOf(d, kind)
const red = (d: InkDoc) => all(d).filter((i) => !i.tip).map((i) => i.msg)
const relabel = (d: InkDoc, from: string, to: string) => { const z = d.els.find((e) => e.t === 'rect' && String(e.lb).includes(from))!; z.lb = String(z.lb).replace(from, to) }
const conf = (d: InkDoc, n: string, t?: Parameters<typeof genConfig>[2]) => genConfig(d, node(d, n), t)

describe('écrire au clavier', () => {
  it('« FW1 dhcp » ne prend pas la carte du réseau local', () => {
    const T = L('zone LAN 192.168.1.0/24', 'FW1 lan 192.168.1.254/24 > SW1', 'PC-01 192.168.1.1/24 gw 192.168.1.254 > SW1 zone LAN')
    const d = make(T, T + '\nFW1 dhcp > Internet')
    expect(port(d, 'FW1', 'lan')).toMatchObject({ ip: '192.168.1.254' })
    expect(node(d, 'FW1').ifs!.filter((f) => f.dhcp)).toHaveLength(1)
    expect(run(d, 'PC-01', 'Internet').ok).toBe(true)
    // port précisé après coup : la carte sans nom ne reste pas derrière
    const e = make(T, T + '\nFW1 dhcp > Internet', T + '\nFW1 wan dhcp > Internet')
    expect(node(e, 'FW1').ifs!.map((f) => f.name)).toEqual(['lan', 'wan'])
  })
  it('ligne recopiée puis corrigée : celle d’origine garde son interface', () => {
    const V = L('vlan 10 A 192.168.10.0/24', 'vlan 20 B 192.168.20.0/24', 'SWL3 type switch-l3', 'SWL3 vlan10 192.168.10.254/24')
    const d = make(V, V + '\nSWL3 vlan10 192.168.20.254/24', V + '\nSWL3 vlan20 192.168.20.254/24')
    expect(port(d, 'SWL3', 'vlan10')?.ip).toBe('192.168.10.254'); expect(port(d, 'SWL3', 'vlan20')?.ip).toBe('192.168.20.254')
    const P = 'PC-01 192.168.10.1/24 gw 192.168.10.254 > SW1 Fa0/1 vlan 10'
    const e = make(P, P + '\nPC-02 192.168.20.2/24 > SW1 Fa0/1 vlan 20', P + '\nPC-02 192.168.20.2/24 > SW1 Fa0/2 vlan 20')
    expect(port(e, 'SW1', 'Fa0/1')?.vlan).toBe('10'); expect(port(e, 'SW1', 'Fa0/2')?.vlan).toBe('20')
    const f = make(P, P + '\nPC-01 gw 192.168.10.1', P)
    expect(node(f, 'PC-01').p?.gw).toBe('192.168.10.254')
  })
  it('adresse d’un switch sans interface écrite : celle du VLAN qui a ce réseau', () => {
    const V = L('vlan 10 A 192.168.10.0/24', 'SW1 192.168.10.2/24', 'PC-01 > SW1 vlan 10'), d = make(V, V.replace('.10.2', '.10.3'))
    expect(node(d, 'SW1').ifs!.filter((f) => f.ip).map((f) => [f.name, f.ip])).toEqual([['vlan10', '192.168.10.3']])
  })
  it('un exemple ne change pas un équipement du même nom', () => {
    const r = beside('R1 Gi0/1.10 192.168.10.1/24\nR2 > R1', 'R1 Gi0/1.10 192.168.10.252/24 hsrp 192.168.10.254 prio 110\nR2 Gi0/1.10 192.168.10.253/24 hsrp 192.168.10.254')
    expect(r.renamed).toEqual([['R1', 'R3']]); expect(r.text).toMatch(/^R3 Gi0\/1\.10 /); expect(r.text).toContain('\nR2 ')
    expect(beside('SW1 Gi0/1 > SW2', 'PC-01 > SW1').renamed).toEqual([])
  })
  it('ports proposés : celui que la ligne occupe déjà, et une plage pour une plage', () => {
    const w = (d: InkDoc, l: string) => propose(d, kind, l).tips[0]?.w
    expect(w(make('PC-01 > SW1'), 'PC-01 > SW1 ')).toBe('Fa0/1')
    expect(w(make('PC-01 > SW1\nPC-02 > SW1'), 'PC-02 > SW1 ')).toBe('Fa0/2')
    expect(w(make('PC-01 > SW1'), 'PC-10..15 > SW1 ')).toBe('Fa0/2..7')
    expect(w(make('PC-01 > SW1\nPC-10..15 > SW1'), 'PC-10..15 > SW1 ')).toBe('Fa0/2..7')
  })
})

describe('vérifier et simuler', () => {
  const V = L('vlan 10 Compta 192.168.10.0/24', 'vlan 20 Tech 192.168.20.0/24'), PC = L('PC-01 192.168.10.11/24 > SW1 vlan 10', 'PC-02 192.168.20.11/24 > SW1 vlan 20')
  it('sous-interfaces au bout d’un câble simple : il faut un trunk', () => {
    const d = make(L(V, 'R1 Gi0/0 > SW1 Gi0/1', 'R1 Gi0/0.10 192.168.10.254/24', 'R1 Gi0/0.20 192.168.20.254/24', PC))
    expect(red(d)).toContain('Le câble entre R1 et SW1 doit être un trunk')
    fixAll(d, kind)
    expect(all(d)).toEqual([]); expect(conf(d, 'SW1')).toMatch(/interface Gi0\/1\n(?: .*\n)* switchport mode trunk/)
  })
  it('deux VLAN, un routeur sans adresse et un câble simple : le bouton fait le trunk et les interfaces', () => {
    const d = make(L(V, 'R1 > SW1 Gi0/1', PC))
    expect(all(d)[0].fix?.t).toContain('trunk')
    fixAll(d, kind)
    expect(all(d)).toEqual([]); expect(run(d, 'PC-01', 'PC-02').ok).toBe(true)
  })
  it('route de retour oubliée vers un VLAN tout en DHCP : signalée', () => {
    const d = make(L('vlan 10 Atelier 172.20.10.0/24', 'vlan 20 Accueil 172.20.20.0/24', 'SW-C type l3', 'Internet > R1 Gi0/0', 'R1 Gi0/1 172.20.255.1/30 > SW-C Gi0/48 172.20.255.2/30', 'SW-C gw 172.20.255.1', 'SW-C vlan10 172.20.10.1/24', 'SW-C vlan20 172.20.20.1/24', 'R1 route 172.20.10.0/24 via 172.20.255.2', 'PC-01 172.20.10.11/24 gw 172.20.10.1 > SW-C Gi0/1 vlan 10', 'PC-02 dhcp > SW-C Gi0/2 vlan 20'))
    expect(all(d).map((i) => i.msg)).toContain('R1 n\'a pas de route vers 172.20.20.0/24')
    // la vue des adresses montre le lien entre le routeur et le switch de niveau 3
    expect(layout(d, kind, 'ip').E.some((e) => [e.l.a, e.l.b].every((n) => ['R1', 'SW-C'].includes(n.p?.name || '')))).toBe(true)
  })
  it('routeur de bordure avec un réseau à lui : le pare-feu à adresse publique fait du NAT', () => {
    const d = make(L('zone LAN 10.0.0.0/24', 'Internet > R0 Gi0/0', 'R0 type routeur', 'R0 Gi0/0 198.51.100.2/30', 'R0 gw 198.51.100.1', 'R0 lo0 10.255.255.1/32', 'R0 Gi0/3 192.168.99.1/24', 'R0 Gi0/1 203.0.113.1/29 > FW1 Gi0/0 203.0.113.2/29', 'FW1 type pare-feu', 'FW1 gw 203.0.113.1', 'FW1 Gi0/1 10.0.0.254/24 > SW1', 'PC-1..2 10.0.0.11..12/24 gw 10.0.0.254 > SW1 zone LAN'))
    expect(all(d)).toEqual([]); expect(run(d, 'PC-1', 'Internet')).toMatchObject({ ok: true })
  })
  it('une seule adresse d’administration fausse ne déplace pas tout le VLAN', () => {
    const d = make(L('vlan 10 Postes 10.0.10.0/24', 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.99 10.0.99.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,99 natif 99', 'SW1 Gi0/2 > SW2 Gi0/2 trunk 10,99 natif 99', 'SW1 vlan99 10.0.10.2/24 gw 10.0.99.254', 'SW2 vlan99 10.0.99.3/24 gw 10.0.99.254', 'PC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10'))
    fixAll(d, kind)
    expect(port(d, 'SW2', 'vlan99')?.ip).toBe('10.0.99.3'); expect(port(d, 'R1', 'Gi0/1.99')).toBeTruthy(); expect(port(d, 'SW1', 'Gi0/2')?.native).toBe('99')
  })
  it('sortir du VLAN 1 : l’administration du switch suit', () => {
    const d = make(L('vlan 1 LAN 192.168.1.0/24', 'FW1 Gi0/1 192.168.1.254/24 > SW1', 'SW1 vlan1 192.168.1.2/24 gw 192.168.1.254', 'PC-1 192.168.1.11/24 gw 192.168.1.254 > SW1'))
    node(d, 'PC-1').zn = d.els.find((e) => e.t === 'rect')!.id // glissé dans le cadre
    relabel(d, 'VLAN 1 ', 'VLAN 10 ')
    fixAll(d, kind)
    expect(port(d, 'SW1', 'vlan10')?.ip).toBe('192.168.1.2'); expect(all(d)).toEqual([])
  })
  it('deux sites avec le même numéro : celui qui change suit en entier, l’autre ne bouge pas', () => {
    const S = (p: string, r: string, s: string, o: number, pub: string) => L(`Internet > ${r} Gi0/0`, `${r} Gi0/0 ${pub}.2/29`, `${r} gw ${pub}.1`, `${r} Gi0/1.10 10.${o}.10.254/24`, `${r} Gi0/1 > ${s} Gi0/1 trunk 10,20`, `${s} vlan10 10.${o}.10.2/24 gw 10.${o}.10.254`, `${p}-1 10.${o}.10.11/24 gw 10.${o}.10.254 > ${s} Fa0/10 zone Postes-${p}`)
    const d = make(L('zone Postes-A 10.1.10.0/24', 'zone Postes-B 10.2.10.0/24', S('A', 'R1', 'SW1', 1, '203.0.113'), S('B', 'R2', 'SW2', 2, '198.51.100')))
    port(d, 'SW1', 'Fa0/10')!.vlan = port(d, 'SW2', 'Fa0/10')!.vlan = '10'
    relabel(d, 'Postes', 'VLAN 100 Postes'); relabel(d, 'Postes B', 'VLAN 10 Postes B')
    expect(d.els.filter((e) => e.t === 'rect').map((e) => String(e.lb).split('\n')[0])).toEqual(expect.arrayContaining([expect.stringMatching(/^VLAN 100 Postes A/), expect.stringMatching(/^VLAN 10 Postes B/)]))
    fixAll(d, kind)
    expect(port(d, 'SW1', 'vlan100')?.ip).toBe('10.1.10.2'); expect(port(d, 'SW2', 'vlan10')?.ip).toBe('10.2.10.2'); expect(red(d)).toEqual([])
  })
  it('réseau d’un VLAN d’administration sans machine changé : dit, et réparé partout', () => {
    const d = make(L('vlan 99 Admin 192.168.99.0/24', 'vlan 10 A 192.168.10.0/24', 'R1 Gi0/1.99 192.168.99.254/24', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,99', 'SW1 vlan99 192.168.99.2/24 gw 192.168.99.254', 'PC-1 > SW1 vlan 10'))
    expect(all(d)).toEqual([])
    relabel(d, '192.168.99.0', '10.0.99.0')
    expect(red(d)).toHaveLength(2)
    fixAll(d, kind)
    expect(all(d)).toEqual([]); expect(port(d, 'SW1', 'vlan99')?.ip).toBe('10.0.99.2'); expect(node(d, 'SW1').p?.gw).toBe('10.0.99.254')
  })
  it('adresse du serveur DNS changée à la main : conseil, hors de « Tout corriger »', () => {
    const d = make(L('zone LAN 10.0.0.0/24', 'R1 Gi0/1 10.0.0.254/24 > SW1', 'PC-1 10.0.0.11/24 gw 10.0.0.254 dns 10.0.0.53 > SW1 zone LAN', 'SRV-DNS 10.0.0.53/24 gw 10.0.0.254 role DNS > SW1 zone LAN'))
    expect(all(d)).toEqual([])
    node(d, 'SRV-DNS').ifs![0].ip = '10.0.0.60'
    const i = all(d)
    expect(i.map((x) => [x.tip, x.fix?.ask])).toEqual([[true, true]])
    i[0].fix!.run()
    expect(node(d, 'PC-1').ifs![0].dns).toBe('10.0.0.60'); expect(all(d)).toEqual([])
  })
  it('un PC mal rangé qui porte l’adresse d’un DNS : les autres gardent leur DNS', () => {
    const d = make(L('vlan 10 A 10.0.10.0/24', 'vlan 20 B 10.0.20.0/24', 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', 'PC-1 10.0.10.11/24 gw 10.0.10.254 dns 10.0.20.53 > SW1 vlan 10', 'PC-9 10.0.20.53/24 gw 10.0.10.254 > SW1 vlan 10', 'SRV-1 10.0.20.5/24 gw 10.0.20.254 > SW1 vlan 20'))
    fixAll(d, kind)
    expect(node(d, 'PC-1').ifs![0].dns).toBe('10.0.20.53')
  })
})

describe('configurations', () => {
  const V = L('vlan 10 A 10.1.10.0/24', 'vlan 30 Srv 10.1.30.0/24', 'vlan 40 Sto 10.1.40.0/24', 'R1 Gi0/1.10 10.1.10.1/24', 'R1 Gi0/1.30 10.1.30.1/24', 'R1 Gi0/1 > SW1 Gi0/24 trunk', 'PC-1 10.1.10.11/24 gw 10.1.10.1 > SW1 Gi0/9 vlan 10')
  it('Proxmox avec une seconde carte dans un autre VLAN : l’administration part dans le sien, et la simulation le sait', () => {
    const d = make(L(V, 'PVE1 type hyperviseur', 'PVE1 vmbr0 10.1.30.20/24 gw 10.1.30.1', 'PVE1 eno1 > SW1 Gi0/1 trunk 10,30', 'PVE1 eno2 10.1.40.20/24 > SW1 Gi0/2 vlan 40'))
    expect(conf(d, 'PVE1')).toContain('iface vmbr0.30 inet static'); expect(conf(d, 'PVE1')).not.toContain('vmbr0.40')
    expect(run(d, 'PC-1', 'PVE1').ok).toBe(true)
  })
  it('carte étiquetée en face d’un port d’accès : signalé, et réparé', () => {
    const d = make(L(V, 'PVE1 type hyperviseur', 'PVE1 vmbr0.30 10.1.30.20/24 gw 10.1.30.1', 'PVE1 eno1 > SW1 Gi0/1 vlan 30'))
    expect(red(d)).toEqual(['Le câble entre PVE1 et SW1 doit être un trunk'])
    fixAll(d, kind)
    expect(red(d)).toEqual([]); expect(port(d, 'SW1', 'Gi0/1')).toMatchObject({ trunk: '30' })
  })
  it('deux agrégats et un seul bond écrit : il prend celui de son VLAN', () => {
    const d = make(L(V, 'SRV-1 bond0 10.1.40.20/24', 'SRV-1 eth0..1 > SW1 Gi0/1..2 lacp 1 trunk 10,30', 'SRV-1 eth2..3 > SW1 Gi0/3..4 lacp 2 vlan 40'))
    expect(conf(d, 'SRV-1', 'debian')).toMatch(/iface bond0 inet static\n(?: +.*\n)* +bond-slaves eth2 eth3/)
  })
  it('une carte « LOM1 » est une vraie carte, et deux adresses d’un agrégat restent', () => {
    const d = make(L(V, 'SRV-1 port LOM1 10.1.30.20/24 gw 10.1.30.1 > SW1 Gi0/1 vlan 30'))
    expect(conf(d, 'SRV-1', 'debian')).toMatch(/iface LOM1 inet static\n +address 10\.1\.30\.20\/24\n +gateway 10\.1\.30\.1/)
    const e = make(L(V, 'SRV-1 eth0 10.1.30.20/24 > SW1 Gi0/1 lacp 1 vlan 30', 'SRV-1 eth1 10.1.30.21/24 > SW1 Gi0/2 lacp 1 vlan 30'))
    for (const a of ['10.1.30.20/24', '10.1.30.21/24']) expect(conf(e, 'SRV-1', 'debian')).toContain('address ' + a)
  })
  it('Hyper-V : la commande vise la bonne carte virtuelle', () => {
    const d = make(L(V, 'HV1 type hyperviseur os "Windows Server 2022"', 'HV1 port "vEthernet (LAN)" 10.1.30.20/24', 'HV1 port "vEthernet (Sto)" 10.1.40.20/24', 'HV1 port NIC1 > SW1 Gi0/1 trunk'))
    const c = conf(d, 'HV1', 'windows')
    expect(c).toContain('-VMNetworkAdapterName "LAN" -Access -VlanId 30'); expect(c).toContain('-VMNetworkAdapterName "Sto" -Access -VlanId 40')
  })
  it('« Relier » prend le port qui a la bonne adresse ou la bonne description', () => {
    const d = make(L('R1 Gi0/0 203.0.113.2/30', 'R1 Gi0/1 172.20.255.1/30', 'SW-C type l3', 'SW-C Gi0/48 172.20.255.2/30', 'SW-A Gi0/1', 'SW-A Gi0/2 trunk 10', 'SW-B Gi0/1 trunk 10'))
    port(d, 'SW-A', 'Gi0/2')!.desc = 'vers SW-B'
    const c = connect(d, kind, node(d, 'R1').id!, node(d, 'SW-C').id!)!, g = new Graph(d, kind), l = g.links.find((x) => x.c === c)!
    expect([l.fa?.name, l.fb?.name, l.trunk]).toEqual(['Gi0/1', 'Gi0/48', false])
    const c2 = connect(d, kind, node(d, 'SW-A').id!, node(d, 'SW-B').id!)!
    expect(new Graph(d, kind).links.find((x) => x.c === c2)?.fa?.name).toBe('Gi0/2')
    expect(toText(d, kind)).toContain('R1 Gi0/1 > SW-C Gi0/48')
  })
})
