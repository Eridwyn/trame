/**
 * Lecture du schéma pour les vérifications, la simulation, le rangement et l'affichage :
 * noms, zones, interfaces aux deux bouts d'un câble, VLAN qui passent.
 *
 * Principe : ce qui n'est pas écrit n'est pas une erreur. Un câble sans précision laisse tout passer ;
 * seule une contradiction écrite (port dans un autre VLAN, trunk qui ne liste pas le VLAN) bloque.
 */
import { isConn, isStamp, isSwitch, type Iface, type InkDoc, type InkEl } from './types'
import { ipNum, maskBits, netOf } from './ip'
import { zoneInfo, trunkCarries, logicalVlan, type Zone } from './check'

export const vlanNum = (v?: string) => String(v || '').replace(/\D/g, '')

export interface Link { c: InkEl; a: InkEl; b: InkEl; fa?: Iface; fb?: Iface; trunk: boolean }
/** nom du port à un bout du câble. L'étiquette rangée dans le dessin vaut l'adresse quand le port n'a pas de nom (pour un Trame plus ancien) : on ne la répète pas. */
export const portLabel = (l: Link, end: 'a' | 'b') => { const f = l['f' + end as 'fa' | 'fb'], s = l.c[end === 'a' ? 'l1' : 'l2']; return s && s !== f?.ip ? s : f?.name || '' }

export class Graph {
  readonly nodes: InkEl[]
  readonly links: Link[] = []
  readonly zones: InkEl[]
  readonly byId = new Map<string, InkEl>()
  private readonly of = new Map<InkEl, Link[]>()
  private readonly zi = new Map<string, Zone>()

  constructor(readonly doc: InkDoc, readonly kindName: (k?: string) => string = (k) => k || '?') {
    this.nodes = doc.els.filter(isStamp)
    for (const e of doc.els) if (e.id) this.byId.set(e.id, e)
    this.zones = doc.els.filter((z) => z.t === 'rect' && !!z.id && !!z.lb && z.sh !== 'dia')
    for (const z of this.zones) this.zi.set(z.id!, zoneInfo(z))
    for (const c of doc.els) {
      if (!isConn(c) || !c.a1 || !c.a2) continue
      const a = this.byId.get(c.a1), b = this.byId.get(c.a2)
      if (!a || !b || a === b || !isStamp(a) || !isStamp(b)) continue
      const fa = this.iface(a, c.i1), fb = this.iface(b, c.i2)
      const l: Link = { c, a, b, fa, fb, trunk: c.cb === 'trunk' || !!fa?.trunk || !!fb?.trunk }
      this.links.push(l)
      for (const n of [a, b]) this.of.set(n, [...(this.of.get(n) || []), l])
    }
  }

  iface = (n: InkEl, id?: string) => (id ? n.ifs?.find((f) => f.id === id) : undefined)
  linksOf = (n: InkEl) => this.of.get(n) || []
  other = (l: Link, n: InkEl) => (l.a === n ? l.b : l.a)
  /** interface de n sur ce câble */
  portOf = (l: Link, n: InkEl) => (l.a === n ? l.fa : l.fb)

  name(n?: InkEl): string {
    if (!n) return '?'
    const lb = String(n.lb || '').split('\n')[0].replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/g, '').replace(/[\s\-–—:|,(]+$/, '').trim()
    return n.p?.name || lb || this.kindName(n.k)
  }

  /** zone de l'équipement : celle qu'il porte, sinon la plus petite qui l'entoure */
  zone(n: InkEl): InkEl | undefined {
    const z = n.zn ? this.byId.get(n.zn) : undefined
    if (z && this.zones.includes(z)) return z
    return zoneAround(this.zones, n)
  }
  zoneNet = (z?: InkEl) => { const i = z?.id ? this.zi.get(z.id) : undefined; return i && i.net != null && i.bits != null ? { net: i.net, bits: i.bits } : null }
  zoneVlan = (z?: InkEl): string => (z?.id && this.zi.get(z.id)?.vlan) || ''
  members = (z: InkEl) => this.nodes.filter((n) => this.zone(n) === z)

  /** VLAN d'une machine : celui de son port, celui de sa carte, sinon celui de sa zone (vide : on ne sait pas) */
  vlan(n: InkEl): string {
    for (const l of this.linksOf(n)) {
      const o = this.other(l, n), p = this.portOf(l, o)
      if (isSwitch(o) && p && !p.trunk && vlanNum(p.vlan)) return vlanNum(p.vlan)
    }
    return (n.ifs || []).map((f) => (f.trunk ? '' : vlanNum(f.vlan))).find(Boolean) || this.zoneVlan(this.zone(n))
  }

  /** VLAN autorisés sur un trunk, tels qu'écrits (vide : tous) */
  allowed = (l: Link) => [l.fa?.trunk, l.fb?.trunk].find((t) => t && !/tous|all/i.test(t)) || ''

  /** ce câble laisse-t-il passer ce VLAN ? */
  carries(l: Link, v: string): boolean {
    if (!v) return true
    if (l.trunk) return [l.fa, l.fb].every((f) => !f?.trunk || trunkCarries(f, v))
    for (const [n, f] of [[l.a, l.fa], [l.b, l.fb]] as const) if (isSwitch(n) && f && vlanNum(f.vlan) && vlanNum(f.vlan) !== v) return false
    return true
  }

  /** adresses de l'équipement : interface, valeur, et taille du réseau si on la connaît */
  addrs(n: InkEl) {
    const z = this.zoneNet(this.zone(n))
    return (n.ifs || []).flatMap((f) => {
      const ip = ipNum(f.ip)
      if (ip == null) return []
      const own = maskBits(f.mask)
      return [{ f, ip, bits: own ?? (z && netOf(ip, z.bits) === netOf(z.net, z.bits) ? z.bits : 24), sure: own != null }]
    })
  }
  /** VLAN d'une adresse de routeur (sous-interface, SVI) */
  ifVlan = (f: Iface) => (f.trunk ? '' : logicalVlan(f))
}

const box = (z: InkEl) => ({ x: Math.min(z.x1!, z.x2!), y: Math.min(z.y1!, z.y2!), X: Math.max(z.x1!, z.x2!), Y: Math.max(z.y1!, z.y2!) })
const area = (z: InkEl) => Math.abs((z.x2! - z.x1!) * (z.y2! - z.y1!))

/** la plus petite zone autour d'une icône (ou d'une autre zone) */
export function zoneAround(zones: InkEl[], n: InkEl): InkEl | undefined {
  const zone = n.t === 'rect', b = zone ? box(n) : null
  const cx = b ? (b.x + b.X) / 2 : (n.x || 0) + (n.s || 0) / 2, cy = b ? (b.y + b.Y) / 2 : (n.y || 0) + (n.s || 0) / 2
  return zones.filter((z) => {
    if (z === n || (zone && area(z) <= area(n) * 1.05)) return false
    const q = box(z)
    return cx > q.x && cx < q.X && cy > q.y && cy < q.Y
  }).sort((p, q) => area(p) - area(q))[0]
}
