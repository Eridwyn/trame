/** Broderie : transforme un dessin en points cousus, puis les trace sur un canvas. */
import { drawing, type Drawing } from './drawings'

export type RGB = [number, number, number]
type XY = [number, number]
export interface Stitch { a: XY; b: XY; part: number; edge: string; mid: string; shine: string }
export interface Sewn { list: Stitch[]; w: number }
/** Couleurs prises au bouton : encre du texte, dernière couleur choisie (palettes). */
export interface Inks { ink: RGB; last: RGB }

const NIGHT: RGB = [16, 18, 34], WHITE: RGB = [255, 250, 240]
const LIGHT = (-62 * Math.PI) / 180 // d'où vient la lumière
export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
export const css = (c: RGB, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`
export const clamp = (t: number) => Math.max(0, Math.min(1, t))
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB
/** Couleur calculée par le navigateur (`rgb(…)`, `color(srgb …)`) ou écrite en #rrggbb. */
export function toRgb(s: string, or: RGB): RGB {
  const t = s.trim()
  if (/^#[0-9a-f]{6}$/i.test(t)) return hex(t)
  const n = t.match(/-?[\d.]+(?:e-?\d+)?/g)?.map(Number)
  if (!n || n.length < 3) return or
  return t.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255] : [n[0], n[1], n[2]]
}
export const mainColor = (name: string): RGB => hex(drawing(name)?.c ?? '#a3a3fa')

const isDark = (c: RGB) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11 < 128
function color(k: string | undefined, d: Drawing, inks: Inks): RGB {
  if (k === 'ink') return mix(inks.ink, isDark(inks.ink) ? [54, 59, 85] : [228, 230, 240], 0.5)
  if (k === 'gris') return isDark(inks.ink) ? [138, 146, 173] : [185, 192, 216]
  return k === 'last' ? inks.last : hex(k ?? d.c)
}

const seen = new Map<string, XY[]>()
/** Le chemin SVG, en points réguliers. */
function walk(path: string, step: number): XY[] {
  const key = path + '|' + step
  let pts = seen.get(key)
  if (!pts) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    p.setAttribute('d', path)
    const len = p.getTotalLength(), n = Math.max(3, Math.round(len / step))
    pts = Array.from({ length: n + 1 }, (_, i) => { const q = p.getPointAtLength((len * i) / n); return [q.x, q.y] })
    seen.set(key, pts)
  }
  return pts
}

/**
 * Les points d'une icône. `px` : pixels d'écran par unité de dessin. Sur un écran peu fin, les points s'élargissent
 * un peu et leur contraste baisse : jamais de rayures brouillées.
 */
export function sew(name: string, px: number, inks: Inks): Sewn {
  const d = drawing(name), list: Stitch[] = []
  const step = Math.min(2.7, Math.max(1.45, 1.9 / px)), sharp = clamp((step * px) / 2.1) ** 1.5
  let seed = 7
  const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.36 // toujours le même dessin
  d?.p.forEach((pc, part) => {
    const col = color(pc.k, d, inks), rows: [XY, XY][] = []
    if (pc.f) {
      const t = ((pc.a ?? 0) * Math.PI) / 180, C = Math.cos(t), S = Math.sin(t)
      const u = walk(pc.f, 1).map(([x, y]): XY => [x * C + y * S, -x * S + y * C])
      const lo = Math.min(...u.map((p) => p[1])), hi = Math.max(...u.map((p) => p[1])), n = Math.max(1, Math.round((hi - lo) / step))
      for (let i = 0; i < n; i++) {
        const v = lo + ((i + 0.5) * (hi - lo)) / n, cut: number[] = []
        u.forEach((p, j) => { const q = u[(j + 1) % u.length]; if (p[1] <= v !== q[1] <= v) cut.push(p[0] + ((q[0] - p[0]) * (v - p[1])) / (q[1] - p[1])) })
        cut.sort((a, b) => a - b)
        for (let k = 0; k + 1 < cut.length; k += 2) {
          const ends = [cut[k] + jitter() + step * 0.42, cut[k + 1] + jitter() - step * 0.42]
          if (ends[1] - ends[0] < 0.5) continue
          if (i & 1) ends.reverse()
          rows.push(ends.map((x): XY => [x * C - v * S, x * S + v * C]) as [XY, XY])
        }
      }
    } else if (pc.c) {
      const u = walk(pc.c, step * 0.96), half = (pc.w ?? 5) / 2
      u.forEach((p, i) => {
        const a = u[Math.max(0, i - 1)], b = u[Math.min(u.length - 1, i + 1)], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        const r = Math.max(0.3, half - step * 0.3 + jitter() * 0.5) * (i & 1 ? 1 : -1), nx = (-(b[1] - a[1]) / len) * r, ny = ((b[0] - a[0]) / len) * r
        rows.push([[p[0] - nx, p[1] - ny], [p[0] + nx, p[1] + ny]])
      })
    }
    for (const [a, b] of rows) {
      const q = Math.abs(Math.sin(Math.atan2(b[1] - a[1], b[0] - a[0]) - LIGHT)) ** 1.5
      const mid = q > 0.55 ? mix(col, WHITE, (q - 0.55) * 0.42) : mix(col, NIGHT, (0.55 - q) * 0.5)
      list.push({ a, b, part, mid: css(mid), edge: css(mix(mid, mix(col, NIGHT, 0.4), sharp)), shine: css(mix(col, WHITE, 0.45 + 0.3 * q), (0.3 + 0.6 * q) * (Math.max(...col) < 140 ? 0.4 : 1) * (0.35 + 0.65 * sharp)) })
    }
  })
  return { list, w: step * 1.1 }
}

/** Trace les `n` premiers points (le dernier peut être à moitié tiré). */
export function drawStitches(x: CanvasRenderingContext2D, { list, w }: Sewn, n: number, dark: boolean) {
  const line = (a: XY, b: XY, dx: number, dy: number, lw: number, s: string) => { x.lineWidth = lw; x.strokeStyle = s; x.beginPath(); x.moveTo(a[0] + dx, a[1] + dy); x.lineTo(b[0] + dx, b[1] + dy); x.stroke() }
  const between = (a: XY, b: XY, t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  x.lineCap = 'round'
  for (let i = 0; i < n && i < list.length;) {
    let e = i
    while (e < list.length && e < n && list[e].part === list[i].part) e++
    x.strokeStyle = `rgba(6,7,16,${dark ? 0.42 : 0.2})`; x.lineWidth = w + 0.7; x.beginPath()
    for (let k = i; k < Math.min(e, Math.floor(n)); k++) { x.moveTo(list[k].a[0], list[k].a[1] + 0.8); x.lineTo(list[k].b[0], list[k].b[1] + 0.8) }
    x.stroke()
    for (let k = i; k < e; k++) {
      const s = list[k], b = n - k >= 1 ? s.b : between(s.a, s.b, n - k)
      line(s.a, b, 0, 0, w, s.edge); line(s.a, b, 0.05 * w, -0.07 * w, w * 0.76, s.mid)
      line(between(s.a, b, 0.24), between(s.a, b, 0.76), 0.13 * w, -0.17 * w, w * 0.27, s.shine)
    }
    i = e
  }
}

/** Ce qui reste quand le fil est parti ailleurs : la forme teintée et un pointillé. */
export function drawTrace(x: CanvasRenderingContext2D, name: string, inks: Inks) {
  const d = drawing(name)
  x.lineCap = 'round'; x.lineJoin = 'round'
  for (const pc of d?.p ?? []) {
    const c = color(pc.k, d!, inks), p = new Path2D(pc.f ?? pc.c)
    if (pc.f) {
      x.fillStyle = css(c, 0.38); x.fill(p)
      x.setLineDash([2.3, 2.9]); x.lineWidth = 1.3; x.strokeStyle = css(c, 0.85); x.stroke(p); x.setLineDash([])
    } else { x.lineWidth = (pc.w ?? 5) * 0.85; x.strokeStyle = css(c, 0.55); x.stroke(p) }
  }
}

/** Place le dessin (grille de 64) au centre, à l'échelle `s`. */
export function aim(x: CanvasRenderingContext2D, name: string, s: number) {
  const r = drawing(name)?.r ?? 0
  if (r) s *= 0.95
  x.scale(s, s); x.rotate((r * Math.PI) / 180); x.translate(-32, -32)
}
/** Où est l'aiguille quand la part `q` de l'icône est cousue (repère du centre de l'icône, échelle 1). */
export function needle(name: string, { list }: Sewn, q: number): XY {
  if (!list.length) return [0, 0]
  const n = clamp(q) * (list.length - 0.001), s = list[Math.floor(n)], t = n % 1, r = ((drawing(name)?.r ?? 0) * Math.PI) / 180, k = r ? 0.95 : 1
  const X = (s.a[0] + (s.b[0] - s.a[0]) * t - 32) * k, Y = (s.a[1] + (s.b[1] - s.a[1]) * t - 32) * k
  return [X * Math.cos(r) - Y * Math.sin(r), X * Math.sin(r) + Y * Math.cos(r)]
}
