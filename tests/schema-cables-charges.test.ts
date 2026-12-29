/** Près d'un switch chargé, deux câbles ne se recouvrent plus. */
import { expect, it } from 'vitest'
import { layout, type Measure } from '../src/drawing/net/look'
import { applyPlaces, tidy } from '../src/drawing/net/tidy'
import type { InkDoc, InkEl } from '../src/drawing/net/types'
const me: Measure = (s, f) => s.length * f * 0.55; const kind = (k?: string) => k ?? ''
const node = (id: string, k: string): InkEl => ({ t: 'stamp', id, k, c: '#000', s: 48, x: 0, y: 0, ns: 1, p: { name: id }, pv: ['name', 'ip'], ifs: [{ id: 'i' + id, ip: '10.0.0.1', mask: '/24' }] })
const link = (id: string, a: string, b: string, l1 = ''): InkEl => ({ t: 'line', id, ns: 1, c: '#475069', w: 2, a1: a, a2: b, x1: 0, y1: 0, x2: 0, y2: 0, cb: 'eth', l1 })
const zone = (id: string): InkEl => ({ t: 'rect', id, c: '#00f', w: 1.5, f: 1, ns: 1, x1: 0, y1: 0, x2: 200, y2: 140, lb: id })
let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
function make(sw: number, per: number, zones: number, extra: number): InkDoc {
  const N: InkEl[] = [node('R1', 'router')], L: InkEl[] = [], Z = Array.from({ length: zones }, (_, i) => zone('z' + i)); let n = 0
  for (let s = 0; s < sw; s++) {
    N.push(node('SW' + s, 'switch')); L.push(link('l' + ++n, 'R1', 'SW' + s, 'Gi0/' + s)); if (s) L.push(link('l' + ++n, 'SW' + (s - 1), 'SW' + s, 'Gi0/24'))
    for (let i = 0; i < per; i++) { const m = node(`PC${s}-${i}`, 'pc'); if (zones) m.zn = 'z' + Math.floor(rnd() * zones); N.push(m); L.push(link('l' + ++n, 'SW' + s, m.id!, 'Fa0/' + i)) }
  }
  for (let i = 0; i < extra; i++) L.push(link('l' + ++n, 'SW' + Math.floor(rnd() * sw), `PC${Math.floor(rnd() * sw)}-${Math.floor(rnd() * per)}`, 'Gi1/' + i))
  return { els: [...Z, ...L, ...N], nv: 1, lk2: { leg: false } } as InkDoc
}
function overlaps(d: InkDoc) {
  const E = layout(d, kind, 'all', me).E, S = E.flatMap((e) => e.P.slice(1).map((q, i) => ({ e, i, n: e.P.length - 2, p: e.P[i], q }))), out: string[] = []; let len = 0
  for (let a = 0; a < S.length; a++) for (let b = 0; b < a; b++) {
    const x = S[a], y = S[b]; if (x.e === y.e || (x.e.side && y.e.side)) continue
    for (const w of [0, 1]) { const o = 1 - w
      if (Math.abs(x.p[w] - x.q[w]) > 0.5 || Math.abs(y.p[w] - y.q[w]) > 0.5 || Math.abs(x.p[w] - y.p[w]) > 4) continue
      const l = Math.min(Math.max(x.p[o], x.q[o]), Math.max(y.p[o], y.q[o])) - Math.max(Math.min(x.p[o], x.q[o]), Math.min(y.p[o], y.q[o]))
      if (l > 2) { len += l; out.push([x, y].map((s) => (s.e.side ? 'col' : s.n === 0 ? 'droit' : s.i === 0 || s.i === s.n ? 'bout' : 'milieu')).sort().join('+')) }
    }
  }
  return { len: Math.round(len), out, edges: E.length }
}
it.each([[1, 12, 0, 0], [1, 24, 3, 0], [1, 24, 4, 6], [2, 12, 4, 0], [1, 40, 5, 0]])('%i switch(s), %i machines chacun, %i zones, %i câbles en plus : aucun câble sous un autre', (sw, per, zones, extra) => {
  for (let k = 0; k < 3; k++) {
    seed = 7 + k * 31 + sw * 1000 + per
    const d = make(sw, per, zones, extra)
    applyPlaces(d, kind, tidy(d, kind, me), me)
    expect(overlaps(d).out).toEqual([])
  }
})
