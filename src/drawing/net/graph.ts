/**
 * Lecture du schéma pour les vérifications, la simulation, le rangement et l'affichage :
 * noms, zones, interfaces aux deux bouts d'un câble, VLAN qui passent.
 *
 * Principe : ce qui n'est pas écrit n'est pas une erreur. Un câble sans précision laisse tout passer ;
 * seule une contradiction écrite (port dans un autre VLAN, trunk qui ne liste pas le VLAN) bloque.
 */
import { isAggregate, isConn, isHost, isOutside, isRouter, isStamp, isSwitch, isVirtual, type Iface, type InkDoc, type InkEl } from './types'
import { ipNum, maskBits, netOf } from './ip'
import { isPrivate, zoneInfo, trunkCarries, logicalVlan, type Zone } from './check'
import { allVlans, nativeOf, vlanList } from './extra'

export const vlanNum = (v?: string) => String(v || '').replace(/\D/g, '')

/** équipements derrière lesquels d'autres machines passent sans changer de réseau */
export const BEHIND = ['ipphone', 'vm']
/** un câble console ou d'alimentation ne transporte pas le réseau */
export const carriesData = (l: { c: InkEl }) => !['console', 'power', 'logic'].includes(l.c.cb || '')

export interface Link { c: InkEl; a: InkEl; b: InkEl; fa?: Iface; fb?: Iface; trunk: boolean }
/** nom du port à un bout du câble. L'étiquette rangée dans le dessin vaut l'adresse quand le port n'a pas de nom (pour un Trame plus ancien) : on ne la répète pas. */
export const portLabel = (l: Link, end: 'a' | 'b') => { const f = l['f' + end as 'fa' | 'fb'], s = l.c[end === 'a' ? 'l1' : 'l2']; return s && s !== f?.ip ? s : f?.name || '' }

/** réglage de VLAN d'un port, en un mot comparable */
export const says = (f?: Iface) => (f?.trunk ? 'trunk ' + (allVlans(f.trunk) ? 'tous' : vlanList(f.trunk).join()) : f && vlanNum(f.vlan) ? 'vlan ' + vlanNum(f.vlan) : '')
/** deux ports ont-ils au moins un VLAN en commun ? (un port sans réglage ne dit pas le contraire) */
const meets = (p?: Iface, q?: Iface) => { const V = [p, q].map((f) => (f?.trunk && !allVlans(f.trunk) ? vlanList(f.trunk) : f && !f.trunk && vlanNum(f.vlan) ? [+vlanNum(f.vlan)] : null)); return !V[0] || !V[1] || V[0].some((v) => V[1]!.includes(v)) }
/** des câbles sans numéro d'agrégat, en paquets d'au moins deux aux mêmes réglages ; un câble tout seul de son côté est une faute, pas un agrégat */
function packs(L: Link[]): Link[][] {
  const a = L[0].a, by = new Map<string, Link[]>()
  for (const l of L) { const k = says(l.a === a ? l.fa : l.fb) + '|' + says(l.a === a ? l.fb : l.fa); by.set(k, [...(by.get(k) || []), l]) }
  return by.size > 1 && [...by.values()].every((P) => P.length > 1) ? [...by.values()] : [L]
}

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
      // le type du câble ne suffit pas quand un port de switch dit lui-même « VLAN 10 » : la configuration suit le port
      const access = [[a, fa], [b, fb]].some(([n, f]) => isSwitch(n as InkEl) && f && vlanNum((f as Iface).vlan))
      const l: Link = { c, a, b, fa, fb, trunk: (c.cb === 'trunk' && !access) || !!fa?.trunk || !!fb?.trunk }
      this.links.push(l)
      for (const n of [a, b]) this.of.set(n, [...(this.of.get(n) || []), l])
    }
  }

  iface = (n: InkEl, id?: string) => (id ? n.ifs?.find((f) => f.id === id) : undefined)
  linksOf = (n: InkEl) => this.of.get(n) || []
  other = (l: Link, n: InkEl) => (l.a === n ? l.b : l.a)
  /** interface de n sur ce câble */
  portOf = (l: Link, n: InkEl) => (l.a === n ? l.fa : l.fb)

  /**
   * Les câbles du même agrégat, celui-ci compris : un réglage vaut pour tous.
   * Dans le doute, le plus petit groupe : régler un câble de trop peut couper des machines.
   */
  mates(from: Link): Link[] {
    // le câble a pu être pris dans une autre lecture du même schéma
    const l = this.links.find((x) => x.c === from.c)
    if (!l) return [from]
    const lag = (x: Link, n: InkEl) => this.portOf(x, n)?.lag || '', tied = (x: Link) => x.c.cb === 'lacp' || !!(x.fa?.lag && x.fb?.lag)
    if (!tied(l)) return [l]
    const pair = this.links.filter((x) => x === l || (tied(x) && [x.a, x.b].includes(l.a) && [x.a, x.b].includes(l.b) && lag(x, l.a) === lag(l, l.a) && lag(x, l.b) === lag(l, l.b)))
    const own = lag(l, l.a) || lag(l, l.b) ? [pair] : packs(pair), mine = own.find((P) => P.includes(l))!
    // une machine reliée à deux switchs : un seul agrégat si tout le dit, un par switch sinon
    const h = [l.a, l.b].find(isHost), o = h && this.other(l, h)
    if (!h || own.length > 1) return mine
    const all = this.links.filter((x) => x === l || (tied(x) && (x.a === h || x.b === h) && lag(x, h) === lag(l, h) && isSwitch(o) === isSwitch(this.other(x, h))))
    const ways = new Set(all.map((x) => this.other(x, h))), at = (x: Link) => this.portOf(x, this.other(x, h)), sets = all.map((x) => says(at(x)))
    const names = new Set((h.ifs || []).filter((f) => isAggregate(f.name)).map((f) => f.name!.toLowerCase().replace(/\.\d+$/, '')))
    const one = ways.size === all.length ? all.every((x) => meets(at(l), at(x))) : new Set(sets).size === 1 && names.size === 1
    return ways.size > 1 && one ? all : mine
  }
  /** deux agrégats dessinés entre les deux mêmes équipements, sans numéro : la configuration en ferait un seul */
  twins(l: Link): Link[][] {
    const P = this.links.filter((x) => x.c.cb === 'lacp' && !x.fa?.lag && !x.fb?.lag && [x.a, x.b].includes(l.a) && [x.a, x.b].includes(l.b))
    return P.includes(l) ? packs(P) : []
  }
  /** ce câble peut-il porter cet agrégat (« Po1 », « bond0 ») de n ? Un numéro écrit sur les ports le dit */
  inLag(n: InkEl, l: Link, name: string): boolean {
    const no = /\d+$/.exec(name)?.[0]
    return !no || !this.linksOf(n).some((x) => this.portOf(x, n)?.lag === no) || this.portOf(l, n)?.lag === no
  }
  private readonly bare = new Map<InkEl, Iface[]>()
  /** ports d'un routeur qui ont chacun leur réseau, mais pas de câble : un câble sans port précisé n'en sert qu'un */
  uncabled(n: InkEl): Iface[] {
    const had = this.bare.get(n)
    if (had) return had
    // une box au-dessus du routeur mène à Internet, sauf si des machines y sont branchées aussi
    const up = (o: InkEl) => isOutside(o) || (o.k === 'modem' && !this.linksOf(o).some((l) => { const t = this.other(l, o); return t !== n && (isHost(t) || isSwitch(t) || t.k === 'ap') }))
    const L = this.linksOf(n).filter((l) => carriesData(l) && !up(this.other(l, n))), free = L.filter((l) => !this.portOf(l, n)), o: Iface[] = []
    // un pare-feu en machine virtuelle a toutes ses cartes derrière un seul trait ; « LAN » et « SERVEURS » sur un trunk ne sont pas des prises
    const virtual = free.some((l) => BEHIND.includes(this.other(l, n).k || '')), plug = free.some((l) => l.trunk) ? /^(?!lan|opt|dmz|wan).*\d$/i : /./
    if (isRouter(n) && !isSwitch(n) && n.k !== 'modem' && free.length && !virtual) {
      const used = (f: Iface) => { const a = ipNum(f.ip); return a != null && this.zones.some((z) => { const w = this.zoneNet(z); return w && netOf(a, w.bits) === netOf(w.net, w.bits) && this.members(z).some((m) => isHost(m) && !this.apart(m, n)) }) }
      const F = (n.ifs || []).filter((f) => f.name && !f.off && !vlanNum(f.vlan) && !/\.\d+$|^(tun|wg|ppp|di|wl|ath|br-)/i.test(f.name) && plug.test(f.name) && !isVirtual(f.name) && !isAggregate(f.name) && !this.linksOf(n).some((l) => this.portOf(l, n) === f) && used(f))
      // le câble vaut d'abord pour l'adresse du VLAN de son port
      const V = free.map((l) => vlanNum(this.portOf(l, this.other(l, n))?.vlan)).filter(Boolean)
      o.push(...[...F].sort((p, q) => +V.includes(this.addrVlan(q.ip)) - +V.includes(this.addrVlan(p.ip))).slice(free.length))
    }
    this.bare.set(n, o)
    return o
  }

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
  /** VLAN du réseau où tombe une adresse, d'après les zones du schéma */
  addrVlan(ip?: string): string {
    const a = ipNum(ip), z = a == null ? undefined : this.zones.find((x) => { const n = this.zoneNet(x); return !!n && !!this.zoneVlan(x) && netOf(a, n.bits) === netOf(n.net, n.bits) })
    return this.zoneVlan(z)
  }
  /** VLAN d'une adresse : celui de sa zone, sinon celui des ports où sont branchées les machines du même réseau, ou de l'interface de routeur qui y répond */
  netVlan(n: InkEl, f: Iface): string {
    const own = vlanNum(f.vlan) || this.addrVlan(f.ip), a = ipNum(f.ip), b = maskBits(f.mask) ?? 24
    if (own || a == null) return own
    const V = new Set(this.nodes.filter((m) => m !== n && !this.apart(m, n)).flatMap((m) => this.addrs(m).filter((x) => netOf(x.ip, b) === netOf(a, b)).map((x) => (isHost(m) ? this.portVlan(m, x.f) : this.ifVlan(x.f)))).filter(Boolean))
    return V.size === 1 ? [...V][0] : ''
  }
  /** VLAN que sert une borne ou un hyperviseur : ses réseaux Wi-Fi ou ses machines, et sa propre adresse. « » : un réseau Wi-Fi sans VLAN, donc sans étiquette */
  serves(o: InkEl): string[] {
    const own = (o.ifs || []).filter((f) => ipNum(f.ip) != null && !/\.\d+$/.test(f.name || '')).map((f) => this.netVlan(o, f)).filter(Boolean), away = (v: string) => !own.length && this.addrs(o).length > 0 && this.zones.some((z) => this.zoneVlan(z) === v && !!this.zoneNet(z))
    // sans étiquette, un réseau Wi-Fi sort avec l'adresse de la borne
    if (o.k === 'ap') return [...new Set([...(o.ssid || []).filter((s) => s.name || s.vlan).map((s) => vlanNum(s.vlan) || own[0] || ''), ...own, ...((o.ssid || []).some((s) => away(vlanNum(s.vlan))) ? [''] : [])])]
    const guests = this.linksOf(o).filter(carriesData).map((l) => this.other(l, o)).filter(isHost)
    return o.k === 'vm' ? [...new Set([...guests.map((m) => this.vlan(m)), ...own].filter(Boolean))] : []
  }
  /** ce câble part d'une carte que la machine a dans un autre réseau que sa zone (le stockage d'un hyperviseur) : le VLAN de la zone n'est pas le sien */
  aside(l: Link, n: InkEl): boolean {
    const w = this.zoneNet(this.zone(n)), a = ipNum(this.portOf(l, n)?.ip), inside = (ip: number) => netOf(ip, w!.bits) === netOf(w!.net, w!.bits)
    return !!w && a != null && !inside(a) && this.addrs(n).some((x) => inside(x.ip))
  }
  /**
   * VLAN d'un port de switch qui n'en dit pas, d'après ce qui est au bout de son câble. Vide : on ne sait pas, ou il y en a plusieurs.
   * La configuration s'en sert : sans lui, le port resterait dans le VLAN 1 alors que la simulation laisse passer.
   */
  quietVlan(l: Link, n: InkEl): string {
    const o = this.other(l, n), q = this.portOf(l, o), one = (V: string[]) => { const S = new Set(V.filter(Boolean)); return S.size === 1 ? [...S][0] : '' }
    if (!carriesData(l)) return ''
    if (isSwitch(o)) return q?.ip || q?.trunk ? '' : vlanNum(q?.vlan)
    // plusieurs VLAN derrière ce câble : il faut un trunk, et rien à deviner
    if (this.serves(o).length > 1) return ''
    const L = this.linksOf(o).filter(carriesData), F = (o.ifs || []).filter((f) => ipNum(f.ip) != null && !/\.\d+$/.test(f.name || ''))
    // la carte de ce câble ; à défaut, celles qui n'ont pas de câble à elles (une adresse sur « bond0 » ou « vmbr0 » sort par les cartes)
    const mine = q?.ip ? [q] : F.filter((f) => !L.some((x) => this.portOf(x, o) === f)), said = one(mine.map((f) => this.netVlan(o, f)))
    if (isHost(o)) return (L.length > 1 && q?.ip && said) || (this.aside(l, o) ? '' : this.zoneVlan(this.zone(o))) || said || (BEHIND.includes(o.k || '') ? one(L.filter((x) => x !== l).map((x) => this.zoneVlan(this.zone(this.other(x, o))))) : '')
    if (o.k === 'ap') return one((o.ssid || []).map((s) => vlanNum(s.vlan))) || said || one(L.filter((x) => x !== l).map((x) => this.zoneVlan(this.zone(this.other(x, o)))))
    return isRouter(o) && !(o.ifs || []).some((f) => q?.name && f.name?.startsWith(q.name + '.')) ? said : ''
  }
  /** câble entre deux switchs dont rien ne dit le réglage, dans un schéma à VLAN : il les laisse tous passer, comme dans la simulation */
  quietTrunk(l: Link): boolean {
    return isSwitch(l.a) && isSwitch(l.b) && carriesData(l) && ![l.fa, l.fb].some((f) => f?.ip || f?.dhcp || vlanNum(f?.vlan)) && this.hasVlans()
  }
  private vlans?: boolean
  private hasVlans = () => (this.vlans ??= this.zones.some((z) => !!this.zoneVlan(z)) || this.nodes.some((n) => (n.ifs || []).some((f) => !!vlanNum(f.vlan) || !!f.trunk || /^vlan\s*\d/i.test(f.name || ''))))
  members = (z: InkEl) => this.nodes.filter((n) => this.zone(n) === z)

  /** VLAN dit par le port de switch où arrive cette machine, directement ou derrière un téléphone ou un hyperviseur */
  private portVlan(n: InkEl, f?: Iface, from?: InkEl): string {
    for (const l of this.linksOf(n)) {
      const o = this.other(l, n), p = this.portOf(l, o), mine = this.portOf(l, n)
      if (o === from || !carriesData(l) || (f && mine && mine !== f && this.linksOf(n).some((x) => this.portOf(x, n) === f))) continue
      if (isSwitch(o) && p && !p.trunk) { const v = (n.k === 'ipphone' && !from && vlanNum(p.voice)) || vlanNum(p.vlan); if (v) return v }
      // un hyperviseur a souvent une carte pour lui et une pour ses machines : elles sont dans celui de ses VLAN où on les a rangées, sinon derrière la carte sans adresse
      if (!from && o.k === 'vm' && !this.linksOf(o).some((x) => x.trunk && this.other(x, o) !== n)) {
        const up = this.linksOf(o).flatMap((x) => { const s = this.other(x, o), q = this.portOf(x, s), v = isSwitch(s) && q && !q.trunk && carriesData(x) ? vlanNum(q.vlan) : ''; return v ? [{ v, own: !!this.portOf(x, o)?.ip }] : [] }), z = this.zoneVlan(this.zone(n))
        if (new Set(up.map((x) => x.v)).size > 1) return (up.find((x) => x.v === z) || up.find((x) => !x.own) || up[0]).v
      }
      // un hyperviseur relié par un trunk étiquette ses machines : le VLAN de sa carte d'administration n'est pas le leur
      if (!from && BEHIND.includes(o.k || '') && !(o.k === 'vm' && this.linksOf(o).some((x) => x.trunk && this.other(x, o) !== n))) { const v = this.portVlan(o, undefined, n); if (v) return v }
      if (o.k === 'ap' && o.ssid?.length === 1 && vlanNum(o.ssid[0].vlan)) return vlanNum(o.ssid[0].vlan)
    }
    return ''
  }
  /** VLAN d'une machine (ou d'une de ses cartes) : celui de son port, celui de sa carte, sinon celui de sa zone (vide : on ne sait pas) */
  vlan(n: InkEl, f?: Iface): string {
    // au bout d'un trunk, une carte qui a une adresse est dans le VLAN de ce réseau, pas dans celui d'une autre carte ni de la zone
    // une adresse écrite sur un pont ou un agrégat sort par le câble qui mène à son VLAN
    // « vmbr0.50 », « eth0.10 » : la carte dit elle-même son VLAN, quelle que soit la zone où l'on a rangé la machine
    if (f?.name && /\.\d+$/.test(f.name) && isHost(n)) { const own = logicalVlan(f); if (own) return own }
    const L = this.linksOf(n).filter(carriesData), mine = f?.ip ? L.filter((l) => this.portOf(l, n) === f) : [], v = f?.ip && !vlanNum(f.vlan) && !isSwitch(n) ? this.addrVlan(f.ip) : ''
    const tag = v && (mine.length ? mine.some((l) => l.trunk) : L.length > 1 && L.some((l) => { const o = this.other(l, n); return l.trunk || (isSwitch(o) && vlanNum(this.portOf(l, o)?.vlan) === v) }))
    return tag ? v : this.portVlan(n, f) || (f ? [f] : n.ifs || []).map((x) => (x.trunk ? '' : vlanNum(x.vlan))).find(Boolean) || this.zoneVlan(this.zone(n))
  }
  /** port éteint à un bout du câble */
  dead = (l: Link) => ([[l.a, l.fa], [l.b, l.fb]] as const).find(([, f]) => f?.off)

  /**
   * Chemin d'un routeur jusqu'à Internet sans passer par un autre routeur : câble direct, modem ou boîtier fibre sans adresse,
   * et switch si la passerelle `gw` est publique ou l'adresse donnée par l'opérateur (DHCP).
   */
  wayOut(n: InkEl, gw: number | null, cut: (id?: string) => boolean = () => false): { l: Link; from: InkEl; to: InkEl }[] | null {
    const wide = gw != null ? !isPrivate(gw) : (n.ifs || []).some((f) => f.dhcp), prev = new Map<InkEl, { l: Link; from: InkEl; v: string } | null>([[n, null]]), q = [n]
    while (q.length) {
      const x = q.shift()!, v = prev.get(x)?.v || ''
      for (const l of this.linksOf(x)) {
        const t = this.other(l, x), p = this.portOf(l, n), a = x === n ? ipNum(p?.ip) : null, bits = maskBits(p?.mask) ?? 24
        if (prev.has(t) || !carriesData(l) || cut(l.c.id) || cut(t.id) || this.dead(l) || !this.carries(l, v)) continue
        if (a != null && gw != null && bits < 32 && netOf(a, bits) !== netOf(gw, bits)) continue
        const sw = isSwitch(t) ? this.portOf(l, t) : isSwitch(x) ? this.portOf(l, x) : undefined
        prev.set(t, { l, from: x, v: v || (sw && !sw.trunk ? vlanNum(sw.vlan) : '') })
        if (isOutside(t)) { const o = []; for (let y = t, s = prev.get(y); s; y = s.from, s = prev.get(y)) o.unshift({ l: s.l, from: s.from, to: y }); return o }
        if (t.k === 'modem' ? !(t.ifs || []).some((f) => ipNum(f.ip) != null) : wide && (isSwitch(t) || t.k === 'rj45')) q.push(t)
      }
    }
    return null
  }
  private sites?: Map<InkEl, { id: number; out: boolean }>
  /** réseau relié d'un seul tenant, Internet non compris : deux sites peuvent avoir les mêmes adresses privées */
  site(n: InkEl): { id: number; out: boolean } {
    if (!this.sites) {
      this.sites = new Map()
      let id = 0
      for (const s of this.nodes) {
        if (this.sites.has(s) || isOutside(s)) continue
        const o = { id: ++id, out: false }, q = [s]
        this.sites.set(s, o)
        while (q.length) { const x = q.pop()!; for (const l of this.linksOf(x)) { const t = this.other(l, x); if (isOutside(t)) o.out = true; else if (!this.sites.has(t)) { this.sites.set(t, o); q.push(t) } } }
      }
    }
    return this.sites.get(n) || { id: 0, out: true }
  }
  /** deux équipements qui ne se rejoignent que par Internet */
  apart = (a: InkEl, b: InkEl) => { const p = this.site(a), q = this.site(b); return p.id !== q.id && p.out && q.out }

  /** VLAN autorisés sur un trunk, tels qu'écrits (vide : tous) */
  allowed = (l: Link) => [l.fa?.trunk, l.fb?.trunk].find((t) => t && !/tous|all/i.test(t)) || ''

  /** VLAN natif différent aux deux bouts d'un trunk entre switchs : ce VLAN part sans étiquette d'un côté, et arrive dans un autre */
  nativeOdd(l: Link, v?: string): boolean {
    if (!l.trunk || !isSwitch(l.a) || !isSwitch(l.b) || !l.fa || !l.fb) return false
    const a = nativeOf(l.fa), b = nativeOf(l.fb)
    return a !== b && (!v || v === a || v === b)
  }
  /** ce câble laisse-t-il passer ce VLAN ? */
  carries(l: Link, v: string): boolean {
    if (!v) return true
    if (l.trunk) return !this.nativeOdd(l, v) && [l.fa, l.fb].every((f) => !f?.trunk || trunkCarries(f, v) || vlanNum(f.native) === v)
    for (const [n, f] of [[l.a, l.fa], [l.b, l.fb]] as const) if (isSwitch(n) && f && vlanNum(f.vlan) && vlanNum(f.vlan) !== v && vlanNum(f.voice) !== v) return false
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
