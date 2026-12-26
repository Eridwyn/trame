// Défauts trouvés à la quatrième relecture de la 0.3.17 : chacun a son essai, pour ne pas revenir.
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
import { maskedNames, unmask } from '../src/share/net'
import { reduce } from '../src/drawing/net/figure'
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

describe('modifié pas à pas ou écrit d’un coup, le texte donne le même schéma', () => {
  const nets = L('vlan 10 Compta 192.168.10.0/24', 'vlan 20 Ventes 192.168.20.0/24')
  const cases: Record<string, string[]> = {
    'port d’un poste changé': ['PC-02 192.168.10.2/24 > SW1 Fa0/2 vlan 10', 'PC-02 192.168.10.2/24 > SW1 Fa0/12 vlan 10'],
    'câble effacé': [L('PC-01 > SW1 Fa0/1 vlan 10', 'PC-02 > SW1 Fa0/2 vlan 10 voix 20'), 'PC-01 > SW1 Fa0/1 vlan 10'],
    'câble sans port effacé': [L('PC-01 > SW1 vlan 10', 'PC-02 > SW1 vlan 10'), 'PC-01 > SW1 vlan 10'],
    'plage passée sur un autre switch': [L('PC-01..04 192.168.10.1..4/24 > SW1 Fa0/1..4 vlan 10', 'SW1 Gi0/1 > SW2 Gi0/1 trunk 10'), L('PC-01..04 192.168.10.1..4/24 > SW2 Fa0/1..4 vlan 10', 'SW1 Gi0/1 > SW2 Gi0/1 trunk 10')],
    'port d’un trunk changé': ['SW1 Gi0/1 > SW2 Gi0/1 trunk 10,20 natif 99', 'SW1 Gi0/2 > SW2 Gi0/1 trunk 10,20 natif 99'],
    'agrégat remplacé par un câble': ['SW1 Gi0/1..2 > SW2 Gi0/1..2 lacp 2 trunk 10', 'SW1 Gi0/3 > SW2 Gi0/3 trunk 10'],
    'plage changée, exception gardée': [L('SW1 Fa0/1..4 vlan 10', 'SW1 Fa0/3 vlan 20'), L('SW1 Fa0/1..4 vlan 30', 'SW1 Fa0/3 vlan 20')],
    'exception retirée': [L('SW1 Fa0/1..4 vlan 10', 'SW1 Fa0/3 vlan 20 voix 40'), 'SW1 Fa0/1..4 vlan 10'],
    'liste d’un trunk écrite d’un seul côté': [L('SW1 Gi0/1 trunk 10,20', 'SW1 Gi0/1 > SW2 Gi0/1'), L('SW1 Gi0/1 trunk 10,20,30', 'SW1 Gi0/1 > SW2 Gi0/1')],
    'trunk d’un seul côté passé en accès': [L('SW1 Gi0/1 trunk 10,20', 'SW1 Gi0/1 > SW2 Gi0/1'), L('SW1 Gi0/1 vlan 10', 'SW1 Gi0/1 > SW2 Gi0/1')],
    'route par défaut effacée': [L('R1 Gi0/0 10.0.0.1/30 > R2 Gi0/0 10.0.0.2/30', 'R1 route 0.0.0.0/0 via 10.0.0.2'), 'R1 Gi0/0 10.0.0.1/30 > R2 Gi0/0 10.0.0.2/30'],
    'interface de VLAN renumérotée': [L('SW1 type switch-l3', 'SW1 vlan 20 192.168.20.254/24'), L('SW1 type switch-l3', 'SW1 vlan 30 192.168.30.254/24')],
    'VLAN d’un port de poste changé sur sa ligne': [L(nets, 'SW1 Fa0/1..2 vlan 10', 'PC-01 dhcp > SW1 Fa0/1'), L(nets, 'SW1 Fa0/1..2 vlan 20', 'PC-01 dhcp > SW1 Fa0/1')],
  }
  for (const [name, T] of Object.entries(cases)) it(name, () => { const a = make(...T), b = make(T[T.length - 1]); expect(a.errors).toEqual([]); expect(said(a.d)).toEqual(said(b.d)) })
})

describe('écrire au clavier', () => {
  it('ports d’abord, câbles ensuite : la machine est dans le VLAN de son port', () => {
    const t = (v: string) => L('vlan 10 Compta 192.168.10.0/24', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10', 'SW1 Fa0/1..8 vlan 10', 'PC-01..02 > SW1 Fa0/1..2' + v), { d } = make(t(''))
    expect(said(d)).toEqual(said(make(t(' vlan 10')).d))
    expect(node(d, 'PC-01')).toMatchObject({ ifs: [{ ip: '192.168.10.11' }], p: { gw: '192.168.10.254' } })
    // une zone écrite passe avant, où qu'elle soit
    const z = make(L('vlan 10 Compta', 'SW1 Fa0/1 vlan 10', 'PC-1 > SW1 Fa0/1', 'PC-1 zone Bureau')).d
    expect(new Graph(z, kind).zone(node(z, 'PC-1'))?.lb).toBe('Bureau')
  })
  it('voix et natif écrits sur la ligne du port restent quand le câble répète le VLAN', () => {
    const { d, errors } = make(L('SW1 Fa0/1..4 vlan 10 voix 20', 'TEL-01 > SW1 Fa0/1 vlan 10', 'SW1 Gi0/1 trunk 10..12 natif 99', 'SW1 Gi0/1 > SW2 Gi0/1 trunk 10,11,12'))
    expect(errors).toEqual([])
    expect(port(d, 'SW1', 'Fa0/1')).toMatchObject({ vlan: '10', voice: '20' })
    expect(port(d, 'SW1', 'Gi0/1')?.native).toBe('99')
    for (const [a, b] of [['vlan 10 voix 20', 'vlan 10 voix 30'], ['trunk 10 natif 99', 'trunk 10 natif 1']]) expect(make(L('SW1 Gi0/1 ' + a, 'SW1 Gi0/1 > SW2 Gi0/1 ' + b)).errors[0].msg).toMatch(/réglé deux fois/)
  })
  it('un équipement renommé garde sa remarque, même avec une ligne ajoutée ou une faute de compte', () => {
    const noted = (t: string, n: string, ...next: string[]) => {
      const d = make(t).d
      node(d, n).p!.note = 'garder'
      let was = t, owed: string[] = []
      for (const x of next) { const r = fromText(d, kind, x, was, owed); owed = r.errors.length ? [...owed, was] : []; was = x }
      return d
    }
    for (const t of [L('PC-9 > SW1', 'SRV-WEB role web', 'SW1 > SW2'), L('SRV-WEB role web', 'PC-9 192.168.1.9/24', 'SW1 > SW2')]) expect(node(noted(L('SRV-1 role web', 'SW1 > SW2'), 'SRV-1', t), 'SRV-WEB').p?.note).toBe('garder')
    const a = 'PC-01..02 192.168.10.1..2/24 > SW1 Fa0/1..2', bad = 'POSTE-01..03 192.168.10.1..2/24 > SW1 Fa0/1..2'
    expect(node(noted(a, 'PC-01', bad), 'PC-01').p?.note).toBe('garder')
    expect(node(noted(a, 'PC-01', bad, 'POSTE-01..02 192.168.10.1..2/24 > SW1 Fa0/1..2'), 'POSTE-01').p?.note).toBe('garder')
  })
  it('la configuration ne parle plus d’un port débranché', () => {
    const { d } = make('PC-02 192.168.10.2/24 > SW1 Fa0/2 vlan 10', 'PC-02 192.168.10.2/24 > SW1 Fa0/12 vlan 10')
    expect(genConfig(d, node(d, 'SW1'))).not.toMatch(/Fa0\/2$/m)
    expect(toText(d, kind)).not.toMatch(/Fa0\/2\b/)
  })
})

describe('A joint Internet ?', () => {
  const lan = L('FW1 type pare-feu', 'FW1 Gi0/1 10.0.0.254/24 > SW1', 'PC-1..5 10.0.0.11..15/24 gw 10.0.0.254 > SW1 zone LAN')
  it('un pare-feu derrière une box : oui, si le NAT est configuré, et couper la box touche tout le monde', () => {
    const { d } = make(L('zone LAN 10.0.0.0/24', 'Internet > BOX', 'BOX type box', 'BOX eth0 192.168.1.1/24 > FW1 Gi0/0 192.168.1.2/24', 'FW1 gw 192.168.1.1', lan)), t = run(d, 'PC-1', 'Internet')
    expect(t).toMatchObject({ ok: true, nat: node(d, 'FW1').id }); expect(t.why).toMatch(/si FW1 fait du NAT.*Sinon.*sur BOX la route/)
    for (const x of ['BOX', 'FW1']) expect(lost(d, x)).toEqual(expect.arrayContaining(['PC-1', 'PC-5']))
    expect(red(d)).toEqual([])
  })
  it('un routeur d’opérateur qui ne sert qu’à ça : pareil', () => {
    const { d } = make(L('Internet > R-FAI Gi0/0', 'R-FAI Gi0/1 192.168.1.1/24 > R1 Gi0/0 192.168.1.2/24', 'R1 gw 192.168.1.1', 'R1 Gi0/1 10.0.0.254/24 > SW1', 'PC-1 10.0.0.11/24 gw 10.0.0.254 > SW1'))
    expect(run(d, 'PC-1', 'Internet').nat).toBe(node(d, 'R1').id)
  })
  it('adresse donnée par la box, ou box sans adresse', () => {
    for (const w of [L('BOX eth0 192.168.1.1/24 > FW1 Gi0/0 dhcp'), L('BOX > FW1 Gi0/0 dhcp'), L('BOX > FW1 Gi0/0 192.168.1.2/24', 'FW1 gw 192.168.1.1'), L('BOX > SW0', 'FW1 Gi0/0 dhcp > SW0')]) {
      const { d } = make(L('Internet > BOX', 'BOX type box', w, lan))
      expect([w, run(d, 'PC-1', 'Internet').ok]).toEqual([w, true])
      expect(lost(d, 'BOX')).toContain('PC-1')
    }
  })
  it('modem, boîtier fibre ou switch entre le routeur et l’opérateur : pas de fausse alerte', () => {
    const in1 = L('R1 Gi0/1 192.168.1.254/24 > SW1', 'PC-1 192.168.1.11/24 gw 192.168.1.254 > SW1')
    for (const w of [L('Internet > ONT', 'ONT type modem', 'ONT > R1 Gi0/0 203.0.113.2/30', 'R1 gw 203.0.113.1'), L('Internet > SW9 Gi0/1 vlan 99', 'R1 Gi0/0 203.0.113.2/28 > SW9 Gi0/2 vlan 99', 'R1 gw 203.0.113.1'), L('Internet > R1 Gi0/0 198.51.100.7/32', 'R1 gw 203.0.113.1')]) {
      const { d } = make(L(w, in1))
      expect(red(d)).toEqual([])
      expect(run(d, 'PC-1', 'Internet').ok).toBe(true)
    }
    // une vraie faute reste signalée
    expect(red(make(L('Internet > R1 Gi0/0 203.0.113.2/30', 'R1 gw 203.0.113.9', in1)).d)[0]).toMatch(/hors des réseaux/)
  })
  it('route par défaut écrite dans la liste des routes', () => {
    const { d } = make(L('Internet > R1 Gi0/0', 'R1 Gi0/2 10.0.0.1/30 > R2 Gi0/0 10.0.0.2/30', 'R1 route 192.168.2.0/24 via 10.0.0.2', 'R2 Gi0/1 192.168.2.254/24 > SW2', 'PC-11 192.168.2.11/24 gw 192.168.2.254 > SW2'))
    node(d, 'R2').routes = [{ net: '0.0.0.0/0', via: '10.0.0.1' }]
    expect(run(d, 'PC-11', 'Internet').ok).toBe(true)
  })
})

describe('vérifier et corriger', () => {
  it('hyperviseur à deux cartes : ses machines sont dans leur VLAN, pas dans celui de l’administration', () => {
    const { d } = make(L('vlan 10 Prod 10.0.10.0/24', 'vlan 99 Admin 10.0.99.0/24', 'Internet > R1 Gi0/0', 'R1 Gi0/1.10 10.0.10.254/24', 'R1 Gi0/1.99 10.0.99.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,99', 'HV1 type hyperviseur', 'HV1 eth0 10.0.99.21/24 gw 10.0.99.254 > SW1 Gi0/2 vlan 99', 'HV1 eth1 > SW1 Gi0/3 trunk 10', 'SRV-1 10.0.10.11/24 gw 10.0.10.254 > HV1 vlan 10', 'SRV-2 10.0.10.12/24 gw 10.0.10.254 > SW1 Fa0/2 vlan 10'))
    expect(red(d)).toEqual([])
    for (const x of ['Internet', 'SRV-2', 'HV1']) expect([x, run(d, 'SRV-1', x).ok]).toEqual([x, true])
  })
  it('réseau principal sans étiquette et VLAN invités sur le même câble : pas d’alerte', () => {
    const t = (pc: string) => L('FW1 Gi0/1 192.168.1.254/24', 'FW1 Gi0/1.20 192.168.20.254/24', 'FW1 Gi0/1 > SW1 Gi0/1 trunk 1,20', 'PC-1 192.168.1.11/24 gw 192.168.1.254 > SW1 Fa0/1 vlan 1', pc)
    expect(red(make(t('PC-3 192.168.20.11/24 gw 192.168.20.254 > SW1 Fa0/3 vlan 20')).d)).toEqual([])
    expect(red(make(t('PC-3 192.168.20.11/24 gw 192.168.20.254 > SW1 Fa0/3 vlan 20').replace(' vlan 1\n', ' zone LAN\n')).d)).toEqual([])
    expect(red(make(t('PC-3 192.168.30.11/24 > SW1 Fa0/3 vlan 20')).d).join()).toMatch(/pas dans le même sous-réseau/)
  })
  const vlans = L('vlan 10 Compta 192.168.10.0/24', 'vlan 30 Serveurs 192.168.30.0/24', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.30 192.168.30.254/24', 'R1 Gi0/1 > SW1 Gi0/1 trunk 10,30', 'PC-01..03 192.168.10.11..13/24 gw 192.168.10.254 > SW1 Fa0/1..3 vlan 10', 'SRV-01 192.168.30.11/24 gw 192.168.30.254 > SW1 Fa0/9 vlan 30')
  const zone = (d: InkDoc, a: string, b: string) => { const z = d.els.find((e) => e.t === 'rect' && e.lb?.includes(a))!; z.lb = z.lb!.replace(a, b) }
  it('réseau d’un VLAN changé puis « Tout corriger » : l’interface du routeur suit, sans doublon', () => {
    const { d } = make(vlans)
    zone(d, '192.168.10.0/24', '10.10.10.0/24')
    fixAll(d, kind)
    expect(node(d, 'R1').ifs!.filter((f) => f.name === 'Gi0/1.10').map((f) => f.ip)).toEqual(['10.10.10.254'])
    expect(issuesOf(d, kind)).toEqual([])
    expect(run(d, 'PC-01', 'SRV-01').ok).toBe(true)
  })
  it('numéro d’un VLAN changé puis « Tout corriger » : la sous-interface suit', () => {
    const { d } = make(vlans)
    zone(d, 'VLAN 10', 'VLAN 110')
    fixAll(d, kind)
    expect(node(d, 'R1').ifs!.map((f) => f.name)).toContain('Gi0/1.110')
    expect(issuesOf(d, kind)).toEqual([])
    expect(run(d, 'PC-01', 'SRV-01').ok).toBe(true)
  })
  it('« Tout corriger » laisse un réseau isolé exprès, et la passerelle d’un serveur à deux cartes', () => {
    const { d } = make(L('vlan 40 iSCSI 10.0.40.0/24', vlans, 'SRV-1 eth1 10.0.40.11/24 > SW1 Fa0/20 vlan 40', 'SRV-1 eth0 192.168.30.21/24 gw 192.168.30.254 > SW1 Fa0/21 vlan 30', 'NAS-1 10.0.40.12/24 > SW1 Fa0/22 vlan 40', 'PC-09 192.168.10.19/24 > SW1 Fa0/8 vlan 10'))
    fixAll(d, kind)
    expect(node(d, 'PC-09').p!.gw).toBe('192.168.10.254')
    expect(node(d, 'SRV-1').p!.gw).toBe('192.168.30.254')
    expect(node(d, 'R1').ifs!.some((f) => f.ip?.startsWith('10.0.40.'))).toBe(false)
    // la correction reste proposée, une par une
    const i = issuesOf(d, kind).find((x) => /iSCSI/.test(x.msg))!
    i.fix!.run()
    expect(node(d, 'SRV-1').p!.gw).toBe('192.168.30.254')
    expect(node(d, 'NAS-1').p!.gw).toBe('10.0.40.254')
  })
  it('une route oubliée entre deux sites est signalée, avec la bonne correction', () => {
    const t = (...r: string[]) => L('R1 Gi0/1 192.168.1.254/24 > SW1', 'R1 Gi0/2 10.0.0.1/30 > R2 Gi0/0 10.0.0.2/30', 'R2 Gi0/1 192.168.20.254/24 > SW2', 'PC-1 192.168.1.1/24 gw 192.168.1.254 > SW1', 'PC-11 192.168.20.1/24 gw 192.168.20.254 > SW2', ...r), { d } = make(t('R2 gw 10.0.0.1'))
    expect(issuesOf(d, kind).map((i) => i.msg)).toEqual(['R1 n\'a pas de route vers 192.168.20.0/24'])
    fixAll(d, kind)
    expect(run(d, 'PC-1', 'PC-11').ok).toBe(true)
    // aucune route écrite nulle part : un protocole de routage s'en charge peut-être
    expect(issuesOf(make(t()).d, kind)).toEqual([])
  })
  it('un switch simple qui sert de passerelle : signalé, et la simulation ne le fait pas router', () => {
    const { d } = make(L('vlan 10 A 192.168.10.0/24', 'vlan 20 B 192.168.20.0/24', 'SW-COEUR vlan 10 192.168.10.254/24', 'SW-COEUR vlan 20 192.168.20.254/24', 'PC-1 192.168.10.1/24 gw 192.168.10.254 > SW-COEUR Fa0/1 vlan 10', 'PC-2 192.168.20.1/24 gw 192.168.20.254 > SW-COEUR Fa0/2 vlan 20'))
    expect(red(d)).toEqual(['SW-COEUR doit être un switch de niveau 3'])
    expect(run(d, 'PC-1', 'PC-2').ok).toBe(false)
    fixAll(d, kind)
    expect(run(d, 'PC-1', 'PC-2').ok).toBe(true)
    expect(genConfig(d, node(d, 'SW-COEUR'))).toMatch(/^ip routing$/m)
  })
  it('deux switchs reliés par un agrégat venu de leurs réglages : pas de boucle annoncée', () => {
    expect(issuesOf(make(L('SW1 Gi0/1..2 trunk 10 lacp 2', 'SW2 Gi0/1..2 trunk 10 lacp 2', 'SW1 Gi0/1..2 > SW2 Gi0/1..2')).d, kind)).toEqual([])
  })
})

describe('configurations', () => {
  const paste = (d: InkDoc, t: string) => { const c = readConf(t)!, f = diffConf(d, kind, c); applyConf(d, kind, c); return { c, f, again: diffConf(d, kind, readConf(t)!).lines } }
  const run1 = (n: string, ...x: string[]) => L('version 15.2', 'hostname ' + n, ...x, 'end')
  it('le même port écrit autrement, ou sans nom sur le schéma, reste le même port', () => {
    const { d } = make('R1 s0/0/0 10.0.0.1/30 > R2 s0/0/0 10.0.0.2/30'), t = run1('R1', 'interface Serial0/0/0', ' ip address 10.0.0.1 255.255.255.252')
    expect(paste(d, t).f.lines).toEqual([])
    expect(node(d, 'R1').ifs!.length).toBe(1)
    const e = make('R1 192.168.1.1/24 > SW1').d, r = paste(e, run1('R1', 'interface GigabitEthernet0/0/1', ' ip address 192.168.1.1 255.255.255.0'))
    expect(r.f.lines.join()).toMatch(/port sans nom/)
    expect(node(e, 'R1').ifs!.map((f) => f.name)).toEqual(['Gi0/0/1'])
    expect(r.again).toEqual([])
    for (const [a, b] of [['Ethernet0/1', 'e0/1'], ['TwentyFiveGigE1/0/1', 'Twe1/0/1'], ['TwoGigabitEthernet1/0/1', 'Tw1/0/1'], ['Port-channel1', 'Po1']]) expect(make(L(`SW1 ${a} vlan 10`, `SW1 ${b} vlan 20`)).d.els.filter((x) => x.t === 'stamp')[0].ifs!.length).toBe(1)
    expect(['Twe1/0/1', 'TwoGigabitEthernet1/0/1', 'Te1/1/1', 'eth0', 'ens18'].map(portName)).toEqual(['Twe1/0/1', 'Tw1/0/1', 'Te1/1/1', 'eth0', 'ens18'])
    expect(make('SRV-1 eth0 10.0.0.1/24').d.els[0].ifs![0].name).toBe('eth0')
  })
  it('un extrait n’est pas une configuration entière : rien n’est retiré', () => {
    for (const x of [L('Building configuration...', 'Current configuration : 98 bytes', 'hostname SW1', 'interface FastEthernet0/1', ' switchport access vlan 10', 'end'), L('version 15.2', 'hostname SW1', 'interface FastEthernet0/1', ' switchport access vlan 10', ' --More-- ')]) {
      const { d } = make(L('SW1 Fa0/1..3 vlan 10', 'SW1 vlan1 192.168.1.2/24 gw 192.168.1.254'))
      expect(paste(d, x).f.lines).toEqual([])
      expect(node(d, 'SW1').ifs!.length).toBe(4)
    }
  })
  it('agrégat dessiné comme un seul port « Po1 »', () => {
    const { d } = make('SW1 Po1 > SW2 Po1 trunk 10,20'), t = run1('SW1', 'interface Port-channel1', ' switchport trunk allowed vlan 10,20', ' switchport mode trunk', ...[1, 2].flatMap((i) => ['interface GigabitEthernet0/' + i, ' switchport trunk allowed vlan 10,20', ' switchport mode trunk', ' channel-group 1 mode active']))
    expect(paste(d, t).again).toEqual([])
    expect(port(d, 'SW1', 'Po1')?.trunk).toBe('10,20')
    const e = make(L('C1 type switch-l3', 'C2 type switch-l3', 'C1 Po1 10.0.0.1/30', 'C1 Gi0/1..2 > C2 Gi0/1..2 lacp')).d, c = genConfig(e, node(e, 'C1'))
    expect(c.match(/no switchport/g)?.length).toBe(3)
    expect(c).not.toMatch(/switchport mode/)
    expect(paste(e, c).f.lines).toEqual([])
    expect(genConfig(e, node(e, 'C1'))).toBe(c)
  })
  it('un trunk du schéma absent de la configuration devient un port d’accès, pas un trunk ouvert à tout', () => {
    const { d } = make('SW1 Gi0/1 > SW2 Gi0/1 trunk 10,20'), r = paste(d, run1('SW1', 'interface GigabitEthernet0/1', ' switchport mode access', 'interface GigabitEthernet0/2', ' switchport mode access', ' switchport access vlan 10'))
    expect(r.f.lines.join()).toMatch(/trunk 10,20 sur le schéma/)
    expect(r.again).toEqual([])
    expect(genConfig(d, node(d, 'SW1'))).not.toMatch(/mode trunk/)
    expect(red(d).join()).toMatch(/trunk/)
  })
  it('passerelle gardée quand la route par défaut part vers une interface, avec ou sans options', () => {
    for (const x of ['', ' name FAI', ' 200 track 1', ' permanent']) {
      const { d } = make('R1 Gi0/0 80.1.1.2/30 gw 80.1.1.1')
      paste(d, run1('R1', 'interface GigabitEthernet0/0', ' ip address 80.1.1.2 255.255.255.252', 'ip route 0.0.0.0 0.0.0.0 Dialer1' + x))
      expect(node(d, 'R1').p!.gw).toBe('80.1.1.1')
    }
    expect(readConf(run1('R1', 'interface Gi0/0', ' ip address 10.0.0.1 255.0.0.0', 'ip route 0.0.0.0 0.0.0.0 GigabitEthernet0/0 10.0.0.9 name X'))!.gw).toBe('10.0.0.9')
  })
  it('noms de VLAN et « ip routing » absents : dits', () => {
    const t = run1('SW1', 'vlan 10', ' name BUREAUTIQUE', 'interface Vlan10', ' ip address 10.0.10.1 255.255.255.0', 'interface Vlan20', ' ip address 10.0.20.1 255.255.255.0', 'interface Fa0/1', ' switchport access vlan 10')
    const f = diffConf({ els: [], u: 1 }, kind, readConf(t)!)
    expect(f.names).toEqual(['10 BUREAUTIQUE'])
    expect(readConf(t)!.unread.join()).toMatch(/ip routing/)
    const { d } = make(L('vlan 10 Compta 10.0.10.0/24', 'SW1 Fa0/1 vlan 10'))
    expect(diffConf(d, kind, readConf(t)!).kept.join()).toMatch(/« Compta » sur le schéma, « BUREAUTIQUE »/)
  })
  it('hyperviseur et serveur Linux au bout d’un trunk : l’adresse part avec l’étiquette de son VLAN', () => {
    const { d } = make(L('vlan 30 S 10.1.30.0/24', 'PVE1 type hyperviseur', 'PVE1 eno1 10.1.30.20/24 gw 10.1.30.254 > SW1 Gi0/2 trunk 10,30', 'SRV-2 eth0 10.1.30.21/24 > SW1 Gi0/3 trunk 10,30')), c = genConfig(d, node(d, 'PVE1'), 'debian')
    expect(c).toMatch(/iface eno1 inet manual\n\nauto vmbr0\niface vmbr0 inet manual\n {4}bridge-ports eno1\n[\s\S]*auto vmbr0\.30\niface vmbr0\.30 inet static\n {4}address 10\.1\.30\.20\/24\n {4}gateway 10\.1\.30\.254/)
    expect(genConfig(d, node(d, 'SRV-2'), 'debian')).toMatch(/iface eth0 inet manual[\s\S]*iface eth0\.30 inet static[\s\S]*vlan-raw-device eth0/)
    // le VLAN natif du port est le sien : sans étiquette
    const n = make(L('vlan 30 S 10.1.30.0/24', 'PVE1 type hyperviseur', 'PVE1 eno1 10.1.30.20/24 > SW1 Gi0/2 trunk 10,30 natif 30', 'PVE1 vlan 30')).d
    expect(genConfig(n, node(n, 'PVE1'), 'debian')).not.toMatch(/vmbr0\.30/)
    const w = make(L('PVE1 type hyperviseur', 'PVE1 vmbr0.30 10.1.30.20/24', 'PVE1 eno1 > SW1 Gi0/2 trunk 10,30')).d, x = genConfig(w, node(w, 'PVE1'), 'debian')
    expect(x.match(/bridge-ports eno1/g)?.length).toBe(1)
    expect(x).toMatch(/iface vmbr0 inet manual/)
  })
  it('borne sur un trunk dont le natif n’est pas son VLAN : le point propose de le régler', () => {
    const { d } = make(L('vlan 10 A 10.1.10.0/24', 'vlan 99 Adm 10.1.99.0/24', 'AP1 10.1.99.21/24 > SW1 Gi0/2 trunk 10,99', 'AP1 ssid B vlan 10')), at = () => issuesOf(d, kind).filter((i) => /natif du trunk/.test(i.msg))
    expect(at().map((i) => i.fix!.t)).toEqual(['Mettre le natif 99 sur ce port'])
    at()[0].fix!.run()
    expect(at()).toEqual([])
    expect(genConfig(d, node(d, 'SW1'))).toMatch(/trunk native vlan 99/)
  })
  it('ipconfig : le VPN ne prend pas la place de la carte câblée', () => {
    for (const [t, a] of [['Carte Ethernet Ethernet 3', 'PANGP Virtual Ethernet Adapter Secure'], ['Carte PPP Siège', 'Siège'], ['Carte Ethernet Ethernet 4', 'SonicWall Virtual NIC']]) {
      const c = readConf(L('Configuration IP de Windows', '   Nom de l’hôte . . . : PC-1', t + ' :', `   Description. . . . : ${a}`, '   Adresse IPv4. . . . : 10.8.0.6(préféré)', '   Masque de sous-réseau. . . : 255.255.255.255', 'Carte Ethernet Ethernet :', '   Description. . . . : Intel(R) Ethernet', '   Adresse IPv4. . . . : 192.168.1.20(préféré)', '   Masque de sous-réseau. . . : 255.255.255.0'))!
      expect([a, c.ifs[0].ip]).toEqual([a, '192.168.1.20'])
    }
  })
})

it('routeur posé sans aucune interface : la passerelle manquante est proposée, puis créée', () => {
  const { d } = make(L('vlan 10 A 192.168.10.0/24', 'R1 > SW1 trunk', 'PC-1 192.168.10.1/24 > SW1 Fa0/1 vlan 10', 'PC-2 192.168.10.2/24 > SW1 Fa0/2 vlan 10'))
  delete node(d, 'R1').ifs
  for (const c of d.els) { if (c.a1 === node(d, 'R1').id) delete c.i1; if (c.a2 === node(d, 'R1').id) delete c.i2 }
  const i = issuesOf(d, kind).find((x) => /passerelle/.test(x.msg) && x.fix)!
  expect(i.msg).toMatch(/pas de passerelle/)
  i.fix!.run()
  expect(node(d, 'R1').ifs?.some((f) => /\.10$/.test(f.name || '') && f.ip)).toBe(true)
})

describe('partage', () => {
  const cell = (t: string) => ({ type: 'tableCell', content: [{ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] }] })
  const plan = (...R: string[][]) => ({ type: 'table', attrs: { cls: 'inkplan' }, content: R.map((r) => ({ type: 'tableRow', content: r.map(cell) })) })
  it('équipement d’un calque masqué : ni sa ligne, ni son nom au bout d’un câble', () => {
    const { d } = make(L('zone Secret 10.9.0.0/24', 'PC-1 10.0.0.1/24 > SW1 Fa0/1', 'NAS-X 10.9.0.2/24 > SW1 Fa0/2'))
    Object.assign(d, { lh: ['b'] })
    Object.assign(node(d, 'NAS-X'), { ly: 'b' })
    const m = maskedNames([d])
    expect(m.size).toBe(1)
    const s = JSON.stringify(unmask(plan(['Nom', 'Adresse', 'Relié à', 'Interface'], ['PC-1', '10.0.0.1', 'SW1', 'Fa0/1'], ['NAS-X', '10.9.0.2', 'SW1', 'Fa0/2'], ['SW1', '', 'NAS-X', 'Gi0']), m))
    expect(s).toMatch(/PC-1/)
    expect(s).not.toMatch(/NAS-X|10\.9\.0\.2|Gi0/)
  })
  it('le texte écrit sur un câble part avec « Ports et câbles »', () => {
    const { d } = make('PC-1 10.0.0.1/24 > SW1 Fa0/1'), c = d.els.find((x) => x.a1)!
    c.lm = 'fibre salle 3'
    reduce(d, { ip: true, port: false, role: true, note: true }, ['name'])
    expect(JSON.stringify(d.els)).not.toMatch(/salle 3/)
  })
  it('ancien style : le câble vers un équipement masqué ne dit plus son port ni son adresse', () => {
    const { d } = make('PC-1 10.0.0.1/24 > SW1 Fa0/1'), c = d.els.find((x) => x.a1)!, pc = node(d, 'PC-1').id === c.a1 ? 'l1' : 'l2', all = { ip: true, port: true, role: true, note: true }
    Object.assign(d, { lh: ['b'] }); Object.assign(node(d, 'PC-1'), { ly: 'b' })
    Object.assign(c, { l1: 'bout 1', l2: 'bout 2' })
    expect(reduce(structuredClone(d), all, ['name'])).toBe(false) // nouveau style : le câble n'est pas dessiné
    delete c.ns
    expect(reduce(d, all, ['name'])).toBe(true)
    expect([c[pc], c[pc === 'l1' ? 'l2' : 'l1']]).toEqual([undefined, pc === 'l1' ? 'bout 2' : 'bout 1'])
  })
})
