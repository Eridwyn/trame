/** Corrections proposées : chacune dit ce qu'elle va écrire, puis le fait sur le schéma. */
import { isHost, isRouter, isSwitch, isVirtual, type Iface, type InkDoc, type InkEl } from './types'
import { ipNum, ipStr, bcOf, netOf, maskBits } from './ip'
import { carriesData, Graph, portLabel, type Link } from './graph'
import { newIfaceId } from './migrate'
import { allVlans, nativeOf, vlanList, vlanText } from './extra'

export interface Fix { t: string; run: () => void; /** ne touche que cette machine : peut se faire avec les autres du même genre */ lone?: true; /** remplace quelque chose d'écrit à la main : jamais dans « Tout corriger » */ ask?: true }

/** adresses déjà prises (interfaces et passerelles) */
export function usedIps(g: Graph, but?: InkEl): Set<number> {
  const u = new Set<number>()
  for (const n of g.nodes) if (n !== but) { for (const f of n.ifs || []) for (const x of [f.ip, f.vip]) { const a = ipNum(x); if (a != null) u.add(a) } const w = ipNum(n.p?.gw); if (w != null) u.add(w) }
  return u
}
/** première adresse libre : à partir de .11 dans un /24 ou plus grand, pour laisser le début aux équipements */
export function freeIp(g: Graph, z?: InkEl, but?: InkEl, f?: Iface): { ip: string; mask: string } | null {
  const n = g.zoneNet(z) || (z ? null : ownNet(f || but?.ifs?.[0]))
  if (!n || n.bits > 30 || n.bits < 8) return null
  const u = usedIps(g, but), a = netOf(n.net, n.bits), end = bcOf(n.net, n.bits)
  for (const from of n.bits <= 24 ? [a + 11, a + 1] : [a + 1]) for (let i = from; i < end; i++) if (!u.has(i)) return { ip: ipStr(i), mask: '/' + n.bits }
  return null
}
/** adresse libre pour un routeur : près de la fin du réseau, à côté de la passerelle */
export function freeHigh(g: Graph, f: Iface): string {
  const a = ipNum(f.ip), bits = maskBits(f.mask) ?? 24
  if (a == null || bits > 30 || bits < 8) return ''
  const u = usedIps(g), end = bcOf(a, bits), low = Math.max(netOf(a, bits), end - 4096)
  // .254 est la passerelle : les routeurs qui la partagent prennent .252 et .253
  for (const i of [end - 3, end - 2, end - 1]) if (i > low && !u.has(i)) return ipStr(i)
  for (let i = end - 4; i > low; i--) if (!u.has(i)) return ipStr(i)
  return ''
}
/** l'adresse propre d'un routeur qui en partage une autre : la prendre comme passerelle casserait le secours */
export const ownOfPair = (g: Graph, w: string) => { const a = ipNum(w); return a != null && g.nodes.some((r) => isRouter(r) && (r.ifs || []).some((f) => f.vr && !!f.vip && ipNum(f.ip) === a && ipNum(f.vip) !== a)) }
/** hors de toute zone : le réseau que la machine a déjà */
function ownNet(f?: Iface) {
  const a = ipNum(f?.ip), bits = maskBits(f?.mask)
  return a == null || bits == null ? null : { net: netOf(a, bits), bits }
}
/** adresse à donner comme passerelle dans un réseau : celle partagée par deux routeurs, sinon celle du routeur ; d'abord sur le même site */
function routerIn(g: Graph, net: number, bits: number, near: InkEl[]): string {
  const L = g.nodes.filter(isRouter).flatMap((r) => (r.ifs || []).flatMap((f) => [f.vr ? f.vip : '', f.ip].flatMap((x, i) => { const a = ipNum(x); return a != null && netOf(a, bits) === netOf(net, bits) ? [{ a, s: (near.length && !near.some((n) => !g.apart(n, r)) ? 4 : 0) + i + (f.off ? 2 : 0) }] : [] })))
  const best = L.sort((p, q) => p.s - q.s)[0]
  return best ? ipStr(best.a) : ''
}
/** passerelle du réseau de la zone */
export function gatewayOf(g: Graph, z?: InkEl): string {
  const n = g.zoneNet(z)
  return n && z ? routerIn(g, n.net, n.bits, g.members(z).filter((x) => !isRouter(x))) : ''
}
/** adresse libre + masque + passerelle de la zone */
export function newAddress(g: Graph, n: InkEl, z = g.zone(n), f?: Iface): boolean {
  const a = freeIp(g, z, n, f)
  if (!a) return false
  let t = f || n.ifs?.[0]
  if (!t) { t = { id: newIfaceId() }; n.ifs = [t] }
  t.ip = a.ip; t.mask = a.mask
  const v = g.zoneVlan(z)
  if (t.vlan && v) t.vlan = v
  const w = gatewayOf(g, z)
  if (w && !ownOfPair(g, w)) n.p = { ...n.p, gw: w }
  return true
}
/** une adresse change : ceux qui l'avaient pour serveur DNS suivent, sauf si un autre équipement la porte encore */
export function followDns(g: Graph, was: string | undefined, now: string | undefined, at?: InkEl) {
  const N = at ? g.nodes.filter((n) => n === at || !g.apart(n, at)) : g.nodes
  const a = ipNum(was)
  if (a == null || !now || N.some((n) => (n.ifs || []).some((f) => ipNum(f.ip) === a || ipNum(f.vip) === a))) return
  for (const f of N.flatMap((n) => n.ifs || [])) if (f.dns) f.dns = f.dns.split(/([\s,;]+)/).map((x) => (ipNum(x) === a ? now : x)).join('')
}
/** serveur DNS du schéma : son type, son rôle ou son nom le dit */
export const isDns = (g: Graph, n: InkEl) => isHost(n) && (['dns', 'dc'].includes(n.k || '') || /\b(dns|ad|dc)\b/i.test(`${n.p?.role || ''} ${g.name(n)}`))
export function fixAddress(g: Graph, n: InkEl, f?: Iface): Fix | undefined {
  const a = freeIp(g, g.zone(n), n, f), t = f || n.ifs?.[0]
  return a && !isRouter(n) ? { t: `Donner ${a.ip}${a.mask} à ${g.name(n)}`, run: () => {
    // une adresse d'un autre réseau : un serveur DNS a déménagé, une autre machine était seulement mal rangée
    const was = t?.ip, x = ipNum(was), w = g.zoneNet(g.zone(n)), here = !w || (x != null && netOf(x, w.bits) === netOf(w.net, w.bits))
    if (newAddress(g, n, g.zone(n), f) && (here || isDns(g, n))) followDns(g, was, a.ip, n)
  } } : undefined
}
export function fixGateway(g: Graph, n: InkEl): Fix | undefined {
  // la passerelle d'un routeur mène vers l'opérateur ou un autre site : le réseau où on l'a posé n'en dit rien
  if (isRouter(n)) return undefined
  const w = gatewayOf(g, g.zone(n)) || sameNetGateway(g, n)
  return w && w !== n.p?.gw && !ownOfPair(g, w) ? { t: `Mettre la passerelle ${w}`, lone: true, run: () => { n.p = { ...n.p, gw: w } } } : undefined
}
/** hors de toute zone : le routeur qui a une adresse dans le même réseau */
export function sameNetGateway(g: Graph, n: InkEl) {
  for (const a of g.addrs(n)) { const w = routerIn(g, a.ip, a.bits, [n]); if (w && !(n.ifs || []).some((f) => ipNum(f.ip) === ipNum(w))) return w }
  return ''
}
export function fixMask(g: Graph, n: InkEl, f?: Iface): Fix | undefined {
  const i = f || n.ifs?.[0], a = ipNum(i?.ip)
  // hors de toute zone (un portable en Wi-Fi) : la zone dont son adresse fait partie
  const z = g.zoneNet(g.zone(n) || g.zones.find((x) => { const w = g.zoneNet(x); return !!w && a != null && netOf(a, w.bits) === netOf(w.net, w.bits) }))
  if (!z || !i || a == null || maskBits(i.mask) === z.bits || netOf(a, z.bits) !== netOf(z.net, z.bits)) return undefined
  return { t: `Mettre le masque /${z.bits}`, lone: true, run: () => { i.mask = '/' + z.bits } }
}
const addVlan = (s: string, v: string) => vlanText([...new Set([...vlanList(s), +v])].sort((a, b) => a - b))
export function fixTrunk(g: Graph, l: Link, v: string): Fix {
  return { t: `Autoriser le VLAN ${v} sur ce trunk`, run: () => { for (const f of g.mates(l).flatMap((x) => [x.fa, x.fb])) if (f?.trunk && !allVlans(f.trunk)) f.trunk = addVlan(f.trunk, v) } }
}

/** l'adresse d'une borne part sans étiquette : le VLAN natif du port est celui de son réseau */
export function setNative(f: Iface, v: string): Fix {
  return { t: `Mettre le natif ${v} sur ce port`, run: () => { f.native = v; if (f.trunk && !allVlans(f.trunk)) f.trunk = addVlan(f.trunk, v) } }
}
/** un VLAN a changé de numéro : partout où l'ancien sert (interfaces, ports, trunks, voix, natif, Wi-Fi), sur le même site */
export function renumber(g: Graph, at: InkEl, from: string, to: string): Fix {
  return {
    t: `Passer tout le VLAN ${from} en ${to}`, run: () => {
      const own = new RegExp(`^(vlan\\s*|.*\\.)0*${from}$`, 'i'), is = (v?: string) => String(v || '').replace(/\D/g, '') === from
      for (const n of g.nodes) {
        if (n !== at && g.apart(n, at)) continue
        for (const f of n.ifs || []) {
          const s = (f.name || '').replace(own, '$1' + to)
          if (s !== f.name && f.name && !n.ifs!.some((x) => x.name === s)) f.name = s
          for (const k of ['vlan', 'voice', 'native'] as const) if (is(f[k])) f[k] = to
          if (f.trunk && !allVlans(f.trunk) && vlanList(f.trunk).includes(+from)) f.trunk = addVlan(vlanText(vlanList(f.trunk).filter((x) => x !== +from)), to)
        }
        for (const s of n.ssid || []) if (is(s.vlan)) s.vlan = to
      }
      // l'ancienne zone, sans réseau, ne fait plus qu'une avec la nouvelle
      const now = g.zones.filter((z) => g.zoneVlan(z) === to && g.zoneNet(z))
      if (now.length === 1) for (const z of g.zones) {
        const M = g.members(z)
        if (z === now[0] || g.zoneVlan(z) !== from || g.zoneNet(z) || !z.ns || !M.length || M.some((n) => n.zn !== z.id || (n !== at && g.apart(n, at)))) continue
        const empty = now[0].ns && !g.members(now[0]).length
        if (empty) z.lb = now[0].lb; else for (const n of M) n.zn = now[0].id
        g.doc.els.splice(g.doc.els.indexOf(empty ? now[0] : z), 1)
        if (empty) break
      }
    },
  }
}

/** le même VLAN natif aux deux bouts */
export function fixNative(g: Graph, l: Link): Fix {
  const v = [l.fa, l.fb].map(nativeOf).find((x) => x !== '1')!
  return { t: `Mettre le natif ${v} des deux côtés`, run: () => { for (const f of g.mates(l).flatMap((x) => [x.fa, x.fb])) if (f && (f.trunk || f === l.fa || f === l.fb)) f.native = v } }
}
/** un switch simple qui sert de passerelle doit savoir router */
/** « Gi0/1.10 » avec une adresse : c'est un routeur ou un pare-feu, pas un switch */
export const subbed = (n: InkEl) => (n.ifs || []).some((f) => /\.\d+$/.test(f.name || '') && ipNum(f.ip) != null)
export const toL3 = (name: string, n: InkEl): Fix => (subbed(n) ? { t: `Faire de ${name} un routeur`, run: () => { n.k = 'router' } } : { t: `Faire de ${name} un switch de niveau 3`, run: () => { n.k = 'l3switch' } })
/** port suivant libre d'un switch, dans le style de ceux qui existent déjà */
export function freePort(n: InkEl, up: boolean): string {
  const used = new Set((n.ifs || []).map((f) => (f.name || '').toLowerCase())), same = (n.ifs || []).map((f) => f.name || '').filter((s) => /^(?!vlan|lo)[a-z-]+[\d/]*\d$/i.test(s))
  const gi = same.find((s) => /^(gi|te|xe)/i.test(s)), fa = same.find((s) => !/^(gi|te|xe)/i.test(s))
  const pre = ((up ? gi || fa : fa || gi) || (up ? 'Gi0/1' : 'Fa0/1')).replace(/\d+$/, '')
  let i = 1
  while (used.has((pre + i).toLowerCase())) i++
  return pre + i
}
/** le port libre de n fait pour aller vers o : son adresse est dans le même réseau, ou sa description le nomme (configurations collées) */
export function meantFor(g: Graph, n: InkEl, o: InkEl): Iface | undefined {
  if (!isRouter(n) && !isSwitch(n)) return undefined
  const L = n.ifs || [], idle = (f?: Iface) => (f?.id && f.name && !isVirtual(f.name) && !/\.\d+$/.test(f.name) && !g.links.some((l) => l.fa === f || l.fb === f) ? f : undefined)
  // le réseau le plus petit d'abord : une liaison en /30 ; deux routeurs ne se relient pas par le réseau de leurs machines
  const O = g.addrs(o), lan = (a: number, b: number) => isRouter(n) && isRouter(o) && !isSwitch(n) && !isSwitch(o) && g.nodes.some((m) => isHost(m) && g.addrs(m).some((x) => netOf(x.ip, b) === netOf(a, b)))
  const near = L.filter((f) => { const a = ipNum(f.ip), b = maskBits(f.mask); return idle(f) && a != null && b != null && b < 32 && O.some((x) => x.ip !== a && netOf(x.ip, b) === netOf(a, b)) && !lan(a, b) }).sort((p, q) => maskBits(q.mask)! - maskBits(p.mask)!)[0]
  if (near) return near
  const name = g.name(o).trim().toLowerCase(), says = (f: Iface) => { const d = (f.desc || '').toLowerCase(), i = name ? d.indexOf(name) : -1; return i >= 0 && !/[\p{L}\d]/u.test(d[i - 1] || '') && !/[\p{L}\d]/u.test(d[i + name.length] || '') }
  return L.find((f) => idle(f) && says(f))
}
/** interface de n pour un nouveau câble vers o : le port libre d'un switch, la carte d'une machine */
export function portFor(g: Graph, n: InkEl, o: InkEl, trunk: boolean): Iface | undefined {
  const own = meantFor(g, n, o)
  if (own || !isSwitch(n)) return own
  // un port déjà réglé pour ça et sans câble passe d'abord (configuration collée)
  const zv = g.zoneVlan(g.zone(o)), idles = (n.ifs || []).filter((f) => f.id && !isVirtual(f.name || '') && !g.links.some((l) => l.fa === f || l.fb === f) && (trunk ? f.trunk : !f.trunk && !!zv && String(f.vlan || '').replace(/\D/g, '') === zv))
  // les ports d'un agrégat ne vont que vers un voisin qui en a un aussi, et tous vers le même
  const bundle = (m: InkEl, f: Iface, to: InkEl) => g.links.every((l) => { const q = l.a === m ? l.fa : l.b === m ? l.fb : undefined; return q?.lag !== f.lag || q === f || g.other(l, m) === to })
  const lags = (o.ifs || []).some((f) => f.lag && !g.links.some((l) => l.fa === f || l.fb === f) && bundle(o, f, n)), rank = (f: Iface) => (!f.lag ? 1 : lags && bundle(n, f, o) ? 0 : 2)
  const idle = [...idles].sort((p, q) => rank(p) - rank(q)).find((f) => rank(f) < 2 || isHost(o))
  if (idle) return idle
  const up = isSwitch(o) || isRouter(o), f: Iface = { id: newIfaceId(), name: freePort(n, up) }
  if (trunk) f.trunk = 'tous'
  else { const v = g.zoneVlan(g.zone(o)) || (o.ifs || []).map((x) => (x.trunk ? '' : String(x.vlan || '').replace(/\D/g, ''))).find(Boolean); if (v && !up) f.vlan = v }
  n.ifs = [...(n.ifs || []), f]
  return f
}
/** câbles qui arrivent sur ce switch sans dire sur quel port (anciens schémas) */
export const unnamed = (g: Graph, n: InkEl): Link[] => g.linksOf(n).filter((l) => carriesData(l) && !portLabel(l, l.a === n ? 'a' : 'b'))
/** un port libre pour chacun d'eux */
export function namePorts(doc: InkDoc, kind: (k?: string) => string, n: InkEl): void {
  for (const c of unnamed(new Graph(doc, kind), n).map((l) => l.c)) {
    const g = new Graph(doc, kind), l = g.links.find((x) => x.c === c)!, f = portFor(g, n, g.other(l, n), l.trunk)
    if (!f) continue
    if (l.a === n) { c.i1 = f.id; c.l1 = f.name } else { c.i2 = f.id; c.l2 = f.name }
  }
}
/** type de câble le plus probable entre deux équipements */
export function cableFor(a: InkEl, b: InkEl): string {
  const k = [a.k, b.k]
  if (k.some((x) => ['globe', 'cloud', 'isp'].includes(x || ''))) return 'wan'
  if (isSwitch(a) && isSwitch(b)) return 'trunk'
  if ((isRouter(a) && isSwitch(b)) || (isRouter(b) && isSwitch(a))) return [a, b].some((n) => (n.ifs || []).some((f) => /\.\d+$/.test(f.name || ''))) ? 'trunk' : 'eth'
  if ((a.k === 'ap' && !isSwitch(b) && !isRouter(b)) || (b.k === 'ap' && !isSwitch(a) && !isRouter(a))) return 'wifi'
  return 'eth'
}
