// Défauts trouvés à la huitième relecture de la 0.3.17 : chacun a son essai, et chaque règle resserrée a celui du cas juste voisin.
import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { propose } from '../src/drawing/net/propose'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { layout } from '../src/drawing/net/look'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { genConfig } from '../src/drawing/net/config'
import { applyConf, readConf } from '../src/drawing/net/conf'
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
const set = (d: InkDoc, n: string, ...P: string[]) => P.map((p) => { const f = port(d, n, p)!; return f.trunk ? 'T' + f.trunk : 'v' + f.vlan })
const run = (d: InkDoc, a: string, b: string, off: string[] = []) => new Sim(new Graph(d, kind), new Set(off)).run(node(d, a).id!, node(d, b).id!)!
const all = (d: InkDoc) => issuesOf(d, kind)
const msgs = (d: InkDoc) => all(d).map((i) => i.msg)
const hard = (d: InkDoc) => all(d).filter((i) => !i.tip).map((i) => i.msg)
const fix = (d: InkDoc, re: RegExp) => { const i = all(d).find((x) => re.test(x.msg)); expect(i?.fix, re.source).toBeTruthy(); i!.fix!.run(); return i! }
const relabel = (d: InkDoc, from: string, to: string) => { const z = d.els.find((e) => e.t === 'rect' && String(e.lb).includes(from))!; z.lb = String(z.lb).replace(from, to) }
const V2 = L('vlan 10 Postes 10.0.10.0/24', 'vlan 20 Serveurs 10.0.20.0/24')
const HOSTS = L('PC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10', 'SRV-1 10.0.20.11/24 gw 10.0.20.254 > SW1 vlan 20')
const wan = (n: string) => L(`Internet > ${n} Gi0/0`, `${n} Gi0/0 203.0.113.2/29`, `${n} gw 203.0.113.1`)

describe('un serveur et ses agrégats', () => {
  const T = (lag = '') => L('vlan 10 LAN 10.1.10.0/24', 'vlan 30 Srv 10.1.30.0/24', 'vlan 40 Sto 10.1.40.0/24', 'FW1 Gi0/0 > SW1 Gi0/24 trunk', 'FW1 Gi0/0.10 10.1.10.1/24', 'FW1 Gi0/0.30 10.1.30.1/24', 'PC-3 10.1.30.9/24 gw 10.1.30.1 > SW1 Fa0/3 vlan 30', 'PVE1 type hyperviseur', 'PVE1 vmbr0.30 10.1.30.20/24 gw 10.1.30.1', `PVE1 eno1..2 > SW1 Gi0/1..2 lacp${lag} vlan 30`, 'PVE1 vmbr1 10.1.40.20/24', `PVE1 eno3..4 > SW2 Gi0/1..2 lacp${lag} vlan 40`, 'NAS1 10.1.40.9/24 > SW2 Gi0/5 vlan 40')
  for (const lag of ['', ' 1']) it(`régler celui de SW1 ne touche pas celui de SW2 (« lacp${lag} »)`, () => {
    const d = make(T(lag))
    fix(d, /doit être un trunk/)
    expect(set(d, 'SW1', 'Gi0/1', 'Gi0/2')).toEqual(['T30', 'T30'])
    expect(set(d, 'SW2', 'Gi0/1', 'Gi0/2')).toEqual(['v40', 'v40'])
    expect(run(d, 'PVE1', 'NAS1').ok).toBe(true)
    fixAll(d, kind)
    expect(run(d, 'PVE1', 'NAS1').ok).toBe(true)
  })
  it('voisin : un seul agrégat sur deux switchs empilés, un câble vers chacun, reste d’un bloc', () => {
    const d = make(L(V2, 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', 'SW1 Gi0/2 > SW2 Gi0/2 trunk 10,20', 'SRV-9 bond0.10 10.0.10.9/24', 'SRV-9 bond0.20 10.0.20.9/24 gw 10.0.20.254', 'SRV-9 eth0 > SW1 Gi0/5 lacp 1 trunk 10', 'SRV-9 eth1 > SW2 Gi0/5 lacp 1 trunk 10', HOSTS))
    fix(d, /Le VLAN 20 s'arrête entre SRV-9/)
    expect([...set(d, 'SW1', 'Gi0/5'), ...set(d, 'SW2', 'Gi0/5')]).toEqual(['T10,20', 'T10,20'])
    expect(hard(d)).toEqual([])
  })
  it('deux câbles vers chaque switch : un seul agrégat si la machine n’a que « bond0 », deux si rien ne le dit', () => {
    const n = (x: string) => { const g = new Graph(make(L(V2, x, 'SRV-9 eth0..1 > SW1 Gi0/5..6 lacp vlan 10', 'SRV-9 eth2..3 > SW2 Gi0/5..6 lacp vlan 10')), kind); return g.mates(g.links[0]).length }
    expect([n('SRV-9 bond0 10.0.10.9/24'), n('SRV-9 type serveur')]).toEqual([4, 2])
  })
  it('un câble lu dans une autre copie du schéma donne le même agrégat', () => {
    const d = make(L(V2, 'SW1 Gi0/1..2 > SW2 Gi0/1..2 lacp trunk 10')), l = new Graph(d, kind).links[0]
    expect(new Graph(d, kind).mates(l)).toHaveLength(2)
  })
  const two = (a: string, b: string) => L('vlan 99 Admin 10.0.99.0/24', V2, wan('R1'), 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1.99 10.0.99.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20,99', HOSTS, 'PVE1 type hyperviseur', 'PVE1 bond0 10.0.99.10/24 gw 10.0.99.254', `PVE1 eno1..2 > SW1 Gi0/11..12 ${a} vlan 99`, `PVE1 eno3..4 > SW1 Gi0/13..14 ${b} trunk 10,20`)
  it('deux agrégats sans numéro vers le même switch : un conseil, et « Tout corriger » n’y touche pas', () => {
    const d = make(two('lacp', 'lacp')), t = JSON.stringify(d.els)
    expect(hard(d)).toEqual([])
    expect(msgs(d)).toEqual(['Deux agrégats entre PVE1 et SW1 n\'ont pas de numéro'])
    fixAll(d, kind)
    expect(JSON.stringify(d.els)).toBe(t)
    fix(d, /pas de numéro/)
    expect(all(d)).toEqual([])
    expect(genConfig(d, node(d, 'SW1'), 'cisco').match(/channel-group \d/g)).toEqual(['channel-group 1', 'channel-group 1', 'channel-group 2', 'channel-group 2'])
    expect(set(d, 'SW1', 'Gi0/11', 'Gi0/12', 'Gi0/13', 'Gi0/14')).toEqual(['v99', 'v99', 'T10,20', 'T10,20'])
    const e = make(toText(d, kind))
    expect(['Gi0/11', 'Gi0/13'].map((p) => port(e, 'SW1', p)!.lag)).toEqual(['1', '2'])
  })
  it('sans numéro, puis la configuration du switch collée avec ses groupes 1 et 2 : ils restent séparés', () => {
    const conf = genConfig(make(two('lacp 1', 'lacp 2')), node(make(two('lacp 1', 'lacp 2')), 'SW1'), 'cisco'), d = make(two('lacp', 'lacp'))
    applyConf(d, kind, readConf(conf)!)
    expect(['Gi0/11', 'Gi0/12', 'Gi0/13', 'Gi0/14'].map((p) => port(d, 'SW1', p)!.lag)).toEqual(['1', '1', '2', '2'])
    expect(all(d)).toEqual([])
  })
  it('voisin : les mêmes, numérotés, ne disent rien', () => { expect(all(make(two('lacp 1', 'lacp 2')))).toEqual([]) })
  it('voisin : un câble en accès au milieu d’un vrai agrégat reste signalé, sans correction d’office', () => {
    const d = make(L(V2, 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', HOSTS, 'SW1 Gi0/7..8 > SW2 Gi0/7..8 lacp trunk 10,20', 'PC-2 10.0.10.12/24 gw 10.0.10.254 > SW2 vlan 10'))
    for (const n of ['SW1', 'SW2']) { const f = port(d, n, 'Gi0/8')!; delete f.trunk; f.vlan = '10' }
    const i = all(d).find((x) => /pas les mêmes VLAN/.test(x.msg))
    expect(i?.fix?.ask).toBe(true)
  })
  it('la liste écrite l’emporte sur le « tous » posé par la souris', () => {
    const d = make(L(V2, 'SW1 Gi0/1 > SW2 Gi0/1 trunk 10,20', 'PC-01 10.0.10.11/24 > SW1 Fa0/1 vlan 10', 'PC-02 10.0.10.12/24 > SW2 Fa0/1 vlan 10'))
    connect(d, kind, node(d, 'SW1').id!, node(d, 'SW2').id!)
    for (const c of d.els.filter((e) => e.cb === 'trunk')) c.cb = 'lacp'
    fix(d, /pas les mêmes VLAN/)
    for (const n of ['SW1', 'SW2']) expect(node(d, n).ifs!.filter((f) => f.trunk).map((f) => f.trunk)).toEqual(['10,20', '10,20'])
  })
  it('« Mettre le port en VLAN » règle les deux câbles d’un agrégat en accès', () => {
    const d = make(L(V2, 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', HOSTS, 'NAS1 bond0 10.0.20.40/24 gw 10.0.20.254', 'NAS1 eth0..1 > SW1 Gi0/5..6 lacp vlan 20'))
    for (const p of ['Gi0/5', 'Gi0/6']) port(d, 'SW1', p)!.vlan = '10'
    fix(d, /n'est pas dans le VLAN 20/)
    expect(set(d, 'SW1', 'Gi0/5', 'Gi0/6')).toEqual(['v20', 'v20'])
    expect(all(d)).toEqual([])
  })
  it('un VLAN coupé entre deux switchs n’est pas reproché à l’autre agrégat du serveur', () => {
    const d = make(L(V2, 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', 'SW1 Gi0/2 > SW2 Gi0/2 trunk 20', 'PC-2 10.0.20.12/24 gw 10.0.20.254 > SW2 vlan 20', 'SRV-9 bond0 10.0.10.9/24 gw 10.0.10.254', 'SRV-9 eth0..1 > SW2 Gi0/11..12 lacp 1 vlan 10', 'SRV-9 bond1 10.0.20.9/24', 'SRV-9 eth2..3 > SW1 Gi0/11..12 lacp 2 vlan 20', HOSTS))
    expect(hard(d)).toEqual(['Le VLAN 10 s\'arrête entre SW1 et SW2'])
    fixAll(d, kind)
    expect([...set(d, 'SW1', 'Gi0/2', 'Gi0/11'), ...set(d, 'SW2', 'Gi0/11')]).toEqual(['T10,20', 'v20', 'v10'])
    expect(hard(d)).toEqual([])
  })
  it('un trunk qui oublie le VLAN d’une carte étiquetée est signalé ; complet, il ne dit rien', () => {
    const t = (tr: string) => L('vlan 10 Admin 10.0.10.0/24', 'vlan 50 Stockage 10.0.50.0/24', 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10', 'PVE1 type hyperviseur', 'PVE1 vmbr0 10.0.10.11/24 gw 10.0.10.254', 'PVE1 vmbr0.50 10.0.50.11/24', `PVE1 eno1 > SW1 Gi0/11 trunk ${tr} natif 10`, 'NAS-1 10.0.50.20/24 > SW1 Gi0/20 vlan 50', 'PC-1 10.0.10.30/24 gw 10.0.10.254 > SW1 vlan 10'), d = make(t('10'))
    fix(d, /Le VLAN 50 s'arrête entre PVE1 et SW1/)
    expect(run(d, 'PVE1', 'NAS-1').ok).toBe(true)
    expect(hard(d)).toEqual([])
    for (const tr of ['10,50', '10..60', '']) expect(hard(make(t(tr)))).toEqual([])
  })
})

describe('un pare-feu à plusieurs agrégats', () => {
  const T = (a: string, b: string) => L(V2, 'vlan 30 DMZ 10.0.30.0/24', 'FW1 type pare-feu', wan('FW1'), 'FW1 Po1.10 10.0.10.254/24', 'FW1 Po1.20 10.0.20.254/24', `FW1 Gi0/1..2 > SW1 Gi0/1..2 lacp${a}`, 'FW1 Po2 10.0.30.254/24', `FW1 Gi0/3..4 > SW1 Gi0/3..4 lacp${b} vlan 30`, 'WEB-1 10.0.30.11/24 gw 10.0.30.254 > SW1 vlan 30', HOSTS)
  it('Po2 en accès n’est pas pris pour Po1', () => {
    const d = make(T(' 1 trunk 10,20', ' 2'))
    expect(all(d)).toEqual([])
    expect(run(d, 'WEB-1', 'Internet').ok).toBe(true)
    expect(hard(make(T(' trunk 10,20', '')))).toEqual([])
  })
  it('voisin : Po1 vraiment en accès est signalé, une seule fois', () => {
    const d = make(T(' 1 vlan 10', ' 2'))
    expect(msgs(d).filter((m) => /doit être un trunk/.test(m))).toHaveLength(1)
    fix(d, /doit être un trunk/)
    expect(set(d, 'SW1', 'Gi0/3', 'Gi0/4')).toEqual(['v30', 'v30'])
    expect(all(d)).toEqual([])
  })
  it('« lagg0.10 » et « Eth-Trunk1.10 » sont des agrégats', () => {
    for (const p of ['lagg0', 'Eth-Trunk1']) {
      const d = make(L(V2, 'FW1 type pare-feu', wan('FW1'), `FW1 ${p}.10 10.0.10.254/24`, `FW1 ${p}.20 10.0.20.254/24`, 'FW1 Gi0/1..2 > SW1 Gi0/1..2 lacp trunk 10,20', HOSTS))
      expect(all(d)).toEqual([])
      expect(run(d, 'PC-1', 'SRV-1').ok).toBe(true)
    }
  })
})

describe('« n’a pas de câble »', () => {
  it('ne dit rien d’un pare-feu virtuel, de ports « LAN » sur un trunk, ni de ponts', () => {
    const vm = make(L(V2, 'Internet > BOX', 'BOX eth0 192.168.1.1/24 > PVE1 eno2', 'PVE1 type hyperviseur', 'PVE1 eno1 > SW1 Gi0/1 trunk 10,20', 'PFSENSE type pare-feu', 'PFSENSE em0 192.168.1.2/24', 'PFSENSE gw 192.168.1.1', 'PFSENSE em1 10.0.10.254/24', 'PFSENSE em2 10.0.20.254/24', 'PFSENSE > PVE1', HOSTS))
    const lan = make(L(V2, 'FW1 type pare-feu', wan('FW1'), 'FW1 port LAN 10.0.10.254/24', 'FW1 port SERVEURS 10.0.20.254/24', 'FW1 > SW1 Gi0/1 trunk 10,20', HOSTS))
    const br = make(L(V2, wan('R1'), 'R1 port br-lan 10.0.10.254/24', 'R1 port br-guest 10.0.20.254/24', 'R1 > SW1 Gi0/1 trunk 10,20', HOSTS))
    for (const d of [vm, lan, br]) { expect(msgs(d)).toEqual([]); expect(run(d, 'SRV-1', 'Internet').ok).toBe(true) }
  })
  const box = (...x: string[]) => L(V2, 'Internet > BOX', ...x, 'R1 Gi0/1 10.0.10.254/24', 'R1 Gi0/2 10.0.20.254/24', HOSTS)
  it('le voit aussi quand une box est au-dessus du routeur', () => {
    const d = make(box('BOX > R1', 'R1 > SW1 Gi0/1'))
    expect(msgs(d)).toEqual(['R1 Gi0/2 n\'a pas de câble'])
    expect(run(d, 'PC-1', 'SRV-1').ok).toBe(false)
    fix(d, /pas de câble/)
    expect(hard(d)).toEqual([])
    expect(run(d, 'PC-1', 'SRV-1').ok).toBe(true)
  })
  it('voisin : deux câbles vers deux switchs, rien à dire', () => {
    expect(msgs(make(L(V2, 'Internet > BOX', 'BOX > R1', 'R1 Gi0/1 10.0.10.254/24', 'R1 Gi0/2 10.0.20.254/24', 'R1 > SW1 Gi0/1', 'R1 > SW2 Gi0/1', 'PC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10', 'SRV-1 10.0.20.11/24 gw 10.0.20.254 > SW2 vlan 20')))).toEqual([])
  })
})

describe('débutant et VLAN', () => {
  it('le conseil « créer l’interface du VLAN 20 » garde la passerelle du VLAN 10 branchée', () => {
    const d = make(L(V2, 'R1 Gi0/0 10.0.10.254/24', 'R1 > SW1', 'PC-01 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10', 'PC-02 10.0.20.11/24 > SW1 vlan 20'))
    fix(d, /Serveurs n'a pas de passerelle/)
    expect(node(d, 'R1').ifs!.map((f) => [f.name, f.ip]).sort()).toEqual([['Gi0/0', undefined], ['Gi0/0.10', '10.0.10.254'], ['Gi0/0.20', '10.0.20.254']])
    expect(d.els.find((e) => e.cb === 'trunk')!.l1).toBe('Gi0/0')
    expect(hard(d)).toEqual([])
    expect(run(d, 'PC-01', 'PC-02').ok).toBe(true)
  })
  it('voisin : l’adresse vers l’opérateur ne devient pas une sous-interface', () => {
    const d = make(L(V2, 'R1 Gi0/0 203.0.113.2/29', 'R1 > SW1', 'PC-01 10.0.10.11/24 > SW1 vlan 10', 'PC-02 10.0.20.11/24 > SW1 vlan 20'))
    fix(d, /Postes n'a pas de passerelle/)
    expect(port(d, 'R1', 'Gi0/0')!.ip).toBe('203.0.113.2')
    expect(port(d, 'R1', 'Gi0/1.10')!.ip).toBe('10.0.10.254')
  })
  it('une adresse sur Gi0/0 ne passe pas par le trunk de Gi0/1', () => {
    const d = make(L(V2, 'R1 Gi0/0 10.0.10.254/24', 'R1 Gi0/1.20 10.0.20.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', HOSTS))
    expect(run(d, 'PC-1', 'SRV-1').ok).toBe(false)
    expect(msgs(d).length).toBeGreaterThan(0)
  })
  const W = L('vlan 10 Bureau 192.168.10.0/24', 'vlan 30 Wifi 192.168.30.0/24', 'Internet > R1 Gi0/0', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.30 192.168.30.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,30', 'AP1 > SW1 Gi0/2 trunk 10,30', 'AP1 ssid Visiteurs vlan 30', 'PC-01 192.168.10.11/24 gw 192.168.10.254 > SW1 Fa0/3 vlan 10')
  it('VLAN sans machine, numéro et réseau changés : un conseil, dans les deux ordres et par le texte', () => {
    for (const order of [[0, 1], [1, 0]]) {
      const d = make(W)
      expect(all(d)).toEqual([])
      for (const i of order) { const [a, b] = [['VLAN 30', 'VLAN 130'], ['192.168.30.0', '192.168.130.0']][i]; relabel(d, a, b) }
      const i = fix(d, /aucun équipement ne se sert du VLAN 130/)
      expect(i.fix!.ask).toBe(true)
      expect(port(d, 'R1', 'Gi0/1.130')!.ip).toBe('192.168.130.254')
      expect([...set(d, 'SW1', 'Gi0/1', 'Gi0/2'), node(d, 'AP1').ssid![0].vlan]).toEqual(['T10,130', 'T10,130', '130'])
      expect(all(d)).toEqual([])
    }
    expect(msgs(make(W, W.replace('vlan 30 Wifi 192.168.30.0', 'vlan 130 Wifi 192.168.130.0'))).some((m) => /VLAN 130/.test(m))).toBe(true)
  })
  it('voisin : une zone de plus, pas encore branchée, ne dit rien tant que chaque VLAN a la sienne', () => {
    expect(all(make(W + '\nvlan 40 Camera 192.168.40.0/24'))).toEqual([])
  })
  const cores = (up2: string, mid = '10,20') => L(V2, ...[1, 2].flatMap((i) => [`C${i} type switch-l3`, `C${i} vlan10 10.0.10.25${i}/24 hsrp 10.0.10.254`, `C${i} vlan20 10.0.20.25${i}/24 hsrp 10.0.20.254`]), `C1 Gi1/0/1 > C2 Gi1/0/1 trunk ${mid}`, 'SW1 Gi0/1 > C1 Gi1/0/2 trunk 10,20', `SW1 Gi0/2 > C2 Gi1/0/2 trunk ${up2}`, HOSTS)
  it('deux cœurs en HSRP : le trunk vers le second qui oublie un VLAN est signalé et corrigé, le bon', () => {
    for (const mid of ['10,20', '99']) {
      const d = make(cores('20', mid))
      expect(hard(d)).toEqual(['Le VLAN 10 n\'arrive pas à C2, le routeur de secours'])
      fix(d, /routeur de secours/)
      expect(set(d, 'SW1', 'Gi0/2')).toEqual(['T10,20'])
      expect(run(d, 'PC-1', 'SRV-1', [node(d, 'C1').id!]).ok).toBe(true)
      expect(hard(d)).toEqual([])
    }
    expect(hard(make(cores('10,20')))).toEqual([])
  })
})

describe('écrire au clavier', () => {
  const B = (n: string) => L('zone Bureau 192.168.1.0/24', `${n} 192.168.1.254/24 > SW1`, 'PC-01 192.168.1.11/24 gw 192.168.1.254 > SW1 zone Bureau')
  it('« BOX dhcp > Internet » ajouté garde l’adresse de la box', () => {
    for (const n of ['BOX', 'Livebox', 'Freebox', 'Modem', 'Bbox']) for (const l of [`${n} dhcp > Internet`, `Internet > ${n} dhcp`]) for (const T of [[B(n), L(B(n), l)], [L(l, B(n))], [l, L(l, B(n))]]) {
      const d = make(...T)
      expect(node(d, n).k).toBe('modem')
      expect(node(d, n).ifs!.map((f) => f.ip || (f.dhcp && 'dhcp')).sort()).toEqual(['192.168.1.254', 'dhcp'])
      expect(all(d)).toEqual([])
      expect(run(d, 'PC-01', 'Internet').ok).toBe(true)
      expect(node(make(toText(d, kind)), n).ifs).toHaveLength(2)
    }
  })
  it('une machine avec une adresse et une carte en dhcp a deux cartes', () => {
    const d = make(L('SRV-1 10.0.0.5/24 > SW1'), L('SRV-1 10.0.0.5/24 > SW1', 'SRV-1 dhcp > SW2'))
    expect(node(d, 'SRV-1').ifs!.map((f) => f.ip || (f.dhcp && 'dhcp')).sort()).toEqual(['10.0.0.5', 'dhcp'])
  })
  it('voisin : passer un poste d’une adresse à « dhcp », et l’inverse, ne laisse qu’une carte', () => {
    for (const T of [['PC-1 10.0.0.5/24 > SW1', 'PC-1 dhcp > SW1'], ['PC-1 dhcp > SW1', 'PC-1 10.0.0.5/24 > SW1']]) expect(node(make(...T), 'PC-1').ifs!.map((f) => [f.ip, f.dhcp])).toEqual(T[1].includes('dhcp') ? [[undefined, '1']] : [['10.0.0.5', undefined]])
  })
  const R = L(V2, 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', 'R1 Gi0/1.10 10.0.10.252/24', 'R1 Gi0/1.20 10.0.20.252/24', HOSTS.replace(/254/g, '252'))
  it('une ligne sans port effacée ne laisse rien derrière elle', () => {
    for (const l of ['off', 'hsrp 10.0.10.254 prio 110', 'hsrp 10.0.20.254', 'mac 00:11:22:33:44:55', 'dns 9.9.9.9']) {
      const d = make(R, L(R, `R1 ${l}`), R)
      expect(toText(d, kind), l).toBe(toText(make(R), kind))
    }
    const d = make(R, L(R, 'R1 hsrp 10.0.10.254 prio 110'), L(R, 'R1 hsrp 10.0.10.254'))
    expect(port(d, 'R1', 'Gi0/1.10')).toMatchObject({ vip: '10.0.10.254' })
    expect(port(d, 'R1', 'Gi0/1.10')!.vprio).toBeUndefined()
  })
  it('voisin : le même réglage écrit sur la ligne de son port reste', () => {
    const R2 = R.replace('R1 Gi0/1.10 10.0.10.252/24', 'R1 Gi0/1.10 10.0.10.252/24 off'), d = make(R, L(R, 'R1 off'), R2)
    expect(port(d, 'R1', 'Gi0/1.10')!.off).toBe('1')
  })
  it('port proposé : « g0/2 » et « Gi0/2 » sont le même câble', () => {
    const d = make('SW1 Gi0/2 > SW2 Gi0/2 trunk')
    for (const p of ['g0/2', 'GigabitEthernet0/2', 'Gi0/2']) expect(propose(d, kind, `SW1 ${p} > SW2 `).tips[0]?.w, p).toBe('Gi0/2')
  })
})
