/** Ce qui est dessiné ou écrit autour du réseau : cadres faits à la main, titres et textes libres. Ils suivent les machines quand elles changent de place. */
import type { InkDoc, InkEl } from './types'

export interface Area { x: number; y: number; X: number; Y: number }
export interface Frame { z: InkEl; b: Area; N: InkEl[] }
const inside = (b: Area, x: number, y: number) => x > b.x && x < b.X && y > b.y && y < b.Y
export const union = (B: Area[]): Area => ({ x: Math.min(...B.map((b) => b.x)), y: Math.min(...B.map((b) => b.y)), X: Math.max(...B.map((b) => b.X)), Y: Math.max(...B.map((b) => b.Y)) })

/** cadres dessinés à la main (pas les zones du schéma) qui entourent au moins deux équipements */
export function framesOf(doc: InkDoc, nodes: readonly (readonly [InkEl, Area])[]): Frame[] {
  const out: Frame[] = []
  for (const z of doc.els) {
    if (z.t !== 'rect' || z.ns || z.lk || z.a1 || z.a2 || z.sh === 'dia') continue
    const b = { x: Math.min(z.x1!, z.x2!), y: Math.min(z.y1!, z.y2!), X: Math.max(z.x1!, z.x2!), Y: Math.max(z.y1!, z.y2!) }
    const N = nodes.filter(([, q]) => inside(b, (q.x + q.X) / 2, (q.y + q.Y) / 2)).map(([n]) => n)
    if (N.length > 1) out.push({ z, b, N })
  }
  return out
}

/** un point près d'un bord garde sa distance à ce bord ; au milieu, il garde sa place en proportion */
function carry(v: number, a: number, A: number, b: number, B: number) {
  const k = (v - a) / (A - a || 1)
  return k < 1 / 3 ? b + v - a : k > 2 / 3 ? B + v - A : b + k * (B - b)
}
/** nouvelle place du centre d'un élément attaché à une surface qui a changé */
export const follow = (c: [number, number], was: Area, is: Area): [number, number] => [carry(c[0], was.x, was.X, is.x, is.X), carry(c[1], was.y, was.Y, is.y, is.Y)]

/** le cadre entoure toujours ses machines, avec les marges qu'il avait */
export function reframe(f: Frame, was: Area, is: Area, least: number): Area {
  const m = (v: number) => Math.max(least, v)
  return { x: is.x - m(was.x - f.b.x), y: is.y - m(was.y - f.b.y), X: is.X + m(f.b.X - was.X), Y: is.Y + m(f.b.Y - was.Y) }
}
