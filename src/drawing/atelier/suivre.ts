/** Ce qui est dessiné ou écrit près d'un équipement le suit quand il bouge. */
import { isStamp, type InkEl } from '../net/types'
import { follow, framesOf, reframe, union, type Area } from '../net/cadres'
import type { BBox, Engine } from './moteur'

const NEAR = 90
/** pour chaque trait, forme ou texte : l'équipement auquel il se rapporte */
export function riders(E: Engine): Map<InkEl, InkEl> {
  const out = new Map<InkEl, InkEl>(), u = E.U1(), N = E.doc.els.filter((e) => isStamp(e) && e.ns && E.vis(e))
  if (!N.length) return out
  const gap = (b: BBox, x: number, y: number) => Math.hypot(Math.max(b.x - x, 0, x - b.X), Math.max(b.y - y, 0, y - b.Y))
  const D = E.doc.els.filter((e) => !E.isNet(e) && !e.lk && !e.a1 && !e.a2 && e.t !== 'img')
  for (const text of [false, true]) for (const e of D) {
    if ((e.t === 'text') !== text) continue
    const b = E.bbox(e)
    if (b.X - b.x > 520 * u && b.Y - b.y > 320 * u) continue // un grand cadre ne tient à personne
    // une flèche tient à ce qu'elle montre
    const [cx, cy] = e.t === 'arrow' ? [e.x2!, e.y2!] : [(b.x + b.X) / 2, (b.y + b.Y) / 2]
    let best: { d: number; n: InkEl } | null = null
    for (const n of N) { const d = gap(E.bbox(n), cx, cy); if (d < NEAR * u && (!best || d < best.d)) best = { d, n } }
    // un texte posé au bout d'une flèche part avec elle
    if (text) for (const [r, n] of out) { const d = gap(E.bbox(r), cx, cy); if (d < 40 * u && (!best || d < best.d)) best = { d, n } }
    if (best) out.set(e, best.n)
  }
  return out
}

/** suit un déplacement progressif : ride() recale chaque trait sur l'équipement qu'il accompagne */
export class Ride {
  private L: { e: InkEl; n: InkEl; x: number; y: number; dx: number; dy: number }[]
  constructor(private E: Engine) { this.L = [...riders(E)].map(([e, n]) => ({ e, n, x: n.x!, y: n.y!, dx: 0, dy: 0 })) }
  ride() {
    for (const r of this.L) {
      const dx = r.n.x! - r.x, dy = r.n.y! - r.y
      if (dx === r.dx && dy === r.dy) continue
      this.E.moveEl(r.e, dx - r.dx, dy - r.dy)
      r.dx = dx; r.dy = dy
    }
  }
}

/**
 * Rangement : les machines vont de `from` à `to`, et tout ce qui est dessiné autour suit.
 * Un cadre fait à la main garde ses machines, son titre reste à son bord ; ce qui est près d'une machine part avec elle ;
 * un texte libre garde sa place autour du schéma. `at(k)` place le tout, de 0 (départ) à 1 (arrivée).
 */
export class Along {
  private L: { e: InkEl; dx: number; dy: number; k: number }[] = []
  private F: { z: InkEl; b: Area; to: Area }[] = []
  constructor(private E: Engine, N: InkEl[], from: number[][], to: number[][], fresh?: Set<string>) {
    const u = E.U1(), old = N.map((n, i) => ({ n, i })).filter(({ n }) => !fresh?.has(n.id!) && E.vis(n))
    if (!old.length) return
    const was = new Map(old.map(({ n }) => [n, E.bbox(n) as Area])), move = (b: Area, dx: number, dy: number): Area => ({ x: b.x + dx, y: b.y + dy, X: b.X + dx, Y: b.Y + dy })
    const is = new Map(old.map(({ n, i }) => [n, move(was.get(n)!, to[i][0] - from[i][0], to[i][1] - from[i][1])])), seen = new Set<InkEl>()
    const go = (e: InkEl, dx: number, dy: number) => { seen.add(e); if (dx || dy) this.L.push({ e, dx, dy, k: 0 }) }
    const free = E.doc.els.filter((e) => !E.isNet(e) && !e.lk && !e.a1 && !e.a2 && e.t !== 'img' && E.vis(e))
    const all = union([...was.values()]), now = union([...is.values()])
    for (const f of framesOf(E.doc, [...was])) {
      if (!free.includes(f.z)) continue
      const box = reframe(f, union(f.N.map((n) => was.get(n)!)), union(f.N.map((n) => is.get(n)!)), 14 * u)
      seen.add(f.z)
      // rien n'a bougé dedans : le cadre reste tel qu'il a été dessiné
      const still = f.N.every((n) => was.get(n)!.x === is.get(n)!.x && was.get(n)!.y === is.get(n)!.y), end = still ? f.b : box
      if (!still) this.F.push({ z: f.z, b: f.b, to: box })
      for (const e of free) {
        if (e.t !== 'text' || seen.has(e)) continue
        const b = E.bbox(e), x = (b.x + b.X) / 2, y = (b.y + b.Y) / 2, edge = Math.max(f.b.x - x, x - f.b.X, f.b.y - y, y - f.b.Y)
        if (Math.abs(edge) > 40 * u || [...was.values()].some((q) => Math.hypot(Math.max(q.x - x, 0, x - q.X), Math.max(q.y - y, 0, y - q.Y)) < Math.abs(edge))) continue
        const [X, Y] = follow([x, y], f.b, end)
        go(e, X - x, Y - y)
      }
    }
    for (const [e, n] of riders(E)) { const p = was.get(n), q = is.get(n); if (p && q && !seen.has(e)) go(e, q.x - p.x, q.y - p.y) }
    // le reste : à la même place autour du schéma, sans se poser sur une carte
    const packs = new Map<unknown, InkEl[]>(), cards = [...is.values(), ...this.F.map((f) => f.to)]
    for (const e of free) if (!seen.has(e)) packs.set(e.g || e, [...(packs.get(e.g || e) || []), e])
    for (const P of packs.values()) {
      const b = union(P.map((e) => E.bbox(e))), c: [number, number] = [(b.x + b.X) / 2, (b.y + b.Y) / 2]
      if (b.X - b.x > 520 * u && b.Y - b.y > 320 * u) continue
      const [x, y] = follow(c, all, now), hit = (dx: number, dy: number) => { const q = move(b, dx, dy); return cards.some((m) => q.x < m.X + 8 * u && m.x < q.X + 8 * u && q.y < m.Y + 8 * u && m.y < q.Y + 8 * u) }
      let dx = x - c[0], dy = y - c[1]
      if ((dx || dy) && hit(dx, dy)) {
        let best = Infinity
        const [x0, y0] = [dx, dy]
        for (let i = -30; i <= 30; i++) for (let j = -30; j <= 30; j++) { const d = Math.hypot(i, j); if (d < best && !hit(x0 + i * 20 * u, y0 + j * 20 * u)) { best = d; dx = x0 + i * 20 * u; dy = y0 + j * 20 * u } }
      }
      for (const e of P) go(e, dx, dy)
      if (dx || dy) cards.push(move(b, dx, dy))
    }
  }
  at(k: number) {
    for (const r of this.L) { this.E.moveEl(r.e, r.dx * (k - r.k), r.dy * (k - r.k)); r.k = k }
    for (const { z, b, to } of this.F) {
      const m = (p: keyof Area) => b[p] + (to[p] - b[p]) * k
      z.x1 = m('x'); z.y1 = m('y'); z.x2 = m('X'); z.y2 = m('Y')
      this.E.inval(z)
    }
  }
}
