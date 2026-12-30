import { describe, expect, it } from 'vitest'
import { fromText } from '../src/drawing/net/saisie'
import { tidy, applyPlaces } from '../src/drawing/net/tidy'
import { blurEl, canBlur, coverer, hasBlur, isMask, masked, soak } from '../src/drawing/net/blur'
import { planRows, planSecrets } from '../src/drawing/net/plan'
import type { InkDoc, InkEl } from '../src/drawing/net/types'
import { barLine, glass, glassSVG, type Frost } from '../src/drawing/net/frost'
import { inkBlurred } from '../src/secret/ink'
import { equipmentOfSvg } from '../src/graph/data'
import { BAR } from '../src/secret/words'

const kind = (k?: string) => k || '?'
const make = () => {
  const d: InkDoc = { els: [], u: 1 }
  const r = fromText(d, kind, 'vlan 10 Compta 192.168.10.0/24\nR1 Gi0/1 192.168.10.254/24 > SW1 Gi0/1\nPC-01 192.168.10.11/24 > SW1 Fa0/1 vlan 10\nPC-02 192.168.10.112/24 > SW1 Fa0/2 vlan 10')
  applyPlaces(d, kind, tidy(d, kind, undefined, r.fresh))
  return d
}
const node = (d: InkDoc, n: string): InkEl => d.els.find((e) => e.t === 'stamp' && e.p?.name === n)!
const json = (d: unknown) => JSON.stringify(d, (k, v) => (k[0] === '_' ? undefined : v))

describe('flou des schémas', () => {
  it('rien de flouté : le dessin lui-même, sans copie', () => { const d = make(); expect(hasBlur(d)).toBe(false); expect(masked(d)).toBe(d) })
  it('cache les adresses et la remarque partout, garde le nom, ne touche pas l’original', () => {
    const d = make(), n = node(d, 'PC-01'), gw = node(d, 'PC-02')
    n.p!.note = 'privée'; gw.p!.note = 'voir 192.168.10.11 et 192.168.10.112'
    blurEl(n)
    const before = json(d), out = json(masked(d))
    expect(out).not.toMatch(/192\.168\.10\.11(?!\d)|privée/)
    expect(out).toContain('PC-01'); expect(out).toContain('192.168.10.112'); expect(out).not.toContain('"fl"')
    expect(json(d)).toBe(before)
  })
  it('le nom caché l’est aussi dans les textes qui le citent', () => {
    const d = make(); blurEl(node(d, 'PC-01'), ['name'])
    d.els.push({ t: 'text', id: 't', x: 0, y: -900, s: 'PC-01 à changer, pas PC-012', fs: 14, c: '#000' } as unknown as InkEl)
    const s = masked(d).els.find((e) => e.id === 't')!.s
    expect(s).toBe(`${BAR} à changer, pas PC-012`)
  })
  it('une zone emporte ce qu’elle couvre, même quand l’équipement bouge ensuite', () => {
    const d = make(), n = node(d, 'PC-02'), x = Number(n.x), y = Number(n.y)
    const m = { t: 'rect', id: 'm', fl: 2, f: 1, x1: x - 5, y1: y - 5, x2: x + 200, y2: y + 200, c: '#000', w: 1 } as InkEl
    d.els.push(m); expect(isMask(m)).toBe(true)
    soak(d, m); n.x = x + 5000
    expect(json(masked(d))).not.toMatch(/PC-02|10\.112/)
  })
  it('une image qu’on ne sait pas nettoyer devient un aplat', () => {
    const d: InkDoc = { els: [{ t: 'img', id: 'i', x: 0, y: 0, iw: 100, ih: 100, ai: 'a' } as InkEl, { t: 'rect', id: 'm', fl: 2, x1: 10, y1: 10, x2: 50, y2: 50, c: '#000', w: 1 } as InkEl], u: 1, as: { a: 'data:image/png;base64,AAAA' } }
    expect(masked(d, [], { image: () => null }).els[0].t).toBe('rect')
    expect(masked(d, []).els.some((e) => e.t === 'img' && e.ai === 'a' && !e._r)).toBe(false)
  })
  it('aucun point caché ne ressort, même quand le trait commence ou finit dans la zone', () => {
    let seed = 5
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const run = (pts: number[], M: number[][]) => masked({ els: [{ t: 'ink', id: 'i', w: 3, c: '#ff0000', pts }, ...M.map((m, i) => ({ t: 'rect', id: 'm' + i, fl: 2, x1: m[0], y1: m[1], x2: m[2], y2: m[3], c: '#000', w: 1 }))], u: 1 } as unknown as InkDoc).els.filter((e) => e.t === 'ink').map((e) => e.pts as number[])
    expect(run([60, 50, 1, 180, 50, 1, 200, 50, 1], [[50, 0, 150, 100]]).flat()).not.toContain(60)
    expect(run([0, 50, 1, 20, 50, 1, 140, 50, 1], [[50, 0, 150, 100]]).flat()).not.toContain(140)
    for (let k = 0; k < 2000; k++) {
      const pts = Array.from({ length: 2 + Math.floor(rnd() * 9) }, () => [rnd() * 300, rnd() * 300, rnd()]).flat()
      const M = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => { const x = rnd() * 220, y = rnd() * 220; return [x, y, x + 10 + rnd() * 120, y + 10 + rnd() * 120] })
      for (const r of run(pts, M)) for (let i = 0; i < r.length; i += 3) {
        expect(Number.isFinite(r[i] + r[i + 1] + r[i + 2])).toBe(true)
        // ni un point caché, ni un segment qui traverse la zone
        const next = i + 3 < r.length ? [(r[i] + r[i + 3]) / 2, (r[i + 1] + r[i + 4]) / 2] : [r[i], r[i + 1]]
        for (const [x, y] of [[r[i], r[i + 1]], next]) expect(M.some((m) => x > m[0] + 0.01 && x < m[2] - 0.01 && y > m[1] + 0.01 && y < m[3] - 0.01)).toBe(false)
      }
    }
  })
  it('le flou se dessine sans rien savoir de ce qu’il cache', () => {
    const at = (inside: number[]) => { const d = { els: [{ t: 'ink', id: 'i', w: 3, c: '#ff0000', pts: [0, 50, 1, 20, 50, 1, ...inside, 180, 50, 1, 200, 50, 1] }, { t: 'rect', id: 'm', fl: 2, x1: 50, y1: 0, x2: 150, y2: 100, c: '#000', w: 1 }], u: 1 } as unknown as InkDoc; return masked(d) }
    const out = at([60, 50, 1, 100, 20, 1, 140, 50, 1]), other = at([60, 50, 1, 80, 90, 1, 120, 10, 1, 140, 50, 1])
    expect(json(out)).toBe(json(other))
    const runs = out.els.filter((e) => e.t === 'ink').map((e) => e.pts as number[]), fz = out.els.at(-1)!.fz as Frost
    expect(runs.map((r) => [r[0], r.at(-3)])).toEqual([[0, 50], [150, 200]]) // les traits touchent le bord
    expect(fz.s.map((q) => q.slice(0, 5))).toEqual([[50, 50, 1, 0, '#ff0000'], [150, 50, -1, 0, '#ff0000']])
    const svg = glassSVG([glass({ x: 50, y: 0, X: 150, Y: 100 }, fz)])
    expect(svg).toContain('radialGradient'); expect(svg).not.toMatch(/NaN|undefined/)
  })
  it('une ligne en partie floutée garde ses mots', () => {
    expect(barLine('Gi0/1', 0, 0, 12)).toBeNull()
    const L = barLine(`VLAN 20 ${BAR} fin`, 0, 0, 12)!
    expect([L.words.map((w) => w.s), L.pills.length]).toEqual([['VLAN 20 ', ' fin'], 1])
  })
  it('un câble sans texte n’a rien à flouter', () => {
    expect(canBlur({ t: 'line', ns: 1, a1: 'x', a2: 'y' } as InkEl)).toBe(false)
    expect(coverer([])('a')).toBe('a')
  })
  it('le tableau d’adressage est flouté aux mêmes endroits', () => {
    const d = make(); blurEl(node(d, 'PC-01'))
    const real = planRows(d, kind), hid = planSecrets(real, planRows(masked(d), kind)), of = (n: string) => real.flatMap((r, i) => (r.eq === n ? [...hid[i]] : []))
    expect(of('PC-01')).toContain('ip'); expect(of('PC-01')).not.toContain('eq'); expect(of('PC-02')).toEqual([]); expect(of('SW1')).toEqual([])
  })
  it('un nom flouté n’est pas dans le graphe', () => {
    const svg = (fl?: unknown) => `<svg><metadata id="inkdata">${JSON.stringify({ els: [{ t: 'stamp', p: { name: 'PC-01' }, fl }] })}</metadata></svg>`
    expect([equipmentOfSvg(svg()), equipmentOfSvg(svg(['data'])), equipmentOfSvg(svg(['name']))]).toEqual([['PC-01'], ['PC-01'], []])
  })
  it('reconnaît un dessin flouté, pas un texte qui en parle', () => {
    const url = (s: string) => 'data:image/svg+xml,' + encodeURIComponent(s), raw = (j: unknown) => url(`<svg><metadata>${JSON.stringify(j)}</metadata></svg>`)
    expect(inkBlurred(raw({ els: [{ fl: 1 }] }))).toBe(true)
    expect(inkBlurred('data:image/svg+xml;base64,' + btoa(JSON.stringify({ els: [{ fl: 1 }] })))).toBe(true)
    expect(inkBlurred(raw({ els: [{ s: '"fl": 1' }] }))).toBe(false)
    expect(inkBlurred(raw({ els: [{ s: 'x' }] }))).toBe(false)
    expect(inkBlurred('asset:abc')).toBe(false)
  })
})

describe('un équipement sous une zone floutée', () => {
  it('son adresse n’est plus écrite ailleurs non plus', () => {
    const doc = { els: [
      { t: 'stamp', id: 'a', k: 'pc', x: 0, y: 0, s: 72, p: { name: 'PC-CACHE' }, ifs: [{ id: 'f1', ip: '10.0.0.7', mask: '/24' }] },
      { t: 'stamp', id: 'b', k: 'switch', x: 500, y: 0, s: 72, p: { name: 'SW1' }, ifs: [{ id: 'f2', name: 'Gi0/1' }] },
      { t: 'line', id: 'c', a1: 'a', a2: 'b', i1: 'f1', i2: 'f2', l1: '10.0.0.7', l2: 'Gi0/1', x1: 400, y1: 300, x2: 500, y2: 300 },
      { t: 'text', id: 't', x: 500, y: 400, fs: 16, s: 'Appelle PC-CACHE' },
      { t: 'rect', id: 'm', fl: 2, f: 1, x1: -10, y1: -10, x2: 120, y2: 120 },
    ] } as unknown as InkDoc
    const out = JSON.stringify(masked(doc).els, (k, v) => (k[0] === '_' ? undefined : v))
    expect(out).not.toMatch(/10\.0\.0\.7|PC-CACHE/)
    expect(out).toContain('SW1')
  })
})
