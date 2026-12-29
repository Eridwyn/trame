/**
 * Le schéma et la configuration tirés d'un tableau de réseau : le même moteur que l'outil Schéma (src/drawing/net),
 * chargé seulement quand on en a besoin. Rien n'est gardé : le tableau est la seule source.
 */
import { genConfig } from '../../drawing/net/config'
import { ficheHtml, ficheOf } from '../../drawing/net/fiche'
import { Graph } from '../../drawing/net/graph'
import { ipOf, maskOf } from './net-rows'
import { ICON, layout, pieces, svgOf, ZONE_COLORS, zoneLabel, type Measure } from '../../drawing/net/look'
import { applyPlaces, tidy } from '../../drawing/net/tidy'
import { guessKind, portName } from '../../drawing/net/texte'
import type { Iface, InkDoc, InkEl } from '../../drawing/net/types'
import { netRows, type NetRow } from './net-rows'
import type { Seen } from './shapes'
import { fold } from './values'

/** nom et tracé des équipements, repris de la bibliothèque de l'outil (legacy/dessin.html, STAMPS) */
const KINDS: Record<string, [string, string]> = {
  pc: ['PC', 'M8 8h48v34H8z M26 42l-2 10 M38 42l2 10 M18 54h28'],
  server: ['Serveur', 'M16 4h32v56H16z M16 18h32 M16 32h32 M16 46h32 M22 11h6 M22 25h6 M22 39h6 M22 53h6 M41 11h1 M41 25h1 M41 39h1 M41 53h1'],
  printer: ['Imprimante', 'M18 6h28v16H18z M8 22h48v24H8z M18 36h28v22H18z M24 44h16 M24 50h12 M48 28h2'],
  switch: ['Switch', 'M4 22h56v20H4z M11 32h3 M19 32h3 M27 32h3 M35 32h3 M43 32h3 M51 32h3 M14 14h36 M44 10l6 4-6 4 M50 50H14 M20 46l-6 4 6 4'],
  router: ['Routeur', 'M6 24a26 9 0 1 0 52 0a26 9 0 1 0-52 0 M6 24v14a26 9 0 0 0 52 0V24 M19 24h9 M25 21l3 3-3 3 M45 24h-9 M39 21l-3 3 3 3'],
  phone: ['Téléphone', 'M21 5h22v54H21z M29 52h6'],
  ap: ['Borne Wi-Fi', 'M12 44h40v10H12z M32 44v-8 M24 28a11 11 0 0 1 16 0 M18 21a19 19 0 0 1 28 0 M12 14a27 27 0 0 1 40 0 M18 49h1 M25 49h1'],
  camera: ['Caméra IP', 'M6 14h38v20H6z M44 20l14-6v20l-14-6 M22 34v18 M12 52h20'],
}
/** les autres icônes de l'outil se dessinent avec la plus proche d'ici */
const LIKE: Record<string, string> = { dc: 'server', vm: 'server', nas: 'server', laptop: 'pc', ipphone: 'phone', firewall: 'router', modem: 'router', l3switch: 'switch', globe: 'router' }
const kindName = (k?: string) => KINDS[k ?? '']?.[0] ?? 'Équipement'
const icon = (e: InkEl) => `<path d='${KINDS[e.k ?? '']?.[1] ?? KINDS.pc[1]}'/>`
const kindOf = (name: string, seen: string | null) => { const k = guessKind(name) ?? seen ?? 'pc'; return KINDS[k] ? k : LIKE[k] ?? 'pc' }

export interface Built { doc: InkDoc; /** équipement du dessin → ses lignes */ rows: Map<string, number[]>; /** zone → une ligne qui s'y trouve, et son VLAN */ zones: Map<string, { row: number; vlan: string }> }
/** le schéma d'un tableau : un équipement par nom, une zone par VLAN (ou par réseau), un câble par port */
export function build(s: Seen): Built {
  const list = netRows(s), els: InkEl[] = [], rows = new Map<string, number[]>(), zones = new Map<string, { row: number; vlan: string }>(), byName = new Map<string, InkEl>(), byZone = new Map<string, InkEl>()
  let n = 0
  const id = (p: string) => p + ++n
  const device = (name: string, kind: string): InkEl => {
    const had = byName.get(fold(name))
    if (had) return had
    const e: InkEl = { t: 'stamp', id: id('n'), k: kind, c: '#1d2033', s: ICON, x: 0, y: 0, ns: 1, p: { name }, pv: ['name', 'ip', 'mask'], ifs: [] }
    byName.set(fold(name), e)
    return e
  }
  const zoneFor = (r: NetRow): InkEl | null => {
    const key = r.vlan || r.net
    if (!key) return null
    let z = byZone.get(key)
    if (!z) {
      z = { t: 'rect', id: id('z'), c: ZONE_COLORS[byZone.size % ZONE_COLORS.length], w: 1.5, f: 1, ns: 1, x1: 0, y1: 0, x2: 200, y2: 140, lb: zoneLabel(r.vlan ? `VLAN ${r.vlan}` : '', r.net) }
      byZone.set(key, z); zones.set(z.id!, { row: r.row, vlan: r.vlan })
    }
    return z
  }
  const hubs = list.filter((r) => r.kind === 'switch'), one = new Set(hubs.map((r) => fold(r.name))).size
  for (const r of list) {
    const e = device(r.name, kindOf(r.name, r.kind)), own = e.k === 'switch'
    rows.set(e.id!, [...(rows.get(e.id!) ?? []), r.row])
    if (own) {
      // une ligne d'un switch : son port et son VLAN, ou son adresse d'administration
      if (r.port) e.ifs!.push({ id: id('i'), name: portName(r.port), vlan: r.vlan || undefined, desc: r.note || undefined })
      if (r.ip) e.ifs!.push({ id: id('i'), name: 'vlan' + (r.vlan || '1'), ip: ipOf(r.ip), mask: maskOf(r.ip) })
      continue
    }
    const z = zoneFor(r)
    if (z && !e.zn) e.zn = z.id
    const card: Iface = { id: id('i'), ...(r.ip ? { ip: ipOf(r.ip), mask: maskOf(r.ip) } : {}) }
    if (r.ip) e.ifs!.push(card)
    // plusieurs switchs dans la liste et aucune colonne « Switch » : on ne sait pas lequel
    const hub = r.on ? device(r.on, 'switch') : one > 1 ? null : one ? device(hubs[0].name, 'switch') : device(r.hub, 'switch')
    if (!hub || hub === e) continue
    const port: Iface | null = r.port || r.vlan ? { id: id('i'), ...(r.port ? { name: portName(r.port) } : {}), ...(r.vlan ? { vlan: r.vlan } : {}) } : null
    if (port) hub.ifs!.push(port)
    els.push({ t: 'line', id: id('l'), ns: 1, c: '#475069', w: 2, a1: hub.id, a2: e.id, x1: 0, y1: 0, x2: 0, y2: 0, cb: 'eth', ...(port ? { i1: port.id, l1: port.name ?? '' } : {}), ...(r.ip ? { i2: card.id } : {}) })
  }
  const doc: InkDoc = { els: [...byZone.values(), ...els, ...byName.values()], nv: 1, lk2: { leg: false } }
  return { doc, rows, zones }
}

let pen: CanvasRenderingContext2D | null | undefined
const measure: Measure = (s, fs, fw) => {
  pen ??= document.createElement('canvas').getContext?.('2d') ?? null
  if (!pen) return s.length * fs * (fw >= 600 ? 0.58 : 0.53)
  pen.font = `${fw} ${fs}px Segoe UI, system-ui, sans-serif`
  return pen.measureText(s).width
}
export interface NetFigure { built: Built; svg: string; w: number; h: number; /** ce qu'est chaque groupe du dessin, dans l'ordre */ parts: { kind: string; id: string }[]; label: string; /** coin haut droit de chaque zone, en % du dessin */ corners: Map<string, { x: number; y: number }>; card(id: string): string }
export function figure(s: Seen, bad: Set<number>): NetFigure {
  const built = build(s), { doc, rows } = built
  applyPlaces(doc, kindName, tidy(doc, kindName, measure), measure)
  const glow = new Map([...rows].filter(([, L]) => L.some((r) => bad.has(r))).map(([id]): [string, string] => [id, '#c62828']))
  const L = layout(doc, kindName, 'all', measure), G = pieces(L, { glow }), b = L.bounds, g = new Graph(doc, kindName), w = Math.round(b.w + 24), h = Math.round(b.h + 24)
  return {
    built, w, h, corners: new Map(L.Z.map((q) => [q.z.id!, { x: ((q.x + q.w - b.x + 12) / w) * 100, y: ((q.y - b.y + 12) / h) * 100 }])), parts: G.map((q) => ({ kind: q.kind, id: q.id })),
    svg: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='${b.x - 12} ${b.y - 12} ${w} ${h}' width='${w}' height='${h}'>${svgOf(G, icon)}</svg>`,
    label: 'Schéma du tableau : ' + g.nodes.map((n) => g.name(n)).join(', '),
    card: (id) => { const n = doc.els.find((e) => e.id === id); return n ? ficheHtml(ficheOf(g, n)) : '' },
  }
}
/** la configuration de chaque switch qui a des ports */
export function configs(s: Seen): { name: string; text: string }[] {
  const { doc } = build(s)
  return doc.els.filter((e) => e.k === 'switch' && e.ifs?.some((f) => f.name && !/^vlan/i.test(f.name))).map((e) => ({ name: e.p!.name!, text: genConfig(doc, e, 'cisco') }))
}
