/**
 * Graphiques d'un tableau : barres pour comparer, courbe pour suivre dans le temps, points pour croiser deux
 * mesures. Une mesure par graphique, jamais deux échelles. Une seule couleur : c'est le nom écrit à côté qui dit
 * de quoi on parle.
 */
import { better, chartOf, columnTitle, isEuro, ratioOf, say, textOf, unitOf, type Chart, type Seen } from './shapes'
import { num, sayDate } from './values'
import { el, value, type Stage } from './view'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const f1 = (n: number) => n.toFixed(1)
/** couleurs du papier : au PDF et dans une page partagée, le dessin est une image et ne suit pas le thème */
const PAPER = 'text{font-family:system-ui,sans-serif}.tv-grid{stroke:#dfe1e8}.tv-axis{fill:#5c6070;font-size:12.5px}.tv-end{fill:#1b1d26;font-size:14.5px;font-weight:700}.tv-line{fill:none;stroke:#4343bf;stroke-width:2;stroke-linejoin:round;stroke-linecap:round}.tv-area{fill:#4343bf;opacity:.1}.tv-dot{fill:#4343bf;stroke:#fff;stroke-width:2}.tv-dot.tv-over{fill:#fff;stroke:#5c6070}.tv-name{fill:#1b1d26;font-size:14px;font-weight:600}.tv-name.tv-over{fill:#5c6070;font-weight:500}.tv-unit{fill:#1b1d26;font-size:13px;font-weight:600}'

/** point du dessin : où il est (en pixels du dessin), et ce que dit la bulle quand on s'en approche */
export interface Spot { x: number; y: number; row: number; say: string[] }
export interface Plot { w: number; h: number; spots: Spot[]; line: boolean }
/** dessins montrés dans une note : view-live.ts y lit où sont les points */
export const plots = new WeakMap<Element, Plot>()

function picture(st: Stage, plot: Plot, body: string, label: string): HTMLElement {
  const box = el(st.doc, 'div', 'tv-plot'), svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${plot.w} ${plot.h}" width="${plot.w}" height="${plot.h}"`
  if (st.live) { box.innerHTML = `${svg} role="img" aria-label="${esc(label)}">${body}</svg>`; plots.set(box, plot); return box }
  const img = st.doc.createElement('img')
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`${svg}><style>${PAPER}</style>${body}</svg>`)
  img.alt = label
  box.append(img)
  return box
}
/** pas « ronds » d'un axe : 1, 2, 2,5, 5, 10… */
const niceStep = (x: number) => { const e = 10 ** Math.floor(Math.log10(x)), q = x / e; return (q <= 1 ? 1 : q <= 2 ? 2 : q <= 2.5 ? 2.5 : q <= 5 ? 5 : 10) * e }
const steps = (from: number, to: number, by: number) => { const L: number[] = []; for (let v = from; v <= to + by * 1e-6; v += by) L.push(Math.round(v * 1e6) / 1e6); return L }
const longest = (L: string[]) => Math.max(0, ...L.map((x) => x.length))
/** une valeur d'axe peut avoir plus de décimales que la colonne (2,5) */
const tick = (s: Seen, c: number, v: number) => (isEuro(s, c) || Number.isInteger(v) ? say(s, c, v) : say(s, c, 0).replace(/^0/, v.toLocaleString('fr-FR', { maximumFractionDigits: 6 })))

// ---------------------------------------------------------------- barres
function bars(st: Stage, c: Extract<Chart, { kind: 'bar' }>, col: number, width: number): HTMLElement {
  const { s, doc } = st, vals = c.rows.map((r) => num(textOf(s.g, r, col)) ?? 0), top = Math.max(...vals.map(Math.abs), 1e-9)
  // la place des chiffres est gardée au bout de la plus longue barre
  const name = Math.min(width * 0.45, longest(c.rows.map((r) => textOf(s.g, r, c.name))) * 8 + 20), room = Math.max(30, 100 - ((longest(c.rows.map((_, i) => say(s, col, vals[i]))) * 8.6 + 16) / Math.max(80, width - name)) * 100)
  const box = el(doc, 'div', 'tv-bars')
  c.rows.forEach((r, i) => {
    const bar = el(doc, 'i', vals[i] < 0 ? 'tv-neg' : ''), number = el(doc, 'span', 'tv-num', textOf(s.g, r, col) ? say(s, col, vals[i]) : ''), label = value(st, r, c.name)
    bar.style.width = `${f1((Math.abs(vals[i]) / top) * room)}%`
    number.dataset.at = `${r}.${col}`
    box.append(el(doc, 'span', 'tv-label', label), el(doc, 'div', 'tv-bar', bar, number))
  })
  return box
}

// ---------------------------------------------------------------- courbe
function line(st: Stage, c: Extract<Chart, { kind: 'line' }>, col: number): HTMLElement {
  const { s } = st, pts = c.days.flatMap((d) => { const v = num(textOf(s.g, d.row, col)); return v === null ? [] : [{ ...d, v }] })
  const w = Math.round(Math.max(300, Math.min(st.width, 820))), low = w < 460, h = low ? 210 : 250, hi = Math.max(...pts.map((p) => p.v), 0), min = Math.min(0, ...pts.map((p) => p.v)), by = niceStep((hi - min) / 4 || 1)
  const from = Math.floor(min / by) * by, top = Math.max(Math.ceil(hi / by) * by, from + by), ticks = steps(from, top, by), left = 22 + longest(ticks.map((v) => tick(s, col, v))) * 6.6, right = w - 16, d0 = pts[0].day, span = pts.at(-1)!.day - d0 || 1
  const X = (d: number) => left + ((d - d0) / span) * (right - left), Y = (v: number) => h - 28 - ((v - from) / (top - from)) * (h - 58)
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${f1(X(p.day))} ${f1(Y(p.v))}`).join(''), last = pts.at(-1)!, every = Math.ceil(pts.length / (low ? 4 : 7))
  const long = span > 75, say1 = (d: number) => sayDate(d, long ? { month: 'short', ...(span > 330 ? { year: '2-digit' } : {}) } : { day: 'numeric', month: 'short' })
  let edge = Infinity
  // les dates se placent depuis la dernière, sans se marcher dessus
  const dates = pts.map((p, i) => ({ p, i })).reverse().filter(({ i }) => !((pts.length - 1 - i) % every)).map(({ p, i }) => {
    const t = say1(p.day), end = i === pts.length - 1, len = t.length * 6.6, x = X(p.day), to = end ? x : x + len / 2
    if (to > edge - 6) return ''
    edge = to - len
    return `<text x="${f1(x)}" y="${h - 8}" text-anchor="${end ? 'end' : 'middle'}" class="tv-axis">${esc(t)}</text>`
  }).join('')
  const body = ticks.map((v) => `<line x1="${f1(left)}" x2="${right}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" class="tv-grid"/><text x="${f1(left - 8)}" y="${f1(Y(v) + 4)}" text-anchor="end" class="tv-axis">${esc(tick(s, col, v))}</text>`).join('') + dates +
    `<path d="${path}L${f1(X(last.day))} ${f1(Y(from))}L${f1(X(d0))} ${f1(Y(from))}Z" class="tv-area"/><path d="${path}" class="tv-line"/>` +
    pts.map((p) => `<circle class="tv-dot" cx="${f1(X(p.day))}" cy="${f1(Y(p.v))}" r="4.5"/>`).join('') + `<text x="${f1(X(last.day))}" y="${f1(Y(last.v) - 13)}" text-anchor="end" class="tv-end">${esc(say(s, col, last.v))}</text>`
  return picture(st, { w, h, line: true, spots: pts.map((p) => ({ x: X(p.day), y: Y(p.v), row: p.row, say: [say(s, col, p.v), sayDate(p.day, { day: 'numeric', month: 'long', year: 'numeric' })] })) }, body,
    `${columnTitle(s, col)}, ${pts.map((p) => `${sayDate(p.day, { day: 'numeric', month: 'long', year: 'numeric' })} : ${say(s, col, p.v)}`).join(' ; ')}`)
}

// ---------------------------------------------------------------- croisé
interface Point { row: number; name: string; x: number; y: number; by?: Point }
const and = (L: string[]) => (L.length > 1 ? `${L.slice(0, -1).join(', ')} et ${L.at(-1)}` : L[0])
/** ce que le graphique croisé permet de dire en mots */
function sentences(st: Stage, c: Extract<Chart, { kind: 'xy' }>, pts: Point[]): HTMLElement[] {
  const { s, doc } = st, out: HTMLElement[] = [], ratio = ratioOf(s, c), T = (i: number) => columnTitle(s, i).toLowerCase()
  const p = (cls: string, dot: boolean, ...kids: (Node | string)[]) => out.push(el(doc, 'p', 'tv-say' + cls, dot && el(doc, 'i'), el(doc, 'span', '', ...kids)))
  if (ratio) {
    const names = ratio.best.map((r) => textOf(s.g, r, c.name)), n = names.length, q = ratio.of(ratio.best[0])!
    p(' tv-best', false, 'Meilleur rapport : ', el(doc, 'b', '', n > 3 ? `${names.slice(0, 3).join(', ')} et ${n - 3} autre${n > 4 ? 's' : ''}` : and(names)), `${n > 1 ? ', presque à égalité' : ''}, environ ${ratio.text(q)}.`)
  }
  const over = pts.filter((x) => x.by), top = pts.filter((x) => !x.by).sort((a, b) => a.x - b.x)
  if (over.length > 3) p(' tv-front', true, el(doc, 'b', '', top.slice(0, 6).map((x) => x.name).join(', ')), `${top.length > 6 ? ` et ${top.length - 6} autre${top.length > 7 ? 's' : ''}` : ''} : aucun autre ne fait mieux sur les deux. Les ${over.length} en creux sont dépassés.`)
  else for (const x of over) p('', true, el(doc, 'b', '', x.name), x.by!.x === x.x || x.by!.y === x.y ? ` : ${x.by!.name} fait au moins aussi bien, et mieux sur ${x.by!.x === x.x ? T(c.y) : T(c.x)}.` : ` : ${x.by!.name} fait mieux sur les deux.`)
  return out
}
function axis(vals: number[], n: number) {
  const a = Math.min(...vals), b = Math.max(...vals), by = niceStep((b - a || Math.abs(b) || 1) / n)
  let lo = Math.floor(a / by) * by, hi = Math.ceil(b / by) * by
  if (a - lo < by * 0.2 && (lo > 0 || a < 0)) lo -= by
  if (hi - b < by * 0.2) hi += by
  return { lo, hi, ticks: steps(lo, hi, by) }
}
type Box = [number, number, number, number]
const touches = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
function cross(st: Stage, c: Extract<Chart, { kind: 'xy' }>): HTMLElement[] {
  const { s, doc } = st, bx = better(s, c.x), by = better(s, c.y), T = (i: number) => columnTitle(s, i)
  const pts: Point[] = c.rows.flatMap((row) => { const x = num(textOf(s.g, row, c.x)), y = num(textOf(s.g, row, c.y)); return x === null || y === null ? [] : [{ row, name: textOf(s.g, row, c.name), x, y }] })
  if (pts.length < 2) return [el(doc, 'p', 'tv-say', 'Il faut au moins deux lignes avec les deux nombres.')]
  const far = (a: Point, b: Point) => Math.abs(a.x - b.x) / (b.x || 1) + Math.abs(a.y - b.y) / (b.y || 1)
  if (bx && by) for (const p of pts) p.by = pts.filter((q) => (q.x - p.x) * bx >= 0 && (q.y - p.y) * by >= 0 && (q.x !== p.x || q.y !== p.y)).sort((a, b) => far(a, p) - far(b, p))[0]
  // l'unité est écrite une fois, au bout de l'axe
  const unit = (i: number) => (isEuro(s, i) ? '' : unitOf(textOf(s.g, pts[0].row, i))), mark = (i: number, v: number) => (unit(i) ? v.toLocaleString('fr-FR').replace(/\u202f/g, '\u00a0') : tick(s, i, v)), head = (i: number) => T(i) + (unit(i) ? ` (${unit(i)})` : '')
  const w = Math.round(Math.max(280, Math.min(st.width, 820))), low = w < 460, h = low ? 300 : 340, ay = axis(pts.map((p) => p.y), 4), ax = axis(pts.map((p) => p.x), low ? 3 : 5)
  const left = 16 + longest(ay.ticks.map((v) => mark(c.y, v))) * 6.7, right = w - 26, up = 34, down = h - 52, X = (v: number) => left + ((v - ax.lo) / (ax.hi - ax.lo)) * (right - left), Y = (v: number) => down - ((v - ay.lo) / (ay.hi - ay.lo)) * (down - up)
  const every = Math.ceil((longest(ax.ticks.map((v) => mark(c.x, v))) * 6.7 + 12) / ((right - left) / (ax.ticks.length - 1)))
  const lines = ay.ticks.map((v) => `<line x1="${f1(left)}" x2="${right}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" class="tv-grid"/><text x="${f1(left - 8)}" y="${f1(Y(v) + 4)}" text-anchor="end" class="tv-axis">${esc(mark(c.y, v))}</text>`).join('') +
    ax.ticks.map((v, i) => `<line x1="${f1(X(v))}" x2="${f1(X(v))}" y1="${up}" y2="${down}" class="tv-grid"/>${i % every ? '' : `<text x="${f1(X(v))}" y="${down + 18}" text-anchor="middle" class="tv-axis">${esc(mark(c.x, v))}</text>`}`).join('')
  // les noms se placent sans se marcher dessus ; un nom qui ne tient nulle part se lit dans la bulle et dans le tableau
  const taken: Box[] = pts.map((p) => [X(p.x) - 8, Y(p.y) - 8, X(p.x) + 8, Y(p.y) + 8])
  const names = pts.map((p, i) => ({ p, i })).sort((a, b) => +!!a.p.by - +!!b.p.by).map(({ p, i }) => {
    const t = p.name.length > 22 ? p.name.slice(0, 21) + '…' : p.name, len = t.length * 7.7 + 2, x = X(p.x), y = Y(p.y)
    for (const [anchor, dx, dy] of [['start', 12, 5], ['end', -12, 5], ['middle', 0, -13], ['middle', 0, 24]] as const) {
      const a = x + dx - (anchor === 'end' ? len : anchor === 'middle' ? len / 2 : 0), q: Box = [a, y + dy - 13, a + len, y + dy + 4]
      if (q[0] < left + 2 || q[2] > w - 2 || q[1] < up - 14 || q[3] > down || taken.some((z, j) => j !== i && touches(q, z))) continue
      taken.push(q)
      return `<text x="${f1(x + dx)}" y="${f1(y + dy)}" text-anchor="${anchor}" class="tv-name${p.by ? ' tv-over' : ''}">${esc(t)}</text>`
    }
    return ''
  }).join('')
  const ratio = ratioOf(s, c), spots = pts.map((p) => { const q = ratio?.of(p.row); return { x: X(p.x), y: Y(p.y), row: p.row, say: [p.name, `${T(c.x)} : ${say(s, c.x, p.x)}`, `${T(c.y)} : ${say(s, c.y, p.y)}`, ...(ratio && q !== undefined ? [ratio.text(q)] : [])] } })
  const body = `${lines}<text x="2" y="14" class="tv-unit">${esc(head(c.y))}</text><text x="${right}" y="${h - 8}" text-anchor="end" class="tv-unit">${esc(head(c.x))}</text>${names}` + pts.map((p) => `<circle class="tv-dot${p.by ? ' tv-over' : ''}" cx="${f1(X(p.x))}" cy="${f1(Y(p.y))}" r="${p.by ? 5.5 : 6.5}"/>`).join('')
  const title = el(doc, 'p', 'tv-caption', `${T(c.y)} selon ${T(c.x).toLowerCase()}`)
  return [title, picture(st, { w, h, spots, line: false }, body, `${T(c.y)} selon ${T(c.x)} : ${pts.map((p) => `${p.name}, ${say(s, c.x, p.x)}, ${say(s, c.y, p.y)}`).join(' ; ')}`), ...sentences(st, c, pts)]
}

export function drawChart(st: Stage): HTMLElement {
  const inner = { ...st, width: st.width - 38 }, { s, doc } = st, c = chartOf(s), box = el(doc, 'div', 'tv-chart')
  if (!c) return box
  if (c.kind === 'xy') { box.append(...cross(inner, c)); return box }
  const two = c.kind === 'bar' && c.columns.length > 1 && st.width > 620
  if (two) box.classList.add('tv-two')
  for (const col of c.columns) box.append(el(doc, 'div', 'tv-figure', el(doc, 'p', 'tv-caption', columnTitle(s, col)), c.kind === 'bar' ? bars(inner, c, col, two ? inner.width / 2 - 17 : inner.width) : line(inner, c, col)))
  return box
}
