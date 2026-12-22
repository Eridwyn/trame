/**
 * Textures de fond : toutes dessinées par le code (CSS, SVG ou petit canevas), donc rien à télécharger,
 * elles marchent hors ligne. Chaque texture reçoit :
 * - dark : fond sombre dessous (les textures en SVG ne peuvent pas lire la couleur du texte du thème) ;
 * - k : intensité (1 = normale) ; s : taille du motif (1 = normale).
 */
export interface TexOpts { dark: boolean; k: number; s: number }
type Tex = [id: string, label: string, css: (o?: Partial<TexOpts>) => string]

const isDark = () => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark'
const opts = (o: Partial<TexOpts> = {}): TexOpts => ({ dark: o.dark ?? isDark(), k: o.k ?? 1, s: o.s ?? 1 })
const r1 = (n: number) => Math.round(n * 1000) / 1000
const px = (n: number) => Math.max(2, Math.round(n)) + 'px'
/** Couleur du texte du thème, plus ou moins transparente (textures « au trait » d'avant 0.3.10). */
const ink = (a: number) => `color-mix(in srgb, var(--text) ${Math.min(100, r1(a))}%, transparent)`
const url = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`
/** Bruit de fond : une couleur unie dont l'opacité suit le bruit (fréquence fx fy, nb d'octaves). */
const noise = (w: number, h: number, f: string, oct: number, a: number, rgb: number[], seed = 3) => svg(w, h,
  `<filter id="f" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${f}" numOctaves="${oct}" seed="${seed}" stitchTiles="stitch"/>` +
  `<feColorMatrix values="0 0 0 0 ${rgb[0]} 0 0 0 0 ${rgb[1]} 0 0 0 0 ${rgb[2]} 0 0 0 ${r1(a)} 0"/></filter><rect width="100%" height="100%" filter="url(#f)"/>`)
/** Calque en tuile, à la taille voulue. */
const tile = (s: string, w: number, h: number, k: number) => `${url(s)} 0 0/${px(w * k)} ${px(h * k)}`
const inkRgb = (dark: boolean) => dark ? [1, 1, 1] : [0, 0, 0]
const line = (dark: boolean, light: string) => dark ? '#ffffff' : light

/** Petit générateur pseudo-aléatoire, toujours le même dessin. */
function rand(seed: number) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647 }

/** Topologie réseau : nœuds semés sur une grande tuile, reliés à leurs voisins, qui se raccorde sur les bords. */
const TOPO = (() => {
  const W = 480, rnd = rand(42), P: [number, number][] = []
  // une grille 4 × 4 un peu secouée : nœuds bien répartis, mais sans motif régulier visible
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) P.push([(i + 0.2 + rnd() * 0.6) * W / 4, (j + 0.2 + rnd() * 0.6) * W / 4])
  const L: [number, number, number, number][] = [], seen = new Set<string>()
  P.forEach(([x, y], a) => {
    const near = P.map(([u, v], b) => {
      let dx = u - x, dy = v - y
      if (dx > W / 2) dx -= W; if (dx < -W / 2) dx += W
      if (dy > W / 2) dy -= W; if (dy < -W / 2) dy += W
      return { b, dx, dy, d: Math.hypot(dx, dy) }
    }).filter((n) => n.b !== a).sort((m, n) => m.d - n.d)
    for (const n of near.slice(0, a % 3 === 0 ? 3 : 2)) {
      const key = Math.min(a, n.b) + '-' + Math.max(a, n.b)
      if (!seen.has(key)) { seen.add(key); L.push([x, y, x + n.dx, y + n.dy]) }
    }
  })
  return { W, P, L }
})()
function topology(o: TexOpts) {
  const s = line(o.dark, '#2b3a67'), a = (o.dark ? 0.08 : 0.1) * o.k
  const { W, P, L } = TOPO
  const shifts = [-W, 0, W].flatMap((dx) => [-W, 0, W].map((dy) => [dx, dy]))
  const lines = L.flatMap(([x1, y1, x2, y2]) => shifts.map(([dx, dy]) => `<line x1="${r1(x1 + dx)}" y1="${r1(y1 + dy)}" x2="${r1(x2 + dx)}" y2="${r1(y2 + dy)}"/>`)).join('')
  const nodes = P.map(([x, y], i) => i % 4 === 0 ? `<rect x="${r1(x - 6)}" y="${r1(y - 4)}" width="12" height="8" rx="1.5"/>` : `<circle cx="${r1(x)}" cy="${r1(y)}" r="3"/>`).join('')
  return tile(svg(W, W, `<g stroke="${s}" stroke-opacity="${r1(a)}" stroke-width="1">${lines}</g><g fill="${s}" fill-opacity="${r1(Math.min(1, a * 1.6))}">${nodes}</g>`), W, W, o.s)
}

/** Courbes de niveau : un relief calculé une fois, dessiné en lignes fines (tuile qui se raccorde). */
let relief: Float32Array | null = null
const RW = 512
function reliefLines(): Float32Array {
  if (relief) return relief
  const G = 8, rnd = rand(7), g = Array.from({ length: G * G }, rnd)
  const at = (i: number, j: number) => g[(((j % G) + G) % G) * G + (((i % G) + G) % G)]
  const sm = (t: number) => t * t * (3 - 2 * t)
  const vn = (u: number, v: number, n: number) => { // bruit de valeur périodique (période n cases)
    const i = Math.floor(u), j = Math.floor(v), fu = sm(u - i), fv = sm(v - j), w = (x: number) => ((x % n) + n) % n
    const q = (a: number, b: number) => at(w(a), w(b))
    return (q(i, j) * (1 - fu) + q(i + 1, j) * fu) * (1 - fv) + (q(i, j + 1) * (1 - fu) + q(i + 1, j + 1) * fu) * fv
  }
  const f = (x: number, y: number) => { const u = x / RW * 4, v = y / RW * 4; return vn(u, v, 4) * 0.7 + vn(u * 2 + 3, v * 2 + 1, 8) * 0.3 }
  const N = 12, out = new Float32Array(RW * RW)
  for (let y = 0; y < RW; y++) for (let x = 0; x < RW; x++) {
    const v = f(x, y) * N, gx = (f(x + 1, y) - f(x - 1, y)) * N / 2, gy = (f(x, y + 1) - f(x, y - 1)) * N / 2
    const d = Math.abs(v - Math.round(v)) / (Math.hypot(gx, gy) + 1e-6)
    out[y * RW + x] = Math.max(0, 1 - d / 0.75) * (Math.round(v) % 5 === 0 ? 1.5 : 1)
  }
  return (relief = out)
}
const contourCache = new Map<string, string>()
function contours(o: TexOpts) {
  const key = `${o.dark}:${r1(o.k)}`
  let data = contourCache.get(key)
  if (!data) {
    if (typeof document === 'undefined') return 'none'
    const c = document.createElement('canvas'), x = c.getContext?.('2d')
    if (!x) return 'none'
    c.width = c.height = RW
    const im = x.createImageData(RW, RW), r = reliefLines(), col = o.dark ? 255 : 40, a = (o.dark ? 30 : 34) * o.k
    for (let i = 0; i < r.length; i++) { const p = i * 4; im.data[p] = im.data[p + 1] = im.data[p + 2] = col; im.data[p + 3] = Math.min(255, r[i] * a) }
    x.putImageData(im, 0, 0)
    data = `url("${c.toDataURL()}")`
    contourCache.set(key, data)
  }
  return `${data} 0 0/${px(RW * o.s)} ${px(RW * o.s)}`
}

export const TEXTURES: Tex[] = [
  ['grille', 'Quadrillage', (p) => { const { k, s } = opts(p); const z = px(22 * s); return `linear-gradient(${ink(7 * k)} 1px, transparent 1px) 0 0/${z} ${z}, linear-gradient(90deg, ${ink(7 * k)} 1px, transparent 1px) 0 0/${z} ${z}` }],
  ['points', 'Points', (p) => { const { k, s } = opts(p); const z = px(18 * s); return `radial-gradient(${ink(14 * k)} 1.1px, transparent 1.4px) 0 0/${z} ${z}` }],
  ['cahier', 'Lignes de cahier', (p) => { const { k, s } = opts(p); return `linear-gradient(${ink(9 * k)} 1px, transparent 1px) 0 0/100% ${px(28 * s)}` }],
  ['diagonales', 'Diagonales', (p) => { const { k, s } = opts(p); return `repeating-linear-gradient(45deg, ${ink(5 * k)} 0 1px, transparent 1px ${px(12 * s)})` }],
  ['papier', 'Papier', (p) => { const { k, s } = opts(p); return tile(noise(160, 160, '.9', 3, 0.09 * k, [0.5, 0.45, 0.35]), 160, 160, s) }],
  ['plan', 'Plan (blueprint)', (p) => {
    const { k, s } = opts(p); const big = px(88 * s), small = px(22 * s)
    return `linear-gradient(${ink(11 * k)} 1px, transparent 1px) 0 0/${big} ${big}, linear-gradient(90deg, ${ink(11 * k)} 1px, transparent 1px) 0 0/${big} ${big}, linear-gradient(${ink(5 * k)} 1px, transparent 1px) 0 0/${small} ${small}, linear-gradient(90deg, ${ink(5 * k)} 1px, transparent 1px) 0 0/${small} ${small}`
  }],
  // 0.3.10 : textures plus riches
  ['grain', 'Grain de papier', (p) => { const { dark, k, s } = opts(p); return tile(noise(300, 300, '.9', 3, (dark ? 0.1 : 0.13) * k, inkRgb(dark)), 300, 300, s) }],
  ['ancien', 'Papier ancien', (p) => {
    const { dark, k, s } = opts(p)
    const tint = dark ? `rgba(150,110,50,${r1(0.12 * k)})` : `rgba(205,165,95,${r1(0.2 * k)})`
    return `${tile(noise(600, 600, '.012', 4, (dark ? 0.16 : 0.22) * k, dark ? [0.9, 0.75, 0.5] : [0.45, 0.3, 0.1], 7), 600, 600, s)}, ` +
      `${tile(noise(300, 300, '.8', 2, 0.08 * k, inkRgb(dark)), 300, 300, s)}, ` +
      `radial-gradient(ellipse at center, transparent 55%, ${dark ? `rgba(0,0,0,${r1(0.35 * k)})` : `rgba(138,106,48,${r1(0.14 * k)})`}), linear-gradient(${tint}, ${tint})`
  }],
  ['lin', 'Lin (toile tissée)', (p) => {
    const { dark, k, s } = opts(p); const c = dark ? '255,255,255' : '60,50,30', z = px(3 * s)
    return `repeating-linear-gradient(0deg, rgba(${c},${r1(0.07 * k)}) 0 1px, transparent 1px ${z}), repeating-linear-gradient(90deg, rgba(${c},${r1(0.06 * k)}) 0 1px, transparent 1px ${z}), ` +
      `${tile(noise(200, 200, '.04 .9', 2, (dark ? 0.07 : 0.07) * k, inkRgb(dark)), 200, 200, s)}, ${tile(noise(200, 200, '.9 .04', 2, (dark ? 0.07 : 0.07) * k, inkRgb(dark), 5), 200, 200, s)}`
  }],
  ['ardoise', 'Ardoise', (p) => {
    const { dark, k, s } = opts(p)
    return `${tile(noise(500, 500, '.006 .03', 5, (dark ? 0.25 : 0.14) * k, dark ? [0.55, 0.6, 0.68] : [0.25, 0.3, 0.38], 11), 500, 500, s)}, ${tile(noise(300, 300, '.7', 2, 0.07 * k, inkRgb(dark)), 300, 300, s)}`
  }],
  ['bois', 'Bois clair', (p) => {
    const { dark, k, s } = opts(p)
    const tint = dark ? `rgba(120,85,50,${r1(0.12 * k)})` : `rgba(215,175,120,${r1(0.18 * k)})`
    return `${tile(noise(600, 400, '.002 .09', 3, (dark ? 0.14 : 0.18) * k, dark ? [0.8, 0.6, 0.4] : [0.5, 0.32, 0.12], 4), 600, 400, s)}, linear-gradient(${tint}, ${tint})`
  }],
  ['beton', 'Béton', (p) => {
    const { dark, k, s } = opts(p), c = dark ? 1 : 0
    const pits = svg(300, 300, `<filter id="p"><feTurbulence type="fractalNoise" baseFrequency=".6" numOctaves="1" seed="2"/><feColorMatrix values="0 0 0 0 ${c} 0 0 0 0 ${c} 0 0 0 0 ${c} 0 0 0 -9 5.2"/></filter><rect width="100%" height="100%" filter="url(#p)" opacity="${r1(0.045 * k)}"/>`)
    return `${tile(noise(400, 400, '.02', 4, (dark ? 0.06 : 0.05) * k, inkRgb(dark), 9), 400, 400, s)}, ${tile(pits, 300, 300, s)}`
  }],
  ['circuit', 'Circuit imprimé', (p) => {
    const { dark, k, s } = opts(p), c = line(dark, '#1d5b45'), a = (dark ? 0.09 : 0.12) * k
    // chaque piste qui sort d'un bord rentre par le bord opposé, au même endroit : la tuile se raccorde
    const tracks = 'M0 30h40l20 20h50l20-20h30M110 0v50M110 160v-20l20-20h30M0 120h25M30 160v-40l20-20v-40M30 0v12M80 160v-25l-15-15M80 0v18'
    const pads = [[40, 30], [110, 50], [50, 60], [25, 120], [65, 120], [30, 12], [80, 18], [130, 120]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3"/>`).join('')
    return tile(svg(160, 160, `<path d="${tracks}" fill="none" stroke="${c}" stroke-opacity="${r1(a)}" stroke-width="1.4"/><g fill="${c}" fill-opacity="${r1(Math.min(1, a * 1.4))}">${pads}</g>`), 160, 160, s)
  }],
  ['topologie', 'Topologie réseau', (p) => topology(opts(p))],
  ['niveau', 'Courbes de niveau', (p) => contours(opts(p))],
  ['hexa', 'Nid d’abeille', (p) => {
    const { dark, k, s } = opts(p), c = line(dark, '#333333')
    return tile(svg(56, 96, `<path d="M28 0L56 16V48L28 64L0 48V16ZM28 64V96" fill="none" stroke="${c}" stroke-opacity="${r1((dark ? 0.07 : 0.09) * k)}" stroke-width="1"/>`), 56, 96, s)
  }],
]
