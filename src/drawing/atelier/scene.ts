/** Ce qui se dessine par-dessus la feuille (pastilles, câble en cours, trajet suivi, fiche au survol) et les outils qui vont avec. */
import { isHost, isOutside, isStamp, isSwitch, type InkEl } from '../net/types'
import { Sim, type Hop, type Trace } from '../net/sim'
import { ficheHtml, ficheOf, placeCard } from '../net/fiche'
import { Graph } from '../net/graph'
import type { Issue } from '../net/issues'
import type { Atelier } from './atelier'
import type { BBox } from './moteur'

type P = [number, number]
const RED = '#c62828', AMBER = '#a45a00', GREEN = '#15803d', BLUE = '#4343bf'

export class Scene {
  /** premier équipement choisi pour relier */
  from: InkEl | null = null
  private to: P | null = null
  private box: [P, P] | null = null
  /** élément dont on lit l'alerte */
  focus = ''
  a = ''; b = ''
  private half = false
  step: number | null = null
  readonly off = new Set<string>()
  trace: Trace | null = null
  private ran = ''
  private run = 0
  private t0 = 0
  private card: HTMLElement
  private ct: ReturnType<typeof setTimeout> | undefined
  private cid = ''

  constructor(private at: Atelier) {
    this.card = document.createElement('div')
    this.card.className = 'netcard'
    this.card.setAttribute('role', 'tooltip')
    this.card.hidden = true
    at.E.ov.append(this.card)
    at.E.stage.addEventListener('pointermove', (e) => this.hover(e))
    for (const k of ['pointerleave', 'pointerdown', 'wheel']) at.E.stage.addEventListener(k, () => this.hide())
  }
  private get E() { return this.at.E }
  get key() { return [this.focus, this.a, this.b, this.step ?? '', [...this.off].join()].join('/') }
  el(id: string) { return this.at.doc.els.find((e) => e.id === id) }

  reset() { this.from = null; this.to = this.box = null; this.focus = this.a = this.b = this.ran = ''; this.step = null; this.off.clear(); this.trace = null; this.E.mark = {}; this.hide(); cancelAnimationFrame(this.run) }
  toolChanged() {
    const t = this.at.toolId
    this.from = null; this.to = this.box = null; this.step = null; this.hide()
    if (t !== 'chk') this.focus = ''
    if (t !== 'cut') this.off.clear()
    if (t === 'way' && (!this.el(this.a) || !this.el(this.b))) this.guess()
    if ((t === 'way' || t === 'cut') && this.E.layer === 'ip') this.E.layer = 'all'
    this.ran = ''
    this.mark()
  }
  escape() {
    if (this.from || this.box) { this.from = null; this.to = this.box = null; this.E.live(); return true }
    if (this.step != null || this.focus) { this.step = null; this.focus = ''; this.changed(); return true }
    if (this.off.size) { this.off.clear(); this.changed(); return true }
    return false
  }
  /** le schéma a changé : on recalcule ce qui est suivi */
  remark() { if (this.at.mode === 'v') this.mark() }
  changed() { this.mark(); this.E.render(true); this.at.refresh() }

  // ------------------------------------------------------------------ simulation
  targets() { return Sim.targets(this.at.graph()) }
  /** un premier essai parlant : une machine vers une autre d'un autre réseau, sinon vers Internet */
  private guess() {
    const g = this.at.graph(), T = Sim.targets(g), H = T.filter((n) => isHost(n)), a = H[0], b = a && (H.find((n) => n !== a && g.zone(n) !== g.zone(a)) || T.find((n) => n !== a))
    this.a = a?.id || ''; this.b = b?.id || ''; this.half = false
  }
  pick(a: string, b: string) { this.a = a; this.b = b; this.step = null; this.half = false; this.changed() }
  toggle(id: string) { if (this.off.has(id)) this.off.delete(id); else this.off.add(id); this.changed() }
  walk(d: 1 | -1) {
    const n = this.trace?.steps.length || 0
    this.step = d > 0 ? (this.step == null ? 0 : this.step < n - 1 ? this.step + 1 : null) : this.step ? this.step - 1 : null
    this.changed()
  }
  /** saut montré à l'étape affichée */
  hop(): Hop | null {
    const T = this.trace, i = this.step
    if (!T || i == null) return null
    const h = T.steps[i].h, was = i ? T.steps[i - 1].h : 0
    return h > was ? T.hops[h - 1] : null
  }
  /** ce qui est mis en avant ou effacé sur le schéma */
  private mark() {
    const t = this.at.toolId, E = this.E
    cancelAnimationFrame(this.run)
    for (const i of this.off) if (!this.el(i)) this.off.delete(i)
    if (t === 'way') {
      if (this.a && !this.el(this.a)) this.a = ''
      if (this.b && !this.el(this.b)) this.b = ''
      const T = this.trace = this.a && this.b ? new Sim(this.at.graph()).run(this.a, this.b) : null
      if (T && this.step != null && this.step >= T.steps.length) this.step = null
      const c = T?.ok ? GREEN : RED, glow = new Map<string, string>(), on = new Set([this.a, this.b]), upto = T && this.step != null ? T.steps[this.step].h : T?.hops.length || 0
      T?.hops.slice(0, upto).forEach((h) => { glow.set(h.l.c.id!, c); on.add(h.l.a.id!); on.add(h.l.b.id!) })
      if (T?.at && this.step == null) { glow.set(T.at, RED); on.add(T.at); const l = this.at.graph().links.find((x) => x.c.id === T.at); if (l) { on.add(l.a.id!); on.add(l.b.id!) } }
      for (const i of [this.a, this.b]) if (i && !glow.has(i)) glow.set(i, c === RED && T ? RED : GREEN)
      const all = new Set([...on, ...glow.keys()])
      E.mark = T ? { glow, dim: (id) => !all.has(id) && !this.zoneOf(id, on) } : { glow }
      const k = [this.a, this.b, E.ver].join()
      if (T?.ok && k !== this.ran && this.step == null) { this.ran = k; this.t0 = 0; this.play() } else this.ran = k
    } else if (t === 'cut') {
      this.trace = null
      const lost = this.off.size ? this.impact().hit : [], glow = new Map<string, string>()
      for (const i of this.off) glow.set(i, RED)
      for (const h of lost) glow.set(h.n.id!, h.all ? RED : AMBER)
      E.mark = { glow, dim: (id) => this.off.has(id) }
    } else { this.trace = null; E.mark = t === 'chk' && this.focus ? { sel: undefined, glow: new Map([[this.focus, RED]]) } : {} }
  }
  /** qui perd quoi, calculé une seule fois par coupure */
  impact() {
    const k = [this.E.ver, ...this.off].join('|')
    if (this.hurt?.k !== k) { const r = Sim.impact(this.at.graph(), this.off); this.hurt = { k, r } }
    return { hit: [...this.hurt.r.hit], total: this.hurt.r.total }
  }
  private hurt?: { k: string; r: ReturnType<typeof Sim.impact> }
  private zoneOf(id: string, on: Set<string>) { return this.at.doc.els.some((n) => n.zn === id && on.has(n.id || '')) }
  /** le trajet, une fois, du départ à l'arrivée */
  private play() {
    if (matchMedia('(prefers-reduced-motion:reduce)').matches) return
    const go = (t: number) => {
      if (this.at.toolId !== 'way' || !this.trace || !this.E.isOpen) return
      this.t0 ||= t
      this.E.live()
      if (t - this.t0 < this.trace.hops.length * 480 + 200) this.run = requestAnimationFrame(go); else { this.t0 = -1; this.E.live() }
    }
    this.run = requestAnimationFrame(go)
  }

  // ------------------------------------------------------------------ géométrie
  private line(c: InkEl): P[] { const p = c._np as P[] | undefined; return p?.length ? p : this.E.connSamples(c) }
  private along(L: P[], k: number): P {
    const D = L.slice(1).map((p, i) => Math.hypot(p[0] - L[i][0], p[1] - L[i][1])), T = D.reduce((a, b) => a + b, 0)
    let d = T * k
    for (let i = 0; i < D.length; i++) { if (d <= D[i]) { const q = D[i] ? d / D[i] : 0; return [L[i][0] + (L[i + 1][0] - L[i][0]) * q, L[i][1] + (L[i + 1][1] - L[i][1]) * q] } d -= D[i] }
    return L[L.length - 1]
  }
  /** où poser la pastille d'un élément */
  private spot(id: string): P | null {
    const e = this.el(id)
    if (!e || !this.E.vis(e)) return null
    if (this.E.isConn(e)) return this.along(this.line(e), 0.5)
    const b = this.E.bbox(e), u = this.E.U1(), L = this.E.NL
    if (L && isStamp(e) && !L.B.has(id)) return null
    const low = L?.Z.find((q) => (q.z._r ?? q.z) === e)?.low
    return e.t === 'rect' ? [b.X - 4 * u, low ? b.Y - 4 * u : b.y + 4 * u] : [b.X - 3 * u, b.y + 3 * u]
  }
  private badges(): { id: string; p: P; tip: boolean; n: number }[] {
    const t = this.at.toolId
    if (this.at.mode === 'c' || t === 'way' || t === 'cut') return []
    const by = new Map<string, Issue[]>()
    for (const i of this.at.issues) by.set(i.at, [...(by.get(i.at) || []), i])
    return [...by].flatMap(([id, L]) => { const p = this.spot(id); return p ? [{ id, p, tip: L.every((i) => i.tip), n: L.length }] : [] })
  }
  private badgeAt(x: number, y: number) { const r = 15 / this.E.view.z; return this.badges().reverse().find((b) => Math.hypot(b.p[0] - x, b.p[1] - y) < Math.max(r, 12 * this.E.U1())) }

  // ------------------------------------------------------------------ dessin
  /** en coordonnées de la feuille, sur le calque du schéma */
  over(c: CanvasRenderingContext2D) {
    const u = this.E.U1(), mk = this.E.mark
    // ancien style : la mise en avant se dessine par-dessus
    if (!this.E.NL && mk.glow) {
      c.save(); c.globalAlpha = 0.35; c.lineCap = c.lineJoin = 'round'
      for (const [id, col] of mk.glow) {
        const e = this.el(id)
        if (!e) continue
        c.strokeStyle = col
        if (this.E.isConn(e)) { const L = this.line(e); c.lineWidth = 14 * u; c.beginPath(); L.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.stroke() } else { const b = this.E.bbox(e); c.lineWidth = 6 * u; c.strokeRect(b.x - 6 * u, b.y - 6 * u, b.X - b.x + 12 * u, b.Y - b.y + 12 * u) }
      }
      c.restore()
    }
    if (this.at.mode === 's' && this.at.look.auto) for (const n of this.at.doc.els) if (isStamp(n) && n.ns && n.pin && n._nb) {
      const b = n._nb as BBox, x = b.x + 11 * u, y = b.y + 11 * u
      c.save(); c.translate(x, y); c.scale(u, u); c.fillStyle = '#4343bf'; c.beginPath(); c.arc(0, 0, 3.6, 0, 7); c.fill(); c.strokeStyle = '#4343bf'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(0, 2); c.lineTo(0, 9); c.stroke(); c.restore()
    }
    for (const b of this.badges()) {
      const r = 11 * u
      c.save(); c.fillStyle = b.tip ? AMBER : RED; c.strokeStyle = '#fff'; c.lineWidth = 2.5 * u
      c.beginPath(); c.arc(b.p[0], b.p[1], r, 0, 7); c.fill(); c.stroke()
      c.fillStyle = '#fff'; c.font = `700 ${14 * u}px ${this.E.FONT}`; c.textAlign = 'center'; c.textBaseline = 'alphabetic'
      c.fillText(b.n > 1 ? String(b.n) : '!', b.p[0], b.p[1] + 5 * u); c.restore()
    }
    if (this.at.toolId === 'cut') for (const id of this.off) {
      const e = this.el(id), p = e && (this.E.isConn(e) ? this.along(this.line(e), 0.5) : (() => { const b = this.E.bbox(e); return [(b.x + b.X) / 2, (b.y + b.Y) / 2] as P })())
      if (!p) continue
      const s = 7 * u
      c.save(); c.fillStyle = RED; c.strokeStyle = '#fff'; c.lineWidth = 2.5 * u; c.beginPath(); c.arc(p[0], p[1], 14 * u, 0, 7); c.fill(); c.stroke()
      c.lineCap = 'round'; c.beginPath(); c.moveTo(p[0] - s, p[1] - s); c.lineTo(p[0] + s, p[1] + s); c.moveTo(p[0] + s, p[1] - s); c.lineTo(p[0] - s, p[1] + s); c.stroke(); c.restore()
    }
  }
  /** sur le calque du geste en cours */
  live(c: CanvasRenderingContext2D) {
    const E = this.E, z = E.view.z
    if (this.from) {
      E.hiNode(c, this.from)
      if (this.to) { const b = E.bbox(this.from), n = E.nodeAt(this.to[0], this.to[1], this.from); if (n) E.hiNode(c, n); c.save(); c.strokeStyle = BLUE; c.lineWidth = 2.5 / z; c.setLineDash([7 / z, 5 / z]); c.beginPath(); c.moveTo((b.x + b.X) / 2, (b.y + b.Y) / 2); c.lineTo(...this.to); c.stroke(); c.restore() }
    }
    if (this.box) { const [p, q] = this.box; c.save(); c.strokeStyle = BLUE; c.fillStyle = 'rgba(67,67,191,.08)'; c.lineWidth = 1.5 / z; c.setLineDash([6 / z, 5 / z]); c.beginPath(); c.rect(p[0], p[1], q[0] - p[0], q[1] - p[1]); c.fill(); c.stroke(); c.restore() }
    const T = this.at.toolId === 'way' ? this.trace : null
    if (!T) return
    const hop = this.hop()
    let h = hop, k = 0.5
    if (!h && this.step == null && this.t0 > 0 && T.hops.length) { const t = (performance.now() - this.t0) / 480, i = Math.min(T.hops.length - 1, Math.max(0, Math.floor(t))); h = T.hops[i]; k = Math.min(1, Math.max(0, t - i)) }
    if (!h) return
    const L = this.line(h.l.c), fwd = h.from.id === h.l.c.a1, [x, y] = this.along(fwd ? L : [...L].reverse(), k), u = E.U1(), s = h.tag ? 'VLAN ' + (h.vlan || '?') : h.vlan ? 'sans étiquette' : 'paquet'
    c.save(); c.font = `700 ${12 * u}px ${E.FONT}`; const w = c.measureText(s).width + 18 * u
    c.fillStyle = T.ok ? GREEN : RED; c.beginPath(); c.roundRect(x - w / 2, y - 12 * u, w, 24 * u, 12 * u); c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2 * u; c.stroke()
    c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillText(s, x, y + 4.3 * u); c.restore()
  }

  // ------------------------------------------------------------------ gestes
  down(_e: PointerEvent, x: number, y: number): boolean {
    const E = this.E, t = this.at.toolId, m = this.at.mode
    this.hide()
    if (m !== 'c' && (t === 'select' || t === 'chk')) {
      const b = this.badgeAt(x, y)
      if (b) {
        if (t === 'chk') { this.focus = b.id; this.changed(); this.at.panel.reveal() } else { E.sel = [this.el(b.id)!]; E.render(true); this.at.refresh(); this.at.panel.show() }
        return true
      }
    }
    if (t === 'chk') { const h = E.hitSel(x, y, true), id = h?.id && this.at.issues.some((i) => i.at === h.id) ? h.id : ''; if (id !== this.focus) { this.focus = id; this.changed(); if (id) this.at.panel.reveal() } if (!h || !id) return this.pan(_e); return true }
    if (t === 'link') {
      const n = this.node(x, y)
      if (this.from && n && n !== this.from) { const f = this.from; this.from = null; this.to = null; this.at.join(f, n); return true }
      this.from = n; this.to = n ? [x, y] : null
      return n ? true : this.pan(_e)
    }
    if (t === 'zone') { this.box = [[x, y], [x, y]]; return true }
    if (t === 'cut') { const h = this.node(x, y) || E.hitSel(x, y, true); if (h?.id && (isStamp(h) || (E.isConn(h) && this.at.graph().links.some((l) => l.c === h)))) { this.toggle(h.id); return true } return this.pan(_e) }
    if (t === 'way') {
      const n = this.node(x, y)
      if (!n) return this.pan(_e)
      const g = this.at.graph()
      if (!n.id || !Sim.targets(g).includes(n)) { E.toast(isHost(n) || isSwitch(n) ? `${g.name(n)} n'a pas d'adresse IP.` : 'Choisis un poste, un serveur, un switch, un routeur ou Internet.'); return true }
      if (this.half && n.id !== this.a) { this.b = n.id; this.half = false } else if (!isOutside(n)) { this.a = n.id; this.half = true; if (this.b === this.a) this.b = ''; E.toast(`De ${g.name(n)}. Clique sur la machine à joindre.`) }
      this.step = null
      this.changed()
      return true
    }
    return false
  }
  private pan(e: PointerEvent) { this.E.act = { k: 'pan', id: e.pointerId, sx: e.clientX, sy: e.clientY, v0: { ...this.E.view } } as never; return true }
  /** équipement (ou forme) sous le pointeur, jamais une zone */
  private node(x: number, y: number) { const n = this.E.nodeAt(x, y); return n && !(n.t === 'rect' && n.lb && (n.ns || this.E.isZone(n))) ? n : null }
  move(x: number, y: number) { if (this.from) this.to = [x, y]; if (this.box) this.box[1] = [x, y] }
  up(x: number, y: number, cancelled: boolean) {
    if (this.box) { const [p] = this.box; this.box = null; if (!cancelled && Math.hypot(x - p[0], y - p[1]) > 8 / this.E.view.z) this.at.makeZone(Math.min(p[0], x), Math.min(p[1], y), Math.max(p[0], x), Math.max(p[1], y)); return }
    if (this.from && !cancelled) { const n = this.node(x, y); if (n && n !== this.from) { const f = this.from; this.from = null; this.to = null; this.at.join(f, n) } else this.to = null }
  }
  /** partir d'un équipement donné (après « coller une configuration ») */
  linkFrom(n: InkEl) { this.E.setTool('link'); this.from = n; this.E.live() }

  // ------------------------------------------------------------------ fiche au survol
  private hover(e: PointerEvent) {
    const E = this.E
    if (this.from && !E.act) { this.to = E.toDoc(e.clientX, e.clientY); E.live() }
    if (e.pointerType === 'touch' || e.buttons || E.act || this.at.mode === 'c' || this.from || this.box || !['select', 'chk', 'way', 'cut'].includes(this.at.toolId)) { this.hide(); return }
    const [x, y] = E.toDoc(e.clientX, e.clientY), n = this.node(x, y), id = n && isStamp(n) && E.vis(n) && !this.badgeAt(x, y) && !(E.sel.length === 1 && E.sel[0] === n) ? n.id || '' : ''
    if (id === this.cid) return
    this.hide()
    this.cid = id
    if (id) this.ct = setTimeout(() => this.show(id), 450)
  }
  private show(id: string) {
    const n = this.el(id), E = this.E
    if (!n || !E.isOpen) return
    const F = E.face(), g = new Graph(F, E.kname)
    this.card.innerHTML = ficheHtml(ficheOf(g, F.els.find((e) => e.id === id) ?? n))
    this.card.hidden = false
    const b = E.bbox(n), r = E.stage.getBoundingClientRect(), [x, y] = E.toScr(b.x, b.y), [X, Y] = E.toScr(b.X, b.Y)
    placeCard(this.card, { left: r.left + x, right: r.left + X, top: r.top + y, bottom: r.top + Y })
  }
  hide() { clearTimeout(this.ct); this.cid = ''; this.card.hidden = true }
}
