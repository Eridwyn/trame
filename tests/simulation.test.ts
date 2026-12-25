import { describe, it, expect } from 'vitest'
import { fromText } from '../src/drawing/net/saisie'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { Graph } from '../src/drawing/net/graph'
import { issuesOf, fixAll } from '../src/drawing/net/issues'
import { Sim } from '../src/drawing/net/sim'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const make = (t: string) => { const d: InkDoc = { els: [], u: 1 }, r = fromText(d, kind, t); expect(r.errors).toEqual([]); applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh)); return d }
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
const go = (d: InkDoc, a: string, b: string, ...off: string[]) => new Sim(new Graph(d, kind), new Set(off.map((n) => node(d, n).id!))).run(node(d, a).id!, node(d, b).id!)!
const why = (d: InkDoc, a: string, b: string, ...off: string[]) => { const r = go(d, a, b, ...off); return r.ok ? 'ok' : r.why! }
const msgs = (d: InkDoc) => issuesOf(d, kind).map((i) => (i.tip ? 'conseil ' : '') + i.msg)

const SITES = `R1 Gi0/0 192.168.10.254/24
R1 Gi0/1 10.0.0.1/30
R2 Gi0/0 192.168.20.254/24
R2 Gi0/1 10.0.0.2/30
R1 Gi0/1 > R2 Gi0/1
PC-1 192.168.10.1/24 gw 192.168.10.254 > SW1
R1 Gi0/0 > SW1
PC-2 192.168.20.1/24 gw 192.168.20.254 > SW2
R2 Gi0/0 > SW2`

describe('A joint B ?', () => {
  it('sans route : le dit, propose la route, à l’aller puis au retour', () => {
    const d = make(SITES)
    let r = go(d, 'PC-1', 'PC-2')
    expect(r.why).toMatch(/R1 n'a pas d'interface dans le réseau de PC-2, ni de route vers lui/)
    expect(r.fix!.t).toBe('Ajouter la route 192.168.20.0/24 via 10.0.0.2 sur R1')
    r.fix!.run()
    r = go(d, 'PC-1', 'PC-2')
    expect(r.why).toMatch(/la réponse ne revient pas/)
    expect(r.fix!.t).toBe('Ajouter la route 192.168.10.0/24 via 10.0.0.1 sur R2')
    r.fix!.run()
    expect(why(d, 'PC-1', 'PC-2')).toBe('ok')
    expect(go(d, 'PC-1', 'PC-2').steps.map((s) => s.t).join('\n')).toMatch(/R1 a une route vers ce réseau : le paquet part vers 10\.0\.0\.2/)
    expect(why(d, 'PC-1', 'R2')).toBe('ok')
  })
  it('la route par défaut mène à Internet : la route manquante est quand même proposée', () => {
    const d = make(SITES + '\nR1 Gi0/2 203.0.113.2/30 gw 203.0.113.1\nInternet > R1 Gi0/2')
    expect(go(d, 'PC-1', 'PC-2').fix?.t).toBe('Ajouter la route 192.168.20.0/24 via 10.0.0.2 sur R1')
    expect(why(d, 'PC-1', 'Internet')).toBe('ok')
  })
  it('HSRP : le plus prioritaire répond, l’autre prend le relais quand il tombe', () => {
    const d = make(`vlan 10 A 192.168.10.0/24
vlan 20 B 192.168.20.0/24
R1 Gi0/1.10 192.168.10.252/24 hsrp 192.168.10.254 prio 110
R1 Gi0/1.20 192.168.20.252/24 hsrp 192.168.20.254 prio 110
R2 Gi0/1.10 192.168.10.253/24 hsrp 192.168.10.254
R2 Gi0/1.20 192.168.20.253/24 hsrp 192.168.20.254
R1 Gi0/1 > SW1 trunk 10,20
R2 Gi0/1 > SW1 trunk 10,20
PC-1 > SW1 vlan 10
PC-2 > SW1 vlan 20`)
    expect(node(d, 'PC-1').p!.gw).toBe('192.168.10.254')
    expect(msgs(d)).toEqual([])
    expect(go(d, 'PC-1', 'PC-2').steps.map((s) => s.t).join('\n')).toMatch(/R1 répond à 192\.168\.10\.254 \(HSRP, priorité 110\)/)
    const r = go(d, 'PC-1', 'PC-2', 'R1')
    expect(r.ok).toBe(true)
    expect(r.steps.map((s) => s.t).join('\n')).toMatch(/R1 ne répond plus : R2 prend le relais/)
    expect(Sim.impact(new Graph(d, kind), new Set([node(d, 'R1').id!])).hit).toEqual([])
    expect(why(d, 'PC-1', 'PC-2', 'R1', 'R2')).toMatch(/éteint/)
  })
  it('port éteint : coupe, le dit, propose de l’allumer', () => {
    const d = make('PC-1 192.168.1.1/24 > SW1 Fa0/1 off\nPC-2 192.168.1.2/24 > SW1 Fa0/2')
    const r = go(d, 'PC-1', 'PC-2')
    expect(r.why).toBe('Le port Fa0/1 de SW1 est éteint.')
    r.fix!.run()
    expect(why(d, 'PC-1', 'PC-2')).toBe('ok')
  })
  it('PC derrière un téléphone, machine virtuelle derrière son hyperviseur, deux PC sur une box', () => {
    const d = make(`vlan 10 A 192.168.10.0/24
vlan 20 Voix 192.168.20.0/24
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.20 192.168.20.254/24
R1 Gi0/1 > SW1 trunk 10,20
TEL-1 192.168.20.5/24 > SW1 Fa0/1 vlan 10 voix 20
PC-1 192.168.10.5/24 > TEL-1 vlan 10
Proxmox 192.168.10.9/24 gw 192.168.10.254 > SW1 Gi0/2 trunk 10,20
SRV-VM1 192.168.20.8/24 > Proxmox vlan 20`)
    expect(node(d, 'Proxmox').zn).toBeUndefined()
    expect(msgs(d)).toEqual([])
    for (const [a, b] of [['PC-1', 'R1'], ['PC-1', 'TEL-1'], ['SRV-VM1', 'PC-1'], ['PC-1', 'SRV-VM1']]) expect(why(d, a, b), a + b).toBe('ok')
    const e = make('Box type box\nBox 192.168.1.1/24\nPC-1 192.168.1.2/24 gw 192.168.1.1 > Box\nPC-2 192.168.1.3/24 gw 192.168.1.1 > Box\nInternet > Box')
    expect(why(e, 'PC-1', 'PC-2')).toBe('ok')
    expect(why(e, 'PC-1', 'Internet')).toBe('ok')
  })
  it('joindre un switch : par le VLAN de son interface, pas par celui de son premier port', () => {
    const d = make('vlan 10 A 192.168.10.0/24\nvlan 99 Admin 192.168.99.0/24\nSW1 vlan99 192.168.99.2/24\nPC-1 > SW1 Fa0/1 vlan 10\nADM 192.168.99.5/24 > SW1 Fa0/2 vlan 99')
    expect(why(d, 'ADM', 'SW1')).toBe('ok')
    expect(why(d, 'PC-1', 'SW1')).toMatch(/passerelle/)
  })
  it('l’adresse du routeur est sur un autre port que le câble', () => {
    const d = make('R1 Gi0/0 192.168.1.254/24\nR1 Gi0/1 10.0.0.1/24\nPC-1 192.168.1.1/24 gw 192.168.1.254 > SW1\nSW1 > R1 Gi0/1\nPC-2 10.0.0.2/24 gw 10.0.0.1 > R1 Gi0/2')
    expect(why(d, 'PC-1', 'R1')).toMatch(/arrive sur Gi0\/1 de R1, mais l'adresse 192\.168\.1\.254 est sur Gi0\/0/)
  })
  it('deux accès à Internet : couper l’un ne coupe pas l’autre ; un câble console ne transporte rien', () => {
    const d = make('R1 Gi0/0 dhcp\nR1 Gi0/2 192.168.1.254/24\nInternet > R1 Gi0/0\nR1 Gi0/2 > SW1\nPC-1 192.168.1.1/24 gw 192.168.1.254 > SW1\nFAI-2 > R1 Gi0/1\nPC-9 192.168.1.9/24 > SW1 console')
    expect(why(d, 'PC-1', 'Internet')).toBe('ok')
    expect(why(d, 'PC-1', 'FAI-2')).toBe('ok')
    expect(why(d, 'PC-9', 'PC-1')).toMatch(/Aucun câble/)
  })
  it('machine en DHCP : joignable dans sa zone, sans inventer d’adresse', () => {
    const d = make('vlan 10 A 192.168.10.0/24\nR1 Gi0/0 192.168.10.254/24\nR1 Gi0/0 > SW1 vlan 10\nPC-1 dhcp > SW1 vlan 10\nPC-2 192.168.10.5/24 > SW1 vlan 10\nInternet > R1 Gi0/1')
    expect(node(d, 'PC-1').ifs![0].ip).toBeUndefined()
    expect(msgs(d)).toEqual([])
    expect(why(d, 'PC-1', 'PC-2')).toBe('ok')
    expect(why(d, 'PC-1', 'Internet')).toBe('ok')
    expect(go(d, 'PC-1', 'PC-2').hops[0].src).toBe('adresse donnée par le DHCP')
  })
  it('deux cartes : la bonne est choisie des deux côtés', () => {
    const d = make('SRV-1 eth0 192.168.1.5/24\nSRV-1 eth1 10.0.0.5/24\nSRV-1 eth0 > SW1\nSRV-1 eth1 > SW2\nPC-1 192.168.1.1/24 > SW1\nPC-2 10.0.0.1/24 > SW2')
    expect(why(d, 'PC-1', 'SRV-1')).toBe('ok')
    expect(why(d, 'PC-2', 'SRV-1')).toBe('ok')
    expect(why(d, 'SRV-1', 'PC-2')).toBe('ok')
  })
})

describe('contrôles', () => {
  it('passerelle manquante hors zone, derrière deux routeurs', () => {
    const d = make(SITES.replace('PC-1 192.168.10.1/24 gw 192.168.10.254', 'PC-1 192.168.10.1/24').replace('PC-2 192.168.20.1/24 gw 192.168.20.254', 'PC-2 192.168.20.1/24'))
    expect(msgs(d)).toEqual(["PC-1 n'a pas de passerelle", "PC-2 n'a pas de passerelle"])
    fixAll(d, kind)
    expect([node(d, 'PC-1').p!.gw, node(d, 'PC-2').p!.gw]).toEqual(['192.168.10.254', '192.168.20.254'])
  })
  it('serveur à deux cartes : pas de fausse alerte, « Tout corriger » garde la seconde adresse', () => {
    const d = make('vlan 10 A 192.168.10.0/24\nR1 Gi0/0 192.168.10.254/24\nR1 Gi0/0 > SW1 vlan 10\nSRV-1 eth0 192.168.10.5/24 gw 192.168.10.254\nSRV-1 eth1 10.0.0.5/24\nSRV-1 eth0 > SW1 vlan 10')
    expect(msgs(d)).toEqual([])
    fixAll(d, kind)
    expect(node(d, 'SRV-1').ifs!.map((f) => f.ip)).toEqual(['192.168.10.5', '10.0.0.5'])
  })
  it('sous-interfaces derrière un port d’accès : un trunk est proposé, et « Tout corriger » s’arrête', () => {
    const d = make('vlan 10 A 192.168.10.0/24\nvlan 20 B 192.168.20.0/24\nR1 Gi0/1.10 192.168.10.254/24\nR1 Gi0/1.20 192.168.20.254/24\nR1 Gi0/1 > SW1 Gi0/1 vlan 10\nPC-1 > SW1 vlan 10\nPC-2 > SW1 vlan 20')
    expect(msgs(d)).toEqual(['Le câble entre SW1 et R1 doit être un trunk'].map((x) => (msgs(d)[0].includes('R1 et SW1') ? 'Le câble entre R1 et SW1 doit être un trunk' : x)))
    expect(fixAll(d, kind)).toBe(1)
    expect(msgs(d)).toEqual([])
    expect(why(d, 'PC-1', 'PC-2')).toBe('ok')
  })
  it('switch de niveau 3 : l’interface de VLAN est créée, pas une sous-interface', () => {
    const d = make('vlan 10 A 192.168.10.0/24\nvlan 30 C 192.168.30.0/24\nCOEUR type switch-l3\nCOEUR vlan10 192.168.10.254/24\nPC-1 > COEUR vlan 10\nPC-3 > COEUR vlan 30')
    fixAll(d, kind)
    expect(node(d, 'COEUR').ifs!.find((f) => f.name === 'vlan30')).toMatchObject({ ip: '192.168.30.254', vlan: '30' })
    expect(msgs(d)).toEqual([])
    expect(why(d, 'PC-1', 'PC-3')).toBe('ok')
  })
  it('borne en trunk : ses clients de deux réseaux ne sont pas mélangés ; un VLAN de Wi-Fi absent du trunk se voit', () => {
    const d = make(`vlan 10 A 192.168.10.0/24
vlan 30 Invités 192.168.30.0/24
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.30 192.168.30.254/24
R1 Gi0/1 > SW1 trunk 10,30
AP1 ssid Bureau vlan 10
AP1 ssid Invites vlan 30
AP1 > SW1 trunk 10,30
LAP-1 192.168.10.7/24 > AP1 wifi vlan 10
TEL-B type smartphone
TEL-B 192.168.30.7/24 > AP1 wifi vlan 30`)
    expect(msgs(d)).toEqual([])
    const g = new Graph(d, kind), l = g.links.find((x) => [x.a, x.b].includes(node(d, 'AP1')) && x.trunk)!
    for (const f of [l.fa, l.fb]) if (f) f.trunk = '10'
    expect(msgs(d).join()).toMatch(/VLAN 30/)
    fixAll(d, kind)
    expect(msgs(d)).toEqual([])
  })
  it('VLAN natif différent, HSRP mal réglé, routes fausses, même réseau sur deux ports', () => {
    const d = make('SW1 Gi0/1 > SW2 Gi0/1 trunk 10 natif 99')
    node(d, 'SW2').ifs![0].native = '1'
    expect(msgs(d).join()).toMatch(/VLAN natif différent entre SW1 et SW2/)
    fixAll(d, kind)
    expect(node(d, 'SW2').ifs![0].native).toBe('99')
    const e = make(`R1 Gi0/0 192.168.1.1/24 hsrp 192.168.2.254
R2 Gi0/0 192.168.1.2/24 hsrp 192.168.1.1
R3 Gi0/0 10.0.0.1/24
R3 Gi0/1 10.0.0.2/24
R3 route 172.16.0.0/16 via 192.168.7.7
R4 Gi0/0 10.9.0.1/24 vrrp 10.9.0.254`)
    const m = msgs(e).join('\n')
    for (const re of [/192\.168\.2\.254 est hors de son réseau/, /192\.168\.1\.1 est déjà celle de R1/, /dans le même réseau/, /hors de ses réseaux/, /conseil .*aucun autre routeur ne partage/]) expect(m).toMatch(re)
  })
  it('deux sites avec les mêmes adresses privées, reliés par Internet : pas de fausse alerte', () => {
    const S = (n: string) => `R${n} Gi0/0 192.168.1.254/24\nInternet > R${n} Gi0/1\nR${n} Gi0/0 > SW${n}\nPC-${n} 192.168.1.1/24 gw 192.168.1.254 > SW${n}`
    const d = make(S('1') + '\n' + S('2'))
    expect(msgs(d)).toEqual([])
    expect(why(d, 'PC-1', 'Internet')).toBe('ok')
    expect(why(d, 'PC-2', 'Internet')).toBe('ok')
  })
})
