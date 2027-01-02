/**
 * L'aspect d'une donnée floutée dans un dessin : du verre dépoli, comme dans le texte de la note. Rien n'y vient de ce qui
 * est caché : les taches se calculent avec la taille de la zone, les couleurs tout autour, et les traits qui y entrent,
 * tels qu'on les voit dehors. On ne peut donc rien en retrouver, même en l'agrandissant.
 */
import { BAR } from '../../secret/words'

/** un trait visible qui entre dans la zone : où, vers où, sa couleur, son épaisseur */
export type Stub = [x: number, y: number, dx: number, dy: number, c: string, w: number]
export interface Frost { /** traits qui entrent */ s: Stub[]; /** couleurs autour, aux quatre coins (zone posée sur une photo) */ q?: string[] }
type Spot = { x: number; y: number; rx: number; ry: number; c: string; a: number }
export interface Glass { x: number; y: number; w: number; h: number; r: number; fill: string; fo?: number; spots: Spot[] }

const INK = '#3c4066', PAPER = '#e6e7f6'
const f = (v: number) => String(Math.round(v * 10) / 10)
/** toujours le même dessin pour la même zone : une note rouverte ne change pas */
function dice(seed: number) { let s = (Math.round(seed) >>> 0) || 7; return () => { s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296 } }
const hex = (c: string) => { const m = /^#([\da-f]{6})$/i.exec(c); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [60, 64, 102] }
const light = (c: string) => { const [r, g, b] = hex(c); return (r * 3 + g * 6 + b) / 10 }
const mix = (L: string[]) => '#' + [0, 1, 2].map((i) => Math.round(L.reduce((s, c) => s + hex(c)[i], 0) / L.length).toString(16).padStart(2, '0')).join('')

/** une zone entière */
export function glass(b: { x: number; y: number; X: number; Y: number }, fz: Frost, u = 1): Glass {
  const w = b.X - b.x, h = b.Y - b.y, m = Math.min(w, h), rnd = dice(w * 31 + h * 17), spots: Spot[] = [], q = fz.q?.length === 4 ? fz.q : null, fill = q ? mix(q) : PAPER
  const ink = light(fill) < 110 ? '#d3d6ea' : INK
  if (q) q.forEach((c, i) => spots.push({ x: i === 1 || i === 2 ? b.X : b.x, y: i > 1 ? b.Y : b.y, rx: w * 0.8, ry: h * 0.8, c, a: 1 }))
  const across = fz.s.slice(0, 40)
  for (const [x, y, dx, dy, c, sw] of across) {
    // le trait se dissout en s'enfonçant
    const len = Math.min(Math.max(w, h) * 0.55, m * 0.95), r0 = Math.max(sw * 1.9, 4.5 * u)
    // des taches serrées, sinon le trait se lit comme un chapelet
    for (let t = 0; t < len;) { const k = t / len, r = r0 + k * Math.max(r0 * 1.6, m * 0.09); spots.push({ x: x + dx * t, y: y + dy * t, rx: r, ry: r, c, a: 0.4 * (1 - k) ** 1.3 + 0.02 }); t += r * 0.5 }
  }
  if (across.length) for (let i = 0; i < 5; i++) spots.push({ x: b.x + w * (0.15 + 0.7 * rnd()), y: b.y + h * (0.2 + 0.6 * rnd()), rx: w * (0.12 + 0.14 * rnd()), ry: h * (0.1 + 0.14 * rnd()), c: across[i % across.length][4], a: 0.16 })
  else {
    // rien n'entre dans la zone : des lignes d'écriture qu'on ne lit pas
    const rows = Math.max(1, Math.min(9, Math.round(h / (32 * u)))), step = h / rows, t = Math.min(step * 0.44, 15 * u), pad = Math.min(w * 0.08, 14 * u)
    for (let i = 0; i < rows; i++) {
      const y = b.y + step * (i + 0.5), end = b.X - pad - (rows > 1 ? rnd() * w * 0.3 : 0)
      for (let x = b.x + pad, n = 0; x < end && n < 24; n++) { const l = Math.min(t * (1.6 + rnd() * 2.6), end - x); if (l < t * 0.7) break; for (const k of [0.3, 0.52, 0.74]) spots.push({ x: x + l * k, y: y + (rnd() - 0.5) * t * 0.35, rx: l * 0.46, ry: t * (0.8 + rnd() * 0.3), c: ink, a: 0.3 }); x += l + t * 0.3 }
    }
  }
  return { x: b.x, y: b.y, w, h, r: q ? 0 : Math.min(10 * u, m * 0.18), fill, spots }
}

let pen: CanvasRenderingContext2D | null | undefined
function wide(s: string, fs: number, fw: number): number {
  if (!s) return 0
  if (pen === undefined) try { pen = typeof document === 'undefined' ? null : document.createElement('canvas').getContext?.('2d') ?? null } catch { pen = null }
  if (!pen) return s.length * fs * (fw >= 600 ? 0.58 : 0.53)
  pen.font = `${fw} ${fs}px "Segoe UI",system-ui,-apple-system,Roboto,sans-serif`
  return pen.measureText(s).width
}
export interface Line { /** ce qui se lit, chaque morceau depuis sa gauche */ words: { s: string; x: number }[]; pills: Glass[] }
/** une ligne où une donnée est floutée ; null : rien de flouté, elle s'écrit comme d'habitude */
export function barLine(s: string, x: number, y: number, fs: number, fw = 400, a?: string, c = INK): Line | null {
  if (!s.includes(BAR)) return null
  const T = s.split(BAR), bw = fs * 3.6, W = T.map((t) => wide(t, fs, fw)), all = W.reduce((p, v) => p + v, 0) + bw * (T.length - 1)
  let at = a === 'middle' ? x - all / 2 : a === 'end' ? x - all : x
  const out: Line = { words: [], pills: [] }
  T.forEach((t, i) => {
    if (t.trim()) out.words.push({ s: t, x: at })
    at += W[i]
    if (i === T.length - 1) return
    const h = fs * 1.36, my = y - fs * 0.35, spots = [[0.2, 0.17, 0.04, 0.5], [0.33, 0.16, -0.06, 0.42], [0.47, 0.17, 0.05, 0.5], [0.64, 0.15, -0.03, 0.34], [0.8, 0.17, 0.03, 0.5]].map(([k, l, d, o]): Spot => ({ x: at + bw * k, y: my + d * fs, rx: bw * l, ry: fs * 0.5, c, a: o }))
    out.pills.push({ x: at, y: my - h / 2, w: bw, h, r: fs * 0.38, fill: PAPER, spots })
    at += bw
  })
  return out
}

const gid = (c: string) => 'fz' + c.replace(/\W/g, '')
/** le même en SVG */
export function glassSVG(L: Glass[]): string {
  if (!L.length) return ''
  const C = [...new Set(L.flatMap((g) => g.spots.map((s) => s.c)))]
  const defs = C.map((c) => `<radialGradient id='${gid(c)}'><stop offset='0' stop-color='${c}'/><stop offset='.45' stop-color='${c}' stop-opacity='.6'/><stop offset='.75' stop-color='${c}' stop-opacity='.18'/><stop offset='1' stop-color='${c}' stop-opacity='0'/></radialGradient>`).join('')
  return `<defs>${defs}</defs>` + L.map((g) => {
    const id = 'fc' + [g.x, g.y, g.w, g.h].map((v) => Math.round(v * 10)).join('_').replace(/-/g, 'm'), R = `<rect x='${f(g.x)}' y='${f(g.y)}' width='${f(g.w)}' height='${f(g.h)}' rx='${f(g.r)}'`
    return `<clipPath id='${id}'>${R}/></clipPath><g clip-path='url(#${id})'>${R} fill='${g.fill}'/>${g.spots.map((s) => `<ellipse cx='${f(s.x)}' cy='${f(s.y)}' rx='${f(s.rx)}' ry='${f(s.ry)}' fill='url(#${gid(s.c)})' opacity='${Math.round(s.a * 100) / 100}'/>`).join('')}</g>`
  }).join('')
}
/** le même à l'écran, dans l'outil */
export function glassDraw(c: CanvasRenderingContext2D, L: Glass[]) {
  for (const g of L) {
    c.save()
    c.setLineDash([]); c.beginPath(); c.roundRect(g.x, g.y, g.w, g.h, g.r); c.clip()
    const o = c.globalAlpha
    c.fillStyle = g.fill; c.fillRect(g.x, g.y, g.w, g.h)
    for (const s of g.spots) {
      const G = c.createRadialGradient(0, 0, 0, 0, 0, 1), k = hex(s.c).join(',')
      for (const [at, a] of [[0, 1], [0.45, 0.6], [0.75, 0.18], [1, 0]]) G.addColorStop(at, `rgba(${k},${a})`)
      c.save(); c.globalAlpha = o * s.a; c.translate(s.x, s.y); c.scale(s.rx, s.ry); c.fillStyle = G; c.beginPath(); c.arc(0, 0, 1, 0, 7); c.fill(); c.restore()
    }
    c.restore()
  }
}
