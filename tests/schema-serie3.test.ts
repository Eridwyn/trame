// Défauts trouvés en relisant la 0.3.17 avant sa sortie : chacun a son essai, pour ne pas revenir.
import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { withNotes } from '../src/drawing/net/texte'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { fixAll, issuesOf } from '../src/drawing/net/issues'
import { layout, roughMeasure, settleZones, zoneMinW, zoneText } from '../src/drawing/net/look'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { applyConf, diffConf, readConf } from '../src/drawing/net/conf'
import { planRows } from '../src/drawing/net/plan'
import { reducePlan, hiddenValues } from '../src/share/net'
import { visible } from '../src/drawing/atelier/dossier'
import { genConfig } from '../src/drawing/net/config'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const make = (t: string) => { const d: InkDoc = { els: [], u: 1 }, r = fromText(d, kind, t); applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh)); for (const q of layout(d, kind).Z) Object.assign(q.z, { x1: q.x, y1: q.y, x2: q.x + q.w, y2: q.y + q.h }); return { d, errors: r.errors } }
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
const port = (d: InkDoc, n: string, p: string) => node(d, n).ifs!.find((f) => f.name === p)!
const run = (d: InkDoc, a: string, b: string, off: string[] = []) => new Sim(new Graph(d, kind), new Set(off.map((n) => node(d, n).id!))).run(node(d, a).id!, node(d, b).id!)!
const L = (...x: string[]) => x.join('\n')
const alerts = (d: InkDoc) => issuesOf(d, kind).filter((i) => !i.tip).map((i) => i.msg)

describe('écrire au clavier', () => {
  it('un port réglé sur sa ligne garde son réglage quand un câble y arrive', () => {
    for (const t of [L('SW1 Fa0/1..4 vlan 10', 'PC-01 192.168.10.1/24 > SW1 Fa0/1'), L('PC-01 192.168.10.1/24 > SW1 Fa0/1', 'SW1 Fa0/1..4 vlan 10')]) { const { d, errors } = make(t); expect(errors).toEqual([]); expect(port(d, 'SW1', 'Fa0/1').vlan).toBe('10'); expect(genConfig(d, node(d, 'SW1'))).toMatch(/access vlan 10/) }
    const { d } = make(L('SW1 Gi0/1 trunk 10,20 natif 99', 'SW1 Gi0/1 > SW2 Gi0/1', 'SW1 Fa0/2 vlan 10 voix 20', 'TEL-1 > SW1 Fa0/2'))
    for (const n of ['SW1', 'SW2']) expect(port(d, n, 'Gi0/1')).toMatchObject({ trunk: '10,20', native: '99' })
    expect(port(d, 'SW1', 'Fa0/2')).toMatchObject({ vlan: '10', voice: '20' })
    // câble ajouté plus tard, puis réglage retiré de la ligne du port
    const a = 'SW1 Fa0/1 vlan 10', b = L(a, 'PC-1 192.168.10.1/24 > SW1 Fa0/1'), e = make(a).d
    fromText(e, kind, b, a); expect(port(e, 'SW1', 'Fa0/1').vlan).toBe('10')
    fromText(e, kind, 'PC-1 192.168.10.1/24 > SW1 Fa0/1', b); expect(port(e, 'SW1', 'Fa0/1').vlan).toBeUndefined()
    expect(make(L('SW1 Fa0/1 vlan 10', 'PC-1 > SW1 Fa0/1 vlan 20')).errors[0].msg).toMatch(/réglé deux fois/)
  })
  it('ce qu’on efface pendant qu’une ligne est en erreur s’efface une fois l’erreur corrigée', () => {
    const t0 = L('SRV-01 role "AD" gw 192.168.1.254 dns 1.1.1.1', 'SRV-01 192.168.1.10/24 > SW1 Fa0/1 vlan 10', 'SW1 Fa0/10..12 off'), l = 'SRV-01 192.168.1.10/24 > SW1 Fa0/1 vlan 10', t1 = L(l, 'PC-09 machin'), t2 = L(l, 'PC-09'), { d } = make(t0)
    expect(fromText(d, kind, t1, t0).errors.length).toBe(1)
    expect(node(d, 'SRV-01').p!.role).toBe('AD')
    fromText(d, kind, t2, t1, [t0])
    expect(node(d, 'SRV-01').p).toEqual({ name: 'SRV-01' })
    expect(node(d, 'SRV-01').ifs![0].dns).toBeUndefined()
    expect(node(d, 'SW1').ifs!.some((f) => f.off)).toBe(false)
  })
  it('« off » et « lacp 2 » retirés d’un câble sont retirés du schéma', () => {
    const a = 'PC-01 192.168.1.10/24 > SW1 Fa0/1 vlan 10 off', { d } = make(a)
    fromText(d, kind, a.replace(' off', ''), a)
    expect(port(d, 'SW1', 'Fa0/1').off).toBeUndefined()
    const b = 'SW1 Gi0/1 > SW2 Gi0/1 lacp 2 trunk 10', e = make(b).d
    expect(genConfig(e, node(e, 'SW1'))).toMatch(/channel-group 2/)
    fromText(e, kind, b.replace(' lacp 2', ''), b)
    expect(genConfig(e, node(e, 'SW1'))).not.toMatch(/channel/i)
  })
  it('« SW1 vlan 10 192.168.10.254/24 » règle l’interface du VLAN 10', () => {
    const { d, errors } = make(L('SW1 type switch-l3', 'SW1 vlan 10 192.168.10.254/24', 'SW1 vlan 20 192.168.20.254/24'))
    expect(errors).toEqual([])
    expect(node(d, 'SW1').ifs!.map((f) => [f.name, f.ip])).toEqual([['vlan10', '192.168.10.254'], ['vlan20', '192.168.20.254']])
    expect(toText(d, kind)).toMatch(/SW1 vlan10 192\.168\.10\.254\/24/)
  })
  it('plages pour les routes et après « port », réseau sans nom, réglage sur une ligne de VLAN', () => {
    const { d } = make(L('R1..2 route 10.0.0.0/8 via 10.0.0.2', 'PC-1..3 > SW1 port 1/0/1..3 vlan 10'))
    for (const n of ['R1', 'R2']) expect(node(d, n).routes).toEqual([{ net: '10.0.0.0/8', via: '10.0.0.2' }])
    expect(node(d, 'SW1').ifs!.map((f) => f.name)).toEqual(['1/0/1', '1/0/2', '1/0/3'])
    expect(make('PC-1..3 > SW1 port 5').errors[0].msg).toMatch(/3 câbles/)
    expect(make('zone 192.168.1.0/24').errors[0].msg).toMatch(/nom de la zone/)
    expect(make('vlan 10 Compta 192.168.10.0/24 gw 192.168.10.254').errors[0].msg).toMatch(/passerelle/)
    expect(make('vlan 10 Voix et DNS 192.168.10.0/24').errors).toEqual([])
  })
  it('le texte écrit par Trame se relit, même avec des valeurs fausses du panneau', () => {
    const { d } = make('PC-01 192.168.10.1/24 > SW1'), n = node(d, 'PC-01')
    n.p!.gw = '192.168.10.254/24'; n.ifs![0].dns = 'dc.maboite.local'; n.ifs![0].mac = 'aa:bb'
    const t = toText(d, kind), e = structuredClone(d)
    expect(fromText(e, kind, t, t).errors).toEqual([])
    expect(toText(e, kind)).toBe(t)
    expect(make(t).errors).toEqual([])
    expect(alerts(d).length).toBeGreaterThan(1)
  })
  it('renommer un équipement sans câble garde sa remarque', () => {
    const a = 'SRV-1 role web', { d } = make(a)
    node(d, 'SRV-1').p!.note = 'mot de passe dans le coffre'
    fromText(d, kind, 'SRV-WEB role web', a)
    expect(node(d, 'SRV-WEB').p!.note).toBe('mot de passe dans le coffre')
  })
  it('une route commencée et un guillemet dans un Wi-Fi survivent à une ligne ajoutée', () => {
    const { d } = make(L('R1 route 10.0.0.0/8 via 10.0.0.2', 'AP1 ssid Invites'))
    node(d, 'R1').routes!.push({ net: '192.168.99.0/24', via: '' })
    node(d, 'AP1').ssid![0].name = 'Wifi "Invités" #1'
    const t = toText(d, kind)
    fromText(d, kind, t + '\nPC-9', t)
    expect(node(d, 'R1').routes).toHaveLength(2)
    expect(node(d, 'AP1').ssid).toEqual([{ name: 'Wifi "Invités" #1' }])
  })
  it('les commentaires suivent ce dont ils parlent', () => {
    const old = L('# titre à moi', 'vlan 10 Compta', '', '# les postes', 'PC-01..03 > SW1 vlan 10 # le lot du fond', '# fin'), s = L('vlan 10 Compta', '', 'PC-01 > SW1 Fa0/1 vlan 10', 'COMPTA > SW1 Fa0/2 vlan 10', 'PC-03 > SW1 Fa0/3 vlan 10')
    expect(withNotes(old, s)).toBe(L('# titre à moi', '', 'vlan 10 Compta', '', '# les postes', 'PC-01 > SW1 Fa0/1 vlan 10 # le lot du fond', 'COMPTA > SW1 Fa0/2 vlan 10', 'PC-03 > SW1 Fa0/3 vlan 10', '# fin'))
  })
})

describe('contrôles et simulation', () => {
  const two = L('vlan 10 Compta 192.168.10.0/24', 'vlan 20 Ventes 192.168.20.0/24', 'SW1 Gi0/1 > SW2 Gi0/1 trunk 10', 'R1 Gi0/0 192.168.10.254/24 > SW1 Gi0/2 vlan 10', 'R1 Gi0/1 192.168.20.254/24 > SW2 Gi0/2 vlan 20', 'PC-1 192.168.10.11/24 gw 192.168.10.254 > SW1 vlan 10', 'PC-3 192.168.20.13/24 gw 192.168.20.254 > SW1 vlan 20')
  it('trunk incomplet : la correction vise le trunk, jamais la prise d’un autre VLAN', () => {
    const { d } = make(two)
    expect(issuesOf(d, kind).map((i) => i.fix?.t)).toEqual(['Autoriser le VLAN 20 sur ce trunk'])
    expect(fixAll(d, kind)).toBe(1)
    expect(port(d, 'SW1', 'Gi0/2').vlan).toBe('10')
    for (const p of ['PC-1', 'PC-3']) expect(run(d, p, 'R1').ok).toBe(true)
    // le câble du second VLAN n'est pas posé : un conseil, pas une fausse correction
    const e = make(two.replace('trunk 10', 'trunk').replace(' > SW2 Gi0/2 vlan 20', '')).d
    expect(issuesOf(e, kind).map((i) => [i.tip, !!i.fix])).toEqual([[true, false]])
  })
  it('port dans le mauvais VLAN : ni la passerelle ni Internet', () => {
    const { d } = make(L('Internet > R1 Gi0/0', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.20 192.168.20.254/24', 'R1 Gi0/1 > SW1 trunk 10,20', 'PC-1 192.168.20.11/24 gw 192.168.20.254 > SW1 vlan 10', 'PC-2 192.168.20.12/24 gw 192.168.20.254 > SW1 vlan 20'))
    expect(run(d, 'PC-1', 'Internet').ok).toBe(false)
    expect(run(d, 'PC-2', 'Internet').ok).toBe(true)
  })
  it('postes en DHCP ou sans adresse : une coupure les compte', () => {
    for (const t of ['PC-1..4 dhcp > SW1', 'PC-1..4 > SW1']) {
      const { d } = make(L('Internet > BOX', 'BOX type box', 'BOX eth0 192.168.1.254/24 > SW1', t)), g = new Graph(d, kind)
      for (const x of ['SW1', 'BOX']) expect(Sim.impact(g, new Set([node(d, x).id!]))).toMatchObject({ total: 4, hit: [{}, {}, {}, {}] })
    }
  })
  it('passerelle de l’opérateur : pas d’alerte, jamais remplacée', () => {
    const { d } = make(L('zone Bureau 192.168.1.0/24', 'Internet > R1 Gi0/0', 'R1 Gi0/0 203.0.113.2/30', 'R1 Gi0/1 192.168.1.254/24 > SW1', 'R1 gw 203.0.113.1', 'PC-1..3 192.168.1.11..13/24 gw 192.168.1.254 > SW1 zone Bureau'))
    node(d, 'R1').zn = d.els.find((e) => e.t === 'rect')!.id
    expect(issuesOf(d, kind)).toEqual([])
    node(d, 'R1').p!.gw = '9.9.9.9'
    fixAll(d, kind)
    expect(node(d, 'R1').p!.gw).toBe('9.9.9.9')
  })
  it('borne avec une adresse sur un trunk : rien à signaler, clients dans un autre VLAN compris', () => {
    const { d } = make(L('vlan 10 A 192.168.10.0/24', 'vlan 99 Admin 192.168.99.0/24', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.99 192.168.99.254/24', 'R1 Gi0/1 > SW1 trunk 10,99', 'AP1 192.168.99.9/24 gw 192.168.99.254 > SW1 Gi0/3 trunk 10,99 natif 99', 'AP1 ssid Bureau vlan 10', 'Portable-1 192.168.10.20/24 gw 192.168.10.254 > AP1 wifi vlan 10'))
    expect(alerts(d)).toEqual([])
  })
  it('trunk incomplet sans routeur : signalé', () => {
    const { d } = make(L('vlan 20 B 192.168.20.0/24', 'SW1 > SW2 trunk 10', 'PC-1 192.168.20.1/24 > SW1 vlan 20', 'PC-2 192.168.20.2/24 > SW2 vlan 20'))
    expect(alerts(d)).toEqual(['Le VLAN 20 s\'arrête entre SW1 et SW2'])
    fixAll(d, kind)
    expect(run(d, 'PC-1', 'PC-2').ok).toBe(true)
  })
  it('VLAN natif différent aux deux bouts : ces VLAN ne passent pas', () => {
    const { d } = make(L('SW1 Gi0/1 trunk 10,20,30 natif 10 > SW2 Gi0/1 trunk 10,20,30 natif 20', 'PC-1 192.168.10.1/24 > SW1 vlan 10', 'PC-2 192.168.10.2/24 > SW2 vlan 10', 'PC-3 192.168.30.1/24 > SW1 vlan 30', 'PC-4 192.168.30.2/24 > SW2 vlan 30')), t = run(d, 'PC-1', 'PC-2')
    expect(t.ok).toBe(false)
    expect(t.why).toMatch(/natif/)
    expect(run(d, 'PC-3', 'PC-4').ok).toBe(true)
    t.fix!.run()
    expect(run(d, 'PC-1', 'PC-2').ok).toBe(true)
  })
  it('vers Internet, le retour est vérifié aussi', () => {
    const { d } = make(L('Internet > R1 Gi0/0', 'R1 Gi0/1 192.168.1.254/24 > SW1', 'R1 Gi0/2 10.0.0.1/30 > R2 Gi0/0 10.0.0.2/30', 'R2 gw 10.0.0.1', 'R2 Gi0/1 192.168.20.254/24 > SW2', 'PC-1 192.168.1.1/24 gw 192.168.1.254 > SW1', 'PC-11 192.168.20.1/24 gw 192.168.20.254 > SW2')), t = run(d, 'PC-11', 'Internet')
    expect(run(d, 'PC-1', 'Internet').ok).toBe(true)
    expect(t.ok).toBe(false)
    t.fix!.run()
    expect(run(d, 'PC-11', 'Internet').ok).toBe(true)
  })
  it('routes /24 et /25 vers le même réseau : la coupure voit la perte', () => {
    const { d } = make(L('PC-1 192.168.1.1/24 gw 192.168.1.254 > SW1', 'R1 Gi0/0 192.168.1.254/24 > SW1', 'R1 Gi0/1 10.0.0.1/29 > SW9', 'R2 Gi0/0 10.0.0.2/29 > SW9', 'R3 Gi0/0 10.0.0.3/29 > SW9', 'R2 Gi0/1 192.168.2.254/24 > SW2', 'R3 Gi0/1 192.168.2.253/24 > SW2', 'R1 route 192.168.2.0/24 via 10.0.0.2', 'R1 route 192.168.2.128/25 via 10.0.0.3', 'R2 gw 10.0.0.1', 'R3 gw 10.0.0.1', 'SRV-1 192.168.2.10/24 gw 192.168.2.254 > SW2', 'SRV-2 192.168.2.200/24 gw 192.168.2.254 > SW2'))
    expect(Sim.impact(new Graph(d, kind), new Set([node(d, 'R3').id!])).hit.map((h) => h.n.p!.name)).toEqual(['PC-1', 'SRV-2'])
  })
  it('« 10..20 » et « 10 à 20 » dans les VLAN autorisés ; adresse tapée dans le nom de la carte', () => {
    const { d } = make(L('SW1 Gi0/1 > SW2 Gi0/1 trunk', 'PC-1 192.168.10.1/24 > SW1 vlan 15', 'PC-2 192.168.10.2/24 > SW2 vlan 15'))
    for (const [t, c] of [['10..20', '10-20'], ['10 à 20', '10-20'], ['5, 10 - 20', '5,10-20']]) {
      for (const n of ['SW1', 'SW2']) port(d, n, 'Gi0/1').trunk = t
      expect(run(d, 'PC-1', 'PC-2').ok).toBe(true)
      expect(genConfig(d, node(d, 'SW1'))).toContain('allowed vlan ' + c)
      expect(alerts(d)).toEqual([])
    }
    port(d, 'SW1', 'Gi0/1').trunk = 'dix'
    expect(alerts(d).join()).toMatch(/liste de VLAN pas comprise/)
    const e = make('SRV-01 > SW1').d, f = node(e, 'SRV-01').ifs = [{ id: 'x', name: '192.168.1.10/24' }]
    expect(alerts(e).join()).toMatch(/à la place du nom/)
    fixAll(e, kind)
    expect(f[0]).toEqual({ id: 'x', ip: '192.168.1.10', mask: '/24' })
  })
})

/** cellule et ligne d'un tableau de note */
const cell = (t: string, more: object[] = []) => ({ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }, ...more] })
const table = (...R: (string | object)[][]) => ({ type: 'table', attrs: { cls: 'inkplan' }, content: R.map((r) => ({ type: 'tableRow', content: r.map((x) => (typeof x === 'string' ? cell(x) : x)) })) })

describe('ce qui sort de Trame', () => {
  const NONE = { ip: false, port: false, role: false, note: false }
  it('un équipement d’un calque masqué n’est ni dans le tableau d’adressage ni dans le dossier', () => {
    const { d } = make(L('SRV-CACHE 192.168.30.66/24 > SW1 Fa0/9 vlan 30', 'PC-1 192.168.10.1/24 > SW1 Fa0/1 vlan 10'))
    expect(JSON.stringify(planRows(d, kind))).toContain('CACHE')
    ;(node(d, 'SRV-CACHE') as { ly?: string }).ly = 'logique'; (d as { lh?: string[] }).lh = ['logique']
    expect(JSON.stringify(planRows(d, kind))).not.toContain('CACHE')
    const v = visible(d), g = new Graph(v.D, kind)
    expect(v.all).toBe(false)
    expect([g.nodes.length, g.links.length]).toEqual([2, 1])
    expect(genConfig(v.D, node(v.D, 'SW1'))).not.toContain('CACHE')
  })
  it('colonnes décochées : adresses de l’interface distante, réglages de port et Wi-Fi retirés aussi', () => {
    const t = table(['Équipement', 'VLAN', 'Interface distante', 'Wi-Fi'], ['SW1', 'trunk 10,30, natif 99', '192.168.10.11', 'Bureau (VLAN 10)'], ['SW1', '10, voix 20', 'Gi0/1', ''], ['SW1', 'éteint', '', ''])
    const s = JSON.stringify(reducePlan(t, { ...NONE, port: true }))
    expect(s).not.toContain('192.168'); expect(s).toContain('Gi0/1'); expect(s).toContain('Bureau')
    const p = JSON.stringify(reducePlan(t, { ...NONE, ip: true }))
    for (const x of ['trunk', 'natif', 'voix', 'éteint', 'Bureau', 'Gi0/1']) expect(p).not.toContain(x)
    expect(p).toContain('"10"')
  })
  it('tableau retouché : en-tête renommé, titre au-dessus ou en-tête supprimé, rien de décoché ne sort', () => {
    const { d } = make(L('SRV-1 192.168.30.66/24 role "AD" gw 192.168.30.254 dns 1.1.1.1 > SW1 Fa0/9 vlan 30'))
    node(d, 'SRV-1').p!.note = 'mot de passe au coffre'
    const secret = hiddenValues([d], NONE), row = ['SRV-1', '192.168.30.66', 'AD', 'Fa0/9', 'mot de passe au coffre']
    for (const t of [table(['Équipement', 'IP', 'Rôle', 'Port', 'Remarques'], row), table(['Mon réseau', '', '', '', ''], ['Équipement', 'Adresse IP', 'Rôle / services', 'Interface distante', 'Remarque'], row), table(row), table(['Machine', 'Où', 'Quoi', 'Prise', 'À savoir'], row)]) {
      const s = JSON.stringify(reducePlan(t, NONE, secret))
      expect(s).toContain('SRV-1')
      for (const x of row.slice(1)) expect(s).not.toContain(`"${x}"`)
    }
  })
  it('un schéma glissé dans une cellule du tableau reste, même dans une colonne décochée', () => {
    const t = table(['Équipement', 'Remarque'], ['PC-1', cell('secret', [{ type: 'drawing', attrs: { src: 'x' } }])]), s = JSON.stringify(reducePlan(t, NONE))
    expect(s).toContain('"drawing"'); expect(s).not.toContain('secret')
  })
  it('un équipement masqué ne quitte pas sa zone à la réouverture', () => {
    const { d } = make(L('vlan 30 Serveurs 192.168.30.0/24', 'SRV-FICHIERS-IMPRESSIONS 192.168.30.1/24 > SW1', 'SRV-02 192.168.30.2/24 > SW1')), n = node(d, 'SRV-02')
    const z = n.zn = d.els.find((e) => e.t === 'rect')!.id
    ;(n as { ly?: string }).ly = 'logique'; (d as { lh?: string[] }).lh = ['logique']
    n.x = 5000
    settleZones(d)
    expect(z).toBeTruthy(); expect(n.zn).toBe(z)
  })
  it('une zone vide est assez large pour son nom et son réseau', () => {
    const { d } = make('vlan 100 Administration-generale 192.168.100.0/24'), z = layout(d, kind).Z[0]
    expect(z.w).toBeGreaterThanOrEqual(zoneMinW(zoneText(z.z), roughMeasure))
  })
})

describe('configuration générée', () => {
  const conf = (t: string, n: string) => { const { d } = make(t); return genConfig(d, node(d, n)) }
  it('un switch de passage crée les VLAN du schéma', () => {
    const c = conf(L('vlan 10 Compta 192.168.10.0/24', 'PC-1 192.168.10.1/24 > SW1 Fa0/1 vlan 10', 'SW1 Gi0/1 > SW3 Gi0/1 trunk', 'SW3 Gi0/2 > SW2 Gi0/1 trunk', 'PC-2 192.168.10.2/24 > SW2 Fa0/1 vlan 10'), 'SW3')
    expect(c).toContain('vlan 10\n name Compta')
  })
  it('le VLAN natif est dans la liste du trunk, et la relecture n’y voit pas d’écart', () => {
    const { d } = make('SW1 Gi0/1 > SW2 Gi0/1 trunk 10,20 natif 99'), c = genConfig(d, node(d, 'SW1'))
    expect(c).toContain('allowed vlan 10,20,99\n switchport trunk native vlan 99')
    expect(diffConf(d, kind, readConf(c)!).lines).toEqual([])
  })
  it('agrégat de niveau 3 : aucun port en switchport ; routeur : sous-interfaces sur le Port-channel', () => {
    const a = conf(L('C1 type switch-l3', 'C2 type switch-l3', 'C1 Gi0/1 10.0.0.1/30 > C2 Gi0/1 10.0.0.2/30 lacp', 'C1 Gi0/2 > C2 Gi0/2 lacp'), 'C1')
    expect(a).not.toContain('switchport mode'); expect(a.match(/no switchport/g)!.length).toBe(3)
    const { d } = make(L('R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.20 192.168.20.254/24', 'R1 Gi0/1..2 > SW1 Gi0/1..2 lacp trunk 10,20')), r = genConfig(d, node(d, 'R1'))
    expect(r).toContain('interface Port-channel1.10'); expect(r).not.toContain('interface Gi0/1.10')
    expect(r.indexOf('interface Port-channel1\n')).toBeLessThan(r.indexOf('interface Port-channel1.10'))
    expect(diffConf(d, kind, readConf(r)!).lines).toEqual([])
  })
  it('borne : ses réseaux sont sur la radio ; adresse sur un port de switch de niveau 2 : c’est dit', () => {
    expect(conf(L('AP1 ssid Bureau vlan 10', 'AP1 > SW1 trunk 10'), 'AP1')).toMatch(/interface Dot11Radio0\n ssid Bureau[\s\S]*Dot11Radio0\.10\n encapsulation dot1Q 10/)
    expect(conf('SW1 Gi0/1 192.168.1.2/24 > R1 Gi0/0 192.168.1.1/24', 'SW1')).toMatch(/refusé par un switch de niveau 2/)
  })
})

describe('configuration collée', () => {
  const run = (...x: string[]) => L('version 15.2', ...x, 'end')
  it('la description remplacée est annoncée, même si elle seule diffère', () => {
    const { d } = make('PC-1 > SW1 Fa0/1 vlan 10'); port(d, 'SW1', 'Fa0/1').desc = 'Prise 12'
    const c = () => readConf(L('hostname SW1', 'interface Fa0/1', ' description Prise 40', ' switchport mode access', ' switchport access vlan 10'))!
    expect(diffConf(d, kind, c()).lines.join()).toMatch(/Prise 12.*Prise 40/)
    applyConf(d, kind, c())
    expect(port(d, 'SW1', 'Fa0/1').desc).toBe('Prise 40'); expect(diffConf(d, kind, c()).lines).toEqual([])
  })
  it('interface ou agrégat disparus d’une configuration entière : c’est dit, et retiré', () => {
    const { d } = make(L('SW1 vlan10 192.168.10.2/24', 'SW1 vlan30 192.168.30.2/24', 'SW1 Gi0/1..2 > SW2 Gi0/1..2 lacp trunk', 'PC-1 > SW1 Fa0/30 vlan 10'))
    const c = () => readConf(run('hostname SW1', 'interface Vlan10', ' ip address 192.168.10.2 255.255.255.0', 'interface Gi0/1', ' switchport mode trunk', 'interface Gi0/2', ' switchport mode trunk'))!
    const q = diffConf(d, kind, c()), s = q.lines.join('\n')
    expect(s).toMatch(/vlan30 : 192\.168\.30\.2\/24.* sur le schéma, absente/); expect(s).toMatch(/Gi0\/1 : .*LACP 1/); expect(q.kept.join()).toMatch(/Fa0\/30.*gardée/)
    applyConf(d, kind, c())
    expect(diffConf(d, kind, c()).lines).toEqual([])
    expect(node(d, 'SW1').ifs!.map((f) => f.name)).toEqual(expect.arrayContaining(['vlan10', 'Fa0/30'])); expect(node(d, 'SW1').ifs!.some((f) => f.name === 'vlan30')).toBe(false)
    expect(d.els.some((e) => e.cb === 'lacp')).toBe(false)
  })
  it('bannière, « --More-- », abréviations et deux configurations à la suite', () => {
    const c = readConf(L('banner motd ^C', 'Hostname : SW1', '^C', 'hostname SW1', 'interface Fa0/1', ' switchport access vlan 10', ' --More--         interface FastEthernet0/2', ' switchport access vlan 20', ' shutdown', 'int fa0/3', ' sw mode acc', ' sw acc vlan 30', ' shut'))!
    expect(c.name).toBe('SW1')
    expect(c.ifs.map((f) => [f.name!.replace('FastEthernet', 'Fa').toLowerCase(), f.vlan, !!f.off])).toEqual([['fa0/1', '10', false], ['fa0/2', '20', true], ['fa0/3', '30', true]])
    expect(readConf(L('hostname SW1', 'interface Fa0/1', ' shutdown', 'hostname SW2', 'interface Fa0/1', ' shutdown'))!.several).toEqual(['SW1', 'SW2'])
  })
  it('ce qui n’est pas repris est dit ; une route vers Dialer1 n’efface pas la passerelle', () => {
    const { d } = make('R9 Gi0/0 80.1.1.2/24 gw 80.1.1.1')
    const c = readConf(run('hostname R9', 'interface Gi0/0', ' ip address negotiated', ' ip access-group 10 in', 'ip route 0.0.0.0 0.0.0.0 Dialer1'))!
    expect(c.unread.join()).toMatch(/négociée.*ACL.*Dialer1/)
    expect(diffConf(d, kind, c).lines).toEqual([])
    applyConf(d, kind, c)
    expect(node(d, 'R9').p!.gw).toBe('80.1.1.1'); expect(node(d, 'R9').ifs![0].ip).toBe('80.1.1.2')
  })
  it('ipconfig : le VPN listé d’abord ne prend pas la carte câblée ; une VM Hyper-V sans passerelle est lue', () => {
    const card = (n: string, about: string, ip: string) => ['', n, '', '   Description. . . . . . . . . . . . . . : ' + about, '   Adresse IPv4. . . . . . . . . . . . . .: ' + ip, '   Masque de sous-réseau. . . . . . . . . : 255.255.255.0']
    const head = ['Configuration IP de Windows', '', '   Nom de l\'hôte . . . . . . . . . . : PC-01']
    const { d } = make('PC-01 192.168.10.20/24 > SW1'), id = node(d, 'PC-01').ifs![0].id
    applyConf(d, kind, readConf(L(...head, ...card('Carte inconnue OpenVPN Wintun :', 'Wintun Userspace Tunnel', '10.8.0.6'), ...card('Carte Ethernet Ethernet :', 'Intel(R) Ethernet', '192.168.10.20')))!)
    const F = node(d, 'PC-01').ifs!
    expect(F.find((f) => f.id === id)).toMatchObject({ ip: '192.168.10.20', name: 'Ethernet' }); expect(F.length).toBe(2)
    expect(readConf(L(...head, ...card('Carte Ethernet Ethernet :', 'Microsoft Hyper-V Network Adapter', '192.168.1.10')))!.ifs.map((f) => f.ip)).toEqual(['192.168.1.10'])
  })
})
