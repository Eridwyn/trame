// Défauts reproduits sur la 0.3.16 : chacun a son essai, pour ne pas revenir.
import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { migrateDoc, lossCheck } from '../src/drawing/net/migrate'
import { adopt } from '../src/drawing/net/style'
import { fixAll, issuesOf } from '../src/drawing/net/issues'
import { layout, pieces, settleZones, svgOf } from '../src/drawing/net/look'
import { fichesOf } from '../src/drawing/net/fiche'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { reducePlan } from '../src/share/net'
import { restore, type Objs } from '../src/ai/markers'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const make = (t: string) => { const d: InkDoc = { els: [], u: 1 }, r = fromText(d, kind, t); applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh)); return { d, errors: r.errors } }
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
const stamp = (id: string, k: string, x: number, y: number, more: object = {}) => ({ t: 'stamp', id, k, x, y, s: 60, c: '#1d2033', ...more }) as unknown as InkEl
const zone = (lb: string, x1: number, y1: number, x2: number, y2: number, more: object = {}) => ({ t: 'rect', lb, x1, y1, x2, y2, w: 2, c: '#2563eb', ...more }) as unknown as InkEl

describe('anciens schémas', () => {
  const old = (): InkDoc => ({ u: 1, els: [
    zone('VLAN 10 Compta 192.168.10.0/24', 0, 0, 400, 300),
    stamp('p', 'pc', 50, 50, { p: { name: 'PC1', ip: '192.168.10.50/24' } }), stamp('q', 'pc', 200, 50, { p: { name: 'PC2', ip: 'DHCP' } }), stamp('s', 'switch', 600, 50, { p: { name: 'SW1' } }), stamp('t', 'switch', 900, 50, { p: { name: 'SW2' } }),
    { t: 'line', a1: 'p', a2: 's', x1: 0, y1: 0, x2: 0, y2: 0, l2: 'Fa0/1', cb: 'eth' } as InkEl, { t: 'line', a1: 's', a2: 't', x1: 0, y1: 0, x2: 0, y2: 0, l1: 'Gi0/1', l2: 'Gi0/1', cb: 'eth' } as InkEl,
  ] })
  it('câbles et zones ont un identifiant : les erreurs se voient, la coupure marche', () => {
    const d = old(), b = structuredClone(d)
    migrateDoc(d)
    expect(lossCheck(b, d)).toEqual([])
    const g = new Graph(d, kind)
    expect(g.zones).toHaveLength(1)
    expect(g.links.every((l) => l.c.id)).toBe(true)
    expect(new Set(d.els.map((e) => e.id)).size).toBe(d.els.length)
    g.links[1].fa!.trunk = 'tous'; g.links[1].fb!.vlan = '20'; g.links[0].fb!.vlan = '20'
    expect(issuesOf(d, kind).filter((i) => g.links.some((l) => l.c.id === i.at)).length).toBeGreaterThan(0)
  })
  it('adresse écrite avec son masque, ou « DHCP » : comprise, jamais remplacée', () => {
    const d = old()
    migrateDoc(d)
    fixAll(d, kind)
    expect(node(d, 'PC1').ifs![0]).toMatchObject({ ip: '192.168.10.50', mask: '/24' })
    expect(node(d, 'PC2').ifs![0].dhcp).toBe('1')
    expect(node(d, 'PC2').ifs![0].ip).toBeUndefined()
    const e: InkDoc = { nv: 1, els: [zone('Bureau 192.168.10.0/24', 0, 0, 400, 300), stamp('p', 'pc', 50, 50, { p: { name: 'PC1' }, ifs: [{ id: 'a', ip: '192.168.10.60 / 61' }] })] }
    migrateDoc(e); fixAll(e, kind)
    expect(node(e, 'PC1').ifs![0].ip).toBe('192.168.10.60 / 61')
  })
  it('deux adresses sur un bout de câble : aucune ne devient un nom de port', () => {
    const d: InkDoc = { els: [stamp('a', 'router', 0, 0, { p: { name: 'R1' } }), stamp('b', 'router', 300, 0, { p: { name: 'R2' } }), { t: 'line', a1: 'a', a2: 'b', x1: 0, y1: 0, x2: 0, y2: 0, l1: '10.0.0.1/24 192.168.1.1/24' } as InkEl] }
    migrateDoc(d)
    expect(node(d, 'R1').ifs!.map((f) => [f.name, f.ip])).toEqual([[undefined, '10.0.0.1'], [undefined, '192.168.1.1']])
  })
  it('zone ajoutée par un ancien Trame : adoptée avec ses machines', () => {
    const { d } = make('PC-1 > SW1'), n = node(d, 'PC-1')
    delete n.zn
    d.els.push(zone('VLAN 40 Atelier', n.x! - 60, n.y! - 60, n.x! + 160, n.y! + 160))
    adopt(d); settleZones(d)
    const z = d.els.find((e) => e.lb === 'VLAN 40 Atelier')!
    expect([z.ns, n.zn]).toEqual([1, z.id])
  })
})

describe('écrit au clavier', () => {
  const again = (d: InkDoc) => { const b = JSON.stringify(d.els), t = toText(d, kind), r = fromText(d, kind, t + '\nPC9 > SW1', t); expect(r.errors).toEqual([]); return { b, t } }
  it('zone nommée par son réseau, noms avec « # » ou entre parenthèses', () => {
    const d: InkDoc = { u: 1, els: [
      zone('192.168.10.0/24', 0, 0, 400, 300, { id: 'z1', ns: 1 }), zone('Salle #2', 500, 0, 900, 300, { id: 'z2', ns: 1 }), zone('DMZ — 10.0.0.0/24 (VLAN 30)', 1000, 0, 1400, 300, { id: 'z3', ns: 1 }),
      stamp('a', 'pc', 50, 50, { ns: 1, zn: 'z1', p: { name: 'PC #3' }, ifs: [] }), stamp('b', 'pc', 200, 50, { ns: 1, zn: 'z1', p: { name: 'PC #4' }, ifs: [] }), stamp('c', 'pc', 600, 50, { ns: 1, zn: 'z2', p: { name: 'PC5' }, ifs: [] }), stamp('e', 'server', 1100, 50, { ns: 1, zn: 'z3', p: { name: 'WEB' }, ifs: [] }), stamp('s', 'switch', 600, 600, { ns: 1, p: { name: 'SW1' }, ifs: [] }),
    ] }
    again(d)
    expect(d.els.filter((e) => e.t === 'stamp').map((e) => e.p!.name).sort()).toEqual(['PC #3', 'PC #4', 'PC5', 'PC9', 'SW1', 'WEB'])
    expect(d.els.filter((e) => e.t === 'rect').map((e) => e.lb).sort()).toEqual(['192.168.10.0/24', 'DMZ — 10.0.0.0/24 (VLAN 30)', 'Salle #2'])
  })
  it('PC à deux câbles, adresse sur la carte sans nom : pas recopiée', () => {
    const d: InkDoc = { u: 1, els: [
      stamp('a', 'pc', 50, 50, { ns: 1, p: { name: 'PC1' }, ifs: [{ id: 'i0', ip: '192.168.10.11', mask: '/24' }, { id: 'i1', name: 'eth0' }, { id: 'i2', name: 'eth1' }] }), stamp('s', 'switch', 600, 600, { ns: 1, p: { name: 'SW1' }, ifs: [] }), stamp('t', 'switch', 900, 600, { ns: 1, p: { name: 'SW2' }, ifs: [] }),
      { t: 'line', id: 'l1', ns: 1, a1: 'a', a2: 's', i1: 'i1', l1: 'eth0', cb: 'eth' } as InkEl, { t: 'line', id: 'l2', ns: 1, a1: 'a', a2: 't', i1: 'i2', l1: 'eth1', cb: 'eth' } as InkEl,
    ] }
    again(d)
    expect(node(d, 'PC1').ifs!.map((f) => f.ip)).toEqual(['192.168.10.11', undefined, undefined])
  })
  it('VLAN sans machine : zones à l’écart, jamais prises pour celle du switch', () => {
    const { d } = make('vlan 10 Compta 192.168.10.0/24\nvlan 20 Invites 192.168.20.0/24\nvlan 30 Voix 192.168.30.0/24\nSW1 192.168.10.2/24\nPC-01..04 > SW1 vlan 10\nSW1 > R1\nR1 192.168.10.254/24')
    expect(issuesOf(d, kind).filter((i) => !i.tip).map((i) => i.msg)).toEqual([])
    for (const q of layout(d, kind).Z) Object.assign(q.z, { x1: q.x, y1: q.y, x2: q.x + q.w, y2: q.y + q.h }) // ce que le dessin enregistre
    const b = JSON.stringify(d.els)
    settleZones(d)
    expect(JSON.stringify(d.els)).toBe(b)
    const Z = d.els.filter((e) => e.t === 'rect'), g = new Graph(d, kind)
    expect(g.zone(node(d, 'SW1'))).toBeUndefined()
    for (const p of Z.slice(1)) for (const q of Z.slice(1)) if (p !== q) expect(p.x1! < q.x2! && q.x1! < p.x2! && p.y1! < q.y2! && q.y1! < p.y2!).toBe(false)
  })
})

describe('grands réseaux', () => {
  const big = (n: number) => ['vlan 10 A 192.168.10.0/24', 'vlan 20 B 192.168.20.0/24', 'Internet > R1 Gi0/0', 'R1 Gi0/1.10 192.168.10.254/24', 'R1 Gi0/1.20 192.168.20.254/24', 'R1 Gi0/1 > SW0 trunk 10,20',
    ...Array.from({ length: Math.ceil(n / 20) }, (_, i) => [`SW0 > SW${i + 1} trunk 10,20`, `PC-${100 * (i + 1)}..${100 * (i + 1) + 9} 192.168.10.${10 * i + 1}..${10 * i + 10}/24 gw 192.168.10.254 > SW${i + 1} vlan 10`, `PC-${100 * (i + 1) + 10}..${100 * (i + 1) + 19} 192.168.20.${10 * i + 1}..${10 * i + 10}/24 gw 192.168.20.254 > SW${i + 1} vlan 20`]).flat()].join('\n')
  // référence : chaque paire essayée une à une (le réseau intact n'est calculé qu'une fois)
  const pairs = (g: Graph) => {
    const T = Sim.targets(g).filter((n) => !['router', 'switch'].includes(n.k!)), on = new Sim(g)
    const reach = T.filter((a) => a.k !== 'globe').map((a) => [a, T.filter((b) => b !== a && on.run(a.id!, b.id!)?.ok)] as const)
    return (off: Set<string>) => {
      const cut = new Sim(g, off)
      return reach.filter(([a]) => !off.has(a.id!)).map(([a, to]) => [a.id, to.filter((b) => !cut.run(a.id!, b.id!)?.ok).map((b) => b.id)] as const).filter((x) => x[1].length)
    }
  }
  it('la coupure par familles donne le même résultat que paire par paire', () => {
    const { d } = make(big(40).replace('gw 192.168.20.254 > SW2', 'gw 192.168.20.253 > SW2') + '\nPC-X 192.168.10.200/24 > SW1 vlan 10\nPC-Y 192.168.10.1/24 gw 192.168.10.254 > SW2 vlan 10'), g = new Graph(d, kind)
    const pick = [...g.links.filter((_l, i) => i % 7 === 0).map((l) => l.c.id!), ...['SW1', 'SW0', 'R1', 'PC-100', 'PC-X'].map((n) => node(d, n).id!)], slow = pairs(g)
    for (const id of pick) expect(Sim.impact(g, new Set([id])).hit.map((h) => [h.n.id, h.lost.map((b) => b.id)])).toEqual(slow(new Set([id])))
  }, 20000)
  it('200 postes : une coupure sous la seconde, et tout se corrige', () => {
    const { d } = make(big(200)), g = new Graph(d, kind)
    let t = performance.now()
    expect(Sim.impact(g, new Set([node(d, 'SW1').id!])).hit.length).toBeGreaterThan(190)
    expect(performance.now() - t).toBeLessThan(1500)
    for (const n of g.nodes) if (n.k === 'pc') delete n.p!.gw
    const before = issuesOf(d, kind).filter((i) => i.fix && !i.tip).length
    expect(before).toBeGreaterThan(100)
    t = performance.now()
    expect(fixAll(d, kind)).toBeGreaterThanOrEqual(before)
    expect(issuesOf(d, kind).filter((i) => i.fix && !i.tip)).toEqual([])
    expect(performance.now() - t).toBeLessThan(3000)
  })
  it('les câbles de deux switchs ne se posent pas sur la même ligne', () => {
    for (const n of [120, 200]) {
      const { d } = make(big(n)), L = layout(d, kind), H = new Map<string, [number, number, number][]>()
      for (const e of L.E) { const s = [e.l.a, e.l.b].find((x) => x.k === 'switch' && x.p!.name !== 'SW0')!; if (!s || [e.l.a, e.l.b].some((x) => x.p!.name === 'SW0')) continue; for (let i = 1; i < e.P.length; i++) if (Math.abs(e.P[i][1] - e.P[i - 1][1]) < 1) H.set(s.id!, [...(H.get(s.id!) || []), [e.P[i][1], Math.min(e.P[i][0], e.P[i - 1][0]), Math.max(e.P[i][0], e.P[i - 1][0])]]) }
      let k = 0
      const S = [...H.values()]
      S.forEach((A, i) => S.slice(i + 1).forEach((B) => { if (A.some((a) => B.some((b) => Math.abs(a[0] - b[0]) < 3 && Math.min(a[2], b[2]) - Math.max(a[1], b[1]) > 8))) k++ }))
      expect(k).toBe(0)
    }
  })
})

describe('image, partage, IA', () => {
  it('émoji coupé et caractère invisible : l’image reste lisible', () => {
    const { d } = make('SRV-1 > SW1'), n = node(d, 'SRV-1')
    n.p = { name: 'SRV\u000b1', role: 'Serveur de fichiers du service a🖨 et suite' }; n.pv = ['name', 'role']
    const s = svgOf(pieces(layout(d, kind)), () => '')
    expect(() => encodeURIComponent(s)).not.toThrow()
    expect([...s].some((c) => c < ' ' && !'\t\n\r'.includes(c))).toBe(false)
  })
  it('un équipement masqué n’est cité nulle part', () => {
    const { d } = make('SRV-SECRET > SW1\nPC-1 > SW1')
    expect(JSON.stringify(fichesOf(d, kind, undefined, (e) => e !== node(d, 'SRV-SECRET')))).not.toContain('SECRET')
  })
  it('le tableau d’adressage partagé perd les colonnes décochées, cellules fusionnées comprises', () => {
    const c = (t: string, rowspan = 1) => ({ type: 'tableCell', attrs: { colspan: 1, rowspan }, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] }), row = (...L: object[]) => ({ type: 'tableRow', content: L })
    const t = { type: 'table', attrs: { cls: 'inkplan' }, content: [row(...['Équipement', 'Interface', 'Adresse IP', 'Rôle / services', 'Remarque', 'Zone'].map((x) => c(x))), row(c('SRV', 2), c('eth0'), c('192.168.30.11'), c('AD', 2), c('PRIVE', 2), c('VLAN 30 Serveurs 192.168.30.0/24', 2)), row(c('eth1'), c('10.0.0.1')), row(c('PC'), c('eth0'), c('192.168.10.1'), c('Poste'), c('SECRET'), c('Bureau'))] }
    const read = (x: ReturnType<typeof reducePlan>) => x.content!.map((r) => r.content!.map((q) => q.content![0].content![0].text!.trim()))
    expect(read(reducePlan(t, { ip: false, port: true, role: false, note: false }))).toEqual([['Équipement', 'Interface', 'Zone'], ['SRV', 'eth0', 'VLAN 30 Serveurs'], ['eth1'], ['PC', 'eth0', 'Bureau']])
    expect(read(reducePlan(t, { ip: true, port: true, role: true, note: false }))[2]).toEqual(['eth1', '10.0.0.1'])
    expect(reducePlan(t, { ip: true, port: true, role: true, note: true })).toBe(t)
  })
  it('l’IA rend un schéma rangé dans un bloc dépliant', () => {
    const o = { list: [{ type: 'drawing', attrs: { src: 'x' } }] } as unknown as Objs
    expect(JSON.stringify(restore([{ type: 'foldBlock', content: [{ type: 'paragraph', content: [{ type: 'text', text: '[obj:1]' }] }] }], o, new Set()))).toContain('"drawing"')
  })
})
