/**
 * Dessin du graphe sur un <canvas> : forces (répulsion Barnes-Hut, ressorts des liens, gravité, regroupement par dossier),
 * zoom à la molette, déplacement à la souris, nœuds qu'on peut tirer, survol qui éclaire les voisins.
 * Le calcul s'arrête tout seul quand le graphe est posé (rien ne tourne en fond).
 */
import { colorOf, folderIndex, folderLegend, type Graph, type GNode } from './data'
import { onTheme } from '../ui/themes'
import { DEFAULT_LOOK, PALETTE, type Look } from './look'

export { DEFAULT_LOOK, PALETTE, type Look }


interface P extends GNode { x: number; y: number; vx: number; vy: number; fx?: number; fy?: number; r: number; color: string }
interface L { s: P; t: P }

/** Positions gardées d'un rendu à l'autre (le graphe ne se rebat pas à chaque réglage). */
const memory = new Map<string, { x: number; y: number }>()

export class GraphView {
  readonly canvas = document.createElement('canvas')
  private ctx = this.canvas.getContext('2d')!
  private nodes: P[] = []
  private links: L[] = []
  private byId = new Map<string, P>()
  private adj = new Map<string, Set<string>>()
  private alpha = 0
  private raf = 0
  private k = 1; private tx = 0; private ty = 0
  private w = 0; private hgt = 0; private dpr = 1
  private hover: P | null = null
  /** Nœud choisi au clavier (flèches de nœud en nœud, Entrée ouvre). */
  private kbd: P | null = null
  /** Annonce du nœud choisi (lecteurs d'écran). */
  readonly live = document.createElement('div')
  private drag: { node: P | null; x0: number; y0: number; tx0: number; ty0: number; moved: boolean; id: number } | null = null
  /** Doigts posés (pincement pour zoomer). */
  private pts = new Map<number, { x: number; y: number }>()
  private pinch: { d: number } | null = null
  private colors = { text: '#222', muted: '#888', line: '#999', accent: '#4343bf', bg: '#fff', fallback: '#888' }
  private ro: ResizeObserver
  private offTheme: () => void
  private fitted = false
  center: string | null = null
  look: Look = { ...DEFAULT_LOOK }
  tagsOf: (id: string) => string[] = () => []
  onOpen: (n: GNode, e: MouseEvent | PointerEvent) => void = () => {}
  /** appelé quand les couleurs changent avec le thème (pour la légende) */
  onStyle: (() => void) | null = null

  constructor(private host: HTMLElement, private mini = false) {
    this.canvas.className = 'graph-canvas'
    // au clavier : flèches de nœud en nœud, Entrée ouvre, Maj+flèches déplace la vue, + − 0 zoom
    this.canvas.setAttribute('role', 'application')
    this.canvas.setAttribute('aria-roledescription', 'graphe')
    this.canvas.tabIndex = 0
    this.live.className = 'sr-only'
    this.live.setAttribute('aria-live', 'polite')
    host.append(this.canvas, this.live)
    this.readColors()
    this.offTheme = onTheme(() => { this.readColors(); this.restyle(); this.onStyle?.() })
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.resize()
    this.wire()
  }

  destroy() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.offTheme(); this.canvas.remove(); this.live.remove() }

  private readColors() {
    const cs = getComputedStyle(document.documentElement)
    const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d
    this.colors = { text: v('--text', '#222'), muted: v('--muted', '#888'), line: v('--border', '#ccc'), accent: v('--accent', '#4343bf'), bg: v('--panel', '#fff'), fallback: v('--muted', '#888') }
  }

  private resize() {
    const r = this.host.getBoundingClientRect()
    this.dpr = Math.min(devicePixelRatio || 1, 2)
    this.w = Math.max(50, r.width); this.hgt = Math.max(50, r.height)
    this.canvas.width = Math.round(this.w * this.dpr); this.canvas.height = Math.round(this.hgt * this.dpr)
    this.canvas.style.width = this.w + 'px'; this.canvas.style.height = this.hgt + 'px'
    this.draw()
  }

  /** Nouveau graphe (après un filtre, un réglage) : positions reprises quand c'est possible. */
  set(g: Graph) {
    for (const p of this.nodes) memory.set(p.id, { x: p.x, y: p.y })
    const golden = Math.PI * (3 - Math.sqrt(5))
    this.nodes = g.nodes.map((n, i) => {
      const m = memory.get(n.id)
      const rad = 10 * Math.sqrt(i + 0.5)
      return { ...n, x: m?.x ?? rad * Math.cos(i * golden), y: m?.y ?? rad * Math.sin(i * golden), vx: 0, vy: 0, r: 0, color: '' }
    })
    this.byId = new Map(this.nodes.map((p) => [p.id, p]))
    this.links = g.links.map((l) => ({ s: this.byId.get(l.s)!, t: this.byId.get(l.t)! })).filter((l) => l.s && l.t)
    this.adj = new Map()
    for (const l of this.links) {
      if (!this.adj.has(l.s.id)) this.adj.set(l.s.id, new Set())
      if (!this.adj.has(l.t.id)) this.adj.set(l.t.id, new Set())
      this.adj.get(l.s.id)!.add(l.t.id); this.adj.get(l.t.id)!.add(l.s.id)
    }
    this.restyle()
    if (this.hover && !this.byId.has(this.hover.id)) this.hover = null
    if (this.kbd) this.kbd = this.byId.get(this.kbd.id) ?? null
    this.canvas.setAttribute('aria-label', `Graphe : ${this.nodes.length} élément${this.nodes.length > 1 ? 's' : ''}, ${this.links.length} lien${this.links.length > 1 ? 's' : ''}. Flèches : aller de point en point ; Entrée : ouvrir ; Maj+flèches : déplacer la vue.`)
    this.heat(1)
    if (!this.fitted) { this.fitted = true; setTimeout(() => this.fit(), this.mini ? 250 : 400) }
  }

  private auto: Map<string, number> | null = null
  /** Fond sombre ? (les couleurs calculées s'éclaircissent) */
  private get dark() {
    let hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(this.colors.bg.trim())?.[1]
    if (!hex) return false
    if (hex.length === 3) hex = hex.replace(/./g, '$&$&')
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex!.slice(i, i + 2), 16))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128
  }
  /** Légende de la couleur automatique (dossiers des notes affichées). */
  legend() { return this.auto ? folderLegend(this.nodes, this.auto, PALETTE, this.dark) : [] }

  /** Couleurs et tailles (sans relancer les forces). */
  restyle() {
    const auto = this.look.autoColor ? folderIndex(this.nodes) : null
    this.auto = auto
    for (const p of this.nodes) {
      p.r = (p.kind === 'note' ? 3.5 + Math.sqrt(p.degree) * 1.6 : 3 + Math.sqrt(p.degree)) * this.look.nodeSize * (this.mini ? 0.85 : 1)
      p.color = colorOf(p, this.look.groups, this.tagsOf, auto, PALETTE, this.colors.fallback, this.dark)
    }
    this.draw()
  }

  heat(a = 0.6) {
    this.alpha = Math.max(this.alpha, a)
    if (!this.raf) this.raf = requestAnimationFrame(() => this.loop())
  }

  private loop() {
    this.raf = 0
    // plusieurs pas par image au début (le graphe se pose vite), un seul ensuite
    const steps = this.alpha > 0.5 && this.nodes.length < 1500 ? 3 : 1
    for (let i = 0; i < steps && this.alpha > 0.004; i++) this.tick()
    this.draw()
    if (this.alpha > 0.004 || this.drag?.node) this.raf = requestAnimationFrame(() => this.loop())
  }

  private tick() {
    const a = this.alpha, L = this.look
    const n = this.nodes
    if (!n.length) { this.alpha = 0; return }
    // répulsion (Barnes-Hut)
    const tree = quad(n)
    const strength = -38 * L.repel
    for (const p of n) push(tree, p, strength * a)
    // ressorts des liens
    const deg = (p: P) => Math.max(1, this.adj.get(p.id)?.size ?? 1)
    for (const { s, t } of this.links) {
      let dx = t.x + t.vx - s.x - s.vx, dy = t.y + t.vy - s.y - s.vy
      const d = Math.sqrt(dx * dx + dy * dy) || 1e-6
      const k = ((d - L.linkDist) / d) * a * (L.linkForce / Math.min(deg(s), deg(t)))
      dx *= k; dy *= k
      const bs = deg(s) / (deg(s) + deg(t))
      t.vx -= dx * bs; t.vy -= dy * bs
      s.vx += dx * (1 - bs); s.vy += dy * (1 - bs)
    }
    // gravité vers le centre
    const gk = 0.012 * L.gravity * a
    for (const p of n) { p.vx -= p.x * gk; p.vy -= p.y * gk }
    // regroupement par dossier de premier niveau
    if (L.clusters) {
      const c = new Map<string, { x: number; y: number; n: number }>()
      for (const p of n) { const f = p.folder.split(' / ')[0]; const e = c.get(f) ?? { x: 0, y: 0, n: 0 }; e.x += p.x; e.y += p.y; e.n++; c.set(f, e) }
      for (const p of n) { const e = c.get(p.folder.split(' / ')[0])!; p.vx += (e.x / e.n - p.x) * 0.06 * a; p.vy += (e.y / e.n - p.y) * 0.06 * a }
    }
    for (const p of n) {
      if (p.fx !== undefined) { p.x = p.fx; p.y = p.fy!; p.vx = p.vy = 0; continue }
      p.vx *= 0.6; p.vy *= 0.6
      p.x += p.vx; p.y += p.vy
    }
    this.alpha *= 0.982
  }

  // ------------------------------------------------------------------ vue
  /** Recadre pour tout voir. */
  fit() {
    if (!this.nodes.length) { this.k = 1; this.tx = this.ty = 0; this.draw(); return }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of this.nodes) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
    const pad = this.mini ? 24 : 60
    this.k = Math.min(2.2, Math.max(0.08, Math.min((this.w - pad * 2) / Math.max(1, x1 - x0), (this.hgt - pad * 2) / Math.max(1, y1 - y0))))
    this.tx = -((x0 + x1) / 2) * this.k; this.ty = -((y0 + y1) / 2) * this.k
    this.draw()
  }

  zoom(f: number, cx = this.w / 2, cy = this.hgt / 2) {
    const k = Math.min(6, Math.max(0.05, this.k * f))
    const wx = (cx - this.w / 2 - this.tx) / this.k, wy = (cy - this.hgt / 2 - this.ty) / this.k
    this.k = k
    this.tx = cx - this.w / 2 - wx * k; this.ty = cy - this.hgt / 2 - wy * k
    this.draw()
  }

  private toWorld(cx: number, cy: number) { return { x: (cx - this.w / 2 - this.tx) / this.k, y: (cy - this.hgt / 2 - this.ty) / this.k } }

  private at(cx: number, cy: number): P | null {
    const { x, y } = this.toWorld(cx, cy)
    let best: P | null = null, bd = Infinity
    for (const p of this.nodes) {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2
      const rr = Math.max(p.r, 7 / this.k) ** 2
      if (d < rr && d < bd) { bd = d; best = p }
    }
    return best
  }

  private wire() {
    const c = this.canvas
    const pos = (e: MouseEvent) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
    const spread = () => { const [a, b] = [...this.pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
    const release = () => { const d = this.drag; this.drag = null; if (d?.node) { d.node.fx = d.node.fy = undefined; this.heat(0.1) } }
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      const { x, y } = pos(e)
      this.pts.set(e.pointerId, { x, y })
      if (this.pts.size >= 2) {
        // deuxième doigt : on lâche le nœud ou le déplacement, et on pince pour zoomer
        release()
        if (this.pts.size === 2) { this.pinch = { d: spread().d }; c.setPointerCapture(e.pointerId) }
        return
      }
      const node = this.at(x, y)
      this.drag = { node, x0: x, y0: y, tx0: this.tx, ty0: this.ty, moved: false, id: e.pointerId }
      c.setPointerCapture(e.pointerId)
      if (node) { node.fx = node.x; node.fy = node.y }
    })
    c.addEventListener('pointermove', (e) => {
      const { x, y } = pos(e)
      if (this.pts.has(e.pointerId)) this.pts.set(e.pointerId, { x, y })
      if (this.pinch && this.pts.size === 2) {
        const s = spread()
        this.zoom(s.d / this.pinch.d, s.x, s.y)
        this.pinch.d = s.d
        return
      }
      const d = this.drag
      if (d && d.id === e.pointerId) {
        if (Math.abs(x - d.x0) + Math.abs(y - d.y0) > 4) d.moved = true
        if (!d.moved) return
        // au doigt, dans le tableau de bord : le glissé fait défiler la page (un toucher ouvre la note)
        if (this.mini && e.pointerType === 'touch') return
        if (d.node) { const w = this.toWorld(x, y); d.node.fx = w.x; d.node.fy = w.y; this.heat(0.25) }
        else { this.tx = d.tx0 + x - d.x0; this.ty = d.ty0 + y - d.y0; this.draw() }
        return
      }
      const h = this.at(x, y)
      if (h !== this.hover) { this.hover = h; c.style.cursor = h ? 'pointer' : 'grab'; c.title = h ? h.label + (h.folder && h.kind === 'note' ? ' — ' + h.folder : '') : ''; this.draw() }
    })
    const up = (e: PointerEvent) => {
      this.pts.delete(e.pointerId)
      if (this.pinch) { if (this.pts.size < 2) this.pinch = null; if (!this.pts.size) this.drag = null; return }
      const d = this.drag
      if (!d || d.id !== e.pointerId) return
      this.drag = null
      if (d.node) { d.node.fx = d.node.fy = undefined; if (d.moved) this.heat(0.15) }
      if (!d.moved && d.node) this.onOpen(d.node, e)
    }
    c.addEventListener('pointerup', up)
    c.addEventListener('pointercancel', up)
    c.addEventListener('pointerleave', () => { if (!this.drag && this.hover) { this.hover = null; this.draw() } })
    c.addEventListener('wheel', (e) => {
      if (this.mini && !e.ctrlKey) return // dans le tableau de bord, la molette fait défiler la page
      e.preventDefault()
      const { x, y } = pos(e)
      this.zoom(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)), x, y)
    }, { passive: false })
    c.addEventListener('dblclick', (e) => { const { x, y } = pos(e); if (!this.at(x, y)) this.fit() })
    c.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === '+' || e.key === '=') { e.preventDefault(); this.zoom(1.25) }
      else if (e.key === '-') { e.preventDefault(); this.zoom(0.8) }
      else if (e.key === '0') { e.preventDefault(); this.fit() }
      else if (e.key.startsWith('Arrow') && e.shiftKey) {
        e.preventDefault()
        const s = 40
        if (e.key === 'ArrowLeft') this.tx += s; else if (e.key === 'ArrowRight') this.tx -= s; else if (e.key === 'ArrowUp') this.ty += s; else this.ty -= s
        this.draw()
      } else if (e.key.startsWith('Arrow')) {
        e.preventDefault()
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key as 'ArrowLeft'] as [number, number] | undefined
        if (d) this.select(this.kbd ? this.neighbor(this.kbd, d[0], d[1]) ?? this.kbd : this.start())
      } else if ((e.key === 'Enter' || e.key === ' ') && this.kbd) {
        e.preventDefault()
        this.onOpen(this.kbd, e as unknown as MouseEvent)
      } else if ((e.key === 'Home' || e.key === 'End') && this.nodes.length) {
        e.preventDefault()
        this.select(this.start())
      }
    })
    c.addEventListener('focus', () => { if (!this.kbd && this.nodes.length) this.announce(null) })
    c.addEventListener('blur', () => { if (this.kbd) { this.kbd = null; this.draw() } })
  }

  // ------------------------------------------------------------------ clavier
  /** Point de départ : la note du centre (graphe local), sinon le point le plus relié. */
  private start(): P | null {
    if (this.center) { const c = this.byId.get(this.center); if (c) return c }
    let best: P | null = null
    for (const p of this.nodes) if (!best || p.degree > best.degree) best = p
    return best
  }

  /**
   * Le point le plus proche dans une direction (cône de ±60° autour de la flèche) ; un voisin relié
   * passe avant un point seulement proche, à distance comparable.
   */
  private neighbor(from: P, dx: number, dy: number): P | null {
    let best: P | null = null, score = Infinity
    const near = this.adj.get(from.id)
    for (const p of this.nodes) {
      if (p === from) continue
      const vx = p.x - from.x, vy = p.y - from.y
      const d = Math.hypot(vx, vy) || 1e-6
      const cos = (vx * dx + vy * dy) / d
      if (cos < 0.5) continue
      const s = d * (2 - cos) * (near?.has(p.id) ? 0.7 : 1)
      if (s < score) { score = s; best = p }
    }
    return best
  }

  private select(p: P | null) {
    if (!p) return
    this.kbd = p
    // le point choisi reste visible
    const sx = this.w / 2 + this.tx + p.x * this.k, sy = this.hgt / 2 + this.ty + p.y * this.k
    const m = 40
    if (sx < m || sx > this.w - m || sy < m || sy > this.hgt - m) { this.tx = -p.x * this.k; this.ty = -p.y * this.k }
    this.draw()
    this.announce(p)
  }

  private announce(p: P | null) {
    if (!p) { this.live.textContent = 'Flèches pour aller de point en point, Entrée pour ouvrir.'; return }
    const n = this.adj.get(p.id)?.size ?? 0
    const kind = p.kind === 'tag' ? 'tag' : p.kind === 'note' ? 'note' : 'élément'
    this.live.textContent = `${p.label}, ${kind}${p.folder && p.kind === 'note' ? ', dossier ' + p.folder : ''}, ${n} lien${n > 1 ? 's' : ''}`
  }

  // ------------------------------------------------------------------ dessin
  draw() {
    const g = this.ctx, k = this.k, L = this.look, C = this.colors
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    g.clearRect(0, 0, this.w, this.hgt)
    if (!this.nodes.length) return
    g.translate(this.w / 2 + this.tx, this.hgt / 2 + this.ty)
    g.scale(k, k)
    const lead = this.hover ?? this.kbd
    const focus = lead ?? (this.center ? this.byId.get(this.center) ?? null : null)
    const near = focus && lead ? this.adj.get(focus.id) ?? new Set<string>() : null
    const lit = (p: P) => !near || p === focus || near.has(p.id)
    // liens
    g.lineWidth = Math.max(0.4, L.linkWidth) / Math.sqrt(k)
    g.strokeStyle = C.line
    g.globalAlpha = near ? 0.25 : 0.9
    g.beginPath()
    for (const { s, t } of this.links) { if (near && (s === focus || t === focus)) continue; g.moveTo(s.x, s.y); g.lineTo(t.x, t.y) }
    g.stroke()
    if (near) {
      g.globalAlpha = 1; g.strokeStyle = C.accent; g.lineWidth = Math.max(0.8, L.linkWidth * 1.6) / Math.sqrt(k)
      g.beginPath()
      for (const { s, t } of this.links) if (s === focus || t === focus) { g.moveTo(s.x, s.y); g.lineTo(t.x, t.y) }
      g.stroke()
    }
    if (L.arrows && k > 0.4) {
      g.globalAlpha = near ? 0.5 : 0.8; g.fillStyle = C.muted
      for (const { s, t } of this.links) {
        const dx = t.x - s.x, dy = t.y - s.y, d = Math.hypot(dx, dy) || 1
        const ex = t.x - (dx / d) * (t.r + 1), ey = t.y - (dy / d) * (t.r + 1), a = 5 / Math.sqrt(k)
        g.beginPath(); g.moveTo(ex, ey)
        g.lineTo(ex - (dx / d) * a * 1.6 + (dy / d) * a, ey - (dy / d) * a * 1.6 - (dx / d) * a)
        g.lineTo(ex - (dx / d) * a * 1.6 - (dy / d) * a, ey - (dy / d) * a * 1.6 + (dx / d) * a)
        g.fill()
      }
    }
    // nœuds
    for (const p of this.nodes) {
      g.globalAlpha = lit(p) ? 1 : 0.2
      g.fillStyle = p.color
      g.beginPath()
      if (p.kind === 'note') g.arc(p.x, p.y, p.r, 0, Math.PI * 2)
      else if (p.kind === 'tag') { g.moveTo(p.x, p.y - p.r * 1.2); g.lineTo(p.x + p.r * 1.2, p.y); g.lineTo(p.x, p.y + p.r * 1.2); g.lineTo(p.x - p.r * 1.2, p.y); g.closePath() }
      else g.rect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2)
      g.fill()
      if (p === focus || p.id === this.center) { g.lineWidth = 2 / k; g.strokeStyle = C.accent; g.stroke() }
      if (p === this.kbd) { g.beginPath(); g.arc(p.x, p.y, p.r + 4 / k, 0, Math.PI * 2); g.lineWidth = 2.5 / k; g.strokeStyle = C.accent; g.stroke() }
    }
    // titres
    if (L.labels === 'never' && !lead) return
    const zoomA = L.labels === 'always' ? 1 : L.labels === 'zoom' ? Math.min(1, Math.max(0, (k - 0.75) / 0.6)) : 0
    g.font = `${12 / k}px "Segoe UI",system-ui,sans-serif`
    g.textAlign = 'center'; g.textBaseline = 'top'
    g.fillStyle = C.text
    for (const p of this.nodes) {
      const forced = p === focus || (near?.has(p.id) ?? false) || (p.id === this.center)
      const a = forced ? 1 : near ? 0 : zoomA
      if (a <= 0.02) continue
      g.globalAlpha = a
      const t = p.label.length > 40 ? p.label.slice(0, 38) + '…' : p.label
      g.fillText(t, p.x, p.y + p.r + 2 / k)
    }
    g.globalAlpha = 1
  }
}

// ------------------------------------------------------------------ Barnes-Hut
interface Q { x0: number; y0: number; s: number; m: number; cx: number; cy: number; p?: P; kids?: (Q | undefined)[] }
function quad(ps: P[]): Q {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of ps) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
  const root: Q = { x0, y0, s: Math.max(x1 - x0, y1 - y0, 1) + 1, m: 0, cx: 0, cy: 0 }
  for (const p of ps) insert(root, p, 0)
  return root
}
function insert(q: Q, p: P, depth: number) {
  q.cx = (q.cx * q.m + p.x) / (q.m + 1); q.cy = (q.cy * q.m + p.y) / (q.m + 1); q.m++
  if (!q.kids && !q.p) { q.p = p; return }
  if (depth > 40) return // points confondus : on s'arrête
  if (!q.kids) { q.kids = []; const old = q.p!; q.p = undefined; place(q, old, depth) }
  place(q, p, depth)
}
function place(q: Q, p: P, depth: number) {
  const h = q.s / 2
  const i = (p.x >= q.x0 + h ? 1 : 0) + (p.y >= q.y0 + h ? 2 : 0)
  const kid = (q.kids![i] ??= { x0: q.x0 + (i & 1 ? h : 0), y0: q.y0 + (i & 2 ? h : 0), s: h, m: 0, cx: 0, cy: 0 })
  insert(kid, p, depth + 1)
}
function push(q: Q, p: P, k: number) {
  if (!q.m || q.p === p) return
  const dx = q.cx - p.x, dy = q.cy - p.y
  let d2 = dx * dx + dy * dy
  if (q.p || (q.s * q.s) / Math.max(d2, 1e-6) < 0.81) {
    if (d2 < 1) d2 = 1
    const f = (k * q.m) / d2
    p.vx += dx * f; p.vy += dy * f
    return
  }
  for (const c of q.kids ?? []) if (c) push(c, p, k)
}
