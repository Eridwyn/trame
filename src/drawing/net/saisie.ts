/**
 * Écrire le réseau au clavier : une ligne par câble, dans les deux sens (le schéma donne le texte, le texte le schéma).
 *
 *   vlan 10 Compta 192.168.10.0/24
 *   R1 Gi0/1.10 192.168.10.254/24
 *   PC-01 192.168.10.11/24 > SW1 Fa0/1 vlan 10
 *   PC-02..05 > SW1 vlan 10        (quatre postes, ports et adresses libres)
 *   SW1 > SW2 trunk 10,20
 *
 * Ce que le texte ne sait pas dire (MAC, rôle, remarques, descriptions…) reste sur les équipements.
 */
import { isConn, isHost, isOutside, isRouter, isStamp, isSwitch, type Iface, type InkDoc, type InkEl } from './types'
import { ipNum, maskBits, netOf } from './ip'
import { Graph } from './graph'
import { cableFor, freeIp, freePort, gatewayOf } from './fix'
import { ICON, ZONE_COLORS, zoneLabel, zoneText } from './look'
import { newIfaceId } from './migrate'

const KIND: [RegExp, string][] = [
  [/^(internet|wan|fai)/i, 'globe'], [/^(sw|switch|commut)/i, 'switch'], [/^(r|rt|rtr|routeur|router)[-_]?\d*$/i, 'router'], [/^(routeur|router)/i, 'router'],
  [/^(fw|pf|asa|parefeu|pare-feu)/i, 'firewall'], [/^(dc|ad)[-_\d]|^(dc|ad)$/i, 'dc'], [/^(srv|serveur|server|vm)/i, 'server'], [/^nas/i, 'nas'], [/^(ap|wifi|borne)/i, 'ap'],
  [/^(imp|print)/i, 'printer'], [/^(lap|port)/i, 'laptop'], [/^(tel|phone|ipphone)/i, 'ipphone'], [/^cam/i, 'camera'], [/^(pc|poste|user)/i, 'pc'],
]
const PORT = /^(?:[a-z][a-z-]*\d+(?:\/\d+)+(?:\.\d+)?|eth\d+(?:\.\d+)?|en[spo]\w*\d+|vlan\d+|lo\d+|wan\d*|lan\d*)$/i
const AD = /^\d+\.\d+\.\d+\.\d+(\/\d+)?$/
const TYPES: Record<string, string> = { trunk: 'trunk', fibre: 'fiber', fiber: 'fiber', vpn: 'vpn', wifi: 'wifi', internet: 'wan', lacp: 'lacp', console: 'console' }
const WORD: Record<string, string> = { fiber: 'fibre', vpn: 'vpn', wifi: 'wifi', wan: 'internet', lacp: 'lacp', console: 'console' }
/** « g0/1 », « GigabitEthernet0/1 » → « Gi0/1 » */
export const portName = (p: string) => p.replace(/^g(i|ig\w*)?(?=\d)/i, 'Gi').replace(/^f(a|ast\w*)?(?=\d)/i, 'Fa').replace(/^te(n\w*)?(?=\d)/i, 'Te')
const word = (s: string) => s.trim().replace(/\s+/g, '-'), key = (s: string) => word(s).toLowerCase()
const cidr = (f: Iface) => f.ip! + (maskBits(f.mask) == null ? '' : '/' + maskBits(f.mask))

export function toText(doc: InkDoc, kind: (k?: string) => string): string {
  const g = new Graph(doc, kind), o: string[] = [], said = new Set<InkEl>(), nm = (n: InkEl) => word(g.name(n))
  for (const z of g.zones) {
    const t = zoneText(z), v = g.zoneVlan(z)
    o.push(v ? `vlan ${v} ${t.name.replace(/vlan\s*\d+\s*[—–-]?\s*/i, '')} ${t.net}`.replace(/\s+/g, ' ').trim() : `zone ${word(t.name)} ${t.net}`.trim())
  }
  if (o.length) o.push('')
  for (const n of g.nodes) if (!isHost(n) || (n.ifs || []).filter((f) => f.ip).length > 1) for (const f of n.ifs || []) if (f.ip) { o.push([nm(n), f.name && word(f.name), cidr(f)].filter(Boolean).join(' ')); said.add(n) }
  if (said.size) o.push('')
  const host = (n: InkEl) => { const f = (n.ifs || []).filter((x) => x.ip); return isHost(n) && f.length === 1 ? cidr(f[0]) : '' }
  const zv = (n: InkEl) => { const z = isSwitch(n) || isRouter(n) ? undefined : g.zone(n); return z ? (g.zoneVlan(z) ? 'vlan ' + g.zoneVlan(z) : 'zone ' + word(zoneText(z).name)) : '' }
  const once = (n: InkEl) => { const first = !said.has(n) || (!isHost(n) && !isSwitch(n) && !isRouter(n)); said.add(n); return first }
  const named = new Set<InkEl>()
  for (const l of g.links) {
    let { a, b, fa, fb } = l
    if (isSwitch(a) && !isSwitch(b) && !isRouter(b)) [a, b, fa, fb] = [b, a, fb, fa]
    const z = named.has(a) ? '' : zv(a) || zv(b), ip = named.has(a) ? '' : host(a)
    named.add(a).add(b)
    const pn = (f: Iface | undefined, lab?: string) => { const s = f?.name || lab || ''; return s && PORT.test(word(s)) ? word(s) : '' }
    const t = l.trunk ? 'trunk ' + g.allowed(l).split(/[\s,;]+/).join(',') : WORD[l.c.cb || ''] || ''
    o.push([nm(a), ip, pn(fa, a === l.a ? l.c.l1 : l.c.l2), '>', nm(b), pn(fb, b === l.b ? l.c.l2 : l.c.l1), t, z].filter(Boolean).join(' ').trim())
    once(a); once(b)
  }
  for (const n of g.nodes) if (!g.linksOf(n).length && !said.has(n)) o.push([nm(n), host(n), zv(n)].filter(Boolean).join(' '))
  return o.join('\n').replace(/\n{3,}/g, '\n\n')
}

export interface TextError { line: number; msg: string }
interface End { n: string; ip: string; p: string; v: string; z: string; t: string; tv: string }

/** un nom libre (« COEUR », « Etage-2 ») qui porte un trunk ou réunit trois équipements est un switch */
function hubs(lines: [number, string][]) {
  const around = new Map<string, Set<string>>()
  for (const [, s] of lines) {
    const sd = s.split(/\s*(?:->|→|>)\s*|\s+-\s+/)
    if (sd.length !== 2) continue
    const [a, b] = sd.map((q) => key(q.trim().split(/\s+/)[0] || '')), tr = /\strunk\b/i.test(s)
    for (const [n, o] of [[a, b], [b, a]]) { const q = around.get(n) || new Set<string>(); q.add(o); if (tr) q.add('trunk').add('+'); around.set(n, q) }
  }
  return (s: string) => !KIND.some((q) => q[0].test(s)) && (around.get(key(s))?.size || 0) > 2
}

/** applique le texte au schéma ; rend les lignes pas comprises (elles sont ignorées, le reste est fait) */
export function fromText(doc: InkDoc, kind: (k?: string) => string, text: string): { errors: TextError[]; fresh: Set<string> } {
  const errors: TextError[] = [], g0 = new Graph(doc, kind), fresh = new Set<string>(), u = doc.u || 1
  const err = (line: number, msg: string) => { errors.push({ line, msg }) }
  const rid = (p: string) => p + Math.random().toString(36).slice(2, 9)
  const old = new Map<string, InkEl>()
  for (const n of g0.nodes) { const k = key(g0.name(n)); if (!old.has(k)) old.set(k, n) }
  const zones = new Map<string, InkEl>(), nodes = new Map<string, InkEl>(), links: InkEl[] = [], auto = new Set<InkEl>(), setZone = new Map<InkEl, InkEl>()
  const at = { x: Math.max(60 * u, ...g0.nodes.map((n) => n.x! + 220 * u)), y: g0.nodes.length ? Math.min(...g0.nodes.map((n) => n.y!)) : 60 * u }
  const zone = (id: { v?: string; name?: string }, name?: string, net?: string): InkEl => {
    const k = id.v ? 'v' + id.v : 'z' + key(id.name!)
    let z = zones.get(k)
    if (!z) {
      z = g0.zones.find((q) => (id.v ? g0.zoneVlan(q) === id.v : !g0.zoneVlan(q) && key(zoneText(q).name) === key(id.name!)))
      if (!z) {
        const c = ZONE_COLORS.find((x) => !g0.zones.some((q) => q.c === x) && ![...zones.values()].some((q) => q.c === x)) || ZONE_COLORS[zones.size % ZONE_COLORS.length]
        z = { t: 'rect', id: rid('z'), c, w: 1.5 * u, f: 1, ns: 1, x1: at.x, y1: at.y, x2: at.x + 200 * u, y2: at.y + 140 * u, lb: id.v ? 'VLAN ' + id.v : id.name!.replace(/-/g, ' ') }
      }
      zones.set(k, z)
    }
    if (name != null || net) { const t = zoneText(z); z.lb = zoneLabel(id.v ? `VLAN ${id.v} ${name ?? t.name.replace(/vlan\s*\d+\s*[—–-]?\s*/i, '')}` : t.name, net || t.net) }
    return z
  }
  const node = (s: string): InkEl => {
    let n = nodes.get(key(s))
    if (n) return n
    n = old.get(key(s))
    // deviné PC à la première ligne, puis reconnu
    if (n && n.ns && n.k === 'pc' && hub(s)) { n.k = 'switch'; n.ifs = []; delete n.zn; delete n.p?.gw }
    if (!n) {
      n = { t: 'stamp', id: rid('n'), k: hub(s) ? 'switch' : (KIND.find((q) => q[0].test(s)) || [0, 'pc'])[1] as string, c: '#1d2033', s: ICON * u, x: at.x, y: at.y, ns: 1, p: { name: s }, pv: ['name', 'ip', 'mask'] }
      fresh.add(n.id!)
    }
    nodes.set(key(s), n)
    return n
  }
  const iface = (n: InkEl, name: string): Iface => {
    const L = (n.ifs ??= [])
    let f = name ? L.find((x) => (x.name || '').toLowerCase() === name.toLowerCase()) : undefined
    if (!f && isHost(n) && L.length === 1 && (!name || !L[0].name)) f = L[0]
    if (!f && !name) f = L.find((x) => x.ip) || (isHost(n) ? L[0] : undefined)
    if (!f) { f = { id: newIfaceId() }; L.push(f) }
    if (name && !f.name) f.name = name
    return f
  }
  const setIp = (n: InkEl, e: End) => {
    if (!e.ip) return
    const [ip, m] = e.ip.split('/'), name = e.p || (isSwitch(n) && !(n.ifs || []).some((f) => f.ip) ? 'vlan1' : ''), f = iface(n, name)
    f.ip = ip
    if (m) f.mask = '/' + m
    const sub = /\.(\d+)$/.exec(f.name || '')
    if (sub && isRouter(n) && !f.vlan) f.vlan = sub[1]
  }

  // « PC-01..05 » : une ligne par machine
  const lines: [number, string][] = []
  text.split('\n').forEach((raw, i) => {
    const s = raw.replace(/#.*/, '').trim(), m = /^(\S*?)(\d+)\.\.(\d+)(\s.*|)$/.exec(s)
    if (!s) return
    if (!m) { lines.push([i, s]); return }
    const a = +m[2], b = +m[3]
    if (b < a || b - a > 60) { err(i, 'cette plage n\'est pas valable (60 machines au plus)'); return }
    for (let k = a; k <= b; k++) lines.push([i, m[1] + String(k).padStart(m[2].length, '0') + m[4]])
  })
  const hub = hubs(lines)
  const read = (i: number, s: string): End | null => {
    const w = s.trim().split(/\s+/), o: End = { n: w.shift() || '', ip: '', p: '', v: '', z: '', t: '', tv: '' }
    if (!/^[\p{L}_]/u.test(o.n)) { err(i, o.n ? `« ${o.n} » n'est pas un nom d'équipement` : 'il manque un équipement'); return null }
    while (w.length) {
      const x = w.shift()!, k = x.toLowerCase()
      if (AD.test(x)) { const [a, b] = x.split('/'); if (ipNum(a) == null || (b && +b > 32)) { err(i, `« ${x} » n'est pas une adresse valide`); return null } o.ip = x } else if (k === 'vlan' && /^\d+$/.test(w[0] || '')) o.v = w.shift()!
      else if (k === 'zone' && w[0]) o.z = w.shift()!
      else if (TYPES[k]) { o.t = TYPES[k]; if (k === 'trunk' && /^[\d,;-]+$/.test(w[0] || '')) o.tv = w.shift()!.replace(/;/g, ',') } else if (PORT.test(x)) o.p = portName(x)
      else { err(i, `je ne comprends pas « ${x} »`); return null }
    }
    return o
  }
  const free: { c: InkEl; n: InkEl; o: InkEl; side: 1 | 2; trunk: boolean }[] = [], seen = new Set<InkEl>()
  for (const [i, s] of lines) {
    const v = /^(vlan)\s+(\d+)\s*(.*)$/i.exec(s) || /^(zone)\s+(\S+)\s*(.*)$/i.exec(s)
    if (v) {
      const w = v[3].split(/\s+/).filter(Boolean), k = w.findIndex((q) => AD.test(q)), net = k >= 0 ? w.splice(k, 1)[0] : ''
      if (net && (ipNum(net.split('/')[0]) == null || !net.includes('/'))) { err(i, `« ${net} » n'est pas un réseau (il manque /24 ?)`); continue }
      if (/vlan/i.test(v[1])) zone({ v: v[2] }, w.join(' '), net); else zone({ name: v[2] }, undefined, net)
      continue
    }
    const sd = s.split(/\s*(?:->|→|>)\s*|\s+-\s+/)
    if (sd.length > 2 || (sd.length === 2 && !sd[1])) { err(i, sd.length > 2 ? 'un seul « > » par ligne' : 'il manque l\'équipement d\'arrivée'); continue }
    const a = read(i, sd[0]), b = sd.length > 1 ? read(i, sd[1]) : null
    if (!a || (sd.length > 1 && !b)) continue
    const A = node(a.n)
    setIp(A, a)
    const put = (n: InkEl) => { if (isSwitch(n) || isRouter(n) || isOutside(n)) return; const e = b || a, vl = a.v || e.v, zn = a.z || e.z; if (vl) setZone.set(n, zone({ v: vl })); else if (zn) setZone.set(n, zone({ name: zn })); if ((vl || zn) && isHost(n) && !(n.ifs || []).some((f) => f.ip)) auto.add(n) }
    if (!b) { put(A); continue }
    const B = node(b.n)
    setIp(B, b)
    if (A === B) { err(i, 'un équipement ne se relie pas à lui-même'); continue }
    put(A); put(B)
    const known = doc.els.filter((c) => isConn(c) && !seen.has(c) && ((c.a1 === A.id && c.a2 === B.id) || (c.a1 === B.id && c.a2 === A.id)))
    const portOf = (c: InkEl, n: InkEl) => (n.ifs || []).find((f) => f.id === (c.a1 === n.id ? c.i1 : c.i2))?.name || ''
    const same = (c: InkEl) => +(!!a.p && portOf(c, A).toLowerCase() === a.p.toLowerCase()) + +(!!b.p && portOf(c, B).toLowerCase() === b.p.toLowerCase())
    let c = known.sort((p, q) => same(q) - same(p))[0]
    const t = a.t || b.t, neu = !c
    if (!c) c = { t: 'line', id: rid('l'), ns: 1, c: '#475069', w: 2 * u, a1: A.id, a2: B.id, x1: 0, y1: 0, x2: 0, y2: 0, cb: t || cableFor(A, B) }
    else if (t) c.cb = t
    else if (c.cb && (WORD[c.cb] || c.cb === 'trunk')) c.cb = cableFor(A, B) === 'trunk' ? 'eth' : cableFor(A, B)
    seen.add(c)
    links.push(c)
    const trunk = c.cb === 'trunk'
    for (const [n, o, e] of [[A, B, a], [B, A, b]] as const) {
      const side = c.a1 === n.id ? 1 : 2, had = side === 1 ? c.i1 : c.i2, cur = (n.ifs || []).find((f) => f.id === had)
      if (e.p) { const f = cur && (cur.name || '').toLowerCase() === e.p.toLowerCase() ? cur : iface(n, e.p); if (side === 1) c.i1 = f.id; else c.i2 = f.id } else if (isSwitch(n) && (neu || !cur)) free.push({ c, n, o, side, trunk })
      else if (neu && isHost(n) && n.ifs?.length === 1) { if (side === 1) c.i1 = n.ifs[0].id; else c.i2 = n.ifs[0].id }
    }
    c._v = a.v || b.v
    c._tv = a.tv || b.tv
  }
  for (const q of free) {
    const f: Iface = { id: newIfaceId(), name: freePort(q.n, q.trunk || isSwitch(q.o) || isRouter(q.o)) }
    q.n.ifs = [...(q.n.ifs || []), f]
    if (q.side === 1) q.c.i1 = f.id; else q.c.i2 = f.id
  }
  // VLAN des ports, étiquettes des bouts
  for (const c of links) {
    const v = String(c._v || ''), tv = String(c._tv || '')
    delete c._v; delete c._tv
    for (const [id, ii, side] of [[c.a1, c.i1, 1], [c.a2, c.i2, 2]] as const) {
      const n = [...nodes.values()].find((x) => x.id === id)!, f = n.ifs?.find((x) => x.id === ii)
      if (f && isSwitch(n)) { if (c.cb === 'trunk') { f.trunk = tv || 'tous'; delete f.vlan } else { delete f.trunk; if (v) f.vlan = v } }
      const lb = f?.name || ''
      if (side === 1) { if (lb) c.l1 = lb; else delete c.l1 } else if (lb) c.l2 = lb; else delete c.l2
    }
  }
  // ce qui n'est plus écrit s'en va ; le reste du dessin (traits, textes, images) ne bouge pas
  const keepN = new Set(nodes.values()), keepL = new Set(links), keepZ = new Set(zones.values()), gone = new Set(g0.nodes.filter((n) => !keepN.has(n)).map((n) => n.id))
  const zoneOnly = new Set(g0.zones.filter((z) => z.ns))
  doc.els = doc.els.filter((e) => (isStamp(e) ? keepN.has(e) : isConn(e) && e.a1 && e.a2 && [e.a1, e.a2].every((id) => g0.byId.get(id)?.t === 'stamp') ? keepL.has(e) : zoneOnly.has(e) ? keepZ.has(e) : true))
  for (const e of doc.els) if (isConn(e)) { if (gone.has(e.a1)) delete e.a1; if (gone.has(e.a2)) delete e.a2 }
  const has = new Set(doc.els)
  doc.els.unshift(...[...keepZ].filter((z) => !has.has(z)))
  doc.els.push(...links.filter((c) => !has.has(c)), ...[...keepN].filter((n) => !has.has(n)))
  for (const n of keepN) { const z = setZone.get(n); if (z) n.zn = z.id; else if (!isSwitch(n) && !isRouter(n) && n.zn && zoneOnly.size + zones.size && seenLine(n)) delete n.zn }
  // adresses et passerelles manquantes
  for (const n of keepN) {
    const g = new Graph(doc, kind), z = g.zone(n)
    if (auto.has(n) && !(n.ifs || []).some((f) => f.ip)) { const a = freeIp(g, z, n); if (a) { const f = iface(n, ''); f.ip = a.ip; f.mask = a.mask } }
    const net = g.zoneNet(z), gw = ipNum(n.p?.gw)
    if (isHost(n) && net && (gw == null || netOf(gw, net.bits) !== netOf(net.net, net.bits))) { const w = gatewayOf(g, z); if (w) n.p = { ...n.p, gw: w } }
  }
  return { errors, fresh }
  /** l'équipement a été écrit sans zone : il en sort */
  function seenLine(n: InkEl) { return !errors.length && nodes.has(key(g0.name(n))) }
}
