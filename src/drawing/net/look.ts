/**
 * Nouveau style des schémas (0.3.15) : taille des cartes, trajet des câbles, noms de ports, titres de zones.
 *
 * Tout est calculé d'un bloc à partir du dessin, puis rendu sous forme de pièces simples (rectangle, tracé, texte,
 * icône). L'écran (canvas) et l'image enregistrée (SVG) dessinent les mêmes pièces : ils ne peuvent pas diverger.
 * Coordonnées en unités du dessin divisées par `doc.u`.
 */
import { barLine, glassSVG } from './frost'
import { isStamp, isSwitch, isRouter, lookFull, shownIn, type InkDoc, type Iface, type InkEl, type Layer, type Look } from './types'
import { Graph, portLabel, vlanNum, zoneAround, type Link } from './graph'
import { maskBits, netOf } from './ip'
import { twoSides } from './deux'
import { VR_NAME, dnsList } from './extra'

export type Pt = [number, number]
export interface Box { x: number; y: number; w: number; h: number }
export interface NodeBox extends Box { cx: number; cy: number }
type Side = 't' | 'b' | 'l' | 'r'

export type Piece =
  | { k: 'rect'; x: number; y: number; w: number; h: number; r?: number; fill?: string; fo?: number; stroke?: string; so?: number; sw?: number }
  | { k: 'path'; d: string; stroke?: string; so?: number; sw?: number; fill?: string; dash?: number[]; dx?: number }
  | { k: 'text'; x: number; y: number; s: string; fs: number; fw?: number; fill?: string; fo?: number; a?: 'middle' | 'end' }
  | { k: 'icon'; x: number; y: number; s: number; el: InkEl; stroke: string }

export interface Edge { /** câble d'une colonne : un seul départ du switch, puis l'arrivée par le côté de la machine ; le bout de la machine */ side?: 'a' | 'b'; l: Link; id: string; a: NodeBox; b: NodeBox; P: Pt[]; zc?: string; pa: string; pb: string; sa: Side; sb: Side; el?: InkEl }
export interface Tag extends Box { s: string; e: Edge; mid?: boolean }
export interface ZoneBox extends Box { z: InkEl; low: boolean; name: string; net: string }
export interface Layout {
  g: Graph; look: Look & { layer: Layer }
  B: Map<string, NodeBox>; E: Edge[]; T: Tag[]; Z: ZoneBox[]
  /** légende : une entrée par type de câble ou par zone */
  legend: { s: string; c: string; w: number; d?: number[]; dbl?: boolean; x: number }[]
  legendY: number
  bounds: Box
}
export type Measure = (s: string, fs: number, fw: number) => number

/** largeur approchée d'un texte, quand il n'y a pas d'écran pour la mesurer (essais) */
export const roughMeasure: Measure = (s, fs, fw) => s.length * fs * (fw >= 600 ? 0.58 : 0.53)

export const ZONE_COLORS = ['#2563eb', '#15803d', '#9333ea', '#c2410c', '#0e7490', '#be185d']
/** nom, couleur, épaisseur, pointillé, double trait */
export const CABLE_LOOK: Record<string, { n: string; c: string; w: number; d?: number[]; dbl?: boolean }> = {
  eth: { n: 'Ethernet', c: '#475069', w: 2 },
  fiber: { n: 'Fibre', c: '#d9580a', w: 2.6 },
  trunk: { n: 'Trunk', c: '#4343bf', w: 4, dbl: true },
  lacp: { n: 'Agrégat (LACP)', c: '#0f766e', w: 5, dbl: true },
  wan: { n: 'Internet, WAN', c: '#334155', w: 3 },
  vpn: { n: 'VPN', c: '#15803d', w: 2.2, d: [8, 5] },
  wifi: { n: 'Wi-Fi', c: '#0284c7', w: 2.4, d: [1, 6] },
  console: { n: 'Console', c: '#6b7280', w: 2, d: [8, 4, 1, 4] },
  power: { n: 'Alimentation', c: '#b91c1c', w: 2.2 },
  logic: { n: 'Flux logique', c: '#64748b', w: 1.8, d: [4, 4] },
}
const LAYERS: Record<Layer, Partial<Look>> = {
  all: {}, cab: { ip: false, byV: false, port: true }, vlan: { ip: false, port: false, byV: true }, ip: { ip: true, port: true, byV: true },
}

/** le dessin est-il au nouveau style ? (un seul élément suffit : un ajout fait par un Trame plus ancien suit) */
export const isNewLook = (doc: InkDoc) => doc.els.some((e) => e.ns)
/** rien de « réseau » encore : le premier équipement posé donne le nouveau style */
export const isBlankNet = (doc: InkDoc) => !doc.els.some((e) => isStamp(e) || e.a1 || e.a2 || (e.t === 'rect' && e.lb))

const cidrRe = /\b(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}\b/
export function zoneText(z: InkEl) {
  const lb = String(z.lb || ''), net = cidrRe.exec(lb)?.[0] || ''
  return { net, name: lb.replace(cidrRe, '').replace(/\n+/g, ' ').replace(/\s*[—–·|:,(-]+\s*$/, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim() }
}
export const zoneLabel = (name: string, net: string) => [name.trim(), net.trim()].filter(Boolean).join('\n')

const short = (m?: string) => { const b = maskBits(m); return b == null ? '' : '/' + b }
/** lignes « interface, adresse » écrites dans la carte */
export const addrLines = (n: InkEl): [string, string][] => (n.ifs || []).flatMap((f) => [
  ...(f.ip || f.dhcp ? [[f.name || '', f.ip ? f.ip + short(f.mask) + (f.dhcp ? ' (DHCP)' : '') : 'DHCP'] as [string, string]] : []),
  ...(f.vr && f.vip ? [[VR_NAME[f.vr] || 'Secours', f.vip] as [string, string]] : []),
])
/** nom du port écrit sur le câble, et s'il est éteint */
const portTag = (l: Link, end: 'a' | 'b') => { const s = portLabel(l, end); return (end === 'a' ? l.fa : l.fb)?.off ? (s + ' éteint').trim() : s }
/** plusieurs cartes sans nom : l'adresse s'écrit au bout de son câble, sinon rien ne dit laquelle va où */
const cardIp = (n: InkEl, f?: Iface) => (f?.ip && !f.name && (n.ifs || []).filter((q) => q.ip).length > 1 ? f.ip : '')
const wide = (n: InkEl) => isSwitch(n) || isRouter(n)
const isRow = (n: InkEl) => wide(n) || addrLines(n).length > 1
/** renseignements cochés « à montrer » en plus du nom et de l'adresse */
function extras(n: InkEl): string[] {
  const o: string[] = [], pv = n.pv || [], p = n.p || {}
  if (pv.includes('gw') && p.gw) o.push('Passerelle ' + p.gw)
  if (pv.includes('role') && p.role) o.push(p.role)
  if (pv.includes('os') && p.os) o.push(p.os)
  if (pv.includes('note') && p.note) o.push(p.note)
  if (pv.includes('dns')) { const d = [...new Set((n.ifs || []).flatMap((f) => dnsList(f.dns)))]; if (d.length) o.push('DNS ' + d.join(', ')) }
  if (pv.includes('routes')) for (const r of n.routes || []) o.push(`${r.net} via ${r.via}`)
  for (const s of n.ssid || []) o.push(`${/^wi-?fi/i.test(s.name) ? '' : 'Wi-Fi '}${s.name}${s.vlan ? ', VLAN ' + s.vlan : ''}`)
  if (pv.includes('mac')) for (const f of n.ifs || []) if (f.mac) o.push('MAC ' + f.mac)
  return o.map((s) => { const L = [...s]; return L.length > 34 ? L.slice(0, 33).join('') + '…' : s })
}

export interface CardText { row: boolean; name: string; ad: [string, string][]; ex: string[] }
const cardText = (g: Graph, n: InkEl, ip: boolean): CardText => ({ row: isRow(n), name: g.name(n), ad: ip ? addrLines(n) : [], ex: ip ? extras(n) : [] })

/** place du couloir entre deux colonnes de machines */
export const LANE = 120
/** les machines d'une même zone branchées sur le même switch, rangées en colonnes */
export const columnKey = (g: Graph, n: InkEl) => { const L = g.linksOf(n), o = L.length === 1 ? g.other(L[0], n) : undefined; return o && isSwitch(o) ? `${o.id}|${n.zn || ''}` : '' }
/** taille de la carte, et place de l'icône dans la carte */
export function cardSize(g: Graph, n: InkEl, look: { ip: boolean }, me: Measure, inCol: (n: InkEl) => boolean = (m) => !!m.sq) {
  const t = cardText(g, n, look.ip), deg = !t.row ? 0 : new Set(g.linksOf(n).map((l, i) => { const o = g.other(l, n); return (inCol(o) && columnKey(g, o)) || i })).size
  if (t.row) {
    const multi = t.ad.length > 1 || (isRouter(n) && t.ad.length > 0 && !!t.ad[0][0])
    const lines = Math.max(multi ? t.ad.length : t.ad.length ? 1 : 0, 0) + t.ex.length
    const w = Math.max(196, deg * 40, 74 + me(t.name, 15, 700), ...t.ad.map(([i, a]) => 74 + (multi && i ? me(i, 12, 600) + 14 : 0) + me(a, 12.5, 400)), ...t.ex.map((s) => 74 + me(s, 12, 400)))
    return { w: Math.ceil(w), h: Math.max(58, 42 + lines * 18 - (lines ? 2 : 0)), ix: 12, iy: 10, is: 38, multi, t }
  }
  const lines = (t.ad.length ? 1 : 0) + t.ex.length
  const w = Math.ceil(Math.max(134, 22 + me(t.name, 13, 700), ...t.ad.map(([, a]) => 22 + me(a, 12.5, 400)), ...t.ex.map((s) => 22 + me(s, 12, 400))))
  return { w, h: 82 + lines * 18, ix: w / 2 - 20, iy: 9, is: 40, multi: false, t }
}
/** taille de l'icône d'un équipement au nouveau style */
export const ICON = 40

/** place qu'il faut au nom et au réseau d'une zone pour tenir côte à côte */
export const zoneMinW = (t: { name: string; net: string }, me: Measure) => me(t.name, 13, 700) + (t.net ? me(t.net, 13, 500) + 12 : 0) + 34

export function layout(doc: InkDoc, kind: (k?: string) => string, layer: Layer = 'all', me: Measure = roughMeasure, hidden: (e: InkEl) => boolean = () => false): Layout {
  const g = new Graph(doc, kind), u = doc.u || 1, look = { ...lookFull(doc), ...LAYERS[layer], layer }
  const l3 = layer === 'ip'
  const NN = g.nodes.filter((n) => n.ns && n.id && !hidden(n) && !(l3 && n.k === 'switch'))
  const B = new Map<string, NodeBox>()
  for (const n of NN) {
    const s = cardSize(g, n, look, me), x = n.x! / u + n.s! / u / 2 - (s.ix + s.is / 2), y = n.y! / u - s.iy
    B.set(n.id!, { x, y, w: s.w, h: s.h, cx: x + s.w / 2, cy: y + s.h / 2 })
  }
  const boxes = [...B]
  // zones : autour de ce qu'elles contiennent (une zone peut en contenir d'autres)
  const zones = g.zones.filter((z) => z.ns && !hidden(z)), zoneB = new Map<string, Box>()
  const kids = (z: InkEl) => zones.filter((q) => q !== z && q.zn === z.id)
  const zt = new Map(zones.map((z) => [z.id!, zoneText(z)]))
  const zbox = (z: InkEl, low: boolean, deep = 0): Box => {
    const minW = zoneMinW(zt.get(z.id!)!, me)
    const M: Box[] = NN.filter((n) => n.zn === z.id).map((n) => B.get(n.id!)!)
    if (deep < 4) for (const k of kids(z)) M.push(zbox(k, false, deep + 1))
    if (!M.length) return { x: Math.min(z.x1!, z.x2!) / u, y: Math.min(z.y1!, z.y2!) / u, w: Math.max(Math.abs(z.x2! - z.x1!) / u, Math.ceil(minW)), h: Math.abs(z.y2! - z.y1!) / u }
    const x = Math.min(...M.map((b) => b.x)) - 16, y = Math.min(...M.map((b) => b.y)) - (low ? 18 : 42)
    return { x, y, w: Math.max(Math.max(...M.map((b) => b.x + b.w)) + 16 - x, minW), h: Math.max(...M.map((b) => b.y + b.h)) + (low ? 42 : 18) - y }
  }
  // câbles à tracer
  const raw: Omit<Edge, 'P' | 'sa' | 'sb'>[] = []
  if (l3) {
    // un switch de niveau 3 relié à un routeur dans un réseau sans cadre : c'est leur câble qui montre le lien
    const pair = new Set<string>(), nets = zones.flatMap((z) => g.zoneNet(z) || []), both = (l: Link) => {
      const k = [l.a.id, l.b.id].sort().join('|'), A = g.addrs(l.a), ok = !pair.has(k) && isRouter(l.a) && isRouter(l.b) && g.addrs(l.b).some((b) => A.some((a) => netOf(a.ip, a.bits) === netOf(b.ip, a.bits)) && !nets.some((z) => netOf(z.net, z.bits) === netOf(b.ip, z.bits)))
      if (ok) pair.add(k)
      return ok
    }
    for (const l of g.links) if (l.c.ns && !hidden(l.c) && B.has(l.a.id!) && B.has(l.b.id!) && (!(isSwitch(l.a) || isSwitch(l.b)) || both(l))) raw.push(edge(l))
    for (const z of zones) {
      const net = g.zoneNet(z)
      if (!net) continue
      const zb = zbox(z, true)
      for (const r of NN) if (isRouter(r)) for (const a of g.addrs(r)) if (netOf(a.ip, net.bits) === netOf(net.net, net.bits)) {
        zoneB.set(z.id!, zb)
        const nb: NodeBox = { ...zb, cx: zb.x + zb.w / 2, cy: zb.y + zb.h / 2 }
        raw.push({ l: { c: { t: 'line' }, a: r, b: z, trunk: false }, id: 'v' + z.id + r.id + a.f.id, a: B.get(r.id!)!, b: nb, zc: z.c, pa: a.f.name || '', pb: '' })
      }
    }
  } else for (const l of g.links) if (l.c.ns && !hidden(l.c) && B.has(l.a.id!) && B.has(l.b.id!)) raw.push(edge(l))
  function edge(l: Link): Omit<Edge, 'P' | 'sa' | 'sb'> {
    const end = (k: 'a' | 'b') => (look.port ? portTag(l, k) || (look.ip ? cardIp(l[k], k === 'a' ? l.fa : l.fb) : '') : '')
    return { l, id: l.c.id || '', el: l.c, a: B.get(l.a.id!)!, b: B.get(l.b.id!)!, pa: end('a'), pb: end('b') }
  }
  const E = routes(raw, boxes, g, !look.auto)
  // le titre d'une zone se met du côté où aucun câble n'entre
  const Z: ZoneBox[] = []
  if (layer !== 'cab') for (const z of zones) {
    const ids = new Set(NN.filter((n) => n.zn === z.id).map((n) => n.id!)), out = (e: Edge) => ids.has(e.l.a.id!) !== ids.has(e.l.b.id!)
    const cnt = (s: Side) => E.filter((e) => out(e) && ((ids.has(e.l.a.id!) && (e.side ? 't' : e.sa) === s) || (ids.has(e.l.b.id!) && (e.side ? 't' : e.sb) === s))).length
    const low = l3 || (!kids(z).length && cnt('t') > cnt('b'))
    if (l3 && !ids.size && !zoneB.has(z.id!)) continue
    Z.push({ z, low, ...zbox(z, low), ...zt.get(z.id!)! })
  }
  Z.sort((p, q) => q.w * q.h - p.w * p.h)
  const T = tags(E, boxes, Z, look, layer, g, zones, me)
  const all: Box[] = [...boxes.map((b) => b[1]), ...Z, ...T, ...E.map((e) => hull(e.P))]
  if (!all.length) all.push({ x: 0, y: 0, w: 0, h: 0 })
  const x0 = Math.min(...all.map((b) => b.x)), y0 = Math.min(...all.map((b) => b.y))
  let x1 = Math.max(...all.map((b) => b.x + b.w)), y1 = Math.max(...all.map((b) => b.y + b.h))
  const legend: Layout['legend'] = [], legendY = y1 + 40
  if (look.leg && E.length && !doc.els.some((e) => e.t === 'legend')) {
    let x = x0 + 2
    const put = (s: string, o: { c: string; w: number; d?: number[]; dbl?: boolean }) => { legend.push({ s, ...o, x }); x += 58 + me(s, 12, 400) }
    for (const t of [...new Set(E.filter((e) => e.el).map((e) => e.el!.cb || 'eth'))]) {
      const c = CABLE_LOOK[t]
      if (c && !(t === 'eth' && look.byV && E.every((e) => !e.el || (e.el.cb || 'eth') !== 'eth' || cableStyle(g, e, look, zones).zone))) put(c.n, c)
    }
    if (look.byV) for (const q of Z) if (E.some((e) => (e.zc === q.z.c && !e.el) || (e.el && cableStyle(g, e, look, zones).zone === q.z))) put(q.name || q.net, { c: q.z.c || '#475069', w: 2.5 })
    if (legend.length) { y1 = legendY + 8; x1 = Math.max(x1, x - 24) }
  }
  return { g, look, B, E, T, Z, legend, legendY, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } }
}
/** couloirs voisins essayés quand celui d'un câble est déjà pris, du plus proche au plus loin */
const SHIFTS = Array.from({ length: 24 }, (_, i) => (i % 2 ? -1 : 1) * 11 * (1 + (i >> 1)))
/**
 * câble entre deux cartes posées à la main (ou de part et d'autre d'un schéma à deux réseaux), plus loin de côté qu'en hauteur : il part vers l'autre par le côté.
 * Des machines alignées sous (ou sur) leur switch gardent toutes leur arrivée par le haut (ou le bas).
 */
function sideways(l: Link, a: NodeBox, b: NodeBox, B: Map<string, NodeBox>, g: Graph, hand: boolean, two: boolean): boolean {
  if (!hand && !two && !l.a.pin && !l.b.pin) return false
  const gap = Math.max(b.x - a.x - a.w, a.x - b.x - b.w), drop = Math.max(b.y - a.y - a.h, a.y - b.y - b.h)
  if (gap < 60 || (gap <= drop && !two)) return false
  // une voisine sur la même rangée, reliée au même équipement
  const row = (hub: InkEl, n: InkEl, m: NodeBox) => g.linksOf(hub).some((x) => {
    const q = g.other(x, hub), o = q !== n && q.id ? B.get(q.id) : undefined
    return !!o && Math.min(o.y + o.h, m.y + m.h) - Math.max(o.y, m.y) > 0 && Math.max(o.x - m.x - m.w, m.x - o.x - o.w) < 130
  })
  return !row(l.a, l.b, b) && !row(l.b, l.a, a)
}
const hull = (P: Pt[]): Box => { const X = P.map((p) => p[0]), Y = P.map((p) => p[1]), x = Math.min(...X), y = Math.min(...Y); return { x, y, w: Math.max(...X) - x, h: Math.max(...Y) - y } }

/** trajets à angle droit : un point de départ par câble, des couloirs séparés, et on contourne les cartes */
function routes(raw: Omit<Edge, 'P' | 'sa' | 'sb'>[], boxes: [string, NodeBox][], g: Graph, hand: boolean): Edge[] {
  const two = !!twoSides(g, g.nodes.filter((n) => n.ns && n.id && !n.lk))
  interface W extends Edge { ap: number; bp: number; ai: number; bi: number; na: number; nb: number }
  const B = new Map(boxes), E: W[] = [], by = new Map<string, { e: W; end: 'a' | 'b'; me: NodeBox; ot: NodeBox; s: Side }[]>()
  const put = (k: string, v: { e: W; end: 'a' | 'b'; me: NodeBox; ot: NodeBox; s: Side }) => { const L = by.get(k); if (L) L.push(v); else by.set(k, [v]) }
  const cols = new Map<string, { w: W; sw: NodeBox; id: string; M: { e: W; b: NodeBox }[] }>()
  for (const r of raw) {
    const { a, b } = r, end = r.l.a.sq && isSwitch(r.l.b) ? 'a' : r.l.b.sq && isSwitch(r.l.a) ? 'b' : undefined
    if (end) {
      const [m, sw, h, id] = end === 'a' ? [a, b, r.l.a, r.l.b.id!] : [b, a, r.l.b, r.l.a.id!], k = columnKey(g, h)
      if (k && m.y - sw.y - sw.h > 44) {
        const e: W = { ...r, side: end, sa: 'b', sb: 'b', P: [], ap: 0, bp: 0, ai: 0, bi: 0, na: 0, nb: 0 }, c = cols.get(k) || { w: e, sw, id, M: [] }
        c.M.push({ e, b: m }); cols.set(k, c); E.push(e)
        continue
      }
    }
    let sa: Side, sb: Side
    if (sideways(r.l, a, b, B, g, hand, two)) { sa = b.cx > a.cx ? 'r' : 'l'; sb = sa === 'r' ? 'l' : 'r' } else if (b.y - a.y - a.h > 44) { sa = 'b'; sb = 't' } else if (a.y - b.y - b.h > 44) { sa = 't'; sb = 'b' } else if (b.cx > a.cx) { sa = 'r'; sb = 'l' } else { sa = 'l'; sb = 'r' }
    const e: W = { ...r, sa, sb, P: [], ap: 0, bp: 0, ai: 0, bi: 0, na: 0, nb: 0 }
    E.push(e)
    put(r.l.a.id + sa, { e, end: 'a', me: a, ot: b, s: sa })
    put(r.l.b.id + sb, { e, end: 'b', me: b, ot: a, s: sb })
  }
  // une colonne ne prend qu'un départ sur son switch
  for (const c of cols.values()) {
    const x = Math.min(...c.M.map((m) => m.b.x)), w = Math.max(...c.M.map((m) => m.b.x + m.b.w)) - x, y = Math.min(...c.M.map((m) => m.b.y))
    c.w = { ...c.M[0].e }
    put(c.id + 'b', { e: c.w, end: 'a', me: c.sw, ot: { x, y, w, h: 1, cx: x + w / 2, cy: y }, s: 'b' })
  }
  const vert = (s: Side) => s === 't' || s === 'b'
  for (const L of by.values()) {
    const v = vert(L[0].s)
    L.sort((p, q) => (v ? p.ot.cx - q.ot.cx : p.ot.cy - q.ot.cy))
    L.forEach((p, i) => {
      const t = (v ? p.me.x : p.me.y) + (v ? p.me.w : p.me.h) * (i + 1) / (L.length + 1)
      if (p.end === 'a') { p.e.na = L.length; p.e.ap = t; p.e.ai = i } else { p.e.nb = L.length; p.e.bp = t; p.e.bi = i }
    })
  }
  for (const e of E) {
    const v = vert(e.sa), lo0 = (m: NodeBox) => (v ? m.x : m.y), len = (m: NodeBox) => (v ? m.w : m.h)
    const fits = (m: NodeBox, t: number) => t >= lo0(m) + 16 && t <= lo0(m) + len(m) - 16
    if (e.na === 1 && e.nb === 1) {
      const lo = Math.max(lo0(e.a), lo0(e.b)) + 16, hi = Math.min(lo0(e.a) + len(e.a), lo0(e.b) + len(e.b)) - 16
      if (lo <= hi) e.ap = e.bp = Math.max(lo, Math.min(hi, v ? e.b.cx : e.b.cy))
    } else if (e.nb === 1 && fits(e.b, e.ap) && Math.abs(e.ap - e.bp) < 40) e.bp = e.ap
    else if (e.na === 1 && fits(e.a, e.bp) && Math.abs(e.ap - e.bp) < 40) e.ap = e.bp
  }
  const hit = (p: Pt, q: Pt, skip: (string | undefined)[]) => boxes.reduce((c, [id, b]) => c + (!skip.includes(id) && Math.max(p[0], q[0]) > b.x - 5 && Math.min(p[0], q[0]) < b.x + b.w + 5 && Math.max(p[1], q[1]) > b.y - 5 && Math.min(p[1], q[1]) < b.y + b.h + 5 ? 1 : 0), 0)
  const segs: [Pt, Pt][] = []
  for (const c of cols.values()) column(c, boxes, hit, segs)
  for (const e of E) {
    if (e.side) continue
    const v = vert(e.sa), k = v ? 1 : 0, skip = [e.l.a.id, e.l.b.id]
    const at = (m: Box, s: Side, t: number): Pt => (s === 'b' ? [t, m.y + m.h] : s === 't' ? [t, m.y] : s === 'r' ? [m.x + m.w, t] : [m.x, t])
    const p = at(e.a, e.sa, e.ap), q = at(e.b, e.sb, e.bp), d = Math.sign(q[k] - p[k]) || 1, gap = Math.abs(q[k] - p[k])
    // rang du couloir, compté depuis le côté qui porte le plus de câbles : pas de croisement entre voisins
    const up = e.na >= e.nb, cnt = up ? e.na : e.nb, ix = up ? e.ai : e.bi, here = up ? p : q, far = up ? q : p
    const off = Math.min(47 + (far[1 - k] < here[1 - k] ? ix : cnt - 1 - ix) * 13, gap * 0.62), near = up ? p[k] + d * off : q[k] - d * off
    const via = (m: number): Pt[] => (Math.abs(p[1 - k] - q[1 - k]) < 1 ? [p, q] : v ? [p, [p[0], m], [q[0], m], q] : [p, [m, p[1]], [m, q[1]], q])
    const cost = (P: Pt[]) => { let c = 0; for (let i = 1; i < P.length; i++) c += hit(P[i - 1], P[i], skip); return c }
    let best: { P: Pt[]; c: number } | null = null
    for (const m of [near, (p[k] + q[k]) / 2, p[k] + d * 26, q[k] - d * 26]) {
      const P = via(m), c = cost(P)
      if (!best || c < best.c) best = { P, c }
      if (!c) break
    }
    if (best!.c) best = around(p, q, v, best!, cost, boxes) // une carte barre la route : on passe à côté
    e.P = apart(best!, cost, segs)
    for (let i = 1; i < e.P.length; i++) segs.push([e.P[i - 1], e.P[i]])
  }
  settle(E, (e, P) => { let c = 0; for (let i = 1; i < P.length; i++) c += hit(P[i - 1], P[i], [e.l.a.id, e.l.b.id]); return c })
  return E
}
/** les câbles d'une colonne : un tronc commun, puis chacun entre par le côté de sa machine */
function column(c: { w: { ap: number; ai: number; na: number }; sw: NodeBox; id: string; M: { e: Edge; b: NodeBox }[] }, boxes: [string, NodeBox][], hit: (p: Pt, q: Pt, skip: (string | undefined)[]) => number, segs: [Pt, Pt][]) {
  const p: Pt = [c.w.ap, c.sw.y + c.sw.h], top = Math.min(...c.M.map((m) => m.b.y)), down = new Map<number, number>()
  const W = c.M.map(({ e, b }) => {
    // la voisine d'en face, dans la même colonne double
    let s = 1, gap = LANE, d = 31
    for (const { b: o } of c.M) if (o !== b && o.y < b.y + b.h && b.y < o.y + o.h) for (const [t, w] of [[1, o.x - b.x - b.w], [-1, b.x - o.x - o.w]]) if (Math.abs(w - LANE) < d) { d = Math.abs(w - LANE); s = t; gap = w }
    const x = Math.round((s > 0 ? b.x + b.w : b.x) + s * gap / 2)
    down.set(x, Math.max(down.get(x) ?? -1e9, b.cy))
    return { e, b, s, x }
  })
  const lane = (y: number, a: number, b: number) => segs.some((s) => Math.abs(s[0][1] - s[1][1]) < 1 && Math.abs(s[0][1] - y) < 9 && Math.max(Math.min(s[0][0], s[1][0]), Math.min(a, b)) < Math.min(Math.max(s[0][0], s[1][0]), Math.max(a, b)) + 6)
  const X = [...down.keys()], off = Math.min(47 + (X[0] < p[0] ? c.w.ai : c.w.na - 1 - c.w.ai) * 13, (top - p[1]) * 0.62), skip = [c.id]
  let best = { c: Infinity, R: [p] }
  const test = (R: Pt[]) => {
    const y = R[R.length - 1][1]
    let n = 0
    for (let i = 1; i < R.length; i++) n += hit(R[i - 1], R[i], skip) + (R[i][1] === R[i - 1][1] && lane(R[i][1], R[i][0], R[i - 1][0]) ? 0.4 : 0)
    for (const [x, z] of down) n += hit([R[R.length - 1][0], y], [x, y], skip) + hit([x, y], [x, z], skip) + (lane(y, R[R.length - 1][0], x) ? 0.4 : 0)
    if (n < best.c) best = { c: n, R }
  }
  for (const s of Array.from({ length: 80 }, (_, i) => (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 13)) { const y = p[1] + off + s; if (best.c && y > p[1] + 18 && y < top - 20) test([p, [p[0], y]]) }
  if (best.c >= 1) for (const x of boxes.flatMap(([, b]) => [b.x - 14, b.x + b.w + 14]).sort((a, b) => Math.abs(a - p[0]) + Math.abs(a - X[0]) - Math.abs(b - p[0]) - Math.abs(b - X[0])).slice(0, 24)) for (const y of [26, 39]) if (best.c) test([p, [p[0], p[1] + y], [x, p[1] + y], [x, top - y - 10]])
  const y = best.R[best.R.length - 1][1]
  for (const { e, b, s, x } of W) {
    const P = [...best.R, [x, y], [x, b.cy], [s > 0 ? b.x + b.w : b.x, b.cy]].filter((q, i, L) => !i || q[0] !== L[i - 1][0] || q[1] !== L[i - 1][1]) as Pt[]
    e.P = e.side === 'a' ? P.reverse() : P
    if (e.side === 'a') e.sa = s > 0 ? 'r' : 'l'; else e.sb = s > 0 ? 'r' : 'l'
    for (let i = 1; i < P.length; i++) segs.push([P[i - 1], P[i]])
  }
}
/** deux câbles ne se superposent pas : chaque tronçon du milieu glisse dans le premier couloir libre à côté du sien */
function apart(best: { P: Pt[]; c: number }, cost: (P: Pt[]) => number, segs: [Pt, Pt][]): Pt[] {
  let P = best.P
  const last = P.length - 1
  for (let i = 1; i < last - 1; i++) {
    // w : l'axe sur lequel ce tronçon glisse ; o : celui qu'il suit
    const w = Math.abs(P[i][0] - P[i + 1][0]) < 1 ? 0 : 1, o = 1 - w
    const taken = (R: Pt[]) => segs.some((s) => Math.abs(s[0][w] - s[1][w]) < 1 && Math.abs(s[0][w] - R[i][w]) < 9
      && Math.max(Math.min(s[0][o], s[1][o]), Math.min(R[i][o], R[i + 1][o])) < Math.min(Math.max(s[0][o], s[1][o]), Math.max(R[i][o], R[i + 1][o])) + 6)
    if (!taken(P)) continue
    // le tronçon d'avant et celui d'après gardent leur sens ; le départ et l'arrivée, au moins 18 de long
    const keeps = (t: number) => [[P[i - 1][w], P[i][w], i === 1], [P[i + 2][w], P[i + 1][w], i + 2 === last]].every(([from, was, end]) => {
      const d = (t - (from as number)) * Math.sign((was as number) - (from as number))
      return end ? d >= 18 : last > 3 || d >= 0
    })
    for (const s of SHIFTS) {
      const R = P.map((r) => [...r] as Pt)
      R[i][w] += s; R[i + 1][w] += s
      if (!keeps(R[i][w]) || taken(R) || cost(R) > best.c) continue
      P = R
      break
    }
  }
  return P
}
/** écart voulu entre deux câbles qui se suivent : confortable, puis de plus en plus serré quand il n'y a plus de place */
const TIGHT = [9, 6, 4]
/**
 * Près d'un switch chargé, `apart` ne trouve pas toujours de couloir. Une fois tous les câbles posés, ceux qui se
 * recouvrent encore glissent à côté, tronçon par tronçon : le départ et l'arrivée le long de leur carte, le reste dans
 * un couloir plus étroit. Un câble qui ne gêne personne ne bouge pas.
 */
function settle(E: Edge[], cost: (e: Edge, P: Pt[]) => number) {
  type Seg = { e: Edge; o0: number; o1: number }
  const at: Map<number, Seg[]>[] = [new Map(), new Map()], axis = (p: Pt, q: Pt) => (Math.abs(p[0] - q[0]) < 1 ? 0 : 1)
  const each = (e: Edge, P: Pt[], f: (L: Map<number, Seg[]>, key: number, s: Seg) => void) => {
    for (let i = 1; i < P.length; i++) { const w = axis(P[i - 1], P[i]), o = 1 - w, a = P[i - 1][o], b = P[i][o]; f(at[w], Math.round(P[i][w]), { e, o0: Math.min(a, b), o1: Math.max(a, b) }) }
  }
  const put = (e: Edge) => each(e, e.P, (L, k, s) => { const q = L.get(k); if (q) q.push(s); else L.set(k, [s]) })
  const drop = (e: Edge) => each(e, e.P, (L, k) => { L.set(k, (L.get(k) ?? []).filter((s) => s.e !== e)) })
  /** longueur partagée avec d'autres câbles à moins de `near` */
  const shared = (P: Pt[], i: number, near: number) => {
    const w = axis(P[i], P[i + 1]), o = 1 - w, a = Math.min(P[i][o], P[i + 1][o]), b = Math.max(P[i][o], P[i + 1][o]), k = Math.round(P[i][w])
    let n = 0
    for (let d = 1 - near; d < near; d++) for (const s of at[w].get(k + d) ?? []) n += Math.max(0, Math.min(b, s.o1) - Math.max(a, s.o0) - 1)
    return n
  }
  const total = (P: Pt[], near: number) => { let n = 0; for (let i = 0; i < P.length - 1; i++) n += shared(P, i, near); return n }
  /** place laissée sur le côté d'une carte pour un départ ou une arrivée */
  const onCard = (b: NodeBox, w: 0 | 1, t: number) => { const lo = w ? b.y : b.x, len = w ? b.h : b.w; return t >= lo + 10 && t <= lo + len - 10 }
  const slide = (e: Edge, i: number) => {
    const P = e.P, last = P.length - 1, w = axis(P[i], P[i + 1]) as 0 | 1, base = cost(e, P)
    let left = total(P, TIGHT[2]), best: Pt[] | null = null
    for (const near of TIGHT) {
      for (let j = 0; j < 60; j++) {
        const R = P.map((r) => [...r] as Pt), t = P[i][w] + (j % 2 ? -1 : 1) * near * (1 + (j >> 1))
        R[i][w] = R[i + 1][w] = t
        if ((!i && !onCard(e.a, w, t)) || (i + 1 === last && !onCard(e.b, w, t))) continue
        // la sortie d'une carte garde au moins 14 de long, dans le même sens
        if ((i === 1 && (t - P[0][w]) * Math.sign(P[1][w] - P[0][w]) < 14) || (i + 2 === last && (t - P[last][w]) * Math.sign(P[last - 1][w] - P[last][w]) < 14)) continue
        if (cost(e, R) > base) continue
        const n = total(R, near)
        if (n < left) { left = n; best = R; if (!n) return best }
      }
      if (best) return best
    }
    return best
  }
  const L = E.filter((e) => !e.side)
  E.forEach(put)
  for (let pass = 0; pass < 4; pass++) {
    let moved = false
    for (const e of L) for (let i = 0; i < e.P.length - 1; i++) {
      drop(e)
      const R = shared(e.P, i, TIGHT[2]) ? slide(e, i) : null
      if (R) { e.P = R; moved = true }
      put(e)
    }
    if (!moved) break
  }
}
/** cinq tronçons : on sort, on longe l'obstacle, on rentre */
function around(p: Pt, q: Pt, v: boolean, best: { P: Pt[]; c: number }, cost: (P: Pt[]) => number, boxes: [string, NodeBox][]) {
  const k = v ? 1 : 0, d = Math.sign(q[k] - p[k]) || 1, m1 = p[k] + d * 24, m2 = q[k] - d * 24
  if (Math.abs(q[k] - p[k]) < 60) return best
  const lanes = boxes.flatMap(([, b]) => (v ? [b.x - 14, b.x + b.w + 14] : [b.y - 14, b.y + b.h + 14]))
    .sort((a, b) => Math.abs(a - p[1 - k]) + Math.abs(a - q[1 - k]) - Math.abs(b - p[1 - k]) - Math.abs(b - q[1 - k]))
  // toutes les places comptent : sur un schéma chargé, les plus proches sont souvent entre deux machines, sous la carte à éviter
  for (const t of new Set(lanes)) {
    const P: Pt[] = v ? [p, [p[0], m1], [t, m1], [t, m2], [q[0], m2], q] : [p, [m1, p[1]], [m1, t], [m2, t], [m2, q[1]], q], c = cost(P)
    if (c < best.c) best = { P, c }
    if (!c) break
  }
  return best
}

/** noms de ports : sur leur câble, à la première place libre */
function tags(E: Edge[], boxes: [string, NodeBox][], Z: ZoneBox[], look: Look, layer: Layer, g: Graph, zones: InkEl[], me: Measure): Tag[] {
  const T: Tag[] = [], ov = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const S = E.flatMap((e) => e.P.slice(1).map((q, i) => { const p = e.P[i]; return { e, x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]) || 1, h: Math.abs(p[1] - q[1]) || 1 } }))
  const titles: Box[] = Z.map((q) => ({ x: q.x + 12, y: q.low ? q.y + q.h - 28 : q.y + 10, w: me(q.name + ' ' + q.net, 13, 700), h: 20 }))
  const cost = (c: Box, e: Edge) => T.filter((t) => ov(c, t)).length * 3 + boxes.filter(([, b]) => ov(c, b)).length * 3 + titles.filter((t) => ov(c, t)).length * 2 + S.filter((s) => s.e !== e && ov(c, s)).length
  const one = (n: InkEl) => (n.ifs || []).length < 2
  // en colonne : le port du switch s'écrit devant la machine
  if (look.port) for (const e of E) if (e.side && (e.side === 'a' ? e.pb : e.pa)) {
    const s = e.side === 'a' ? e.pb : e.pa, P = e.side === 'a' ? e.P : [...e.P].reverse(), w = me(s, 11.5, 500) + 10
    T.push({ x: (P[0][0] + P[1][0]) / 2 - w / 2, y: P[0][1] - 8.5, w, h: 17, s, e })
  }
  if (look.port) for (const e of E) if (!e.side) for (const [s, P] of [[e.pa, e.P], [e.pb, [...e.P].reverse()]] as [string, Pt[]][]) {
    if (!s || /^(eth0?|e0|ens?\d+|nic)$/i.test(s) && one(s === e.pa && P === e.P ? e.l.a : e.l.b)) continue // une seule carte : son nom n'apprend rien
    const w = me(s, 11.5, 500) + 10, h = 17, [p, q] = P, L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L, s0 = uy ? 14 : w / 2 + 6
    let best: (Tag & { k: number }) | undefined
    const at = (x: number, y: number) => {
      const c = { x: x - w / 2, y: y - h / 2, w, h, s, e }, k = cost(c, e)
      if (!best || k < best.k) best = { ...c, k }
      return !k
    }
    for (let d = s0; d <= Math.max(s0, Math.min(L - 6, 130)); d += 9) if (at(p[0] + ux * d, p[1] + uy * d)) break
    // deux textes se toucheraient (switch très chargé) : plus loin sur le même câble, après le premier coude
    const touch = () => T.some((t) => ov({ x: best!.x + 7, y: best!.y, w: w - 14, h }, t)) || boxes.some(([, b]) => ov(best!, b))
    for (let i = 2; i < P.length && touch(); i++) {
      const [a, b] = [P[i - 1], P[i]], n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, m = a[1] === b[1] ? w / 2 + 4 : h / 2 + 4
      for (let d = m; d <= Math.min(n - m, 260); d += 9) if (at(a[0] + (b[0] - a[0]) * d / n, a[1] + (b[1] - a[1]) * d / n)) break
    }
    if (best) T.push(best)
  }
  for (const e of E) {
    const s = layer === 'vlan' && e.l.trunk ? (g.allowed(e.l) ? 'VLAN ' + g.allowed(e.l).split(/[\s,;]+/).join(', ') : 'tous les VLAN') + ([e.l.fa, e.l.fb].map((f) => vlanNum(f?.native)).filter((v) => v && v !== '1').slice(0, 1).map((v) => `, natif ${v}`).join('')) : String(e.el?.lm || '')
    if (!s) continue
    // au milieu du plus long tronçon
    let i = e.side === 'b' ? e.P.length - 1 : 1
    if (!e.side) for (let j = 1; j < e.P.length; j++) if (dist(e.P, j) > dist(e.P, i)) i = j
    const [p, q] = [e.P[i - 1], e.P[i]], w = me(s, 11.5, 500) + 12
    let best: (Tag & { k: number }) | undefined
    for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      const c = { x: p[0] + (q[0] - p[0]) * f - w / 2, y: p[1] + (q[1] - p[1]) * f - 9, w, h: 18, s, e, mid: true }, k = cost(c, e)
      if (!best || k < best.k) best = { ...c, k }
      if (!k) break
    }
    T.push(best!)
  }
  void zones
  return T
}
const dist = (P: Pt[], i: number) => Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])

/** couleur, épaisseur et pointillé d'un câble */
export function cableStyle(g: Graph, e: Edge, look: Look, zones: InkEl[]): { c: string; w: number; d?: number[]; dbl?: boolean; zone?: InkEl } {
  if (!e.el) return { c: e.zc || '#475069', w: 2.6 }
  const cb = e.el.cb || (e.l.trunk ? 'trunk' : 'eth'), s = CABLE_LOOK[cb] || CABLE_LOOK.eth
  if (g.dead(e.l)) return { c: '#9aa1bb', w: s.w, d: [3, 6] }
  if (look.byV && cb === 'eth' && !e.l.trunk) {
    const hz = [e.l.a, e.l.b].filter((n) => !isSwitch(n) && !isRouter(n) && !g.aside(e.l, n)).map((n) => g.zone(n)).find(Boolean)
    const v = [e.l.fa, e.l.fb].map((f) => (f && !f.trunk ? vlanNum(f.vlan) : '')).find(Boolean)
    const z = (v && zones.find((q) => g.zoneVlan(q) === v)) || hz
    if (z?.c) return { c: z.c, w: s.w, zone: z }
  }
  return { c: !e.el.cb && e.el.c && !/^#(1d2033|475069)$/i.test(e.el.c) ? e.el.c : s.c, w: s.w, d: e.el.cb ? s.d : e.el.dash ? [8, 5] : undefined, dbl: s.dbl }
}

const n1 = (n: number) => Math.round(n * 10) / 10
/** tracé aux angles arrondis */
export function rounded(P: Pt[]): string {
  let d = `M${n1(P[0][0])} ${n1(P[0][1])}`
  for (let i = 1; i < P.length - 1; i++) {
    const [a, b, c] = [P[i - 1], P[i], P[i + 1]], l1 = Math.hypot(a[0] - b[0], a[1] - b[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]), r = Math.min(9, l1 / 2, l2 / 2)
    const f = (p: Pt, l: number): Pt => (l ? [b[0] + (p[0] - b[0]) * r / l, b[1] + (p[1] - b[1]) * r / l] : b), s = f(a, l1), t = f(c, l2)
    d += `L${n1(s[0])} ${n1(s[1])}Q${n1(b[0])} ${n1(b[1])} ${n1(t[0])} ${n1(t[1])}`
  }
  const z = P[P.length - 1]
  return d + `L${n1(z[0])} ${n1(z[1])}`
}

export interface Mark { sel?: Set<string>; /** surlignage : trajet suivi, coupures */ dim?: (id: string) => boolean; glow?: Map<string, string> }
export interface Group { kind: 'zone' | 'link' | 'node' | 'tag' | 'legend'; id: string; o?: number; P: Piece[] }

/** les pièces à dessiner, du fond vers le dessus */
export function pieces(L: Layout, mark: Mark = {}): Group[] {
  const out: Group[] = [], { g, look } = L, sel = mark.sel || new Set<string>(), zones = L.Z.map((q) => q.z), dim = (id: string) => (mark.dim?.(id) ? 0.28 : undefined)
  for (const q of L.Z) {
    const c = q.z.c || '#475069', ty = q.low ? q.y + q.h - 15 : q.y + 24, on = sel.has(q.z.id!)
    const P: Piece[] = [{ k: 'rect', x: q.x, y: q.y, w: q.w, h: q.h, r: 12, fill: c, fo: 0.07, stroke: c, so: on ? 1 : 0.4, sw: on ? 2.5 : 1.3 }]
    if (q.name) P.push({ k: 'text', x: q.x + 16, y: ty, s: q.name, fs: 13, fw: 700, fill: c })
    if (q.net) P.push({ k: 'text', x: q.x + q.w - 16, y: ty, s: q.net, fs: 13, fw: 500, fill: c, fo: 0.9, a: 'end' })
    out.push({ kind: 'zone', id: q.z.id!, P, o: dim(q.z.id!) })
  }
  for (const e of L.E) {
    const s = cableStyle(g, e, look, zones), d = rounded(e.P), P: Piece[] = [], glow = mark.glow?.get(e.id)
    if (glow) P.push({ k: 'path', d, stroke: glow, so: 0.32, sw: 15 })
    if (sel.has(e.id)) P.push({ k: 'path', d, stroke: '#4343bf', so: 0.22, sw: 12 })
    const strands = look.layer === 'vlan' && e.l.trunk ? zones.filter((z) => g.zoneVlan(z) && g.carries(e.l, g.zoneVlan(z))) : []
    if (strands.length) {
      P.push({ k: 'path', d, stroke: '#fff', sw: strands.length * 5 + 2 })
      strands.forEach((z, i) => P.push({ k: 'path', d, stroke: z.c || '#475069', sw: 2.6, dx: (i - (strands.length - 1) / 2) * 5 }))
    } else {
      P.push({ k: 'path', d, stroke: s.c, sw: s.w, dash: s.d })
      if (s.dbl) P.push({ k: 'path', d, stroke: '#fff', sw: s.w * 0.32 })
    }
    if (e.el?.t === 'arrow') { P.push(head(e.P, s.c)); if (e.el.hd === 2) P.push(head([...e.P].reverse(), s.c)) }
    out.push({ kind: 'link', id: e.id, P, o: dim(e.id) })
  }
  for (const t of L.T) out.push({ kind: 'tag', id: t.e.id, o: dim(t.e.id), P: [{ k: 'rect', x: t.x, y: t.y, w: t.w, h: t.h, r: 5, fill: '#fff' }, { k: 'text', x: t.x + t.w / 2, y: t.y + 12.5, s: t.s, fs: 11.5, fw: 500, fill: '#4b5170', a: 'middle' }] })
  for (const [id, b] of L.B) {
    const n = g.byId.get(id)!, m = cardSize(g, n, look, () => 0), t = m.t, on = sel.has(id), glow = mark.glow?.get(id), z = g.zone(n)
    const own = n.c && !/^#1d2033$/i.test(n.c) ? n.c : '', c = own || (z?.c && look.byV && !wide(n) ? z.c : wide(n) ? '#4343bf' : '#333a56'), P: Piece[] = []
    P.push({ k: 'rect', x: b.x, y: b.y, w: b.w, h: b.h, r: 11, fill: '#fff', fo: look.card ? 1 : 0, stroke: glow || (on ? '#4343bf' : '#c9cede'), so: look.card || on || glow ? 1 : 0, sw: on || glow ? 2.5 : 1.2 })
    const txt = (x: number, y: number, s: string, fs: number, fw: number, fo?: number, a?: 'middle' | 'end') => P.push({ k: 'text', x, y, s, fs, fw, fill: '#1d2033', fo, a })
    if (t.row) {
      P.push({ k: 'icon', x: b.x + 12, y: b.y + 10, s: 38, el: n, stroke: c })
      const lines = t.ad.length + t.ex.length
      txt(b.x + 62, b.y + (lines ? 26 : 34), t.name, 15, 700)
      let y = b.y + 45
      for (const [i, a] of t.ad) {
        if (m.multi && i) { txt(b.x + 62, y, i, 12, 600, 0.65); txt(b.x + b.w - 12, y, a, 12.5, 400, undefined, 'end') } else txt(b.x + 62, y, a, 12.5, 400, 0.8)
        y += 18
      }
      for (const s of t.ex) { txt(b.x + 62, y, s, 12, 400, 0.7); y += 18 }
    } else {
      P.push({ k: 'icon', x: b.cx - 20, y: b.y + 9, s: 40, el: n, stroke: c })
      txt(b.cx, b.y + 67, t.name, 13, 700, undefined, 'middle')
      let y = b.y + 85
      if (t.ad.length) { txt(b.cx, y, t.ad[0][1], 12.5, 400, 0.8, 'middle'); y += 18 }
      for (const s of t.ex) { txt(b.cx, y, s, 12, 400, 0.7, 'middle'); y += 18 }
    }
    out.push({ kind: 'node', id, P, o: dim(id) })
  }
  if (L.legend.length) {
    const P: Piece[] = [], y = L.legendY
    for (const r of L.legend) {
      const d = `M${n1(r.x)} ${n1(y)}h26`
      P.push({ k: 'path', d, stroke: r.c, sw: r.w, dash: r.d })
      if (r.dbl) P.push({ k: 'path', d, stroke: '#fff', sw: r.w * 0.32 })
      P.push({ k: 'text', x: r.x + 34, y: y + 4, s: r.s, fs: 12, fw: 400, fill: '#4b5170' })
    }
    out.push({ kind: 'legend', id: '', P })
  }
  return out
}
function head(P: Pt[], c: string): Piece {
  const z = P[P.length - 1], p = P[P.length - 2], a = Math.atan2(z[1] - p[1], z[0] - p[0]), q = (t: number) => `${n1(z[0] - Math.cos(a + t) * 13)} ${n1(z[1] - Math.sin(a + t) * 13)}`
  return { k: 'path', d: `M${n1(z[0])} ${n1(z[1])}L${q(0.45)}L${q(-0.45)}Z`, fill: c }
}

/** sans les caractères qu'une image SVG ne sait pas lire, ni les émojis coupés en deux */
const xe = (s: string) => s.replace(/(?![\t\n\r])\p{Cc}|[\uFFFE\uFFFF]/gu, ' ').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;')
const FONT = 'Segoe UI, system-ui, sans-serif'
/** même rendu en SVG ; chaque équipement est repérable (data-n), pour la fiche au survol dans une page web */
export function svgOf(G: Group[], icon: (el: InkEl) => string, u = 1): string {
  const num = (n?: number) => (n == null ? '' : String(Math.round(n * 100) / 100))
  const at = (k: string, v?: string | number) => (v == null || v === '' ? '' : ` ${k}='${v}'`)
  const one = (p: Piece): string => {
    if (p.k === 'rect') return `<rect x='${n1(p.x)}' y='${n1(p.y)}' width='${n1(p.w)}' height='${n1(p.h)}'${at('rx', p.r)} fill='${p.fill || 'none'}'${at('fill-opacity', p.fo)}${p.stroke && p.so !== 0 ? ` stroke='${xe(p.stroke)}'${at('stroke-opacity', p.so)} stroke-width='${num(p.sw)}'` : ''}/>`
    if (p.k === 'path') return `<path d='${p.d}'${p.dx ? ` transform='translate(${num(p.dx)} ${num(p.dx)})'` : ''} fill='${xe(p.fill || 'none')}'${p.stroke ? ` stroke='${xe(p.stroke)}'${at('stroke-opacity', p.so)} stroke-width='${num(p.sw)}' stroke-linecap='round' stroke-linejoin='round'` : ''}${p.dash ? ` stroke-dasharray='${p.dash.join(' ')}'` : ''}/>`
    if (p.k === 'icon') return `<g transform='translate(${n1(p.x)} ${n1(p.y)}) scale(${num(p.s / 64)})' fill='none' stroke='${xe(p.stroke)}' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'>${icon(p.el)}</g>`
    const L = barLine(p.s, p.x, p.y, p.fs, p.fw, p.a, p.fill)
    if (L) return glassSVG(L.pills) + L.words.map((q) => one({ ...p, s: q.s, x: q.x, a: undefined })).join('')
    return `<text x='${n1(p.x)}' y='${n1(p.y)}'${at('text-anchor', p.a)} font-family='${FONT}' font-size='${num(p.fs)}'${p.fw && p.fw !== 400 ? ` font-weight='${p.fw}'` : ''} fill='${p.fill || '#1d2033'}'${at('fill-opacity', p.fo)}>${xe(p.s)}</text>`
  }
  const s = G.map((q) => `<g${q.kind === 'node' ? ` data-n='${xe(q.id)}'` : ''}${at('opacity', q.o)}>${q.P.map(one).join('')}</g>`).join('')
  return u === 1 ? s : `<g transform='scale(${num(u)})'>${s}</g>`
}

/** fixe les zones et leur contenu : à l'ouverture, et quand un ancien dessin passe au nouveau style */
export function settleZones(doc: InkDoc, all = false) {
  const g = new Graph(doc), show = shownIn(doc), Z = g.zones.filter((z) => z.ns), ids = new Set(Z.map((z) => z.id))
  const inside = (n: InkEl, z?: InkEl) => { if (!z) return false; const x = n.x! + n.s! / 2, y = n.y! + n.s! / 2; return x > Math.min(z.x1!, z.x2!) && x < Math.max(z.x1!, z.x2!) && y > Math.min(z.y1!, z.y2!) && y < Math.max(z.y1!, z.y2!) }
  for (const n of g.nodes) {
    // masqué : la zone est serrée autour de ce qui se voit, sans lui ; il y est toujours
    if (!all && n.zn && ids.has(n.zn) && !show(n)) continue
    // rangé dans une zone qui ne l'entoure plus (déplacé par un Trame plus ancien) : on croit ce qu'on voit
    if (!all && n.zn && ids.has(n.zn) && inside(n, g.byId.get(n.zn))) continue
    const z = Z.filter((q) => inside(n, q)).sort((p, q) => Math.abs((p.x2! - p.x1!) * (p.y2! - p.y1!)) - Math.abs((q.x2! - q.x1!) * (q.y2! - q.y1!)))[0]
    if (z) n.zn = z.id; else delete n.zn
  }
  for (const z of Z) if (all || (z.zn && !ids.has(z.zn))) { const o = zoneAround(Z, z); if (o) z.zn = o.id; else delete z.zn }
}
