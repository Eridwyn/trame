/** Le dessin du fil : un seul brin part de la case, suit le bas de la ligne, puis se divise le long du panneau. */
const NS = 'http://www.w3.org/2000/svg'
export const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches
const EASE = 'cubic-bezier(.45,.05,.3,1)'

export interface Knot { /** rond de la ligne, dans le panneau */ dot: HTMLElement; on: boolean }
export interface Scene {
  panel: HTMLElement
  list: HTMLElement
  /** d'où part le fil : la case du tableau, ou la valeur dans la note ouverte */
  from: Element | null
  /** zone de la note : le fil n'en sort pas */
  area: HTMLElement
  knots: Knot[]
}
interface Point { x: number; y: number; seen: boolean; on: boolean }
interface Shape { trunk: string; en: number; rail: number; up: number; down: number; points: Point[]; low: boolean }
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

function shapeOf(s: Scene): Shape | null {
  if (!s.from?.isConnected || s.panel.hidden) return null
  const range = document.createRange()
  range.selectNodeContents(s.from)
  let text = range.getBoundingClientRect()
  if (!text.width) text = s.from.getBoundingClientRect()
  if (!text.width) return null
  const area = s.area.getBoundingClientRect(), p = s.panel.getBoundingClientRect(), box = s.list.getBoundingClientRect(), low = p.width >= innerWidth - 2, rail = p.left + 19
  const cell = s.from.closest('td,th')?.getBoundingClientRect(), row = cell ? cell.bottom - 1 : text.bottom + 2, out = text.bottom < area.top + 4 || text.top > Math.min(area.bottom, low ? p.top : area.bottom) - 4
  const yb = clamp(row, area.top + 3, area.bottom - 3), yu = clamp(text.bottom + 1, area.top + 3, area.bottom - 3), right = Math.min(text.right, area.right - 12), left = clamp(text.left, area.left + 4, right)
  const points = s.knots.map((k): Point => { const q = k.dot.getBoundingClientRect(), y = (q.top + q.bottom) / 2; return { x: (q.left + q.right) / 2, y, seen: q.height > 0 && y > box.top + 2 && y < box.bottom - 2, on: k.on } })
  const under = out ? '' : `M${left} ${yu}H${right}`
  let trunk: string, en: number
  if (low) {
    // téléphone : le fil longe le bord gauche et descend dans le panneau
    en = p.top + 22
    trunk = `${under || `M${left} ${yb}`}H${right}Q${right + 5} ${yu} ${right + 5} ${(yu + yb) / 2}T${right - 4} ${yb}H15Q5 ${yb} 5 ${Math.min(yb + 10, p.top - 16)}V${p.top - 16}C5 ${p.top + 4} ${rail} ${p.top - 2} ${rail} ${en}`
    if (out) trunk = `M5 ${area.top}V${p.top - 16}C5 ${p.top + 4} ${rail} ${p.top - 2} ${rail} ${en}`
  } else {
    en = clamp(yb, p.top + 24, p.bottom - 24)
    const x = p.left - 14, dy = en - yb, r = Math.min(9, Math.abs(dy) / 2) * Math.sign(dy)
    trunk = `${under}${out ? `M${Math.min(left, x - 30)} ${yb}` : `Q${right + 6} ${yu} ${right + 11} ${(yu + yb) / 2}T${right + 22} ${yb}`}H${Math.max(x - 20, out ? 0 : right + 22)}` + (Math.abs(dy) < 2 ? `H${rail}` : `Q${x - 8} ${yb} ${x - 8} ${yb + r}V${en - r}Q${x - 8} ${en} ${x + 2} ${en}H${rail}`)
  }
  const seen = points.filter((k) => k.seen), more = points.some((k) => !k.seen && k.y >= box.bottom - 2), less = points.some((k) => !k.seen && k.y <= box.top + 2)
  return { trunk, en, rail, up: Math.min(en, ...seen.map((k) => k.y), less ? box.top : Infinity), down: Math.max(en, ...seen.map((k) => k.y), more ? box.bottom : -Infinity), points, low }
}

export class ThreadDrawing {
  readonly svg = document.createElementNS(NS, 'svg')
  private parts: { halo: SVGPathElement; trunk: SVGPathElement; up: SVGPathElement; down: SVGPathElement; ends: { line: SVGPathElement; dot: SVGCircleElement }[] } | null = null
  private shape: Shape | null = null
  private raf = 0

  constructor(private scene: () => Scene | null) {
    this.svg.setAttribute('class', 'fil-svg')
    this.svg.setAttribute('aria-hidden', 'true')
    addEventListener('scroll', this.soon, true)
    addEventListener('resize', this.soon)
  }
  soon = () => { this.raf ||= requestAnimationFrame(() => { this.raf = 0; this.draw() }) }
  destroy() { removeEventListener('scroll', this.soon, true); removeEventListener('resize', this.soon); cancelAnimationFrame(this.raf); this.svg.remove() }

  private make<K extends 'path' | 'circle'>(tag: K, cls: string): SVGElementTagNameMap[K] {
    const e = document.createElementNS(NS, tag)
    e.setAttribute('class', cls)
    if (tag === 'path') e.setAttribute('pathLength', '1')
    this.svg.append(e)
    return e
  }
  draw(): boolean {
    const s = this.scene(), g = s && shapeOf(s)
    this.shape = g
    if (!g) { this.svg.replaceChildren(); this.parts = null; return false }
    if (!this.parts || this.parts.ends.length !== g.points.length) {
      this.svg.replaceChildren()
      this.parts = { halo: this.make('path', 'fil-t halo'), trunk: this.make('path', 'fil-t'), up: this.make('path', 'fil-r'), down: this.make('path', 'fil-r'), ends: g.points.map(() => { const line = this.make('path', 'fil-b'), dot = this.make('circle', 'fil-d'); dot.setAttribute('r', '4.5'); return { line, dot } }) }
    }
    const p = this.parts
    p.halo.setAttribute('d', g.trunk); p.trunk.setAttribute('d', g.trunk)
    p.up.setAttribute('d', `M${g.rail} ${g.en}V${g.up}`); p.down.setAttribute('d', `M${g.rail} ${g.en}V${g.down}`)
    g.points.forEach((k, i) => {
      const { line, dot } = p.ends[i]
      line.setAttribute('d', `M${g.rail} ${k.y}H${k.x}`)
      dot.setAttribute('cx', String(k.x)); dot.setAttribute('cy', String(k.y))
      for (const e of [line, dot]) { e.style.display = k.seen ? '' : 'none'; e.classList.toggle('off', !k.on) }
    })
    return true
  }
  /** le fil se coud : la valeur, la ligne, le bord, puis chaque endroit s'allume quand il l'atteint */
  weave(rows: HTMLElement[], pace = 1) {
    if (!this.draw() || calm()) return
    const g = this.shape!, p = this.parts!, first = (300 + Math.min(900, p.trunk.getTotalLength()) * 0.32) * pace, span = clamp((g.down - g.up) * 1.1, 140, 420) * pace, far = Math.max(1, g.down - g.en, g.en - g.up)
    const run = (e: Element, duration: number, delay: number, easing = EASE) => e.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration, delay, easing, fill: 'backwards' })
    run(p.halo, first, 60); run(p.trunk, first, 60)
    run(p.up, (span * (g.en - g.up)) / far + 1, 60 + first, 'linear'); run(p.down, (span * (g.down - g.en)) / far + 1, 60 + first, 'linear')
    g.points.forEach((k, i) => {
      const wait = 60 + first + (span * Math.abs((k.seen ? k.y : g.down) - g.en)) / far
      run(p.ends[i].line, 110, wait)
      p.ends[i].dot.animate([{ transform: 'scale(0)' }, { transform: 'scale(1.6)', offset: 0.6 }, { transform: 'none' }], { duration: 300, delay: wait + 70, easing: 'ease-out', fill: 'backwards' })
      rows[i]?.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 240, delay: wait, fill: 'backwards' })
    })
  }
  /** il se rembobine vers la case ; rend la durée */
  unweave(): number {
    if (!this.parts || calm()) return 0
    for (const e of this.svg.querySelectorAll('path')) { const t = e.classList.contains('fil-t'); e.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: 1 }], { duration: t ? 240 : 130, delay: t ? 90 : 0, easing: 'ease-in', fill: 'both' }) }
    for (const e of this.svg.querySelectorAll('circle')) e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'both' })
    return 330
  }
  /** la nouvelle valeur parcourt le fil : `reach(i)` quand elle arrive à l'endroit i. Se résout à la fin */
  send(to: number[], reach: (i: number) => void): Promise<void> {
    const g = this.shape, p = this.parts
    if (!g || !p || calm()) { to.forEach(reach); return Promise.resolve() }
    const len = p.trunk.getTotalLength(), first = Math.min(520, 220 + len * 0.35), ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - (2 - 2 * x) ** 2 / 2)
    const bead = () => { const c = this.make('circle', 'fil-bead'); c.setAttribute('r', '6'); return c }
    const head = bead(), beads = to.map(() => { const c = bead(); c.style.opacity = '0'; return c }), y = (i: number) => (g.points[i].seen ? g.points[i].y : g.down)
    const far = Math.max(60, ...to.map((i) => Math.abs(y(i) - g.en))), time = (i: number) => 120 + (300 * Math.abs(y(i) - g.en)) / far, all = first + Math.max(0, ...to.map(time)) + 60, done = new Set<number>(), t0 = performance.now()
    return new Promise((end) => {
      const step = (now: number) => {
        const e = now - t0
        if (e < first) { const q = p.trunk.getPointAtLength(len * ease(Math.max(0, e) / first)); head.setAttribute('cx', String(q.x)); head.setAttribute('cy', String(q.y)) } else {
          head.style.opacity = '0'
          to.forEach((i, n) => {
            const k = Math.min(1, (e - first) / time(i)), c = beads[n]
            c.style.opacity = k < 1 ? '1' : '0'
            c.setAttribute('cx', String(k < 0.96 ? g.rail : g.points[i].x)); c.setAttribute('cy', String(g.en + (y(i) - g.en) * k))
            if (k >= 1 && !done.has(i)) { done.add(i); reach(i) }
          })
        }
        if (e < all && this.svg.isConnected) requestAnimationFrame(step)
        else { for (const i of to) if (!done.has(i)) reach(i); end() }
      }
      requestAnimationFrame(step)
    })
  }
}
