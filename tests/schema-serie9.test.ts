// Défauts trouvés à la neuvième relecture de la 0.3.17 : chacun a son essai, avec celui du cas juste voisin. Les réseaux courants sont dans config-simulation.test.ts.
import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { layout } from '../src/drawing/net/look'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { defaultTarget, genConfig } from '../src/drawing/net/config'
import { applyConf, diffConf, readConf } from '../src/drawing/net/conf'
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
const cable = (d: InkDoc, a: string, b: string) => { const g = new Graph(d, kind); return g.links.find((l) => [g.name(l.a), g.name(l.b)].sort().join() === [a, b].sort().join())! }
const run = (d: InkDoc, a: string, b: string) => new Sim(new Graph(d, kind), new Set<string>()).run(node(d, a).id!, node(d, b).id!)!
const all = (d: InkDoc) => issuesOf(d, kind)
const msgs = (d: InkDoc) => all(d).map((i) => i.msg)
const fix = (d: InkDoc, re: RegExp) => { const i = all(d).find((x) => re.test(x.msg)); expect(i?.fix, re.source).toBeTruthy(); i!.fix!.run(); return i! }
const conf = (d: InkDoc, n: string) => genConfig(d, node(d, n), defaultTarget(node(d, n)))

const V = L('vlan 10 Compta 192.168.10.0/24', 'vlan 20 Ventes 192.168.20.0/24')
const R = L('Internet > R1 Gi0/0', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.20 192.168.20.254/24')
const H = L('PC-1 192.168.10.11/24 gw 192.168.10.254 > SW1 Fa0/1 vlan 10', 'SRV-1 192.168.20.11/24 gw 192.168.20.254 > SW1 Fa0/2 vlan 20')
const NET = L(V, R, 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', H)

describe('un port de trunk réglé dans un seul VLAN', () => {
  it('dans un schéma où le câble est encore « trunk » : signalé, et la simulation le dit', () => {
    const d = make(NET), p = port(d, 'SW1', 'Gi0/1')!
    expect(all(d)).toEqual([])
    delete p.trunk
    p.vlan = '10'
    expect(cable(d, 'R1', 'SW1').c.cb).toBe('trunk')
    expect(run(d, 'SRV-1', 'PC-1').ok).toBe(false)
    fix(d, /doit être un trunk/)
    expect(all(d)).toEqual([])
    expect(run(d, 'SRV-1', 'PC-1').ok).toBe(true)
  })
  it('entre deux switchs, aux deux bouts', () => {
    const d = make(L(NET, 'SW1 Gi0/2 > SW2 Gi0/2', 'SRV-2 192.168.20.12/24 gw 192.168.20.254 > SW2 vlan 20'))
    for (const s of ['SW1', 'SW2']) { const p = port(d, s, 'Gi0/2')!; delete p.trunk; p.vlan = '10' }
    expect(msgs(d)).toEqual(['Lien simple entre SW1 et SW2'])
  })
  it('voisin : un câble dit « trunk » sans réglage de port en reste un', () => {
    const d = make(NET), p = port(d, 'SW1', 'Gi0/1')!
    delete p.trunk
    expect(cable(d, 'R1', 'SW1').trunk).toBe(true)
    expect(all(d)).toEqual([])
  })
})

describe('VLAN natif réglé du seul côté du switch', () => {
  it('le routeur l’envoie sans étiquette, lui aussi', () => {
    const d = make(L(NET, 'vlan 99 Admin 192.168.99.0/24', 'R1 Gi0/1.99 192.168.99.254/24').replace('trunk 10,20', 'trunk 10,20,99'))
    expect(conf(d, 'R1')).not.toContain('native')
    port(d, 'SW1', 'Gi0/1')!.native = '99'
    expect(conf(d, 'R1')).toContain('encapsulation dot1Q 99 native')
    expect(conf(d, 'R1')).toMatch(/encapsulation dot1Q 10\n/)
  })
  it('voisin : le natif du trunk de R1 ne change rien à celui de R2', () => {
    const d = make(L(NET, 'R2 Gi0/1 > SW1 Gi0/2 trunk 10,20', 'R2 Gi0/1.10 192.168.10.253/24'))
    port(d, 'SW1', 'Gi0/1')!.native = '10'
    expect(conf(d, 'R2')).not.toContain('native')
  })
})

describe('un cœur de réseau dont le type est écrit après ses adresses', () => {
  const A = L(V, 'COEUR vlan 10 192.168.10.254/24', 'COEUR vlan 20 192.168.20.254/24'), B = L('COEUR Gi1/0/1 > SW1 Gi0/1 trunk 10,20', H)
  it('ses adresses vont sur les interfaces de VLAN, comme écrites d’un coup', () => {
    const d = make(A, L(A, 'COEUR type l3', B))
    expect(node(d, 'COEUR').ifs!.filter((f) => f.ip).map((f) => f.name)).toEqual(['vlan10', 'vlan20'])
    expect(conf(d, 'COEUR')).toBe(conf(make(L(A, 'COEUR type l3', B)), 'COEUR'))
    expect(all(d)).toEqual([])
    expect(toText(d, kind)).toContain('COEUR vlan10 192.168.10.254/24')
  })
  it('voisin : un switch simple qui devient de niveau 3 garde ses ports et ses adresses', () => {
    const T = L(V, 'SW1 vlan10 192.168.10.1/24', 'SW1 Fa0/3 vlan 20', H), d = make(T), was = JSON.stringify(node(d, 'SW1').ifs)
    fromText(d, kind, L(T, 'SW1 type l3'), T)
    expect(node(d, 'SW1').k).toBe('l3switch')
    expect(JSON.stringify(node(d, 'SW1').ifs)).toBe(was)
  })
})

describe('ce qui manque est dit par « Vérifier », pas seulement par « A joint B ? »', () => {
  const BOX = L(V, 'Internet > BOX', 'BOX 192.168.1.1/24 > R1 Gi0/0', 'R1 Gi0/0 192.168.1.2/24', R.split('\n').slice(1).join('\n'), 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20', H)
  it('un routeur derrière une box, sans passerelle ou avec la sienne', () => {
    for (const gw of ['', '192.168.1.2', '192.168.10.254']) {
      const d = make(gw ? L(BOX, `R1 gw ${gw}`) : BOX), i = fix(d, gw ? /R1 a sa propre adresse pour passerelle/ : /R1 n'a pas de passerelle/)
      expect(!!i.tip).toBe(!gw)
      expect(node(d, 'R1').p!.gw).toBe('192.168.1.1')
      expect(msgs(d)).toEqual([])
    }
  })
  it('voisins : passerelle écrite, routes écrites, adresse automatique, ou sortie directe', () => {
    for (const t of [L(BOX, 'R1 gw 192.168.1.1'), L(BOX, 'R1 route 10.0.0.0/8 via 192.168.1.1'), BOX.replace('R1 Gi0/0 192.168.1.2/24', 'R1 Gi0/0 dhcp'), NET]) expect(msgs(make(t)).filter((m) => /passerelle/.test(m))).toEqual([])
  })
  const ADMIN = (t: string) => L(V, 'vlan 99 Admin 192.168.99.0/24', R, 'R1 Gi0/1.99 192.168.99.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,20,99', H, `SW1 Gi0/2 > SW2 Gi0/2 trunk ${t}`, 'SW2 vlan99 192.168.99.2/24 gw 192.168.99.254')
  it('le VLAN d’administration oublié sur un trunk', () => {
    const d = make(ADMIN('10,20'))
    fix(d, /Le VLAN 99 s'arrête entre SW1 et SW2/)
    expect(port(d, 'SW2', 'Gi0/2')!.trunk).toBe('10,20,99')
    expect(all(d)).toEqual([])
    expect(all(make(ADMIN('10,20,99')))).toEqual([])
    expect(all(make(ADMIN('')))).toEqual([])
  })
  const WIFI = (t: string) => L(V, 'vlan 30 Invites 192.168.30.0/24', R, 'R1 Gi0/1.30 192.168.30.254/24', `R1 Gi0/1 > SW1 Gi0/1 trunk ${t}`, H, 'AP1 > SW1 Gi0/2 trunk 10,30', 'AP1 ssid Bureau vlan 10', 'AP1 ssid Invites vlan 30')
  it('le VLAN du Wi-Fi des invités oublié entre le routeur et le switch, sans portable dessiné', () => {
    const d = make(WIFI('10,20'))
    fix(d, /Le VLAN 30 s'arrête entre R1 et SW1/)
    expect(all(d)).toEqual([])
    expect(all(make(WIFI('10,20,30')))).toEqual([])
  })
  it('un câble oublié dans un réseau sans VLAN', () => {
    const T = (x: string) => L('zone Bureau 192.168.1.0/24', 'Internet > BOX', 'BOX 192.168.1.254/24' + x, 'PC-1..2 192.168.1.11..12/24 gw 192.168.1.254 > SW1 zone Bureau')
    expect(msgs(make(T(' > SW2'))).some((m) => /n'arrive pas à/.test(m))).toBe(true)
    expect(all(make(T(' > SW1')))).toEqual([])
    // deux sites reliés par Internet, avec les mêmes adresses
    expect(msgs(make(L(T(' > SW1'), 'Internet > R9', 'R9 eth0 192.168.1.1/24 > SW9', 'PC-9 192.168.1.90/24 gw 192.168.1.1 > SW9'))).filter((m) => /n'arrive pas à/.test(m))).toEqual([])
  })
})

describe('« Relier » après des configurations collées', () => {
  const T = L(V, 'SW1 type switch', 'SW2 type switch', 'R1 type routeur', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.20 192.168.20.254/24', 'SW1 Gi0/1 trunk 10,20 lacp', 'SW1 Gi0/2 trunk 10,20 lacp', 'SW1 Gi0/24 trunk 10,20', 'SW2 Gi0/1 trunk 10,20 lacp', 'SW2 Gi0/2 trunk 10,20 lacp')
  const link = (d: InkDoc, a: string, b: string) => { const c = connect(d, kind, node(d, a).id!, node(d, b).id!)!; return [a, b].map((n) => node(d, n).ifs!.find((f) => f.id === (c.a1 === node(d, n).id ? c.i1 : c.i2))?.name) }
  it('le routeur ne prend pas un port de l’agrégat, quel que soit l’ordre', () => {
    const d = make(T)
    expect(link(d, 'SW1', 'R1')[0]).toBe('Gi0/24')
    expect([link(d, 'SW1', 'SW2'), link(d, 'SW1', 'SW2')]).toEqual([['Gi0/1', 'Gi0/1'], ['Gi0/2', 'Gi0/2']])
    const e = make(T)
    link(e, 'SW1', 'SW2'); link(e, 'SW1', 'SW2')
    expect(link(e, 'SW1', 'R1')[0]).toBe('Gi0/24')
  })
})

describe('un VLAN neuf, encore vide', () => {
  it('le conseil ne propose plus de renuméroter un VLAN qui sert', () => {
    const d = make(L(NET, 'vlan 30 Invites 192.168.30.0/24', 'R1 Gi0/1.99 192.168.99.254/24')), was = JSON.stringify(d)
    expect(all(d).filter((i) => /VLAN 30/.test(i.msg)).every((i) => i.tip && !i.fix)).toBe(true)
    fixAll(d, kind)
    expect(JSON.stringify(d)).toBe(was)
    // une liaison en /30 n'a pas besoin de zone
    expect(all(make(L(NET, 'vlan 30 Invites 192.168.30.0/24', 'R1 Gi0/1.100 10.0.0.1/30')))).toEqual([])
  })
})

it('OpenWrt à une seule prise : le pont « br-lan » sort par eth0, à côté d’eth0.2', () => {
  const d = make(L('zone LAN 192.168.1.0/24', 'R1 type routeur', 'R1 port br-lan 192.168.1.1/24', 'R1 eth0.2 10.0.0.2/24', 'R1 eth0 > SW1', 'PC-1 192.168.1.11/24 gw 192.168.1.1 > SW1 zone LAN'))
  expect(run(d, 'PC-1', 'R1').ok).toBe(true)
})

describe('dixième relecture', () => {
  const T = (n: string) => L(V, `Internet > ${n} Gi0/0`, `${n} Gi0/1 > SW1 Gi0/1 trunk 10,20`, `${n} Gi0/1.10 192.168.10.254/24`, `${n} Gi0/1.20 192.168.20.254/24`, H)
  it('un pare-feu au nom de marque n’est pas un switch ; un nom inconnu devient un routeur, pas un switch de niveau 3', () => {
    expect(node(make(T('FortiGate')), 'FortiGate').k).toBe('firewall')
    const d = make(T('PARIS'))
    expect(fix(d, /PARIS doit être un routeur/).fix!.t).toBe('Faire de PARIS un routeur')
    expect(all(d)).toEqual([])
    expect(conf(d, 'PARIS')).not.toContain('switchport')
  })
  it('voisin : un switch simple avec des interfaces de VLAN devient un switch de niveau 3', () => {
    const d = make(L(V, 'SW1 vlan10 192.168.10.254/24', 'SW1 vlan20 192.168.20.254/24', H))
    expect(fix(d, /SW1 doit être un switch de niveau 3/).fix!.t).toContain('niveau 3')
  })
  it('deux bâtiments avec le même numéro de VLAN et chacun son réseau : rien à signaler', () => {
    const d = make(L('vlan 10 PostesA 10.1.10.0/24', 'vlan 100 Transit 10.0.0.0/29', 'CA type switch-l3', 'CA vlan10 10.1.10.254/24', 'CA vlan100 10.0.0.2/29', 'CB type switch-l3', 'CB vlan10 10.2.10.254/24', 'CB vlan100 10.0.0.3/29', 'CA route 10.2.0.0/16 via 10.0.0.3', 'CB route 10.1.0.0/16 via 10.0.0.2', 'CA Gi0/2 > CB Gi0/1 trunk 100', 'PC-1 10.1.10.11/24 gw 10.1.10.254 > CA vlan 10', 'CB Gi0/9 > SWB Gi0/1 trunk 10', 'SWB vlan10 10.2.10.2/24 gw 10.2.10.254'))
    expect(msgs(d).filter((m) => /s'arrête/.test(m))).toEqual([])
  })
  it('la passerelle manquante de l’agence se crée à l’agence, pas au siège', () => {
    const d = make(L(NET, 'vlan 30 Agence 192.168.30.0/24', 'vlan 40 Caisses 192.168.40.0/24', 'Internet > R2 Gi0/0', 'R2 Gi0/1.30 192.168.30.254/24', 'R2 Gi0/1 > SW2 Gi0/1 trunk 30,40', 'PC-3 192.168.30.11/24 gw 192.168.30.254 > SW2 vlan 30', 'PC-5 192.168.40.11/24 gw 192.168.40.254 > SW2 vlan 40'))
    fix(d, /Caisses n'a pas de passerelle/)
    expect(port(d, 'R2', 'Gi0/1.40')?.ip).toBe('192.168.40.254')
    expect(port(d, 'R1', 'Gi0/1.40')).toBeUndefined()
    expect(run(d, 'PC-5', 'PC-3').ok).toBe(true)
  })
  it('câble oublié entre la box et le switch, postes en adresse automatique', () => {
    const d = make(L('zone Maison 192.168.1.0/24', 'Internet > BOX', 'BOX 192.168.1.254/24 > AP1', 'PC-1..2 dhcp > SW1 zone Maison'))
    expect(msgs(d).some((m) => /n'arrive pas à/.test(m))).toBe(true)
  })
})

describe('« Tout est bon » dit à tort', () => {
  const PCS = (v: string) => `PC-1..2 192.168.10.11..12/24 gw 192.168.10.254 > SW1 Fa0/1..2${v}`
  const SUB = L('R1 Gi0/1 > SW1 Gi0/24 trunk', 'R1 Gi0/1.10 192.168.10.254/24')
  const inVlan = (d: InkDoc, n: string, p: string, v: string) => new RegExp(`interface ${p}\\n(?: .*\\n)* switchport access vlan ${v}\\n`).test(conf(d, n))

  it('« vlan » oublié sur les postes : leur port prend le VLAN de la passerelle, avec ou sans ligne « vlan »', () => {
    for (const t of [L('vlan 10 Compta', SUB, PCS('')), L(SUB, PCS('')), L('SW1 type switch-l3', 'SW1 vlan10 192.168.10.254/24', PCS(''))]) {
      const d = make(t)
      expect(inVlan(d, 'SW1', 'Fa0/1', '10'), conf(d, 'SW1')).toBe(true)
      expect(run(d, 'PC-1', 'PC-2').ok).toBe(true)
    }
  })
  it('voisin : passerelle sans VLAN, ou réseau servi dans deux VLAN, rien n’est deviné', () => {
    expect(conf(make(L('R1 Gi0/1 192.168.10.254/24 > SW1 Gi0/24', PCS(''))), 'SW1')).not.toContain('access vlan')
    expect(conf(make(L(SUB, 'R1 Gi0/1.20 192.168.10.253/24', PCS(''))), 'SW1')).not.toContain('access vlan')
  })
  it('numéro changé sur la seule ligne « vlan » : les machines restées dans l’ancien sont signalées', () => {
    const d = make(L('vlan 20 Bureau 192.168.10.0/24', 'BOX 192.168.10.254/24 > SW1', PCS(' vlan 10')))
    const i = fix(d, /Bureau : des machines sont encore dans le VLAN 10/)
    expect(i.fix!.ask).toBe(true)
    expect(port(d, 'SW1', 'Fa0/1')?.vlan).toBe('20')
    expect(all(d)).toEqual([])
    expect(run(d, 'PC-1', 'BOX').ok).toBe(true)
    expect(all(make(toText(d, kind)))).toEqual([])
  })
  it('la même retouche sur un schéma déjà dessiné : même signalement, et le bouton range tout dans la nouvelle zone', () => {
    const t = (v: string) => L(`vlan ${v} Bureau 192.168.10.0/24`, 'Internet > BOX', 'BOX 192.168.10.254/24 > SW1', PCS(' vlan 10')), zones = (d: InkDoc) => new Graph(d, kind).zones.map((z) => String(z.lb).replace(/\n/g, ' '))
    for (const d of [make(t('10'), t('20')), make(t('20'))]) {
      expect(zones(d).length).toBe(2)
      fix(d, /Bureau : des machines sont encore dans le VLAN 10/)
      expect(zones(d).length).toBe(1)
      expect(toText(d, kind)).not.toContain('vlan 10')
      expect(new Graph(d, kind).members(new Graph(d, kind).zones[0]).length).toBe(2)
      expect(all(d)).toEqual([])
    }
    // aller-retour : la ligne remise comme avant rend le schéma d'avant
    const d = make(t('10'), t('20'), t('10'))
    expect(zones(d)).toEqual(zones(make(t('10'))))
    expect(all(d)).toEqual([])
  })
  it('voisin : un deuxième bâtiment aux mêmes adresses, ou une ligne effacée, laisse la première zone comme elle est', () => {
    const a = L('vlan 10 Bureau 192.168.10.0/24', PCS(' vlan 10')), z = (d: InkDoc) => new Graph(d, kind).zones.map((q) => String(q.lb)).filter((x) => /VLAN 10/.test(x)).join()
    expect(z(make(a, L(a, 'vlan 20 Agence 192.168.10.0/24')))).toContain('192.168.10.0/24')
    expect(z(make(a, PCS(' vlan 10')))).toContain('192.168.10.0/24')
  })
  it('voisin : le bon numéro, ou un autre réseau aux mêmes adresses, rien à signaler', () => {
    const none = (t: string) => expect(msgs(make(t)).filter((m) => /encore dans le VLAN/.test(m))).toEqual([])
    none(L('vlan 10 Bureau 192.168.10.0/24', 'BOX 192.168.10.254/24 > SW1 vlan 10', PCS(' vlan 10')))
    none(L('vlan 20 Bureau 192.168.10.0/24', 'vlan 10 Agence 192.168.10.0/24', PCS(' vlan 10')))
  })
  const PASTE = (a: string) => `hostname SW1\n!\nvlan 10\n name Compta\n!\ninterface GigabitEthernet0/1\n switchport mode access\n${a}!\nend\n`
  it('configuration collée : un port resté dans le VLAN 1 est signalé, et le schéma ne change pas', () => {
    const d = make(L('vlan 10 Compta 192.168.10.0/24', 'BOX 192.168.10.254/24 > SW1 Gi0/1')), c = readConf(PASTE(''))!
    expect(inVlan(d, 'SW1', 'Gi0/1', '10')).toBe(true)
    expect(diffConf(d, kind, c).kept.join()).toMatch(/0\/1 : sans VLAN dans la configuration, donc dans le VLAN 1, alors que BOX est dans le VLAN 10/)
    applyConf(d, kind, c)
    expect(port(d, 'SW1', 'Gi0/1')?.vlan).toBeUndefined()
  })
  it('voisin : le VLAN est dans la configuration, ou le réseau n’a pas de VLAN', () => {
    const d = make(L('vlan 10 Compta 192.168.10.0/24', 'BOX 192.168.10.254/24 > SW1 Gi0/1'))
    expect(diffConf(d, kind, readConf(PASTE(' switchport access vlan 10\n'))!).kept).toEqual([])
    expect(diffConf(d, kind, readConf(conf(d, 'SW1'))!).kept).toEqual([])
    expect(diffConf(make(L('zone LAN 192.168.10.0/24', 'BOX 192.168.10.254/24 > SW1 Gi0/1')), kind, readConf(PASTE(''))!).kept).toEqual([])
  })
})

it('« os Debian 13 » sans guillemets : la bonne écriture reprend le texte entier', () => {
  const say = (t: string) => { const e = fromText({ els: [], u: 1 }, kind, t, '').errors; expect(e.length).toBe(1); return JSON.stringify(e).replace(/\\"/g, '"') }
  expect(say('SRV-1 os Debian 13')).toContain('os "Debian 13"')
  expect(say('SRV-1 192.168.1.2/24 truc13')).toContain('role "truc13…"')
  expect(fromText({ els: [], u: 1 }, kind, 'SRV-1 os Debian role web', '').errors).toEqual([])
})
