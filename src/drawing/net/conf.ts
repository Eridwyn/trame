/**
 * Lire ce qu'on colle : une configuration Cisco IOS (« show running-config ») ou un « ipconfig /all » de Windows.
 * L'équipement est ajouté, ou mis à jour s'il existe déjà ; ses câbles restent sur leurs ports.
 */
import { isHost, isLoop, isRouter, isSwitch, isVirtual, type Iface, type InkDoc, type InkEl, type Route, type Ssid } from './types'
import { ipNum, ipStr, maskBits, netOf } from './ip'
import { logicalVlan } from './check'
import { Graph, vlanNum } from './graph'
import { ICON, zoneLabel, zoneText } from './look'
import { newIfaceId } from './migrate'
import { DROP, allVlans, dnsList, dropOf, groupOf, macHex, netText, prioOf, vlanList, vlanText } from './extra'
import { hostName, trunkOf, vlanNames, wired, type Wired } from './config'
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
  /** ce que Trame a vu sans savoir le mettre sur un schéma : à dire, jamais à taire */
  unread: string[]
  /** route par défaut vers une interface (Dialer1) : la passerelle du schéma n'est pas à effacer */
  gwIf?: string
  /** interfaces dont l'adresse n'est pas dite en clair (« negotiated ») */
  bare: Set<string>
  /** les mêmes interfaces, agrégats compris : pour un schéma où « Po1 » est dessiné comme un port */
  alt?: Iface[]
  /** plusieurs équipements dans le même texte */
  several?: string[]
}
/** commandes utiles que le schéma ne sait pas porter */
const UNREAD: [RegExp, string][] = [
  [/^ip address \S+ \S+\s+secondary/i, 'adresse secondaire'], [/^(standby|vrrp)\s.*\ssecondary/i, 'adresse de secours en plus'], [/^ipv6 (address|route|enable)/i, 'IPv6'],
  [/^(ip |ipv6 )?access-(list|group)/i, 'listes de contrôle d’accès (ACL)'], [/^(ip )?vrf\b/i, 'VRF'], [/^ip nat\b/i, 'NAT'], [/^ip (dhcp (pool|excluded)|helper-address)/i, 'serveur ou relais DHCP'],
  [/^router (ospf|eigrp|bgp|rip|isis)/i, 'routage dynamique'], [/^(crypto (map|isakmp|ipsec|ikev2)|tunnel (source|destination))/i, 'VPN'], [/^vrrp \d+ address-family/i, 'VRRP en « address-family »'],
]
/** abréviations courantes d'IOS : « int fa0/1 », « sw acc vlan 10 », « shut » */
function spell(s: string): string {
  const t = s.replace(/^int(?:e\w*)?\s+(?=[a-z])/i, 'interface ').replace(/^(no\s+)?shut\w*$/i, '$1shutdown').replace(/^ip\s+add\w*\s/i, 'ip address ').replace(/^desc\w*\s/i, 'description ')
  if (!/^(no\s+)?sw\w*(\s|$)/i.test(t)) return t
  const W: [RegExp, string][] = [[/^sw\w*$/i, 'switchport'], [/^acc\w*$/i, 'access'], [/^tr\w*$/i, 'trunk'], [/^mo\w*$/i, 'mode'], [/^all?o\w*$/i, 'allowed'], [/^nat\w*$/i, 'native'], [/^voi\w*$/i, 'voice'], [/^vla?n?$/i, 'vlan']]
  return t.split(/\s+/).map((w) => W.find(([re]) => re.test(w))?.[1] ?? w).join(' ')
}
/** sans les bannières (texte libre, qui peut ressembler à des commandes) ni les « --More-- » d'un journal de console */
function lines(text: string): string[] {
  const L = text.split(/\r?\n/), out: string[] = []
  for (let i = 0; i < L.length; i++) {
    const m = /^\s*(?:\S+\(config[^)]*\)#\s?)?banner\s+\S+\s+(\^\S|\S)(.*)$/i.exec(L[i])
    if (m) {
      if (!m[2].includes(m[1])) { const end = L.findIndex((x, k) => k > i && x.includes(m[1])); if (end > 0) i = end }
      continue
    }
    // eslint-disable-next-line no-control-regex -- les retours arrière que la console envoie après « --More-- »
    out.push(L[i].replace(/^.*?-+\s?More\s?-+[\s\x08]*/i, ' '))
  }
  return out
}
const key = (s?: string) => portName((s || '').replace(/\s+/g, '')).toLowerCase().replace(/^loopback/, 'lo').replace(/^tunnel/, 'tu').replace(/^dialer/, 'di')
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
  const o: Conf = { name: '', kind: 'router', ifs: [], full: /^(version \d+\.\d.*|\s*! .+ — généré par Trame .*)$/im.test(text) && /^\s*end\s*$/im.test(text), seen: new Set(), vlans: new Map(), routes: [], ssid: [], dns: [], unread: [], bare: new Set() }
  const names: string[] = [], unread = (s: string) => { if (!o.unread.includes(s)) o.unread.push(s) }
  const by = new Map<string, Iface>(), mode = new Map<Iface, string>(), left = new Map<Iface, string>(), def: [string, number][] = [], stat = new Map<string, [string, number]>()
  let c: Iface[] = [], vl = '', wifi: Ssid | null = null, sw = false
  const each = (f: (x: Iface) => void) => c.forEach(f)
  const objects = new Map<string, string>()
  for (const raw of lines(text)) {
    const x = raw.replace(/^\S+\(config[^)]*\)#\s?/, ' ').trimEnd(), t = spell(x.trim())
    let m: RegExpExecArray | null
    if (!t || t[0] === '!') continue
    const lost = UNREAD.find(([re]) => re.test(t))
    if (lost) unread(lost[1])
    if ((m = /^hostname\s+(\S+)/i.exec(t))) { o.name ||= m[1]; if (!names.includes(m[1])) names.push(m[1]) }
    else if ((m = /^ip route (\d\S+) (\d\S+) ([a-z]\S*(?: \d+(?:\/\d+)+)?)(?!\s+\d+\.\d)(?:\s.*)?$/i.exec(t)) && ipNum(m[3]) == null) { if (!maskBits(m[2]) && ipNum(m[1]) != null) o.gwIf = m[3]; unread(`route vers ${m[3]}`) }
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
    else if ((m = /^track\s+(\d+)\s+interface\s+(.+?)\s+(?:line-protocol|ip routing)/i.exec(t))) { c = []; objects.set(m[1], ports(m[2])[0]) }
    else if (!c.length) continue
    else if ((m = /^ip address (\S+)(?: (\S+))?(\s+secondary)?/i.exec(t))) {
      if (/^dhcp$/i.test(m[1])) each((f) => { f.dhcp = '1' })
      else if (/^negotiated$/i.test(m[1])) { unread('adresse négociée (PPP)'); each((f) => { o.bare.add(key(f.name)) }) }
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
        // sans liste avant : tout, sauf ceux-là
        else if ((how === 'remove' || how === 'except') && digitsOnly(L)) { const no = new Set(vlanList(L)); left.set(f, vlanText(vlanList(how === 'remove' && was && was !== 'tous' ? was : '1-4094').filter((v) => !no.has(v)))) }
        else if (how) left.set(f, 'tous')
        else if (digitsOnly(L)) left.set(f, L)
      })
    } else if ((m = /^switchport trunk native vlan (\d+)/i.exec(t))) { sw = true; const v = m[1]; each((f) => { f.native = v }) } else if ((m = /^switchport access vlan (\d+)/i.exec(t))) { sw = true; const v = m[1]; each((f) => { f.vlan = v }) } else if ((m = /^switchport voice vlan (\d+)/i.exec(t))) { sw = true; const v = m[1]; each((f) => { f.voice = v }) } else if (/^switchport/i.test(t)) sw = true
    else if ((m = /^channel-group (\d+)/i.exec(t))) { const v = m[1]; each((f) => { f.lag = v }) } else if ((m = /^(standby|vrrp)\s+(?:(\d+)\s+)?ip\s+(\d\S+)(\s+secondary)?/i.exec(t))) {
      const [, how, G, ip, second] = m
      if (ipNum(ip) != null && !second) each((f) => { if (f.vip) return; f.vr = /^s/i.test(how) ? 'hsrp' : 'vrrp'; f.vip = ip; f.vgrp = G || '0' })
    } else if ((m = /^(?:standby|vrrp)\s+(?:\d+\s+)?track\s+(\d+(?!\S)|[a-z]\S*(?:\s\d+\/\S+)?)(?:\s+(?:decrement\s+)?(\d+)|\s+(shutdown))?/i.exec(t))) {
      const [, what, d, shut] = m
      each((f) => { if (f.vtrk) { unread('deuxième lien suivi'); return } f.vtrk = what; f.vdec = shut ? '255' : d || '10' })
    } else if ((m = /^(?:standby|vrrp)\s+(?:\d+\s+)?priority\s+(\d+)/i.exec(t))) { const v = m[1]; each((f) => { f.vprio = v }) } else if ((m = /^description (.+)/i.exec(t))) { const v = m[1].trim(); each((f) => { f.desc = v }) } else if (/^shutdown/i.test(t)) each((f) => { f.off = '1' })
    else if (/^no shutdown/i.test(t)) each((f) => { delete f.off })
    else if (/^\S/.test(x) && !/^(no |ip |duplex|speed|spanning|negotiation|authentication|guest|mac|arp|cdp|lldp|storm|service|load|logging|keepalive|bandwidth|delay|mtu|media|power|snmp|udld|auto|srr|priority|queue|encapsulation|standby|vrrp|channel|nat|zone|crypto|tunnel|access|bridge|station|antenna|broadcast)/i.test(t)) { c = []; vl = ''; wifi = null }
  }
  if (names.length > 1) o.several = names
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
    if (f.vtrk) {
      // un numéro renvoie à un objet « track » ; ce qu'il surveille d'autre qu'un port (une adresse, une route) n'a pas sa place sur le schéma
      const p = /^\d+$/.test(f.vtrk) ? objects.get(f.vtrk) : ports(f.vtrk)[0]
      if (p) f.vtrk = p; else { if (f.vip) unread('suivi d’une adresse ou d’une route'); delete f.vtrk }
      if (!f.vtrk || f.vdec === String(DROP)) delete f.vdec
    }
    if (!f.vip) { delete f.vprio; delete f.vgrp; delete f.vtrk; delete f.vdec }
  }
  // un agrégat se règle sur son Port-channel : ses ports en héritent
  o.alt = structuredClone(o.ifs)
  for (const p of o.alt) for (const f of o.alt) if (f !== p && f.lag && key(p.name) === 'po' + f.lag) { for (const k of ['trunk', 'native', 'vlan', 'voice'] as const) if (p[k]) f[k] = p[k]; if (f.trunk) delete f.vlan }
  for (const p of o.ifs.filter((f) => /^po(rt-channel)?\d+$/i.test(f.name || ''))) {
    const M = o.ifs.filter((f) => f !== p && f.lag === /(\d+)$/.exec(p.name!)![1])
    if (!M.length) continue
    M.forEach((f, i) => { for (const k of ['trunk', 'native', 'vlan', 'voice'] as const) if (p[k]) f[k] = p[k]; if (f.trunk) delete f.vlan; if (!i) for (const k of ['ip', 'mask', 'dhcp', 'vr', 'vip', 'vgrp', 'vprio', 'vtrk', 'vdec'] as const) if (p[k]) f[k] = p[k] })
    o.ifs = o.ifs.filter((f) => f !== p)
    // les sous-interfaces du Port-channel sont, sur le schéma, celles de son premier port
    for (const f of o.ifs) if (key(f.name).startsWith(key(p.name) + '.')) { f.name = M[0].name + f.name!.slice(f.name!.lastIndexOf('.')); o.seen.add(key(f.name)) }
  }
  const routed = o.ifs.some((f) => (f.ip || f.dhcp) && !isVirtual(f.name || ''))
  o.kind = o.ssid.length ? 'ap' : !sw ? 'router' : o.l3 || routed || (!o.full && o.ifs.filter((f) => f.ip && /^vlan/i.test(f.name || '')).length > 1) ? 'l3switch' : 'switch'
  // un port sans réglage, ou l'interface vide du VLAN 1, n'apprend rien
  const tells = (f: Iface) => !/^(dot11|null)/i.test(f.name!) && (f.ip || f.dhcp || f.trunk || f.native || f.lag || f.desc || o.bare.has(key(f.name)) || (!/^vlan/i.test(f.name!) && (f.vlan || f.voice || f.off)))
  o.ifs = o.ifs.filter(tells)
  o.alt = o.alt.some((f) => /^po\d+$/.test(key(f.name))) ? o.alt.filter(tells) : undefined
  // un switch qui a des adresses dans plusieurs réseaux, mais pas « ip routing » : il ne route pas
  if (o.full && sw && !o.l3 && o.ifs.filter((f) => f.ip && !isLoop(f.name)).length > 1) unread('pas de « ip routing » dans ce texte, donc ce switch ne passe pas d’un VLAN à l’autre')
  return o
}

export interface ConfDiff { node?: InkEl; lines: string[]; /** écarts que la mise à jour ne touche pas */ kept: string[]; /** noms de VLAN sans zone sur le schéma pour les porter */ names: string[] }
type KindName = (k?: string) => string
const FIELDS = ['ip', 'mask', 'vlan', 'trunk', 'native', 'voice', 'off', 'dhcp', 'vr', 'vip', 'vgrp', 'vprio', 'vtrk', 'vdec'] as const
const find = (g: Graph, c: Conf) => { const n = c.name.toLowerCase(); return n ? g.nodes.find((x) => g.name(x).toLowerCase() === n) || g.nodes.find((x) => !!x.p?.name && hostName(x.p.name).toLowerCase() === n) : undefined }
/** les cartes du schéma dont parle la configuration : d'abord celles qu'on reconnaît à coup sûr, puis celles sans nom */
function match(node: InkEl, c: Conf): Map<Iface, Iface> {
  const o = new Map<Iface, Iface>(), taken = new Set<Iface>()
  const pass = (f: (x: Iface, q: Iface) => unknown) => { for (const q of c.ifs) { if (o.has(q)) continue; const p = (node.ifs || []).find((x) => !taken.has(x) && f(x, q)); if (p) { o.set(q, p); taken.add(p) } } }
  pass((x, q) => x.name && key(x.name) === key(q.name))
  // port sans nom sur le schéma : c'est celui qui a la même adresse
  if (!c.host) {
    pass((x, q) => !x.name && x.ip && ipNum(x.ip) === ipNum(q.ip))
    // son adresse a changé : même réseau, ou seule interface qui reste de chaque côté
    const free = (f: Iface) => !!f.ip && !/^(vlan|lo)|\.\d+$/i.test(f.name || ''), A = (node.ifs || []).filter((x) => !x.name && free(x) && !taken.has(x)), B = c.ifs.filter((q) => free(q) && !o.has(q))
    const near = (x: Iface, q: Iface) => netOf(ipNum(x.ip)!, maskBits(q.mask) ?? 24) === netOf(ipNum(q.ip)!, maskBits(q.mask) ?? 24)
    for (const x of A) { const L = B.filter((q) => near(x, q)); if (L.length === 1 && !o.has(L[0]) && A.filter((y) => near(y, L[0])).length === 1) { o.set(L[0], x); taken.add(x) } }
    if (c.full && A.length === 1 && B.length === 1 && !o.has(B[0]) && !taken.has(A[0])) o.set(B[0], A[0])
    return o
  }
  pass((x, q) => x.mac && macHex(x.mac) === macHex(q.mac))
  pass((x, q) => x.ip && x.ip === q.ip)
  pass((x) => !x.name || ((node.ifs || []).length === 1 && c.ifs.length === 1))
  return o
}
/** l'interface lue, complétée de ce que la configuration ne dit pas en clair */
const said = (c: Conf, f: Iface, p?: Iface): Iface => (p && c.bare.has(key(f.name)) ? { ...f, ip: p.ip, mask: p.mask, dhcp: p.dhcp } : f)
/** interface dont on n'apprend rien d'utile (« Dialer1 » à l'adresse négociée) : elle ne s'ajoute pas */
const mute = (c: Conf, f: Iface) => c.bare.has(key(f.name)) && !facts(f, null) && !f.lag && !f.desc
/** interfaces du schéma absentes d'une configuration entière */
const gone = (node: InkEl, c: Conf, w: Wired) => (c.host || !c.full ? [] : (node.ifs || []).filter((x) => x.name && !c.seen.has(key(x.name)) && !c.ifs.some((f) => key(f.name) === key(x.name)) && (!!facts(x, w) || !!lag(x, w))))
/** description à annoncer (« vers SW1 Gi0/1 » est écrit par Trame d'après le câble : ce n'est pas une remarque) */
const newDesc = (f: Iface, p: Iface | undefined, w: Wired) => !!f.desc && f.desc !== (p ? w.desc.get(p) : undefined) && f.desc !== (p?.desc || '').replace(/\s+/g, ' ').trim() && !!p
/** ce qu'une interface règle, écrit pareil des deux côtés pour comparer */
function facts(f: Iface, w: Wired | null) {
  const o: Record<string, string> = {}, nat = vlanNum(f.native), T = w ? trunkOf(f, w) : f.trunk || '',
    // le VLAN natif passe aussi : qu'il soit écrit ou non dans la liste, c'est le même trunk
    t = T && !allVlans(T) && +nat > 1 ? vlanText([...new Set([...vlanList(T), +nat])].sort((a, b) => a - b)) : T, svi = /^vlan|\.\d+$/i.test(f.name || ''), ip = ipNum(f.ip) != null && !f.dhcp
  if (f.dhcp) o.a = 'DHCP'; else if (ip) o.a = `${f.ip}/${maskBits(f.mask) ?? 24}`
  if (svi) { if (o.a || f.vip || f.off) o.b = 'VLAN ' + logicalVlan(f) } else if (!ip && t) { o.b = 'trunk ' + t; if (+vlanNum(f.native) > 1) o.c = 'natif ' + vlanNum(f.native) } else if (!ip && !f.dhcp) { if (+vlanNum(f.vlan) > 1) o.b = 'VLAN ' + vlanNum(f.vlan); if (vlanNum(f.voice)) o.c = 'voix ' + vlanNum(f.voice) }
  if (f.vr && f.vip) o.d = `${f.vr.toUpperCase()} ${f.vip} (groupe ${groupOf(f)}, priorité ${prioOf(f)}${f.vtrk ? `, suit ${portName(f.vtrk)}, baisse ${dropOf(f)}` : ''})`
  if (f.off) o.e = 'éteint'
  return Object.values(o).join(', ')
}
const lag = (f: Iface, w: Wired) => w.lag.get(f) || ''
const hostFacts = (f?: Iface) => (!f ? 'absente' : [f.dhcp ? 'DHCP' : '', f.ip ? f.ip + '/' + (maskBits(f.mask) ?? 24) : '', f.dns ? 'DNS ' + dnsList(f.dns).join(', ') : '', f.mac ? 'MAC ' + f.mac : ''].filter(Boolean).join(', ') || 'sans réglage')
const hostSame = (a: Iface, b: Iface) => (a.ip || '') === (b.ip || '') && (maskBits(a.mask) ?? 24) === (maskBits(b.mask) ?? 24) && !!a.dhcp === !!b.dhcp && dnsList(a.dns).join() === dnsList(b.dns).join() && (!b.mac || macHex(a.mac) === macHex(b.mac))
const routeKey = (r: Route) => `${r.net} via ${r.via}`, ssidKey = (s: Ssid) => s.name + (s.vlan ? ` (VLAN ${s.vlan})` : '')
const zoneToName = (g: Graph, c: Conf) => [...c.vlans].flatMap(([v, n]) => { const z = n && !/^vlan0*\d+$/i.test(n) ? g.zones.filter((q) => g.zoneVlan(q) === v) : []; return z.length === 1 && /^vlan\s*\d+$/i.test(zoneText(z[0]).name) ? [{ z: z[0], v, n }] : [] })
const emptied = (node: InkEl, c: Conf, w: Wired) => (c.host ? [] : (node.ifs || []).filter((x) => c.seen.has(key(x.name)) && !c.ifs.some((f) => key(f.name) === key(x.name)) && (!!lag(x, w) || !!facts(x, w))))

/** « Po1 » dessiné comme un port : la configuration garde alors ses agrégats tels quels */
const suited = (node: InkEl | undefined, c: Conf): Conf => (c.alt && node?.ifs?.some((f) => /^po\d+(\.\d+)?$/.test(key(f.name))) ? { ...c, ifs: c.alt } : c)
export function diffConf(doc: InkDoc, kind: KindName, c0: Conf): ConfDiff {
  const g = new Graph(doc, kind), node = find(g, c0), c = suited(node, c0), lines: string[] = [], kept: string[] = [], real = [...c.vlans].filter(([v, n]) => n && !/^(vlan0*\d+|default)$/i.test(n) && +v > 1)
  const names = real.filter(([v]) => !g.zones.some((z) => g.zoneVlan(z) === v)).map(([v, n]) => `${v} ${n}`)
  if (!node) return { lines, kept, names }
  const w = wired(g, node), M = match(node, c), say = (what: string, a: string, b: string) => lines.push(`${what} : ${a} sur le schéma, ${b} dans ${c.host ? 'ipconfig' : 'la configuration'}`)
  if (c.l3 && node.k === 'switch') say('Type', 'switch', 'switch de niveau 3')
  for (const q of c.ifs) {
    const p = M.get(q), f = said(c, q, p)
    if (!p && mute(c, q)) continue
    if (c.host) { if (!p || !hostSame(p, f)) say(f.name!, hostFacts(p), hostFacts(f)); continue }
    const a = p ? facts(p, w) : '', b = facts(f, null), ga = p ? lag(p, w) : '', gb = f.lag || ''
    if (p && !p.name) lines.push(`${f.name} : ${p.ip} est sur un port sans nom du schéma, qui prend ce nom`)
    if (!p || a !== b || ga !== gb) say(f.name!, !p ? 'absente' : [a, ga && 'LACP ' + ga].filter(Boolean).join(', ') || 'sans réglage', [b, gb && 'LACP ' + gb].filter(Boolean).join(', ') || 'sans réglage')
  }
  for (const f of c.host ? [] : c.ifs) { const p = M.get(f); if (newDesc(f, p, w)) lines.push(`${f.name}, description : ${p!.desc ? `« ${p!.desc} »` : 'aucune'} sur le schéma, « ${f.desc} » dans la configuration`) }
  // port sans VLAN dans la configuration : il est dans le VLAN 1, alors que ce qui y est branché en attend un autre
  if (!c.host && isSwitch(node)) for (const l of g.linksOf(node)) {
    const p = g.portOf(l, node), q = c.ifs.find((f) => key(f.name) === key(p?.name)), v = p?.name && !l.trunk && !vlanNum(p.vlan) && c.seen.has(key(p.name)) && !(q && (facts(q, null) || q.lag)) ? g.quietVlan(l, node) : ''
    if (+v > 1) kept.push(`${p!.name} : sans VLAN dans la configuration, donc dans le VLAN 1, alors que ${g.name(g.other(l, node))} est dans le VLAN ${v} sur le schéma`)
  }
  const told = (f: Iface) => [facts(f, w), lag(f, w) && 'LACP ' + lag(f, w)].filter(Boolean).join(', ')
  for (const f of emptied(node, c, w)) say(f.name!, told(f), 'sans réglage')
  // un port câblé peut simplement porter un autre nom dans la configuration : on le dit, on n'y touche pas
  for (const f of gone(node, c, w)) if (w.desc.has(f)) kept.push(`${f.name} : ${told(f)} sur le schéma, absente de la configuration (gardée : un câble y est branché)`); else lines.push(`${f.name} : ${told(f)} sur le schéma, absente de la configuration`)
  if (c.full && !c.host) { const used = new Set(M.values()); for (const x of node.ifs || []) if (!x.name && x.ip && !used.has(x)) kept.push(`${x.ip}, sur un port sans nom du schéma : absente de la configuration (gardée)`) }
  if (c.gw ? node.p?.gw !== c.gw : c.full && !c.gwIf && node.p?.gw && !c.ifs.some((f) => f.dhcp)) say('Passerelle', node.p?.gw || 'aucune', c.gw || 'aucune')
  const sets = (what: string, A: string[], B: string[]) => { for (const x of B) if (!A.includes(x)) lines.push(`${what} ${x} : absente du schéma`); if (c.full && !c.host) for (const x of A) if (!B.includes(x)) lines.push(`${what} ${x} : absente de la configuration`) }
  sets('Route', (node.routes || []).map(routeKey), c.routes.map(routeKey))
  if (c.ssid.length) sets('Borne, Wi-Fi', (node.ssid || []).map(ssidKey), c.ssid.map(ssidKey))
  const dns = [...new Set((node.ifs || []).flatMap((f) => dnsList(f.dns)))]
  if (!c.host && c.dns.length && c.dns.join() !== dns.join()) say('DNS', dns.join(', ') || 'aucun', c.dns.join(', '))
  for (const { v, n } of zoneToName(g, c)) lines.push(`VLAN ${v} : sans nom sur le schéma, « ${n} » dans la configuration`)
  const mine = vlanNames(g)
  for (const [v, n] of real) if (mine.has(v) && mine.get(v)!.toLowerCase() !== hostName(n).slice(0, 32).toLowerCase()) kept.push(`VLAN ${v} : « ${mine.get(v)} » sur le schéma, « ${n} » dans la configuration (nom du schéma gardé)`)
  return { node, lines, kept, names }
}
/** rend l'équipement ajouté ou mis à jour (les câbles déjà branchés restent sur leurs ports) */
export function applyConf(doc: InkDoc, kind: KindName, c0: Conf): { node: InkEl; added: boolean } {
  const u = doc.u || 1, g = new Graph(doc, kind)
  let node = find(g, c0)
  const c = suited(node, c0)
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
  const w = wired(g, node), ifs = (node.ifs ??= []), M = match(node, c), one = c.host && c.ifs.length === 1
  const empty = emptied(node, c, w), away = new Set(added ? [] : gone(node, c, w).filter((f) => !w.desc.has(f)))
  // un port sorti de son agrégat : son câble n'en fait plus partie non plus
  const unlag = (p: Iface) => { delete p.lag; for (const l of g.linksOf(node!)) if (l.c.cb === 'lacp' && g.portOf(l, node!) === p) { if (p.trunk || g.portOf(l, g.other(l, node!))?.trunk) l.c.cb = 'trunk'; else delete l.c.cb } }
  // la configuration ne dit pas « trunk » : le câble ne le dit plus non plus, le port est un port d'accès du VLAN 1
  const plain = (p: Iface, was: boolean) => {
    if (!was || p.trunk || p.ip || p.dhcp || !isSwitch(node)) return
    p.vlan ||= '1'
    for (const l of g.linksOf(node!)) if (l.c.cb === 'trunk' && g.portOf(l, node!) === p && !g.portOf(l, g.other(l, node!))?.trunk) l.c.cb = 'eth'
  }
  const groups = new Set(c.ifs.map((f) => f.lag).filter(Boolean)).size
  for (const q of c.ifs) {
    const p = M.get(q), f = said(c, q, p)
    if (!p && mute(c, q)) continue
    if (!p) { const n = { ...f }; if (one && !ifs.length) delete n.name; ifs.push(n); continue }
    if (c.host) {
      for (const k of ['ip', 'mask', 'dhcp', 'dns'] as const) if (f[k]) p[k] = f[k]; else delete p[k]
      if (f.mac && macHex(p.mac) !== macHex(f.mac)) p.mac = f.mac
      if (!p.name && !one) p.name = f.name
      continue
    }
    p.name ||= f.name
    if (facts(p, w) !== facts(f, null)) { const was = !!trunkOf(p, w); for (const k of FIELDS) if (f[k]) p[k] = f[k]; else delete p[k]; plain(p, was) }
    // plusieurs groupes : chacun garde son numéro écrit, sinon un câble sans numéro prendrait celui du voisin
    if (f.lag && (w.lag.get(p) !== f.lag || (!p.lag && groups > 1))) p.lag = f.lag
    else if (!f.lag && w.lag.has(p)) unlag(p)
    // « vers SW1 Gi0/1 » est écrit par Trame d'après le câble : ce n'est pas une remarque à garder
    if (newDesc(f, p, w)) p.desc = f.desc
  }
  for (const f of empty) { const was = !!trunkOf(f, w); for (const k of FIELDS) delete f[k]; plain(f, was); if (w.lag.has(f)) unlag(f) }
  if (away.size) ifs.splice(0, ifs.length, ...ifs.filter((f) => !away.has(f)))
  if (c.gw) node.p = { ...node.p, gw: c.gw }
  else if (c.full && !c.gwIf && node.p?.gw && !c.ifs.some((f) => f.dhcp)) { node.p = { ...node.p }; delete node.p.gw }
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
