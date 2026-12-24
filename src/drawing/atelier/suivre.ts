/** Ce qui est dessiné ou écrit près d'un équipement le suit quand il bouge. */
import { isStamp, type InkEl } from '../net/types'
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
