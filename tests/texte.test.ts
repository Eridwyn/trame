import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { parse } from '../src/drawing/net/texte'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { Graph } from '../src/drawing/net/graph'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const make = (t: string) => { const d: InkDoc = { els: [], u: 1 }, r = fromText(d, kind, t); applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh)); return { d, errors: r.errors } }
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
const snap = (d: InkDoc) => JSON.stringify(d.els)
/** modifie le texte comme on le ferait dans le champ */
const edit = (d: InkDoc, f: (s: string) => string) => { const t = toText(d, kind); return fromText(d, kind, f(t), t).errors }
const err = (t: string) => parse(t).errors.map((e) => e.msg + (e.ex ? ' | ' + e.ex : '')).join('\n')

const TOUT = `# Réseaux
vlan 10 Compta 192.168.10.0/24
vlan 20 Voix 192.168.20.0/24
vlan 30 Invités 192.168.30.0/24
vlan 99 Admin 192.168.99.0/24

R1 Gi0/0 203.0.113.2/30 gw 203.0.113.1
R1 Gi0/1.10 192.168.10.252/24 hsrp 192.168.10.254 prio 110
R1 Gi0/1.20 192.168.20.254/24
R1 Gi0/1.30 192.168.30.254/24
R1 Gi0/2 10.0.0.1/30
R1 Gi0/3 off
R1 route 172.16.0.0/16 via 10.0.0.2
R2 Gi0/1.10 192.168.10.253/24 hsrp 192.168.10.254
R2 route 0.0.0.0/0 via 192.168.10.252
SW1 vlan99 192.168.99.2/24
AP1 ssid "Wifi Invités" vlan 30
AP1 ssid Bureau vlan 10
SRV-01 os "Windows Server 2022" role "AD, DNS" mac 00:15:5d:01:02:03
HP_LaserJet type imprimante

Internet > R1 Gi0/0
R1 Gi0/1 > SW1 Gi0/1 trunk 10,20,30 natif 99
R2 Gi0/1 > SW2 Gi0/3 trunk 10
SW1 Gi0/2..3 > SW2 Gi0/1..2 lacp trunk 10,20..30 natif 99
PC-10..15 192.168.10.10..15/24 dns 192.168.10.1,9.9.9.9 > SW1 Fa0/5..10 vlan 10
PC-20 dhcp > SW1 Fa0/12 vlan 10
TEL-01 192.168.20.11/24 > SW1 Fa0/13 vlan 10 voix 20
PC-30 > TEL-01 vlan 10
SRV-01 192.168.10.1/24 > SW2 Fa0/1 vlan 10
HP_LaserJet > SW2 Fa0/2 vlan 10
AP1 > SW1 Gi0/4 trunk 10,30 natif 99
SW1 Fa0/20..24 off
SW2 Fa0/3..6 vlan 30`

describe('convention d’écriture', () => {
  it('tout se lit, et le schéma le contient', () => {
    const { d, errors } = make(TOUT), g = new Graph(d, kind)
    expect(errors).toEqual([])
    expect(['PC-10', 'PC-15'].map((n) => node(d, n).ifs![0])).toMatchObject([{ ip: '192.168.10.10', mask: '/24', dns: '192.168.10.1,9.9.9.9' }, { ip: '192.168.10.15' }])
    const port = (sw: string, p: string) => node(d, sw).ifs!.find((f) => f.name === p)!
    expect(g.links.filter((l) => l.a === node(d, 'PC-15') || l.b === node(d, 'PC-15')).map((l) => [l.fa?.name, l.fb?.name])).toEqual([[undefined, 'Fa0/10']])
    expect(node(d, 'PC-20').ifs![0]).toMatchObject({ dhcp: '1' })
    expect(node(d, 'PC-20').ifs![0].ip).toBeUndefined()
    expect(port('SW1', 'Fa0/13')).toMatchObject({ vlan: '10', voice: '20' })
    expect(port('SW1', 'Gi0/1')).toMatchObject({ trunk: '10,20,30', native: '99' })
    expect(port('SW2', 'Gi0/2')).toMatchObject({ trunk: '10,20-30', native: '99' })
    expect(g.links.filter((l) => l.c.cb === 'lacp').map((l) => l.trunk)).toEqual([true, true])
    expect(port('R1', 'Gi0/1.10')).toMatchObject({ vr: 'hsrp', vip: '192.168.10.254', vprio: '110', vlan: '10' })
    expect(node(d, 'R1').routes).toEqual([{ net: '172.16.0.0/16', via: '10.0.0.2' }])
    expect(node(d, 'R2').p!.gw).toBe('192.168.10.252')
    expect(node(d, 'AP1').ssid).toEqual([{ name: 'Wifi Invités', vlan: '30' }, { name: 'Bureau', vlan: '10' }])
    expect(node(d, 'SRV-01').p).toMatchObject({ os: 'Windows Server 2022', role: 'AD, DNS' })
    expect(node(d, 'HP_LaserJet').k).toBe('printer')
    expect(node(d, 'SW1').ifs!.filter((f) => f.off).map((f) => f.name)).toEqual(['Fa0/20', 'Fa0/21', 'Fa0/22', 'Fa0/23', 'Fa0/24'])
  })
  it('relire son propre texte ne change rien, et le recopier ailleurs donne le même réseau', () => {
    const { d } = make(TOUT), t = toText(d, kind), b = snap(d)
    expect(fromText(d, kind, t).errors).toEqual([])
    expect(snap(d)).toBe(b)
    const c = make(t)
    expect(c.errors).toEqual([])
    expect(toText(c.d, kind)).toBe(t)
  })
  it('une valeur effacée du texte s’efface du schéma', () => {
    const { d } = make(TOUT)
    edit(d, (t) => t.replace(' voix 20', '').replace(/^(PC-10 .*) dns 192.168.10.1,9.9.9.9/m, '$1').replace(' mac 00:15:5d:01:02:03', '').replace(/^R1 route.*\n/m, '').replace(/^SW1 Fa0\/20.*\n?/m, '').replace(' prio 110', '').replace(/^AP1 ssid Bureau.*\n/m, ''))
    expect(node(d, 'SW1').ifs!.find((f) => f.name === 'Fa0/13')!.voice).toBeUndefined()
    expect(node(d, 'PC-10').ifs![0].dns).toBeUndefined()
    expect(node(d, 'PC-11').ifs![0].dns).toBeTruthy()
    expect(node(d, 'SRV-01').ifs![0].mac).toBeUndefined()
    expect(node(d, 'R1').routes).toBeUndefined()
    expect(node(d, 'SW1').ifs!.some((f) => f.off)).toBe(false)
    expect(node(d, 'R1').ifs!.find((f) => f.vip)!.vprio).toBeUndefined()
    expect(node(d, 'AP1').ssid).toHaveLength(1)
  })
  it('renommer garde l’équipement, sa remarque, ses câbles', () => {
    const { d } = make(TOUT), n = node(d, 'SRV-01'), id = n.id, N = d.els.length
    n.p!.note = 'baie 2'
    edit(d, (t) => t.replace(/SRV-01/g, 'SRV-AD'))
    expect(node(d, 'SRV-AD')).toMatchObject({ id, k: 'server', p: { note: 'baie 2', os: 'Windows Server 2022' }, ifs: [{ mac: '00:15:5d:01:02:03' }] })
    edit(d, (t) => t.replace(/PC-15/g, 'SRV-15'))
    expect(node(d, 'SRV-15').k).toBe('server')
    expect(d.els).toHaveLength(N)
  })
  it('une ligne en erreur ne fait rien disparaître', () => {
    for (const bad of ['PC-10 192.168.10.300/24 > SW1', 'PC-10 machin > SW1', 'PC-10 > ', 'PC-10 192.168.10.10/24 gw > SW1 Fa0/5 vlan 10', 'PC-10..15 192.168.10.10..14/24 > SW1 vlan 10']) {
      const { d } = make(TOUT)
      node(d, 'PC-10').p!.note = 'x'
      const L = new Graph(d, kind).links.length, N = d.els.length
      expect(edit(d, (t) => t.replace(/^PC-10 .*$/m, bad))).toHaveLength(1)
      expect(node(d, 'PC-10')).toMatchObject({ p: { note: 'x' }, ifs: [{ ip: '192.168.10.10' }] })
      expect([new Graph(d, kind).links.length, d.els.length]).toEqual([L, N])
    }
  })
  it('noms difficiles, en double, ou absents : personne n’est perdu ni fusionné', () => {
    const d: InkDoc = { els: [], u: 1 }
    const st = (id: string, name: string | undefined, k: string, ifs: object[] = []) => d.els.push({ t: 'stamp', id, k, x: 0, y: 0, s: 40, ns: 1, ...(name ? { p: { name } } : {}), ifs } as InkEl)
    st('a', '2960-A', 'switch', [{ id: 'p1', name: 'Port 1', vlan: '10' }, { id: 'p2', name: 'vmbr0' }]); st('b', 'PC', 'pc', [{ id: 'b1', name: 'Wi-Fi', ip: '10.0.0.5', mask: '/24' }]); st('c', 'PC', 'pc', [{ id: 'c1', ip: '10.0.0.6', mask: '/24' }])
    st('e', undefined, 'pc'); st('f', 'vlan', 'server'); st('g', 'A > B "x" #1', 'nas'); st('h', 'PC-1..3', 'pc'); st('i', 'dhcp', 'server', [{ id: 'i1', name: 'Ethernet 2', ip: '10.0.0.9' }, { id: 'i2', name: 'Po1', ip: '10.0.1.9', mask: '255.255.255.0' }])
    d.els.push({ t: 'line', id: 'l', ns: 1, a1: 'a', a2: 'b', i1: 'p1', i2: 'b1', l1: 'Port 1', l2: 'Wi-Fi', cb: 'eth' })
    const b = snap(d), t = toText(d, kind)
    expect(fromText(d, kind, t).errors).toEqual([])
    expect(snap(d)).toBe(b)
    expect(toText(d, kind)).toBe(t)
  })
  it('deux sites avec le même numéro de VLAN restent deux zones', () => {
    const { d } = make('vlan 10 A 192.168.10.0/24\nvlan 10 B 192.168.110.0/24\nPC-1 192.168.10.5/24 > SW1 vlan 10\nPC-2 192.168.110.5/24 > SW2 vlan 10'), b = snap(d)
    expect(d.els.filter((e) => e.t === 'rect')).toHaveLength(2)
    expect(node(d, 'PC-1').zn).not.toBe(node(d, 'PC-2').zn)
    fromText(d, kind, toText(d, kind))
    expect(snap(d)).toBe(b)
  })
  it('zones et ports en désaccord : relire le texte ne les réécrit pas en silence', () => {
    const { d } = make(TOUT)
    node(d, 'SW1').ifs!.find((f) => f.name === 'Fa0/5')!.vlan = '30'
    node(d, 'SW2').ifs!.find((f) => f.name === 'Gi0/1')!.native = '1'
    delete node(d, 'PC-11').zn
    const b = snap(d), t = toText(d, kind)
    expect(t).toMatch(/^PC-10 .*vlan 10 > SW1 Fa0\/5 vlan 30$/m)
    expect(fromText(d, kind, t).errors).toEqual([])
    expect(snap(d)).toBe(b)
  })
  it('deux adresses sans nom de port, masque écrit en entier ou à part', () => {
    const { d, errors } = make('R1 10.0.0.1/24\nR1 10.0.1.1 255.255.255.0\nPC1 192.168.1.10 /24 > R1')
    expect(errors).toEqual([])
    expect(node(d, 'R1').ifs!.map((f) => [f.ip, f.mask])).toEqual([['10.0.0.1', '/24'], ['10.0.1.1', '/24']])
    expect(node(d, 'PC1').ifs![0]).toMatchObject({ ip: '192.168.1.10', mask: '/24' })
    edit(d, (t) => t.replace('10.0.1.1', '10.0.1.9'))
    expect(node(d, 'R1').ifs!.map((f) => f.ip)).toEqual(['10.0.0.1', '10.0.1.9'])
  })
  it('un hyperviseur relié à trois équipements ne devient pas un switch', () => {
    const { d } = make('Proxmox > SW1\nProxmox > SW2\nProxmox > SW3')
    expect(node(d, 'Proxmox').k).toBe('vm')
  })
  it('les anciens textes marchent toujours', () => {
    for (const t of ['PC-01>SW1 vlan 10', 'PC-01 -> SW1 Fa0/1 vlan 10', 'SW1 - SW2 trunk 10;20', 'PC-02..05 > SW1 vlan 10', 'SW1 > SW2 trunk 10-20', 'R1 g0/1.10 192.168.10.254/24', 'AP1 > SW1 zone Bureau', 'Zone Bureau 10.0.0.0/8', 'A > B fibre']) expect(err(t)).toBe('')
  })
  it('chaque erreur dit quoi, et montre la bonne écriture', () => {
    const cases: [string, RegExp][] = [
      ['PC-10..15 192.168.10.10..14/24 > SW1 Fa0/5..10', /PC-10\.\.15 en compte 6, mais 192\.168\.10\.10\.\.14\/24 en compte 5/],
      ['PC-01 gw > SW1', /manque l'adresse de la passerelle après « gw » \| gw 192/], ['PC-01 gw dns 1.1.1.1 > SW1', /manque l'adresse de la passerelle/],
      ['PC-1..3 192.168.1.10/24 > SW1', /ne peut pas servir 3 fois \| 192\.168\.1\.10\.\.12\/24/], ['PC-1..3 > SW1 Fa0/1', /ne peut pas recevoir 3 câbles \| Fa0\/1\.\.3/],
      ['PC-01 > SW1 vlna 10', /Tu voulais écrire « vlan »/], ['HP imprimante > SW1', /« type » devant \| HP type imprimante/], ['PC-01 > SW1 VLAN10', /mets un espace \| vlan 10/],
      ['R1 route 192.168.20.0 via 10.0.0.2', /manque sa taille/], ['R1 route 192.168.20.0/24', /manque « via »/], ['AP1 ssid Wifi Invités vlan 30', /entre guillemets/],
      ['PC-01 > SW1 vlan 5000', /de 1 à 4094/], ['PC-01 os "Windows > SW1', /guillemet de fin/], ['A > B > C', /un seul/], ['SW1 > SW2 trunk 10, 20', /liste de VLAN/], ['PC-01 192.168.1.10/24 dns 1.1.1.1 8.8.8.8', /deux adresses/], ['vlan 10 Compta 192.168.10.0', /manque sa taille/],
    ]
    for (const [t, re] of cases) expect(err(t), t).toMatch(re)
  })
  it('réseaux au hasard : le texte produit se relit sans erreur et sans rien changer', () => {
    let s = 7
    const rnd = (n: number) => { s = (s * 48271) % 2147483647; return s % n }, pick = <T,>(L: T[]) => L[rnd(L.length)], may = <T extends object>(p: number, o: T) => (rnd(100) < p ? o : {})
    for (let k = 0; k < 800; k++) {
      const d: InkDoc = { els: [], u: 1 }, Z = [1, 2, 3].slice(0, rnd(4)).map((i) => ({ t: 'rect', id: 'z' + i, ns: 1, x1: i * 1e5, y1: 0, x2: i * 1e5 + 10, y2: 10, lb: pick([`VLAN ${i * 10} Nom\n10.${i}.0.0/16`, 'Zone', `VLAN 10 — A 10.${i}.0.0/24`, 'Mon étage\n10.9.0.0/16', `VLAN ${i}`]) })) as InkEl[]
      d.els.push(...Z)
      const N = Array.from({ length: 1 + rnd(7) }, (_, i) => {
        const kd = pick(['pc', 'server', 'switch', 'switch', 'l3switch', 'router', 'ap', 'ipphone', 'printer', 'globe', 'user', 'firewall'])
        const ifs = Array.from({ length: rnd(4) }, (_x, j) => ({ id: `f${i}-${j}`, ...may(70, { name: pick([`Fa0/${j + 1}`, `eth${j}`, `Carte ${j}`, `vlan${j + 5}`, `Gi0/1.${j + 10}`, `Po${j}`]) }), ...may(50, { ip: `10.${i}.${j}.${1 + rnd(200)}`, mask: '/24' }), ...may(20, { dhcp: '1' }), ...may(20, { dns: '1.1.1.1,8.8.8.8' }), ...may(20, { mac: `00:00:00:00:0${i}:0${j}` }), ...may(20, { off: '1' }), ...may(40, { vlan: pick(['10', '20', '7']) }), ...may(20, { trunk: pick(['tous', '10,20', '10 20', '10-15']) }), ...may(20, { native: '99' }), ...may(20, { voice: '20' }), ...may(10, { vr: 'hsrp', vip: '10.0.0.254', vprio: '120' }) }))
        return { t: 'stamp', id: 'n' + i, k: kd, x: i * 100 + 5000, y: 5000, s: 40, ns: 1, ifs, p: { ...may(85, { name: pick(['PC', 'SW', 'SRV', 'COEUR', 'Mon PC', '29x']) + pick(['', '-' + i, String(i)]) }), ...may(40, { gw: '10.0.0.1' }), ...may(20, { os: 'Debian 12' }), ...may(20, { role: 'web' }) }, ...(Z.length ? may(40, { zn: pick(Z).id }) : {}), ...may(15, { routes: [{ net: '10.8.0.0/16', via: '10.0.0.2' }] }), ...may(15, { ssid: [{ name: 'Mon wifi', vlan: '10' }, { name: 'B' }] }) } as unknown as InkEl
      })
      d.els.push(...N)
      for (let i = 0, m = rnd(8); i < m; i++) {
        const a = pick(N), b = pick(N)
        if (a === b) continue
        const fa = pick([...(a.ifs || []), undefined]), fb = pick([...(b.ifs || []), undefined]), cb = pick(['eth', 'trunk', 'fiber', 'lacp', 'wifi', 'wan', undefined])
        d.els.push({ t: 'line', id: 'l' + i, ns: 1, a1: a.id, a2: b.id, ...(fa ? { i1: fa.id, ...(fa.name ? { l1: fa.name } : {}) } : {}), ...(fb ? { i2: fb.id, ...(fb.name ? { l2: fb.name } : {}) } : {}), ...(cb ? { cb } : {}) } as InkEl)
      }
      const b = JSON.parse(snap(d)), t = toText(d, kind), e = fromText(d, kind, t).errors
      expect(e, t).toEqual([])
      expect(JSON.parse(snap(d)), `essai ${k}\n${t}`).toEqual(b)
    }
  })
})
