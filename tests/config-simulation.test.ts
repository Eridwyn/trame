// La configuration produite et la simulation doivent dire la même chose, sur chaque réseau tout prêt, chaque exemple et leurs variantes courantes.
import { describe, it, expect } from 'vitest'
import { fromText } from '../src/drawing/net/saisie'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { layout } from '../src/drawing/net/look'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { issuesOf } from '../src/drawing/net/issues'
import { CASES, NETS } from '../src/drawing/net/exemples'
import { isHost, type InkDoc } from '../src/drawing/net/types'
import { Net } from './juge-config'

const kind = (k?: string) => k || '?'
const L = (...x: string[]) => x.join('\n')
const make = (t: string, rename?: [string, string]) => {
  const d: InkDoc = { els: [], u: 1 }, r = fromText(d, kind, t)
  expect(r.errors).toEqual([])
  applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh))
  for (const q of layout(d, kind).Z) Object.assign(q.z, { x1: q.x, y1: q.y, x2: q.x + q.w, y2: q.y + q.h })
  if (rename) for (const z of d.els) if (z.t === 'rect') z.lb = String(z.lb).replace(...rename)
  return d
}
const hosts = (d: InkDoc) => d.els.filter((e) => isHost(e) && e.p?.name && e.ifs?.some((f) => f.ip))
/** chaque paire de machines : ce que dit Trame, ce que fait la configuration */
const both = (d: InkDoc) => {
  const J = new Net(d), S = new Sim(new Graph(d, kind), new Set<string>()), o: { p: string; trame: boolean; conf: boolean; why: string }[] = []
  for (const a of hosts(d)) for (const b of hosts(d)) if (a !== b) { const why = J.ping(a.p!.name!, b.p!.name!); o.push({ p: `${a.p!.name} vers ${b.p!.name}`, trame: S.run(a.id!, b.id!)!.ok, conf: !why, why }) }
  return { J, o }
}
/** le réseau est juste : Trame ne dit rien, tout passe, et la configuration le fait vraiment */
const good = (d: InkDoc) => {
  expect(issuesOf(d, kind).map((i) => i.msg)).toEqual([])
  const { J, o } = both(d)
  expect(J.fautes()).toEqual([])
  expect(o.filter((x) => !x.trame || !x.conf)).toEqual([])
  return o.length
}
const same = (d: InkDoc) => expect(both(d).o.filter((x) => x.trame !== x.conf)).toEqual([])

const net = (id: string) => NETS.find((n) => n.id === id)!.t
/** le même réseau, écrit comme on l'écrit souvent */
const VARIANTS: [string, (t: string) => string][] = [
  ['tel quel', (t) => t],
  ['trunks sans liste de VLAN', (t) => t.replace(/ trunk [\d,]+/g, ' trunk')],
  ['ports des machines non dits', (t) => t.replace(/^((?:PC|SRV|TEL)\S* .*> SW\d) Fa0\/[\d.]+/gm, '$1')],
  ['rien sur le câble du routeur ni entre les switchs', (t) => t.replace(/^((?:R|SW)\d .*> SW\d \S+(?: lacp)?) trunk.*$/gm, '$1')],
  ['un switch de plus, en fibre', (t) => t + '\nSW1 Gi0/11 > SW9 Gi0/11 fibre'],
  ['un switch de plus, en agrégat', (t) => t + '\nSW1 Gi0/11..12 > SW9 Gi0/11..12 lacp'],
  ['un switch de plus, sans port', (t) => t + '\nSW1 > SW9'],
]
/** des machines de chaque réseau sur le switch ajouté */
const more = (t: string) => (t.includes('SW9') ? t + '\n' + [...t.matchAll(/^PC\S* (\d+\.\d+\.\d+)\.\d+\S* gw (\S+).* > SW1\b.*?((?: (?:vlan|zone) \S+)?)$/gm)].map((m, i) => `PC-9${i} ${m[1]}.9${i}/24 gw ${m[2]} > SW9${m[3]}`).join('\n') : t)

describe('la configuration fait ce que dit la simulation', () => {
  for (const n of NETS) for (const [v, f] of VARIANTS) it(`${n.name}, ${v}`, () => expect(good(make(more(f(n.t))))).toBeGreaterThan(1))
  for (const c of CASES) for (const x of c.list) it(x.t, () => same(make(x.t)))
  it('tous les exemples dans le même schéma', () => same(make(CASES.flatMap((c) => c.list.map((x) => x.t)).join('\n'))))
})

const PCS = L('PC-01..04 192.168.10.11..14/24 gw 192.168.10.254 > SW1 vlan 10', 'IMP-01 192.168.10.50/24 gw 192.168.10.254 > SW1 vlan 10')
describe('port de switch dont le VLAN n’est pas écrit', () => {
  it('une box face à des postes en VLAN 10', () => {
    good(make(L('vlan 10 Bureau 192.168.10.0/24', 'Internet > BOX', 'BOX 192.168.10.254/24 > SW1', PCS)))
    good(make(L('vlan 10 Bureau', 'Internet > BOX', 'BOX 192.168.10.254/24 > SW1', PCS)))
  })
  it('la zone « Bureau » renommée en « VLAN 10 Bureau »', () => { good(make(net('bureau'), ['Bureau', 'VLAN 10 Bureau'])) })
  it('un switch par VLAN, un port de routeur chacun', () => {
    good(make(L('vlan 10 Compta 192.168.10.0/24', 'vlan 30 Serveurs 192.168.30.0/24', 'R1 Gi0/1 192.168.10.254/24 > SW1', 'R1 Gi0/2 192.168.30.254/24 > SW3', 'PC-01 192.168.10.11/24 gw 192.168.10.254 > SW1 vlan 10', 'SRV-01 192.168.30.11/24 gw 192.168.30.254 > SW3 vlan 30')))
  })
  it('un NAS dont l’adresse est sur « bond0 », un Proxmox sur « vmbr0 »', () => {
    good(make(net('vlan') + L('', 'NAS-01 bond0 192.168.30.20/24 gw 192.168.30.254', 'NAS-01 eth0..1 > SW1 Gi0/5..6 lacp', 'PVE1 vmbr0 192.168.30.21/24 gw 192.168.30.254', 'PVE1 eno1 > SW1 Gi0/8')))
  })
  const W = L('vlan 10 Compta 192.168.10.0/24', 'vlan 50 Invites 192.168.50.0/24', 'Internet > R1 Gi0/0', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.50 192.168.50.254/24', 'R1 Gi0/1 > SW1 trunk', 'PC-01 192.168.10.11/24 gw 192.168.10.254 > SW1 vlan 10')
  const trunk = (d: InkDoc) => { const i = issuesOf(d, kind).filter((x) => !x.tip); expect(i.map((x) => x.msg)).toEqual([expect.stringMatching(/^Le câble .* doit être un trunk$/)]); i[0].fix!.run() }
  it('une borne à un seul Wi-Fi en VLAN 50 : son port est dans ce VLAN', () => {
    const d = make(L(W, 'AP1 > SW1 Gi0/5', 'AP1 ssid Invites vlan 50', 'Tab-1 192.168.50.11/24 gw 192.168.50.254 > AP1 wifi vlan 50'))
    good(d)
    expect(new Net(d).conf.get('SW1')).toContain('access vlan 50')
  })
  it('une borne qui a aussi un Wi-Fi sans VLAN, ou son adresse ailleurs : un trunk, et rien de deviné', () => {
    for (const x of [['AP1 ssid Ecole'], ['AP1 192.168.10.20/24'], ['AP1 192.168.1.20/24']]) {
      const d = make(L(W, 'AP1 > SW1 Gi0/5', ...x, 'AP1 ssid Invites vlan 50'))
      expect(new Net(d).conf.get('SW1')).not.toContain('access vlan 50')
      trunk(d)
      expect(issuesOf(d, kind).filter((i) => !i.tip)).toEqual([])
      expect(new Net(d).fautes()).toEqual([])
    }
  })
  const VM = (v: string, ip: string) => `VM-0${v} 192.168.${ip}/24 gw 192.168.${v}.254 > PVE1 vlan ${v}`
  it('un hyperviseur dont les machines sont dans deux VLAN : un trunk, et tout passe', () => {
    const d = make(L(W, 'PVE1 > SW1', VM('10', '10.21'), VM('50', '50.21')))
    trunk(d)
    expect(good(d)).toBe(6)
  })
  it('voisins : toutes dans le même VLAN, un trunk déjà là, ou une carte par VLAN', () => {
    expect(good(make(L(W, 'PVE1 > SW1', VM('50', '50.21'))))).toBe(2)
    expect(issuesOf(make(L(W, 'PVE1 > SW1 trunk 10,50', VM('10', '10.21'), VM('50', '50.21'))), kind)).toEqual([])
    expect(issuesOf(make(L(W, 'PVE1 eno1 > SW1 vlan 10', 'PVE1 eno2 > SW1 vlan 50', VM('10', '10.21'), VM('50', '50.21'))), kind).filter((i) => /trunk/.test(i.msg))).toEqual([])
  })
  it('un schéma sans aucun VLAN garde des ports ordinaires', () => {
    const d = make(net('bureau') + '\nSW1 Gi0/1 > SW2 Gi0/1\nPC-09 192.168.1.90/24 gw 192.168.1.254 > SW2 zone Bureau')
    expect(good(d)).toBeGreaterThan(1)
    expect(new Net(d).conf.get('SW1')).not.toContain('access vlan')
  })
  it('deux switchs reliés en VLAN 10 d’un seul côté : ce VLAN des deux côtés', () => {
    const d = make(L('vlan 10 Bureau 192.168.10.0/24', PCS, 'SW1 Gi0/1 > SW2 Gi0/1 vlan 10', 'PC-08 192.168.10.80/24 > SW2 vlan 10'))
    delete d.els.find((e) => e.p?.name === 'SW2')!.ifs!.find((f) => f.name === 'Gi0/1')!.vlan
    expect(new Net(d).conf.get('SW2')).toMatch(/interface Gi0\/1\n[^!]*switchport access vlan 10/)
  })
  it('un port routé entre deux switchs n’est pas un trunk', () => {
    const d = make(L('vlan 10 A 10.0.10.0/24', 'COEUR1 type l3', 'COEUR2 type l3', 'COEUR1 Gi0/1 10.9.0.1/30 > COEUR2 Gi0/1 10.9.0.2/30 fibre', 'COEUR1 Po1 10.9.1.1/30', 'COEUR2 Po1 10.9.1.2/30', 'COEUR1 Gi0/2..3 > COEUR2 Gi0/2..3 lacp'))
    expect(new Net(d).conf.get('COEUR1')).not.toContain('mode trunk')
  })
})
