// Passerelle de secours : le lien vers Internet d'un routeur est coupé, l'autre prend-il le relais ?
import { describe, it, expect } from 'vitest'
import { fromText, toText } from '../src/drawing/net/saisie'
import { Graph } from '../src/drawing/net/graph'
import { Sim } from '../src/drawing/net/sim'
import { genConfig } from '../src/drawing/net/config'
import { readConf, diffConf } from '../src/drawing/net/conf'
import { issuesOf } from '../src/drawing/net/issues'
import { linkDown, setTrack, trackable, unwatched } from '../src/drawing/net/relais'
import { NETS } from '../src/drawing/net/exemples'
import type { InkDoc, InkEl } from '../src/drawing/net/types'

const kind = (k?: string) => k || '?'
const EX = NETS.find((q) => q.id === 'secours')!.t
const PLAIN = EX.replaceAll(' suivi Gi0/0', '')
const read = (t: string) => { const d: InkDoc = { els: [], u: 1 }; expect(fromText(d, kind, t, '').errors).toEqual([]); return d }
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.p?.name === n)!
const vip = (d: InkDoc, r: string) => node(d, r).ifs!.filter((f) => f.vip)
/** coupe des câbles (« R1 Internet ») et des équipements (« R1 ») */
const cut = (d: InkDoc, ...W: string[]) => { const g = new Graph(d, kind); return new Set(W.map((w) => { const [a, b] = w.split(' '); return b ? g.links.find((l) => [g.name(l.a), g.name(l.b)].sort().join() === [a, b].sort().join())!.c.id! : node(d, a).id! })) }
const hit = (d: InkDoc, ...W: string[]) => Sim.impact(new Graph(d, kind), cut(d, ...W)).hit.length

describe('le lien suivi tombe', () => {
  it('exemple « Deux routeurs en secours » : le câble Internet de R1 coupé, personne n’est touché', () => {
    const d = read(EX)
    expect(hit(d, 'R1 Internet')).toBe(0)
    const g = new Graph(d, kind), t = new Sim(g, cut(d, 'R1 Internet')).run(node(d, 'PC-01').id!, node(d, 'Internet').id!)!
    expect(t.ok).toBe(true)
    expect(t.via!.map((n) => g.name(n))).toContain('R2')
    expect(t.steps.map((s) => s.t).join('\n')).toContain('R1 a perdu son lien Gi0/0 : sa priorité est tombée à 90')
  })
  it('sans rien de coupé, c’est R1 qui répond ; R1 éteint, R2', () => {
    const d = read(EX), g = new Graph(d, kind), via = (off: Set<string>) => new Sim(g, off).run(node(d, 'PC-01').id!, node(d, 'Internet').id!)!.via!.map((n) => g.name(n))
    expect(via(new Set())).toContain('R1')
    expect(via(cut(d, 'R1'))).toContain('R2')
  })
  it('les deux liens coupés : plus d’Internet', () => { expect(hit(read(EX), 'R1 Internet', 'R2 Internet')).toBe(4) })
  it('sans suivi, le résultat reste vrai : R1 garde la passerelle ; la cause est dite et corrigée d’un clic', () => {
    const d = read(PLAIN), g = new Graph(d, kind), off = cut(d, 'R1 Internet')
    expect(hit(d, 'R1 Internet')).toBe(4)
    const [x, ...no] = unwatched(g, off)
    expect(no).toEqual([])
    expect(x.why).toBe('R1 reste la passerelle : son lien Gi0/0 n\'est pas suivi, alors R2 ne prend pas le relais.')
    x.fix!.run()
    expect(vip(d, 'R1').map((f) => f.vtrk)).toEqual(['Gi0/0', 'Gi0/0'])
    expect(hit(d, 'R1 Internet')).toBe(0)
  })
  it('voisin : le lien de R2, qui ne répond pas, ne demande rien', () => {
    const d = read(PLAIN)
    expect(hit(d, 'R2 Internet')).toBe(0)
    expect(unwatched(new Graph(d, kind), cut(d, 'R2 Internet'))).toEqual([])
  })
  it('baisse trop petite : 110 − 10 = 100, à égalité R1 garde la main ; Trame le signale et corrige', () => {
    const d = read(EX.replaceAll('suivi Gi0/0', 'suivi Gi0/0 baisse 10'))
    expect(hit(d, 'R1 Internet')).toBe(4)
    expect(unwatched(new Graph(d, kind), cut(d, 'R1 Internet'))[0].why).toContain('ne baisse pas assez')
    const L = issuesOf(d, kind).filter((i) => /pas assez pour passer la main/.test(i.msg + i.why))
    expect(L.length).toBe(2)
    for (const i of L) i.fix!.run()
    expect(hit(d, 'R1 Internet')).toBe(0)
  })
  it('un grand écart de priorité prend une baisse à sa mesure', () => {
    const d = read(PLAIN.replaceAll('prio 110', 'prio 200')), g = new Graph(d, kind), f = vip(d, 'R1')[0]
    setTrack(g, node(d, 'R1'), f, 'Gi0/0')
    expect(f.vdec).toBe('110')
  })
  it('l’exemple n’a rien à vérifier, et un port suivi qui n’existe pas est signalé', () => {
    expect(issuesOf(read(EX), kind).filter((i) => !i.tip)).toEqual([])
    const d = read(EX.replaceAll('suivi Gi0/0', 'suivi Gi0/9')), L = issuesOf(d, kind).filter((i) => /Gi0\/9/.test(i.msg + i.why))
    expect(L.length).toBe(2)
    L[0].fix!.run()
    expect(vip(d, 'R1')[0].vtrk).toBe('Gi0/0')
  })
  it('ports à suivre : la sortie, pas le port de l’adresse partagée', () => {
    const d = read(EX), g = new Graph(d, kind)
    expect(trackable(g, node(d, 'R1'))).toEqual(['Gi0/0'])
    expect(linkDown(g, node(d, 'R1'), 'Gi0/0', new Set())).toBe(false)
    node(d, 'R1').ifs!.find((f) => f.name === 'Gi0/0')!.off = '1'
    expect(linkDown(new Graph(d, kind), node(d, 'R1'), 'Gi0/0', new Set())).toBe(true)
  })
})

describe('le suivi s’écrit et se relit', () => {
  it('au clavier, aller et retour', () => {
    const d = read(EX.replace('suivi Gi0/0', 'suivi GigabitEthernet0/0 baisse 30')), t = toText(d, kind)
    expect(t).toContain('prio 110 suivi Gi0/0 baisse 30')
    expect(vip(read(t), 'R1').map((f) => [f.vtrk, f.vdec])).toEqual([['Gi0/0', '30'], ['Gi0/0', undefined]])
  })
  it('les fautes ont leur explication', () => {
    const bad = (t: string) => fromText({ els: [], u: 1 }, kind, t, '').errors[0]
    expect(JSON.stringify(bad('R1 Gi0/1 10.0.0.1/24 suivi Gi0/0'))).toContain('passerelle de secours')
    expect(JSON.stringify(bad('R1 Gi0/1 10.0.0.1/24 hsrp 10.0.0.254 baisse 30'))).toContain('suivi')
  })
  for (const vr of ['hsrp', 'vrrp']) it(`configuration Cisco en ${vr} : un objet pour les deux réseaux, et rien ne change une fois recollée`, () => {
    const d = read(EX.replaceAll('hsrp', vr)), t = genConfig(d, node(d, 'R1'), 'cisco'), w = vr === 'hsrp' ? 'standby' : 'vrrp'
    expect(t.match(/^track /gm)).toHaveLength(1)
    expect(t).toMatch(/^track 1 interface Gi0\/0 line-protocol$/m)
    expect(t).toContain(` ${w} 10 track 1 decrement 20`)
    expect(t).toContain(` ${w} 30 track 1 decrement 20`)
    const c = readConf(t)!
    expect(c.ifs.filter((f) => f.vip).map((f) => [f.vtrk, f.vdec])).toEqual([['Gi0/0', undefined], ['Gi0/0', undefined]])
    expect(diffConf(d, kind, c).lines).toEqual([])
    expect(genConfig(d, node(d, 'R2'), 'cisco')).not.toContain('track')
  })
  it('anciennes écritures : port direct, baisse par défaut de 10, « shutdown » ; une adresse suivie n’est pas reprise', () => {
    const f = (x: string, top = '') => readConf(`hostname R1\n${top}interface Gi0/1\n ip address 10.0.0.1 255.255.255.0\n standby 1 ip 10.0.0.254\n${x}\ninterface Gi0/0\n ip address 10.9.0.1 255.255.255.0\n`)!.ifs.find((q) => q.vip)!
    expect(f(' standby 1 track GigabitEthernet0/0 30')).toMatchObject({ vtrk: 'Gi0/0', vdec: '30' })
    expect(f(' standby 1 track Gi0/0')).toMatchObject({ vtrk: 'Gi0/0', vdec: '10' })
    expect(f(' standby 1 track 5 shutdown', 'track 5 interface Gi0/0 line-protocol\n')).toMatchObject({ vtrk: 'Gi0/0', vdec: '255' })
    expect(f(' standby 1 track 7 decrement 20', 'track 7 ip sla 1 reachability\n').vtrk).toBeUndefined()
  })
})
