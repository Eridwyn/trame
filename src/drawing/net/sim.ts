/**
 * « A joint B ? » et « Et si je coupe ? » : on suit la trame de port en port, puis de routeur en routeur, puis la réponse.
 *
 * Calculé à partir du schéma seul. Pas pris en compte : pare-feu et ACL, NAT, Spanning Tree, routage dynamique.
 * Ce qui n'est pas précisé sur un câble ou un port est supposé passer.
 */
import { isAggregate, isHost, isLoop, isOutside, isRouter, isSwitch, isVirtual, type Iface, type InkEl } from './types'
import { ipNum, ipStr, netOf } from './ip'
import { isPrivate } from './check'
import { BEHIND, Graph, carriesData, type Link } from './graph'
import { toL3, fixGateway, fixMask, fixNative, fixTrunk, gatewayOf, type Fix } from './fix'
import { linkDown, rival } from './relais'
import { VR_NAME, dropOf, nativeOf, netText, prioOf, routesOf } from './extra'

export interface Hop { l: Link; from: InkEl; to: InkEl; vlan: string; tag: boolean; /** équipements qui s'échangent la trame (adresses MAC) */ mf: string; mt: string; src: string; dst: string }
export interface Step { t: string; /** nombre de sauts déjà faits */ h: number }
export interface Trace { ok: boolean; hops: Hop[]; steps: Step[]; /** équipement ou câble où ça bloque */ at?: string; why?: string; fix?: Fix; /** ça passe, à condition que ce routeur fasse du NAT (dit dans `why`) */ nat?: string; /** routeurs traversés, dans l'ordre */ via?: InkEl[] }
/** une adresse d'un équipement ; `auto` : donnée par le DHCP, on ne la connaît pas */
interface Addr { f: Iface; ip: number; bits: number; auto?: boolean }
type Leg = { l: Link; from: InkEl; to: InkEl }

const isSvi = (f?: Iface) => (isVirtual(f?.name) || /^bvi/i.test(f?.name || ''))

export class Sim {
  constructor(readonly g: Graph, readonly off: Set<string> = new Set(), /** cartes de secours dont on suppose le lien suivi */ private readonly watch: Map<Iface, string> = new Map()) {}
  /** priorité du moment : elle baisse quand le lien suivi est tombé */
  private level(n: InkEl, f: Iface) {
    const w = this.watch.get(f), p = w || f.vtrk
    return prioOf(f) - (p && linkDown(this.g, n, p, this.off) ? (w ? 1000 : dropOf(f)) : 0)
  }
  private nm = (n: InkEl) => this.g.name(n)
  private cut = (id?: string) => !!id && this.off.has(id)
  /** laisse passer une trame d'un câble à l'autre sans la router */
  private relay(n: InkEl, i: Link, o: Link) {
    if (isSwitch(n)) return ![i, o].some((l) => { const f = this.g.portOf(l, n); return f && ipNum(f.ip) != null && !isSvi(f) })
    if (n.k === 'ap' || n.k === 'rj45' || BEHIND.includes(n.k || '')) return true
    // une box est aussi un petit switch, côté maison
    if (n.k !== 'modem' || [i, o].some((l) => isOutside(this.g.other(l, n)))) return false
    const [p, q] = [i, o].map((l) => this.g.portOf(l, n))
    return !(p && q && p !== q && ipNum(p.ip) != null && ipNum(q.ip) != null)
  }
  /** ce câble arrive-t-il sur l'interface qui porte cette adresse ? (sous-interface et interface de VLAN comprises) */
  private uses(n: InkEl, l: Link, f?: Iface): boolean {
    const p = this.g.portOf(l, n)
    if (f && !p) return !this.g.uncabled(n).includes(f)
    if (!f || !p || p === f || isSvi(f) || (p.name && f.name?.toLowerCase().startsWith(p.name.toLowerCase() + '.'))) return true
    if (isHost(n) && this.elsewhere(n, l, f)) return false
    if (n.k === 'modem' || BEHIND.includes(n.k || '')) return ipNum(p.ip) == null
    // sous-interface d'un agrégat (« Po1.10 », « bond0.30 ») : par chacun de ses câbles
    const base = /^(.+)\.\d+$/.exec(f.name || '')?.[1]
    if (base && isAggregate(base)) {
      const P = this.g.linksOf(n).map((x) => this.g.portOf(x, n))
      return ipNum(p.ip) == null && !P.some((x) => x?.name?.toLowerCase() === base.toLowerCase()) && this.g.inLag(n, l, base)
    }
    // « Gi0/1 » porte des sous-interfaces : l'adresse de « Gi0/0 » n'y passe pas (un pont « br-lan », si)
    if (isRouter(n) && p.name && f.name && !isAggregate(f.name) && !/^br-/i.test(f.name) && n.ifs!.some((x) => x.name?.toLowerCase().startsWith(p.name!.toLowerCase() + '.'))) return false
    return ipNum(p.ip) == null && !/\.\d+$/.test(f.name || '') && !this.g.linksOf(n).some((x) => x !== l && this.g.portOf(x, n) === f)
  }

  /** ce câble mène au VLAN d'une autre adresse de la machine, et un autre câble au VLAN de celle-ci : chaque agrégat a le sien */
  private elsewhere(n: InkEl, l: Link, f: Iface): boolean {
    const v = this.g.addrVlan(f.ip)
    if (!v || this.g.carries(l, v)) return false
    const W = (n.ifs || []).filter((x) => x !== f && x.ip).map((x) => this.g.addrVlan(x.ip)).filter((w) => w && w !== v)
    return W.some((w) => this.g.carries(l, w)) && this.g.linksOf(n).some((x) => x !== l && carriesData(x) && this.g.carries(x, v))
  }

  /** chemin de niveau 2 de a à b dans un VLAN (vide : inconnu, tout passe) ; `fa` et `fb` : interfaces de départ et d'arrivée */
  l2(a: InkEl, b: InkEl, v: string, fa?: Iface, fb?: Iface): { path: Leg[]; bad?: Link; dead?: Link; port?: Link } | null {
    const run = (ok: (l: Link) => boolean, strict = true, live = true): Leg[] | null => {
      const prev = new Map<InkEl, Leg | null>([[a, null]]), q = [a]
      while (q.length) {
        const n = q.shift()!, s = prev.get(n)
        for (const l of this.g.linksOf(n)) {
          const t = this.g.other(l, n)
          if (prev.has(t) || !carriesData(l) || this.cut(l.c.id) || this.cut(t.id) || !ok(l) || (live && this.g.dead(l))) continue
          if (s && !this.relay(n, s.l, l)) continue
          if (strict && ((n === a && !this.uses(a, l, fa)) || (t === b && !this.uses(b, l, fb)))) continue
          prev.set(t, { l, from: n, to: t })
          if (t === b) { const o: Leg[] = []; let x = prev.get(b); while (x) { o.unshift(x); x = prev.get(x.from) } return o }
          q.push(t)
        }
      }
      return null
    }
    const pass = (l: Link) => this.g.carries(l, v), p = run(pass)
    if (p) return { path: p }
    const until = (w: Leg[], bad: (l: Link) => boolean) => { const i = w.findIndex((s) => bad(s.l)); return i < 0 ? null : { path: w.slice(0, i), l: w[i].l } }
    let w = run(() => true), u = w && until(w, (l) => !pass(l))
    if (u) return { path: u.path, bad: u.l }
    w = run(() => true, true, false); u = w && until(w, (l) => !!this.g.dead(l))
    if (u) return { path: u.path, dead: u.l }
    w = run(() => true, false); u = w && until(w, (l) => [[a, fa], [b, fb]].some(([n, f]) => (l.a === n || l.b === n) && !this.uses(n as InkEl, l, f as Iface)))
    return u ? { path: u.path, port: u.l } : null
  }

  /** adresses d'une machine, celle que le DHCP lui donnerait comprise */
  private addrs(n: InkEl): Addr[] {
    const L: Addr[] = this.g.addrs(n).filter((a) => !a.f.off)
    if (L.length || !isHost(n)) return L
    const f = (n.ifs || []).find((x) => x.dhcp && !x.off), z = this.g.zoneNet(this.g.zone(n))
    if (!f || !z || z.bits > 30) return L
    return [{ f, ip: netOf(z.net, z.bits) + Math.max(1, 2 ** (32 - z.bits) - 3 - (this.g.nodes.indexOf(n) % Math.max(1, 2 ** (32 - z.bits) - 4))), bits: z.bits, auto: true }]
  }
  /** passerelle écrite, ou donnée par le DHCP */
  private gwOf(n: InkEl) { const r = routesOf(n).find((x) => !x.bits); return n.p?.gw || (r && ipStr(r.via)) || ((n.ifs || []).some((f) => f.dhcp) && isHost(n) ? gatewayOf(this.g, this.g.zone(n)) : '') }
  /** VLAN dans lequel sort une adresse : celui de l'interface, sinon celui de la machine ou de la zone de ce réseau */
  private vlanAt(n: InkEl, a: Addr, peer?: InkEl, pf?: Iface): string {
    const own = isRouter(n) || isSwitch(n) ? this.g.ifVlan(a.f) : this.g.vlan(n, a.f)
    if (own || !(isRouter(n) || isSwitch(n))) return own
    // l'adresse du port même d'un routeur, au bout d'un trunk, part sans étiquette : dans le VLAN natif
    const p = !isSwitch(n) && peer ? this.g.linksOf(n).filter((l) => this.g.portOf(l, n) === a.f && isSwitch(this.g.other(l, n))).map((l) => this.g.portOf(l, this.g.other(l, n))).find((x) => x?.trunk) : undefined
    if (p && this.g.zoneVlan(this.g.zone(peer!))) return nativeOf(p)
    const z = this.g.zones.find((q) => { const w = this.g.zoneNet(q); return w && netOf(w.net, w.bits) === netOf(a.ip, w.bits) && w.bits <= a.bits + 8 })
    return (peer && !isRouter(peer) && !isSwitch(peer) && this.g.vlan(peer, pf)) || this.g.zoneVlan(z)
  }
  /** qui répond à cette adresse, le meilleur d'abord (une passerelle de secours a plusieurs candidats) */
  private owners(ip: number, but: InkEl): { n: InkEl; f: Iface; vr?: string }[] {
    const o: { n: InkEl; f: Iface; vr?: string; s: number; own: number; ip: number }[] = []
    for (const n of this.g.nodes) if (n !== but) for (const f of n.ifs || []) {
      if (ipNum(f.ip) === ip) o.push({ n, f, s: 1e4, own: 1e4, ip })
      else if (f.vr && isRouter(n) && ipNum(f.vip) === ip) o.push({ n, f, vr: f.vr, s: this.level(n, f), own: prioOf(f), ip: ipNum(f.ip) || 0 })
    }
    // à égalité après une baisse, celui qui répondait déjà garde la main
    return o.sort((p, q) => q.s - p.s || q.own - p.own || q.ip - p.ip)
  }
  /** la route qui manque : premier routeur sur le chemin vers ce réseau, en passant par les réseaux partagés */
  private routeFix(at: InkEl, net: number, bits: number): Fix | undefined {
    if (!isRouter(at)) return undefined
    const seen = new Map<InkEl, string>([[at, '']]), q = [at]
    while (q.length) {
      const n = q.shift()!, via = seen.get(n)!
      if (n !== at && this.g.addrs(n).some((a) => netOf(a.ip, a.bits) === netOf(net, a.bits))) {
        const t = netText(netOf(net, bits), bits)
        return { t: `Ajouter la route ${t} via ${via} sur ${this.nm(at)}`, run: () => { at.routes = [...(at.routes || []).filter((r) => r.net !== t), { net: t, via }] } }
      }
      for (const a of this.g.addrs(n)) for (const m of this.g.nodes) if (isRouter(m) && !seen.has(m)) { const b = this.g.addrs(m).find((x) => x.ip !== a.ip && x.bits === a.bits && netOf(x.ip, a.bits) === netOf(a.ip, a.bits)); if (b) { seen.set(m, via || ipStr(b.ip)); q.push(m) } }
    }
    return undefined
  }

  private oneWay(A: InkEl, B: InkEl, ia: Addr, ib: Addr | null): Trace {
    const g = this.g, hops: Hop[] = [], steps: Step[] = [], net = !ib
    const say = (t: string) => steps.push({ t, h: hops.length }), no = (at: InkEl | undefined, why: string, fix?: Fix): Trace => ({ ok: false, hops, steps, at: at?.id, why, fix }), yes = (): Trace => ({ ok: true, hops, steps, via: [...passed].slice(1).concat(at) })
    let at = A
    const passed = new Set<InkEl>()
    const show = (a: Addr) => (a.auto ? 'adresse donnée par le DHCP' : ipStr(a.ip)), src = show(ia), dst = ib ? show(ib) : 'une adresse Internet'
    const fail = (x: InkEl, y: InkEl, v: string, fb: Iface | undefined, q: ReturnType<Sim['l2']>): Trace => {
      if (!q) return no(y, `Aucun câble ne mène de ${this.nm(x)} à ${this.nm(y)}${this.off.size ? ' sans passer par ce qui est coupé' : ''}.`)
      if (q.dead) { const [n, f] = g.dead(q.dead)!; return no(q.dead.c, `Le port ${f!.name || ''} de ${this.nm(n)} est éteint.`.replace('  ', ' '), { t: `Allumer le port ${f!.name || ''}`.trim(), run: () => { delete f!.off } }) }
      if (q.port) {
        const l = q.port, end = l.a === y || l.b === y ? y : x, p = g.portOf(l, end), f = end === y ? fb : undefined
        return no(l.c, `Le câble arrive sur ${p?.name || 'un port'} de ${this.nm(end)}, mais ${f?.ip ? `l'adresse ${f.ip} est sur ${f.name || 'une autre interface'}` : 'ce réseau est sur une autre interface'}.`)
      }
      const l = q.bad!, two = `${this.nm(l.a)} et ${this.nm(l.b)}`
      if (g.nativeOdd(l, v)) return no(l.c, `Le VLAN natif n'est pas le même aux deux bouts du trunk entre ${two} : le VLAN ${v} n'arrive pas au bon endroit.`, fixNative(g, l))
      return no(l.c, l.trunk ? `Le VLAN ${v} n'est pas autorisé sur le trunk entre ${two}.` : `Le port entre ${two} n'est pas dans le VLAN ${v}.`, l.trunk ? fixTrunk(g, l, v) : undefined)
    }
    const leg = (x: InkEl, y: InkEl, v: string, fa?: Iface, fb?: Iface): Trace | null => {
      const q = this.l2(x, y, v, fa, fb)
      for (const s of q?.path || []) { hops.push({ ...s, vlan: v, tag: s.l.trunk, mf: this.nm(x), mt: this.nm(y), src, dst }); say(`${this.nm(s.from)} vers ${this.nm(s.to)}`) }
      return !q || q.bad || q.dead || q.port ? fail(x, y, v, fb, q) : null
    }
    for (let n = 0; n < 16; n++) {
      if (n > 0 && isSwitch(at) && !isRouter(at)) return no(at, `${this.nm(at)} est un switch simple : il ne fait pas passer d'un VLAN à l'autre.`, toL3(this.nm(at), at))
      const r = n > 0, L = r ? this.addrs(at) : [ia, ...this.addrs(at).filter((a) => a.f !== ia.f)]
      if (ib && !ib.auto && L.some((a) => a.ip === ib.ip)) return yes()
      const same = ib && L.filter((a) => netOf(a.ip, a.bits) === netOf(ib.ip, a.bits)).sort((p, q) => q.bits - p.bits)[0]
      const st = ib ? routesOf(at).filter((x) => netOf(ib.ip, x.bits) === x.net).sort((p, q) => q.bits - p.bits)[0] : undefined
      if (same && ib && (!st || st.bits <= same.bits)) {
        const vB = this.vlanAt(B, ib), vA = this.vlanAt(at, same, B, ib.f)
        say(r ? `${this.nm(at)} connaît ce réseau : le paquet repart${same.f.name ? ' par ' + same.f.name : ''}.` : `${this.nm(A)} voit ${this.nm(B)} sur son propre réseau : l'échange est direct.`)
        if (!r && !isRouter(A) && vA && vB && vA !== vB) return no(A, `Avec le masque /${same.bits}, ${this.nm(A)} croit que ${this.nm(B)} est sur son réseau, alors que l'un est dans le VLAN ${vA} et l'autre dans le VLAN ${vB}.`, fixMask(g, A, same.f))
        if (vA && vB && vA !== vB) return no(at, `${this.nm(at)} envoie le paquet dans le VLAN ${vA}, alors que ${this.nm(B)} est dans le VLAN ${vB}.`)
        return leg(at, B, vA || vB, same.f, ib.f) || yes()
      }
      if (net) {
        const O = g.linksOf(at).filter((l) => g.other(l, at) === B && carriesData(l)), out = O.find((l) => !this.cut(l.c.id) && !g.dead(l))
        if (out) {
          hops.push({ l: out, from: at, to: B, vlan: '', tag: false, mf: this.nm(at), mt: 'opérateur', src: src + (r ? ' (ou adresse publique après NAT)' : ''), dst })
          say(`${this.nm(at)} vers ${this.nm(B)}${r ? ', si le NAT est configuré' : ''}.`)
          return yes()
        }
        if (O.length) { const d = g.dead(O[0]); return d && !this.cut(O[0].c.id) ? fail(at, B, '', undefined, { path: [], dead: O[0] }) : no(O[0].c, 'Le lien vers Internet est coupé.') }
      }
      const gwS = st ? ipStr(st.via) : this.gwOf(at), gw = ipNum(gwS), need = ib && r ? this.routeFix(at, ib.ip, ib.bits) : undefined
      if (net && isRouter(at) && (gw == null || !this.owners(gw, at).length)) {
        const w = g.wayOut(at, gw, this.cut)
        if (w) {
          for (const s of w) { hops.push({ ...s, vlan: '', tag: false, mf: this.nm(at), mt: 'opérateur', src: src + (r ? ' (ou adresse publique après NAT)' : ''), dst }); say(`${this.nm(s.from)} vers ${this.nm(s.to)}${r && s.from === at ? ', si le NAT est configuré' : ''}.`) }
          return yes()
        }
      }
      // adresse donnée par la box (DHCP) : c'est elle la passerelle
      const wans = net && isRouter(at) && gw == null ? (at.ifs || []).filter((f) => f.dhcp && !f.off) : [], boxes = wans.length ? g.nodes.filter((x) => x !== at && !passed.has(x) && isRouter(x) && !isOutside(x) && g.linksOf(x).some((l) => isOutside(g.other(l, x)))) : []
      const plain = (s: Sim) => boxes.flatMap((x) => wans.map((f) => ({ x, f }))).find(({ x, f }) => { const q = s.l2(at, x, '', f); return !!q && !q.bad && !q.dead && !q.port }), lease = plain(this) || plain(new Sim(g))
      if (lease) {
        const { x: box, f: wan } = lease
        if (this.cut(box.id)) return no(box, `${this.nm(box)} est éteint.`)
        say(`${this.nm(at)} reçoit son adresse et sa passerelle de ${this.nm(box)} (DHCP).`)
        const e = leg(at, box, '', wan)
        if (e) return e
        passed.add(at)
        at = box
        continue
      }
      if (gw == null) return r ? no(at, net ? `${this.nm(at)} n'est pas relié à ${this.nm(B)}, et n'a pas de passerelle.` : `${this.nm(at)} n'a pas d'interface dans le réseau de ${this.nm(B)}, ni de route vers lui.`, need)
        : no(A, `${this.nm(A)} n'a pas de passerelle : impossible de sortir de son réseau.`, isRouter(A) ? ib ? this.routeFix(A, ib.ip, ib.bits) : undefined : fixGateway(g, A))
      const w = L.find((a) => netOf(a.ip, a.bits) === netOf(gw, a.bits))
      if (!w) return r || st || isRouter(at) ? no(at, `${st ? 'La route' : 'La passerelle'} ${gwS} de ${this.nm(at)} est hors de ses réseaux.`) : no(A, `Avec le masque /${ia.bits}, la passerelle ${gwS} est hors du réseau de ${this.nm(A)}.`, fixMask(g, A, ia.f) || fixGateway(g, A))
      say(st ? `${this.nm(at)} a une route vers ce réseau : le paquet part vers ${gwS}.` : r ? `${this.nm(at)} ne connaît pas ce réseau : le paquet part vers sa passerelle, ${gwS}.` : `${net ? 'Internet' : this.nm(B)} est sur un autre réseau : ${this.nm(A)} passe par sa passerelle, ${gwS}.`)
      const O = this.owners(gw, at)
      if (!O.length) {
        return no(at, need ? `${this.nm(at)} n'a pas de route vers le réseau de ${this.nm(B)} : le paquet part vers ${gwS}, et se perd.` : `Aucun équipement du schéma n'a l'adresse ${gwS}, la passerelle de ${this.nm(at)}.`, need)
      }
      const v = this.vlanAt(at, w), live = O.filter((x) => !this.cut(x.n.id) && !x.f.off), pick = live.find((x) => { const q = this.l2(at, x.n, v, w.f, x.f); return q && !q.bad && !q.dead && !q.port }) || live[0]
      if (!pick) return this.cut(O[0].n.id) ? no(O[0].n, `${this.nm(O[0].n)} est éteint.`) : no(O[0].n, `L'interface ${O[0].f.name || ''} de ${this.nm(O[0].n)} est éteinte.`.replace('  ', ' '), { t: `Allumer ${O[0].f.name || 'l\'interface'}`, run: () => { delete O[0].f.off } })
      if (pick.vr) say(pick === O[0] ? `${this.nm(pick.n)} répond à ${gwS} (${VR_NAME[pick.vr]}, priorité ${this.level(pick.n, pick.f)}).` : `${this.nm(O[0].n)} ne répond plus : ${this.nm(pick.n)} prend le relais à l'adresse ${gwS} (${VR_NAME[pick.vr]}).`)
      if (pick.vr) { const was = rival(g, pick.n, pick.f, this.off); if (was) say(`${this.nm(was.n)} a perdu son lien ${was.f.vtrk} : sa priorité est tombée à ${this.level(was.n, was.f)}, il a passé la main.`) }
      if (passed.has(pick.n)) return no(at, `Le paquet tourne en rond entre ${this.nm(at)} et ${this.nm(pick.n)}.`, need || (ib ? this.routeFix(pick.n, ib.ip, ib.bits) : undefined))
      const e = leg(at, pick.n, v, w.f, pick.f)
      if (e) return e
      // la trame arrive jusqu'au routeur, mais l'interface qui porte l'adresse n'écoute que son VLAN
      const vP = isRouter(pick.n) || isSwitch(pick.n) ? g.ifVlan(pick.f) : ''
      if (v && vP && v !== vP) return no(at, `${this.nm(at)} est branché dans le VLAN ${v}, alors que sa passerelle ${gwS} est dans le VLAN ${vP}.`)
      passed.add(at)
      at = pick.n
      // un équipement hors du schéma réseau (Internet) ne ramène rien vers l'intérieur
      if (ib && isOutside(at)) return no(at, `Le paquet part vers ${this.nm(at)}, qui ne connaît pas le réseau de ${this.nm(B)}.`, need)
    }
    return no(at, 'Le paquet tourne en rond entre les routeurs.')
  }

  /** la réponse prend le chemin de B, depuis l'adresse appelée */
  private pair(A: InkEl, B: InkEl, ia: Addr, ib: Addr | null): Trace {
    const go = this.oneWay(A, B, ia, ib)
    if (!go.ok) return go
    if (!ib) return this.fromInternet(A, ia, go)
    const back = this.oneWay(B, A, ib, ia)
    if (back.ok) { go.steps.push({ t: `La réponse de ${this.nm(B)} revient.`, h: go.hops.length }); return go }
    return { ...go, ok: false, at: back.at, fix: back.fix, why: `La demande arrive, mais la réponse ne revient pas. ${back.why}` }
  }
  /**
   * Vers Internet : la réponse revient au routeur de sortie, qui doit savoir ramener jusqu'à A. S'il ne connaît pas ce réseau,
   * le routeur d'avant a pu cacher A derrière sa propre adresse (NAT) : c'est alors à lui de savoir, et ainsi de suite.
   */
  private fromInternet(A: InkEl, ia: Addr, go: Trace): Trace {
    const via = go.via || [], X = via.at(-1)
    if (!X || X === A) return go
    const out = (a: Addr) => this.g.linksOf(X).some((l) => this.g.portOf(l, X) === a.f && isOutside(this.g.other(l, X)))
    const knows = (n: InkEl) => this.addrs(n).some((a) => netOf(a.ip, a.bits) === netOf(ia.ip, a.bits)) || routesOf(n).some((r) => r.bits && netOf(ia.ip, r.bits) === r.net)
    for (let i = via.length - 1; i >= 0; i--) {
      const n = via[i], L = this.addrs(n), from = (n === X && L.find((a) => !out(a))) || L[0], back = from && this.oneWay(n, A, from, ia), F = via[i - 1]
      if (!back || back.ok) return n === X ? go : { ...go, nat: via.at(-2)!.id, fix: X.k === 'modem' ? undefined : this.routeFix(X, ia.ip, ia.bits), why: `Oui, si ${this.nm(via.at(-2)!)} fait du NAT, comme c'est l'habitude à cet endroit. Sinon, il manque sur ${this.nm(X)} la route vers le réseau de ${this.nm(A)}.` }
      const lack = !knows(n)
      if (lack && F && F !== A && isRouter(F) && this.nats(F, n)) continue
      const fix = lack ? this.routeFix(n, ia.ip, ia.bits) : back.fix
      return { ...go, ok: false, at: fix && lack ? n.id : back.at, fix: fix || back.fix, why: `La demande sort par ${this.nm(X)}, mais la réponse ne revient pas. ${lack && fix ? `${this.nm(n)} n'a pas de route vers le réseau de ${this.nm(A)}.` : back.why}` }
    }
    return go
  }
  /**
   * F, derrière X, fait-il normalement du NAT ? Oui derrière une box, ou si X ne sert qu'à mener F vers Internet.
   * Un switch de niveau 3 n'en fait pas, et entre deux sites (X a son propre réseau local) ce n'est pas l'usage.
   */
  nats(F: InkEl, X: InkEl) {
    if (F.k === 'l3switch') return false
    const mine = this.addrs(F), other = this.addrs(X).filter((a) => a.bits < 32 && !isLoop(a.f.name))
    // adresse publique de ce côté, privée de l'autre : les machines ne sortiraient pas sans NAT
    if (mine.some((a) => isPrivate(a.ip)) && mine.some((a) => !isPrivate(a.ip) && other.some((b) => netOf(a.ip, a.bits) === netOf(b.ip, a.bits)))) return true
    const auto = (F.ifs || []).some((f) => f.dhcp), up = ipNum(X.p?.gw)
    // réseau de X qui a ses propres machines, ou qui ne sert ni à F, ni à sortir
    const own = other.filter((a) => isPrivate(a.ip) && (!mine.some((b) => netOf(a.ip, a.bits) === netOf(b.ip, a.bits)) || this.g.nodes.some((n) => isHost(n) && this.g.addrs(n).some((b) => netOf(a.ip, a.bits) === netOf(b.ip, a.bits)))) && !(up != null && netOf(a.ip, a.bits) === netOf(up, a.bits)) && !this.g.linksOf(X).some((l) => this.g.portOf(l, X) === a.f && isOutside(this.g.other(l, X))))
    return X.k === 'modem' || own.length <= (auto ? 1 : 0)
  }
  /** ce routeur a-t-il sa propre sortie vers Internet ? */
  exits = (n: InkEl) => this.g.linksOf(n).some((l) => isOutside(this.g.other(l, n)))
  run(aid: string, bid: string): Trace | null {
    const A = this.g.byId.get(aid), B = this.g.byId.get(bid)
    if (!A || !B || A === B) return null
    const no = (n: InkEl, why: string): Trace => ({ ok: false, hops: [], steps: [], at: n.id, why })
    for (const n of [A, B]) if (this.cut(n.id)) return no(n, `${this.nm(n)} est éteint.`)
    const LA = this.addrs(A), LB = isOutside(B) ? [null] : this.addrs(B)
    for (const [n, L] of [[A, LA], [B, LB]] as const) if (!L.length) return no(n, (n.ifs || []).some((f) => f.dhcp) ? `${this.nm(n)} reçoit son adresse d'un DHCP : range-le dans une zone qui a un réseau pour l'essayer.` : (n.ifs || []).some((f) => f.off && ipNum(f.ip) != null) ? `La carte réseau de ${this.nm(n)} est éteinte.` : `${this.nm(n)} n'a pas d'adresse IP.`)
    // plusieurs cartes : d'abord celles du même réseau, sinon celle qui mène à la passerelle
    const gw = ipNum(this.gwOf(A)), rank = (a: Addr, b: Addr | null) => (b && netOf(a.ip, a.bits) === netOf(b.ip, a.bits) ? 0 : gw != null && netOf(a.ip, a.bits) === netOf(gw, a.bits) ? 1 : 2)
    let first: Trace | null = null
    for (const [a, b] of LA.slice(0, 6).flatMap((x) => LB.slice(0, 6).map((y) => [x, y] as const)).sort((p, q) => rank(...p) - rank(...q)).slice(0, 12)) {
      const t = this.pair(A, B, a, b)
      if (t.ok) return t
      first ||= t
    }
    return first
  }

  /** équipements entre lesquels un essai a un sens */
  static targets(g: Graph) { const s = new Sim(g); return g.nodes.filter((n) => n.id && (isOutside(n) || ((isHost(n) || isSwitch(n) || isRouter(n)) && s.addrs(n).length))) }

  /**
   * Machines qui se valent : même switch, même réglage de port, même réseau, même passerelle. Ce qui est vrai de l'une
   * l'est des autres, un essai par famille suffit (200 postes : quelques dizaines de trajets au lieu de 40 000).
   */
  private static family(g: Graph, T: InkEl[], off: Set<string>): Map<InkEl, string> {
    const seen = new Map<string, number>(), named = new Set<string>(), nets = new Map<string, { net: number; bits: number }>()
    // un réseau plus petit (route ou masque) peut contenir une machine et pas sa voisine
    for (const n of g.nodes) { for (const r of routesOf(n)) nets.set(r.net + '/' + r.bits, r); for (const a of g.addrs(n)) nets.set(netOf(a.ip, a.bits) + '/' + a.bits, { net: netOf(a.ip, a.bits), bits: a.bits }) }
    for (const n of g.nodes) { for (const f of n.ifs || []) { if (f.ip) seen.set(f.ip, (seen.get(f.ip) || 0) + 1); if (f.vip) named.add(f.vip) } if (n.p?.gw) named.add(n.p.gw); for (const r of n.routes || []) named.add(r.via) }
    return new Map(T.map((n) => {
      const L = g.linksOf(n), l = L[0], F = n.ifs || [], f = F[0], a = g.addrs(n)[0]
      if (isOutside(n) || isRouter(n) || BEHIND.includes(n.k || '') || n.routes?.length || L.length !== 1 || F.length > 1 || off.has(n.id!) || off.has(l.c.id || '') || (f?.ip && (!a || seen.get(f.ip)! > 1 || named.has(f.ip)))) return [n, n.id!]
      const p = g.portOf(l, g.other(l, n)), mine = g.portOf(l, n)
      return [n, JSON.stringify([g.other(l, n).id, p && [p.vlan, p.trunk, p.voice, p.native, p.off, p.ip, p.dhcp], !!mine, f && [f.dhcp, f.off, f.vlan, f.trunk, f.native, f.voice], a && [netOf(a.ip, a.bits), a.bits, [...nets.values()].flatMap((q, i) => (q.bits > a.bits && netOf(a.ip, q.bits) === q.net ? [i] : []))], n.p?.gw, n.k, l.c.cb, g.zone(n)?.id])]
    }))
  }
  /** ce qui tient ensemble par les câbles, sans regarder les adresses ni les VLAN : le numéro de son morceau */
  private static wired(g: Graph, off: Set<string>): Map<InkEl, number> {
    const o = new Map<InkEl, number>()
    ;[...g.nodes].sort((a, b) => +isOutside(a) - +isOutside(b)).forEach((s, i) => {
      if (o.has(s) || off.has(s.id || '')) return
      const q = [s]
      o.set(s, i)
      while (q.length) {
        const x = q.pop()!
        // Internet ne relie pas entre elles les machines d'un même réseau
        if (isOutside(x) && x !== s) continue
        for (const l of g.linksOf(x)) { const t = g.other(l, x); if (!o.has(t) && carriesData(l) && !g.dead(l) && !off.has(l.c.id || '') && !off.has(t.id || '')) { o.set(t, i); q.push(t) } }
      }
    })
    return o
  }
  /** qui perd quoi quand on coupe : comparé au même schéma, tout allumé */
  static impact(g: Graph, off: Set<string>, watch?: Map<Iface, string>) {
    const known = new Set(Sim.targets(g)), T = g.nodes.filter((n) => n.id && (isHost(n) ? known.has(n) || g.linksOf(n).length : isOutside(n))), on = new Sim(g), cut = new Sim(g, off, watch), hosts = T.filter((n) => !isOutside(n))
    // machine sans adresse connue (DHCP, schéma pas fini) : on regarde si un câble y mène encore
    const near = [new Set<string>(), off].map((o) => Sim.wired(g, o)), byCable = (a: InkEl, b: InkEl): 0 | 1 | 2 => (near[0].get(a) !== near[0].get(b) ? 0 : !off.has(b.id!) && near[1].get(a) === near[1].get(b) ? 1 : 2)
    const hit: { n: InkEl; lost: InkEl[]; all: boolean }[] = [], fam = Sim.family(g, T, off), done = new Map<string, 0 | 1 | 2>()
    /** 0 : ne se joignaient pas ; 1 : se joignent encore ; 2 : ne se joignent plus */
    const what = (a: InkEl, b: InkEl) => {
      if (!known.has(a) || !known.has(b)) return byCable(a, b)
      const k = fam.get(a) + '\n' + fam.get(b)
      let r = done.get(k)
      if (r == null) done.set(k, r = !on.run(a.id!, b.id!)?.ok ? 0 : cut.run(a.id!, b.id!)?.ok ? 1 : 2)
      return r
    }
    for (const a of hosts) {
      if (off.has(a.id!)) continue
      const R = T.filter((b) => b !== a).map((b) => [b, what(a, b)] as const), before = R.filter((r) => r[1]).length, lost = R.filter((r) => r[1] === 2).map((r) => r[0])
      if (lost.length) hit.push({ n: a, lost, all: lost.length === before })
    }
    return { hit, total: hosts.length }
  }
}
