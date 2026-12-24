/**
 * « A joint B ? » et « Et si je coupe ? » : on suit la trame de port en port, puis de routeur en routeur, puis la réponse.
 *
 * Calculé à partir du schéma seul. Pas pris en compte : pare-feu et ACL, NAT, DHCP, Spanning Tree, routes statiques non
 * dessinées. Ce qui n'est pas précisé sur un câble ou un port est supposé passer.
 */
import { isHost, isOutside, isRouter, isSwitch, type Iface, type InkEl } from './types'
import { ipNum, ipStr, netOf } from './ip'
import { Graph, type Link } from './graph'
import { fixGateway, fixMask, fixTrunk, type Fix } from './fix'

export interface Hop { l: Link; from: InkEl; to: InkEl; vlan: string; tag: boolean; /** équipements qui s'échangent la trame (adresses MAC) */ mf: string; mt: string; src: string; dst: string }
export interface Step { t: string; /** nombre de sauts déjà faits */ h: number }
export interface Trace { ok: boolean; hops: Hop[]; steps: Step[]; /** équipement ou câble où ça bloque */ at?: string; why?: string; fix?: Fix }


export class Sim {
  constructor(readonly g: Graph, readonly off: Set<string> = new Set()) {}
  private nm = (n: InkEl) => this.g.name(n)
  private cut = (id?: string) => !!id && this.off.has(id)
  /** ne réachemine pas les trames : un relais de niveau 2, si */
  private relay = (n: InkEl) => isSwitch(n) || n.k === 'ap' || n.k === 'rj45'

  /** chemin de niveau 2 de a à b dans un VLAN (vide : inconnu, tout passe) */
  l2(a: InkEl, b: InkEl, v: string): { path: { l: Link; from: InkEl; to: InkEl }[]; bad?: Link } | null {
    type S = { l: Link; from: InkEl; to: InkEl }
    const run = (ok: (l: Link) => boolean): S[] | null => {
      const prev = new Map<InkEl, S | null>([[a, null]]), q = [a]
      while (q.length) {
        const n = q.shift()!
        if (n === b) { const o: S[] = []; let s = prev.get(b); while (s) { o.unshift(s); s = prev.get(s.from) } return o }
        if (n !== a && !this.relay(n)) continue
        for (const l of this.g.linksOf(n)) {
          const t = this.g.other(l, n)
          if (prev.has(t) || this.cut(l.c.id) || this.cut(t.id) || !ok(l)) continue
          prev.set(t, { l, from: n, to: t })
          q.push(t)
        }
      }
      return null
    }
    const p = run((l) => this.g.carries(l, v))
    if (p) return { path: p }
    const w = run(() => true)
    if (!w) return null
    const i = w.findIndex((s) => !this.g.carries(s.l, v))
    return { path: w.slice(0, i), bad: w[i].l }
  }

  private addr(n: InkEl) { return this.g.addrs(n)[0] }
  /** VLAN de l'adresse d'un routeur dans un réseau : sa sous-interface, sinon la zone de ce réseau */
  private netVlan(ip: number, bits: number, f?: Iface) {
    const own = f ? this.g.ifVlan(f) : ''
    if (own) return own
    const z = this.g.zones.find((q) => { const n = this.g.zoneNet(q); return n && netOf(n.net, n.bits) === netOf(ip, n.bits) && n.bits <= bits + 8 })
    return this.g.zoneVlan(z)
  }

  private oneWay(A: InkEl, B: InkEl): Trace {
    const g = this.g, hops: Hop[] = [], steps: Step[] = [], net = isOutside(B)
    const say = (t: string) => steps.push({ t, h: hops.length }), no = (at: InkEl | undefined, why: string, fix?: Fix): Trace => ({ ok: false, hops, steps, at: at?.id, why, fix })
    const ia = this.addr(A), ib = net ? null : this.addr(B)
    if (!ia) return no(A, `${this.nm(A)} n'a pas d'adresse IP.`)
    if (!ib && !net) return no(B, `${this.nm(B)} n'a pas d'adresse IP.`)
    const src = ipStr(ia.ip), dst = ib ? ipStr(ib.ip) : 'une adresse Internet'
    const leg = (x: InkEl, y: InkEl, v: string): Trace | null => {
      const q = this.l2(x, y, v)
      if (!q) return no(y, `Aucun câble ne mène de ${this.nm(x)} à ${this.nm(y)}${this.off.size ? ' sans passer par ce qui est coupé' : ''}.`)
      for (const s of q.path) { hops.push({ ...s, vlan: v, tag: s.l.trunk, mf: this.nm(x), mt: this.nm(y), src, dst }); say(`${this.nm(s.from)} vers ${this.nm(s.to)}`) }
      if (q.bad) {
        const l = q.bad, two = `${this.nm(l.a)} et ${this.nm(l.b)}`
        return no(l.c, l.trunk ? `Le VLAN ${v} n'est pas autorisé sur le trunk entre ${two}.` : `Le port entre ${two} n'est pas dans le VLAN ${v}.`, l.trunk ? fixTrunk(g, l, v) : undefined)
      }
      return null
    }
    const vA = g.vlan(A)
    if (ib && netOf(ia.ip, ia.bits) === netOf(ib.ip, ia.bits)) {
      say(`${this.nm(A)} voit ${this.nm(B)} sur son propre réseau : l'échange est direct.`)
      const vB = g.vlan(B)
      if (vA && vB && vA !== vB) return no(A, `Avec le masque /${ia.bits}, ${this.nm(A)} croit que ${this.nm(B)} est sur son réseau, alors que l'un est dans le VLAN ${vA} et l'autre dans le VLAN ${vB}.`, fixMask(g, A, ia.f))
      return leg(A, B, vA) || { ok: true, hops, steps }
    }
    // autre réseau : de passerelle en passerelle
    let at = A, from = { ip: ia.ip, bits: ia.bits }, v = vA
    for (let n = 0; n < 12; n++) {
      const r = n > 0, hit = r && ib ? g.addrs(at).find((a) => netOf(a.ip, a.bits) === netOf(ib.ip, a.bits)) : undefined
      if (hit) {
        say(`${this.nm(at)} connaît ce réseau : le paquet repart${hit.f.name ? ' par ' + hit.f.name : ''}.`)
        return leg(at, B, g.vlan(B) || this.netVlan(hit.ip, hit.bits, hit.f)) || { ok: true, hops, steps }
      }
      const out = r && g.linksOf(at).find((l) => isOutside(g.other(l, at)))
      if (net && out && g.other(out, at) === B) {
        if (this.cut(out.c.id)) return no(out.c, 'Le lien vers Internet est coupé.')
        hops.push({ l: out, from: at, to: B, vlan: '', tag: false, mf: this.nm(at), mt: 'opérateur', src: src + ' (ou adresse publique après NAT)', dst })
        say(`${this.nm(at)} vers ${this.nm(B)}, si le NAT est configuré.`)
        return { ok: true, hops, steps }
      }
      const gwS = at.p?.gw, gw = ipNum(gwS)
      if (gw == null) return r ? no(at, net ? `${this.nm(at)} n'est pas relié à ${this.nm(B)}, et n'a pas de passerelle.` : `${this.nm(at)} n'a pas d'interface dans le réseau de ${this.nm(B)}, ni de route connue vers lui.`)
        : no(A, `${this.nm(A)} n'a pas de passerelle : impossible de sortir de son réseau.`, fixGateway(g, A))
      if (r) { const w = g.addrs(at).find((a) => netOf(a.ip, a.bits) === netOf(gw, a.bits)); if (!w) return no(at, `La passerelle ${gwS} de ${this.nm(at)} est hors de ses réseaux.`); from = { ip: w.ip, bits: w.bits }; v = this.netVlan(w.ip, w.bits, w.f) } else if (netOf(gw, from.bits) !== netOf(from.ip, from.bits)) return no(A, `Avec le masque /${from.bits}, la passerelle ${gwS} est hors du réseau de ${this.nm(A)}.`, fixMask(g, A, ia.f) || fixGateway(g, A))
      say(r ? `${this.nm(at)} ne connaît pas ce réseau : le paquet part vers sa passerelle, ${gwS}.` : `${net ? 'Internet' : this.nm(B)} est sur un autre réseau : ${this.nm(A)} passe par sa passerelle, ${gwS}.`)
      const R = g.nodes.find((m) => m !== at && g.addrs(m).some((a) => a.ip === gw))
      if (!R) {
        if (net && out) { hops.push({ l: out, from: at, to: g.other(out, at), vlan: '', tag: false, mf: this.nm(at), mt: 'opérateur', src, dst }); return { ok: true, hops, steps } }
        return no(at, `Aucun équipement du schéma n'a l'adresse ${gwS}, la passerelle de ${this.nm(at)}.`)
      }
      if (this.cut(R.id)) return no(R, `${this.nm(R)} est éteint.`)
      const e = leg(at, R, v)
      if (e) return e
      at = R
    }
    return no(at, 'Le paquet tourne en rond entre les routeurs.')
  }

  run(aid: string, bid: string): Trace | null {
    const A = this.g.byId.get(aid), B = this.g.byId.get(bid)
    if (!A || !B || A === B) return null
    for (const n of [A, B]) if (this.cut(n.id)) return { ok: false, hops: [], steps: [], at: n.id, why: `${this.nm(n)} est éteint.` }
    const go = this.oneWay(A, B)
    if (!go.ok || isOutside(B)) return go
    const back = this.oneWay(B, A)
    if (back.ok) { go.steps.push({ t: `La réponse de ${this.nm(B)} revient.`, h: go.hops.length }); return go }
    return { ...go, ok: false, at: back.at, fix: back.fix, why: `La demande arrive, mais la réponse ne revient pas. ${back.why}` }
  }

  /** machines entre lesquelles un essai a un sens */
  static targets(g: Graph) { return g.nodes.filter((n) => n.id && ((isHost(n) || (isSwitch(n) && !isRouter(n))) && g.addrs(n).length || isOutside(n))) }

  /** qui perd quoi quand on coupe : comparé au même schéma, tout allumé */
  static impact(g: Graph, off: Set<string>) {
    const T = Sim.targets(g).filter((n) => !isSwitch(n)), on = new Sim(g), cut = new Sim(g, off), hosts = T.filter((n) => !isOutside(n))
    const hit: { n: InkEl; lost: InkEl[]; all: boolean }[] = []
    for (const a of hosts) {
      if (off.has(a.id!)) continue
      const before = T.filter((b) => b !== a && on.run(a.id!, b.id!)?.ok), lost = before.filter((b) => !cut.run(a.id!, b.id!)?.ok)
      if (lost.length) hit.push({ n: a, lost, all: lost.length === before.length })
    }
    return { hit, total: hosts.length }
  }
}
