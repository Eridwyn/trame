/**
 * Lire ce qu'on colle : une configuration Cisco IOS (« show running-config ») ou un « ipconfig /all » de Windows.
 * L'équipement est ajouté, ou mis à jour s'il existe déjà ; ses câbles restent sur leurs ports.
 */
import { isHost, isRouter, isSwitch, type Iface, type InkDoc, type InkEl, type Route, type Ssid } from './types'
import { ipNum, ipStr, maskBits, netOf } from './ip'
import { logicalVlan } from './check'
import { Graph, vlanNum } from './graph'
import { ICON, zoneLabel, zoneText } from './look'
import { newIfaceId } from './migrate'
import { allVlans, dnsList, groupOf, macHex, netText, prioOf, vlanList, vlanText } from './extra'
import { hostName, trunkOf, wired, type Wired } from './config'
import { portName } from './texte'
import { isIpconfig, readIpconfig } from './ipconfig'

export interface Conf {
  name: string; kind: string; ifs: Iface[]; gw?: string
  /** machine lue dans un ipconfig */
  host?: boolean
  /** configuration entière : ce qui n'y est pas n'existe pas */
  full: boolean
  /** ports cités, même sans réglage */
  seen: Set<string>
  vlans: Map<string, string>; routes: Route[]; ssid: Ssid[]; dns: string[]
  /** `ip routing` écrit : switch de niveau 3 à coup sûr */
  l3?: boolean
  skipped?: string[]
}
const key = (s?: string) => portName(s || '').toLowerCase().replace(/^loopback/, 'lo').replace(/^port-channel/, 'po').replace(/\s+/g, '')
/** « Fa0/1 - 5 , Gi0/1 » → chaque port */
function ports(s: string): string[] {
  return s.replace(/^range\s+/i, '').split(',').flatMap((part) => {
    const m = /^\s*([a-z][a-z-]*)\s*(\S*?)(\d+)\s*-\s*(?:[a-z-]+\s*[\d/]*?)?(\d+)\s*$/i.exec(part)
    if (m && +m[4] >= +m[3] && +m[4] - +m[3] < 100) return Array.from({ length: +m[4] - +m[3] + 1 }, (_, i) => m[1] + m[2] + (+m[3] + i))
    const w = part.replace(/\s+/g, '')
    return w ? [w] : []
  }).map(portName)
}
const digitsOnly = (s: string) => /^[\d,-]+$/.test(s)

export function readConf(text: string): Conf | null {
  if (isIpconfig(text)) return readIpconfig(text)
  const o: Conf = { name: '', kind: 'router', ifs: [], full: /^\s*(end|version \d.*|current configuration.*|building configuration.*)\s*$/im.test(text), seen: new Set(), vlans: new Map(), routes: [], ssid: [], dns: [] }
  const by = new Map<string, Iface>(), mode = new Map<Iface, string>(), left = new Map<Iface, string>(), def: [string, number][] = [], stat = new Map<string, [string, number]>()
  let c: Iface[] = [], vl = '', wifi: Ssid | null = null, sw = false
  const each = (f: (x: Iface) => void) => c.forEach(f)
  for (const raw of text.split(/\r?\n/)) {
    const x = raw.replace(/^\S+\(config[^)]*\)#\s?/, ' ').trimEnd(), t = x.trim()
    let m: RegExpExecArray | null
    if (!t || t[0] === '!') continue
    if ((m = /^hostname\s+(\S+)/i.exec(t))) o.name = m[1]
    else if ((m = /^interface\s+(.+)/i.exec(t))) {
      vl = ''; wifi = null
      c = ports(m[1]).map((n) => { let f = by.get(key(n)); if (!f) { f = { id: newIfaceId(), name: n }; by.set(key(n), f); o.ifs.push(f) } o.seen.add(key(n)); return f })
    } else if ((m = /^vlan\s+([\d,\s-]+)$/i.exec(t)) && !/^\s*vlan/i.test(wifi ? x : '')) { c = []; wifi = null; vl = m[1].trim(); if (/^\d+$/.test(vl)) o.vlans.set(vl, o.vlans.get(vl) || '') } else if (wifi && (m = /^vlan\s+(\d+)/i.exec(t))) wifi.vlan = m[1]
    else if (vl && (m = /^name\s+(.+)/i.exec(t))) { if (/^\d+$/.test(vl)) o.vlans.set(vl, m[1].trim()) } else if ((m = /^dot11\s+ssid\s+(.+)/i.exec(t))) { c = []; vl = ''; wifi = { name: m[1].trim() }; o.ssid.push(wifi) } else if ((m = /^ip route (\S+) (\S+) (?:[a-z]\S* ?(?:\d\S*)? )?(\d+\.\d+\.\d+\.\d+)(?: (\d+)(?=\s|$))?/i.exec(t))) {
      const a = ipNum(m[1]), b = maskBits(m[2]), d = +(m[4] || 1)
      if (a == null || b == null || ipNum(m[3]) == null) continue
      if (!b) def.push([m[3], d])
      else { const n = netText(netOf(a, b), b), p = stat.get(n); if (!p || d < p[1]) stat.set(n, [m[3], d]) }
    } else if ((m = /^ip default-gateway (\S+)/i.exec(t))) { if (ipNum(m[1]) != null) def.push([m[1], 1]) } else if ((m = /^ip name-server (.+)/i.exec(t))) o.dns.push(...m[1].split(/\s+/).filter((q) => ipNum(q) != null))
    else if (/^ip routing$/i.test(t)) o.l3 = true
    else if (!c.length) continue
    else if ((m = /^ip address (\S+)(?: (\S+))?(\s+secondary)?/i.exec(t))) {
      if (/^dhcp$/i.test(m[1])) each((f) => { f.dhcp = '1' })
      else { const [, s, k, second] = m, a = ipNum(s), b = maskBits(k); if (a != null && b != null && !second) each((f) => { f.ip = ipStr(a); f.mask = '/' + b }) }
    } else if ((m = /^encapsulation dot1q (\d+)(\s+native)?/i.exec(t))) {
      const [, v, nat] = m
      each((f) => { f.vlan = v; if (nat) { const p = by.get(key(f.name!.replace(/\.\d+$/, ''))); if (p) p.native = v } })
    } else if (/^no switchport$/i.test(t)) { sw = true; each((f) => { mode.set(f, 'routed') }) } else if ((m = /^switchport mode (\S+)/i.exec(t))) { sw = true; const k = m[1].toLowerCase(); each((f) => { mode.set(f, k) }) } else if ((m = /^switchport trunk allowed vlan (?:(add|remove|except|none|all)\b\s*)?([\d,-]*)/i.exec(t))) {
      sw = true
      const how = (m[1] || '').toLowerCase(), L = m[2]
      each((f) => {
        const was = left.get(f)
        if (how === 'add') left.set(f, was && was !== 'tous' ? was + ',' + L : L)
        else if (how === 'remove' && was && was !== 'tous') left.set(f, vlanText(vlanList(was).filter((v) => !vlanList(L).includes(v))))
        else if (how) left.set(f, 'tous')
        else if (digitsOnly(L)) left.set(f, L)
      })
    } else if ((m = /^switchport trunk native vlan (\d+)/i.exec(t))) { sw = true; const v = m[1]; each((f) => { f.native = v }) } else if ((m = /^switchport access vlan (\d+)/i.exec(t))) { sw = true; const v = m[1]; each((f) => { f.vlan = v }) } else if ((m = /^switchport voice vlan (\d+)/i.exec(t))) { sw = true; const v = m[1]; each((f) => { f.voice = v }) } else if (/^switchport/i.test(t)) sw = true
    else if ((m = /^channel-group (\d+)/i.exec(t))) { const v = m[1]; each((f) => { f.lag = v }) } else if ((m = /^(standby|vrrp)\s+(?:(\d+)\s+)?ip\s+(\d\S+)(\s+secondary)?/i.exec(t))) {
      const [, how, G, ip, second] = m
      if (ipNum(ip) != null && !second) each((f) => { if (f.vip) return; f.vr = /^s/i.test(how) ? 'hsrp' : 'vrrp'; f.vip = ip; f.vgrp = G || '0' })
    } else if ((m = /^(?:standby|vrrp)\s+(?:\d+\s+)?priority\s+(\d+)/i.exec(t))) { const v = m[1]; each((f) => { f.vprio = v }) } else if ((m = /^description (.+)/i.exec(t))) { const v = m[1].trim(); each((f) => { f.desc = v }) } else if (/^shutdown/i.test(t)) each((f) => { f.off = '1' })
    else if (/^no shutdown/i.test(t)) each((f) => { delete f.off })
    else if (/^\S/.test(x) && !/^(no |ip |duplex|speed|spanning|negotiation|authentication|guest|mac|arp|cdp|lldp|storm|service|load|logging|keepalive|bandwidth|delay|mtu|media|power|snmp|udld|auto|srr|priority|queue|encapsulation|standby|vrrp|channel|nat|zone|crypto|tunnel|access|bridge|station|antenna|broadcast)/i.test(t)) { c = []; vl = ''; wifi = null }
  }
  if (!o.name || (!o.ifs.length && !o.ssid.length)) return null
  o.gw = def.sort((a, b) => a[1] - b[1])[0]?.[0]
  o.routes = [...stat].map(([net, [via]]) => ({ net, via }))
  o.dns = [...new Set(o.dns)]
  for (const f of o.ifs) {
    const v = /^vlan(\d+)$/i.exec(f.name || ''), md = mode.get(f), T = left.get(f)
    if (v) { sw = true; f.vlan ||= v[1] }
    // le mode décide : un port d'accès garde souvent d'anciens réglages de trunk, et l'inverse
    if (md === 'trunk' || (!md && T && !f.vlan)) f.trunk = T && !allVlans(T) ? vlanText(vlanList(T)) || 'tous' : 'tous'
    if (f.trunk) { delete f.vlan; delete f.voice } else if (md && !/\.\d+$/.test(f.name!)) delete f.native
    if (md === 'routed') { delete f.vlan; delete f.voice; delete f.native }
    if (f.vip && f.vgrp === groupOf({ ...f, vgrp: undefined })) delete f.vgrp
    if (!f.vip) { delete f.vprio; delete f.vgrp }
  }
  // un agrégat se règle sur son Port-channel : ses ports en héritent
  for (const p of o.ifs.filter((f) => /^po(rt-channel)?\d+$/i.test(f.name || ''))) {
    const M = o.ifs.filter((f) => f !== p && f.lag === /(\d+)$/.exec(p.name!)![1])
    if (!M.length) continue
    M.forEach((f, i) => { for (const k of ['trunk', 'native', 'vlan', 'voice'] as const) if (p[k]) f[k] = p[k]; if (f.trunk) delete f.vlan; if (!i) for (const k of ['ip', 'mask', 'dhcp', 'vr', 'vip', 'vgrp', 'vprio'] as const) if (p[k]) f[k] = p[k] })
    o.ifs = o.ifs.filter((f) => f !== p)
  }
  const routed = o.ifs.some((f) => (f.ip || f.dhcp) && !/^(vlan|lo)/i.test(f.name || ''))
  o.kind = o.ssid.length ? 'ap' : !sw ? 'router' : o.l3 || routed || o.ifs.filter((f) => f.ip && /^vlan/i.test(f.name || '')).length > 1 ? 'l3switch' : 'switch'
  // un port sans réglage, ou l'interface vide du VLAN 1, n'apprend rien
  o.ifs = o.ifs.filter((f) => !/^(dot11|null)/i.test(f.name!) && (f.ip || f.dhcp || f.trunk || f.native || f.lag || f.desc || (!/^vlan/i.test(f.name!) && (f.vlan || f.voice || f.off))))
  return o
}

export interface ConfDiff { node?: InkEl; lines: string[] }
type KindName = (k?: string) => string
const FIELDS = ['ip', 'mask', 'vlan', 'trunk', 'native', 'voice', 'off', 'dhcp', 'vr', 'vip', 'vgrp', 'vprio'] as const
const find = (g: Graph, c: Conf) => { const n = c.name.toLowerCase(); return n ? g.nodes.find((x) => g.name(x).toLowerCase() === n) || g.nodes.find((x) => !!x.p?.name && hostName(x.p.name).toLowerCase() === n) : undefined }
/** la carte du schéma dont parle la configuration */
function match(node: InkEl, c: Conf, f: Iface, taken: Set<Iface>): Iface | undefined {
  const L = (node.ifs || []).filter((x) => !taken.has(x)), named = L.find((x) => x.name && key(x.name) === key(f.name))
  if (named || !c.host) return named
  return L.find((x) => x.mac && macHex(x.mac) === macHex(f.mac)) || L.find((x) => x.ip && x.ip === f.ip) || (L.length === 1 && c.ifs.length === 1 ? L[0] : L.find((x) => !x.name))
}
/** ce qu'une interface règle, écrit pareil des deux côtés pour comparer */
function facts(f: Iface, w: Wired | null) {
  const o: Record<string, string> = {}, t = w ? trunkOf(f, w) : f.trunk || '', svi = /^vlan|\.\d+$/i.test(f.name || ''), ip = ipNum(f.ip) != null && !f.dhcp
  if (f.dhcp) o.a = 'DHCP'; else if (ip) o.a = `${f.ip}/${maskBits(f.mask) ?? 24}`
  if (svi) o.b = 'VLAN ' + logicalVlan(f); else if (!ip && t) { o.b = 'trunk ' + t; if (+vlanNum(f.native) > 1) o.c = 'natif ' + vlanNum(f.native) } else if (!ip && !f.dhcp) { if (+vlanNum(f.vlan) > 1) o.b = 'VLAN ' + vlanNum(f.vlan); if (vlanNum(f.voice)) o.c = 'voix ' + vlanNum(f.voice) }
  if (f.vr && f.vip) o.d = `${f.vr.toUpperCase()} ${f.vip} (groupe ${groupOf(f)}, priorité ${prioOf(f)})`
  if (f.off) o.e = 'éteint'
  return Object.values(o).join(', ')
}
const lag = (f: Iface, w: Wired) => w.lag.get(f) || ''
const hostFacts = (f?: Iface) => (!f ? 'absente' : [f.dhcp ? 'DHCP' : '', f.ip ? f.ip + '/' + (maskBits(f.mask) ?? 24) : '', f.dns ? 'DNS ' + dnsList(f.dns).join(', ') : '', f.mac ? 'MAC ' + f.mac : ''].filter(Boolean).join(', ') || 'sans réglage')
const hostSame = (a: Iface, b: Iface) => (a.ip || '') === (b.ip || '') && (maskBits(a.mask) ?? 24) === (maskBits(b.mask) ?? 24) && !!a.dhcp === !!b.dhcp && dnsList(a.dns).join() === dnsList(b.dns).join() && (!b.mac || macHex(a.mac) === macHex(b.mac))
const routeKey = (r: Route) => `${r.net} via ${r.via}`, ssidKey = (s: Ssid) => s.name + (s.vlan ? ` (VLAN ${s.vlan})` : '')
const zoneToName = (g: Graph, c: Conf) => [...c.vlans].flatMap(([v, n]) => { const z = n && !/^vlan0*\d+$/i.test(n) ? g.zones.filter((q) => g.zoneVlan(q) === v) : []; return z.length === 1 && /^vlan\s*\d+$/i.test(zoneText(z[0]).name) ? [{ z: z[0], v, n }] : [] })
const emptied = (node: InkEl, c: Conf, w: Wired) => (c.host ? [] : (node.ifs || []).filter((x) => c.seen.has(key(x.name)) && !c.ifs.some((f) => key(f.name) === key(x.name)) && !lag(x, w) && !!facts(x, w)))

export function diffConf(doc: InkDoc, kind: KindName, c: Conf): ConfDiff {
  const g = new Graph(doc, kind), node = find(g, c), lines: string[] = []
  if (!node) return { lines }
  const w = wired(g, node), taken = new Set<Iface>(), say = (what: string, a: string, b: string) => lines.push(`${what} : ${a} sur le schéma, ${b} dans ${c.host ? 'ipconfig' : 'la configuration'}`)
  if (c.l3 && node.k === 'switch') say('Type', 'switch', 'switch de niveau 3')
  for (const f of c.ifs) {
    const p = match(node, c, f, taken)
    if (p) taken.add(p)
    if (c.host) { if (!p || !hostSame(p, f)) say(f.name!, hostFacts(p), hostFacts(f)); continue }
    const a = p ? facts(p, w) : '', b = facts(f, null), ga = p ? lag(p, w) : '', gb = f.lag || ''
    if (!p || a !== b || (gb && ga !== gb)) say(f.name!, !p ? 'absente' : [a, ga && 'LACP ' + ga].filter(Boolean).join(', ') || 'sans réglage', [b, gb && 'LACP ' + gb].filter(Boolean).join(', ') || 'sans réglage')
  }
  for (const f of emptied(node, c, w)) say(f.name!, facts(f, w), 'sans réglage')
  if (c.gw ? node.p?.gw !== c.gw : c.full && node.p?.gw && !c.ifs.some((f) => f.dhcp)) say('Passerelle', node.p?.gw || 'aucune', c.gw || 'aucune')
  const sets = (what: string, A: string[], B: string[]) => { for (const x of B) if (!A.includes(x)) lines.push(`${what} ${x} : absente du schéma`); if (c.full && !c.host) for (const x of A) if (!B.includes(x)) lines.push(`${what} ${x} : absente de la configuration`) }
  sets('Route', (node.routes || []).map(routeKey), c.routes.map(routeKey))
  if (c.ssid.length) sets('Borne, Wi-Fi', (node.ssid || []).map(ssidKey), c.ssid.map(ssidKey))
  const dns = [...new Set((node.ifs || []).flatMap((f) => dnsList(f.dns)))]
  if (!c.host && c.dns.length && c.dns.join() !== dns.join()) say('DNS', dns.join(', ') || 'aucun', c.dns.join(', '))
  for (const { v, n } of zoneToName(g, c)) lines.push(`VLAN ${v} : sans nom sur le schéma, « ${n} » dans la configuration`)
  return { node, lines }
}
/** rend l'équipement ajouté ou mis à jour (les câbles déjà branchés restent sur leurs ports) */
export function applyConf(doc: InkDoc, kind: KindName, c: Conf): { node: InkEl; added: boolean } {
  const u = doc.u || 1, g = new Graph(doc, kind)
  let node = find(g, c)
  const added = !node
  if (!node) {
    node = { t: 'stamp', id: 'n' + Math.random().toString(36).slice(2, 9), k: c.kind, c: '#1d2033', s: ICON * u, ns: 1, p: { name: c.name }, pv: ['name', 'ip', 'mask'], x: Math.max(60 * u, ...g.nodes.map((n) => n.x! + 260 * u)), y: g.nodes.length ? Math.min(...g.nodes.map((n) => n.y!)) : 60 * u }
    // un PC se range tout seul dans la zone de son adresse
    const z = c.host && g.zones.find((q) => { const n = g.zoneNet(q); return !!n && c.ifs.some((f) => { const a = ipNum(f.ip); return a != null && netOf(a, n.bits) === netOf(n.net, n.bits) }) })
    if (z) node.zn = z.id
    doc.els.push(node)
  } else if (c.l3 && node.k === 'switch') node.k = 'l3switch'
  else if (!c.host && isHost(node)) node.k = c.kind
  else if (!c.host && c.kind !== 'ap' && !isRouter(node) && !isSwitch(node)) node.k = c.kind
  const w = wired(g, node), ifs = (node.ifs ??= []), taken = new Set<Iface>(), one = c.host && c.ifs.length === 1
  const empty = emptied(node, c, w)
  for (const f of c.ifs) {
    const p = match(node, c, f, taken)
    if (!p) { const n = { ...f }; if (one && !ifs.length) delete n.name; ifs.push(n); taken.add(n); continue }
    taken.add(p)
    if (c.host) {
      for (const k of ['ip', 'mask', 'dhcp', 'dns'] as const) if (f[k]) p[k] = f[k]; else delete p[k]
      if (f.mac && macHex(p.mac) !== macHex(f.mac)) p.mac = f.mac
      if (!p.name && !one) p.name = f.name
      continue
    }
    if (facts(p, w) !== facts(f, null)) for (const k of FIELDS) if (f[k]) p[k] = f[k]; else delete p[k]
    if (f.lag && w.lag.get(p) !== f.lag) p.lag = f.lag
    // « vers SW1 Gi0/1 » est écrit par Trame d'après le câble : ce n'est pas une remarque à garder
    if (f.desc && f.desc !== w.desc.get(p)) p.desc = f.desc
  }
  for (const f of empty) for (const k of FIELDS) delete f[k]
  if (c.gw) node.p = { ...node.p, gw: c.gw }
  else if (c.full && node.p?.gw && !c.ifs.some((f) => f.dhcp)) { node.p = { ...node.p }; delete node.p.gw }
  if (!c.host) {
    const merge = <T>(A: T[] | undefined, B: T[], k: (x: T) => string) => (c.full ? B : [...(A || []), ...B.filter((x) => !(A || []).some((y) => k(y) === k(x)))])
    const R = merge(node.routes, c.routes, routeKey), S = c.ssid.length ? merge(node.ssid, c.ssid, ssidKey) : node.ssid || []
    if (R.length) node.routes = R; else delete node.routes
    if (S.length) node.ssid = S; else delete node.ssid
    if (c.dns.length && c.dns.join() !== [...new Set(ifs.flatMap((f) => dnsList(f.dns)))].join()) { for (const f of ifs) delete f.dns; const f = ifs.find((x) => x.ip || x.dhcp) || ifs[0]; if (f) f.dns = c.dns.join(',') }
    for (const { z, v, n } of zoneToName(g, c)) z.lb = zoneLabel(`VLAN ${v} ${n}`, zoneText(z).net)
  }
  if (!ifs.length) delete node.ifs
  return { node, added }
}
