/**
 * Configuration réseau d'un Linux (/etc/network/interfaces), Proxmox compris.
 *
 * Une carte ne sert qu'une fois : ses cartes physiques sont d'abord réunies (agrégat LACP), puis chaque pont en reçoit une.
 * Une adresse posée sur un pont ou un agrégat au bout d'un trunk part avec l'étiquette de son VLAN, comme sur une carte.
 */
import { isHost, isLoop, type Iface, type InkEl } from './types'
import { ipNum } from './ip'
import type { Graph, Link } from './graph'
import { vlanNum } from './graph'
import { dnsList } from './extra'
import type { Wired } from './config'

export interface LinuxHost {
  g: Graph; e: InkEl; w: Wired; pve: boolean
  about: (f: Iface) => string
  /** VLAN à étiqueter pour cette adresse au bout de ce câble (vide : aucun) */
  tag: (f: Iface, l?: Link) => string
  /** adresse, passerelle, DNS et routes d'une interface */
  address: (f: Iface, name: string) => string[]
}
/** ce qui sort vers le réseau : une carte, ou plusieurs réunies */
interface Up { name: string; cards: Iface[]; link?: Link; bond?: Iface; lacp?: true; used?: true }
interface Bridge { name: string; f?: Iface; up?: Up }

const SUB = /\.(\d+)$/, isBridge = (s = '') => /^(vmbr|br)\d*$/i.test(s), isBond = (s = '') => /^(bond|team)\d*$/i.test(s)
const addressed = (f?: Iface) => !!f && (ipNum(f.ip) != null || !!f.dhcp)

export function linuxInterfaces({ g, e, w, pve, about, tag, address }: LinuxHost): string[] {
  const ifs = e.ifs || [], L: string[] = [], raw = (f: Iface) => (f.name && !/\s/.test(f.name) ? f.name : '')
  const linkOf = (f: Iface) => {
    const L = g.linksOf(e).filter((l) => g.portOf(l, e) === f || (!g.portOf(l, e) && ifs.length === 1))
    // une machine virtuelle branchée sur le pont n'est pas ce qui le relie au réseau
    return L.find((l) => !pve || !isHost(g.other(l, e))) || (isBridge(f.name) ? undefined : L[0])
  }
  // une adresse notée sans nom de carte, à côté de vraies cartes câblées : c'est celle du pont ou de l'agrégat
  const cabled = ifs.filter((f) => linkOf(f)), loose = ifs.find((f) => !f.name && addressed(f) && !cabled.includes(f) && cabled.length > 0 && (pve || cabled.some((x) => w.lag.has(x))))
  const label = new Map(ifs.map((f, i) => [f, f === loose ? (pve ? 'vmbr0' : 'bond0') : raw(f) || (pve ? 'eno' + (i + 1) : 'eth' + i)]))
  const nameOf = (f: Iface) => label.get(f)!, subs = ifs.filter((f) => SUB.test(nameOf(f)))
  const cards = ifs.filter((f) => !subs.includes(f) && !isBridge(nameOf(f)) && !isBond(nameOf(f)) && !isLoop(nameOf(f)))

  const { ups, bonds } = uplinks(cards, ifs.filter((f) => isBond(nameOf(f))))
  const bridges = bridgesOf()

  /** ce câble mène-t-il à ce VLAN ? 2 : port d'accès de ce VLAN ; 1 : trunk qui le laisse passer */
  function reach(l: Link | undefined, v: string): 0 | 1 | 2 {
    if (!l) return 0
    if (l.trunk) return g.carries(l, v) ? 1 : 0
    return vlanNum(g.portOf(l, g.other(l, e))?.vlan) === v ? 2 : 0
  }
  /** cartes réunies par groupe LACP, puis cartes seules */
  function uplinks(all: Iface[], named: Iface[]) {
    const groups = new Map<string, Iface[]>(), o: Up[] = []
    for (const f of all) { const G = w.lag.get(f); if (G) groups.set(G, [...(groups.get(G) || []), f]) }
    const free = [...named], used = new Set(named.map(nameOf)), next = () => { let i = 0; while (used.has('bond' + i)) i++; used.add('bond' + i); return 'bond' + i }
    // « bond0 » va au groupe dont les câbles portent son VLAN ; à défaut, au premier qui n'a pas déjà son adresse
    const G = [...groups.values()], mate = new Map<Iface[], Iface>(), vb = (b: Iface) => { const kid = subs.find((s) => nameOf(s).replace(SUB, '') === nameOf(b)); return SUB.exec(kid ? nameOf(kid) : '')?.[1] || vlanNum(b.vlan) || g.addrVlan(b.ip) }
    for (const b of [...named].sort((p, q) => +!vb(p) - +!vb(q))) {
      const v = vb(b), L = G.filter((x) => !mate.has(x) && !(addressed(b) && x.some(addressed))), list = (v && (L.find((x) => reach(linkOf(x[0]), v) === 2) || L.find((x) => reach(linkOf(x[0]), v)))) || L[0] || G.find((x) => !mate.has(x))
      if (list) mate.set(list, b)
    }
    for (const list of G) { const bond = mate.get(list); if (bond) free.splice(free.indexOf(bond), 1); o.push({ name: bond ? nameOf(bond) : next(), cards: list, link: linkOf(list[0]), bond, lacp: true }) }
    const alone = all.filter((f) => !w.lag.has(f))
    // « bond0 » écrit sans agrégat sur les câbles : il réunit les cartes sans adresse
    const spare = alone.filter((f) => !addressed(f))
    if (free.length === 1 && spare.length) { o.push({ name: nameOf(free[0]), cards: spare, link: linkOf(spare[0]) || linkOf(free[0]), bond: free[0] }); free.length = 0 }
    for (const f of free) o.push({ name: nameOf(f), cards: [], link: linkOf(f), bond: f })
    for (const f of alone) if (!o.some((u) => u.cards.includes(f))) o.push({ name: nameOf(f), cards: [f], link: linkOf(f) })
    return { ups: o, bonds: o.filter((u) => u.bond || u.lacp) }
  }
  /** les ponts, et la carte que chacun reçoit */
  function bridgesOf(): Bridge[] {
    const o: Bridge[] = ifs.filter((f) => isBridge(nameOf(f))).map((f) => ({ name: nameOf(f), f }))
    for (const s of subs) { const b = nameOf(s).replace(SUB, ''); if (isBridge(b) && !o.some((x) => x.name === b)) o.push({ name: b }) }
    if (pve && !o.length) {
      // Proxmox : l'adresse est sur un pont, auquel les machines virtuelles se branchent
      const f = cards.find(addressed) || ups.map((u) => u.bond).find(addressed) || cards[0]
      if (f) o.push({ name: 'vmbr0', f, up: ups.find((u) => u.cards.includes(f) || u.bond === f) })
    }
    for (const b of o) if (b.up) b.up.used = true
    const busy = (u: Up) => u.used || addressed(u.bond) || u.cards.some(addressed)
    const vlanOf = (b: Bridge) => { const kid = subs.find((s) => nameOf(s).replace(SUB, '') === b.name); return SUB.exec(kid ? nameOf(kid) : '')?.[1] || g.addrVlan(b.f?.ip) }
    // ceux dont on connaît le VLAN choisissent d'abord
    for (const b of [...o].sort((p, q) => +!vlanOf(p) - +!vlanOf(q))) if (!b.up && !(b.f && linkOf(b.f))) {
      const v = vlanOf(b)
      const free = ups.filter((u) => !busy(u))
      b.up = (v && (free.find((u) => reach(u.link, v) === 2) || free.find((u) => reach(u.link, v)))) || free.find((u) => u.link) || free[0]
      if (b.up) b.up.used = true
    }
    // une carte en trunk dans aucun pont : les machines virtuelles n'auraient pas leurs VLAN
    if (pve) for (const u of ups) if (u.link?.trunk && !busy(u) && u.cards.length) { let i = 0; while (o.some((b) => b.name === 'vmbr' + i)) i++; u.used = true; o.push({ name: 'vmbr' + i, up: u }) }
    return o
  }
  const head = (f: Iface | undefined, name: string) => {
    L.push('', '# ' + ((f && about(f)) || name))
    if (!f) return
    if (!raw(f) && f !== loose) L.push('# nom de la carte à vérifier : ip link')
    if (f.mac) L.push('# adresse MAC notée sur le schéma : ' + f.mac.replace(/\s+/g, ' ').trim())
    if (f.off) L.push('# carte éteinte sur le schéma : elle ne démarre pas toute seule')
  }
  /** une interface, avec son adresse si elle en a une : sur elle-même, ou dans le VLAN `v` */
  const put = (name: string, f: Iface | undefined, v: string, body: string[] = [], off = false) => {
    const A = f && addressed(f) ? address(f, v ? name + '.' + v : name) : []
    if (!off) L.push('auto ' + name)
    if (v || !A.length) { L.push(`iface ${name} inet manual`, ...body); if (!v) return }
    if (v) { L.push(''); if (!off) L.push(`auto ${name}.${v}`) }
    L.push(...A, ...(v ? (isBridge(name) ? [] : ['    vlan-raw-device ' + name]) : body))
  }
  /** d'autres adresses notées sur les cartes d'un même agrégat : aucune ne se perd */
  const more = (name: string, u: Up | undefined, but?: Iface) => { for (const x of u?.cards || []) if (x !== but && addressed(x)) { const t = tag(x, u!.link), n = t ? name + '.' + t : name; L.push('', '# ' + (about(x) || nameOf(x)), ...(t ? ['auto ' + n] : []), ...address(x, n), ...(t && !isBridge(name) ? ['    vlan-raw-device ' + name] : [])) } }
  for (const f of ifs) if (isLoop(nameOf(f)) && !subs.includes(f) && addressed(f)) L.push('', '# ' + (about(f) || nameOf(f)), ...address(f, 'lo'))
  const under = (f: Iface) => bridges.find((b) => b.up?.cards.includes(f)) || bonds.find((u) => u.cards.includes(f))
  for (const f of cards) {
    head(f, nameOf(f))
    if (under(f)) L.push(`iface ${nameOf(f)} inet manual`)
    else put(nameOf(f), f, tag(f, linkOf(f)), [], !!f.off)
  }
  for (const u of bonds) {
    const f = u.bond || u.cards.find(addressed), inBridge = bridges.some((b) => b.up === u)
    head(u.bond, u.name)
    put(u.name, inBridge ? undefined : f, inBridge || !f ? '' : tag(f, u.link), ['    bond-slaves ' + (u.cards.map(nameOf).join(' ') || 'none'), '    bond-miimon 100', '    bond-mode ' + (u.lacp ? '802.3ad' : 'active-backup')])
    if (!inBridge) more(u.name, u, f)
  }
  for (const b of bridges) {
    const l = b.up?.link || (b.f && linkOf(b.f)), kids = subs.some((s) => nameOf(s).replace(SUB, '') === b.name), v = b.f ? tag(b.f, l) : ''
    if (b.f && !cards.includes(b.f)) head(b.f, b.name); else L.push('')
    if (!b.up) L.push('# carte physique à compléter dans bridge-ports')
    put(b.name, b.f, v, ['    bridge-ports ' + (b.up?.name || 'none'), '    bridge-stp off', '    bridge-fd 0', ...(kids || v || l?.trunk || b.f?.trunk ? ['    bridge-vlan-aware yes', '    bridge-vids 2-4094'] : [])], !!b.f?.off)
    more(b.name, b.up, b.f)
  }
  for (const s of subs) {
    const n = nameOf(s), base = n.replace(SUB, '')
    head(s, n)
    if (!ifs.some((f) => nameOf(f) === base) && !bridges.some((b) => b.name === base) && !ups.some((u) => u.name === base) && !L.includes(`iface ${base} inet manual`)) L.push('auto ' + base, `iface ${base} inet manual`, '')
    put(n, s, '', isBridge(base) ? [] : ['    vlan-raw-device ' + base], !!s.off)
  }
  return L
}
/** serveurs DNS lisibles d'une interface */
export const dnsLine = (f: Iface) => { const d = dnsList(f.dns).filter((x) => ipNum(x) != null); return d.length ? ['    dns-nameservers ' + d.join(' ')] : [] }
