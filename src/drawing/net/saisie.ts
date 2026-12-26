/**
 * Le réseau écrit au clavier : le schéma donne le texte, le texte le schéma (la convention est décrite dans texte.ts).
 *
 *   vlan 10 Compta 192.168.10.0/24
 *   R1 Gi0/1.10 192.168.10.254/24
 *   PC-10..15 192.168.10.10..15/24 gw 192.168.10.254 dns 192.168.10.1 > SW1 Fa0/5..10 vlan 10
 *   SW1 > SW2 trunk 10,20 natif 99
 *
 * Relire le texte produit ne change rien. Ce qui en est effacé s'efface du schéma ; ce que le texte ne sait pas dire
 * (remarques, descriptions de ports, places, couleurs) reste sur les équipements. Une ligne pas comprise est signalée,
 * et ne fait jamais disparaître ce dont elle parle.
 */
import { isAggregate, isConn, isHost, isOutside, isRouter, isStamp, isSwitch, type Iface, type InkDoc, type InkEl, type Route, type Ssid } from './types'
import { ipNum, maskBits, netOf } from './ip'
import { BEHIND, Graph, vlanNum, type Link } from './graph'
import { cableFor, freeIp, freePort, gatewayOf, ownOfPair } from './fix'
import { ICON, ZONE_COLORS, zoneLabel, zoneText } from './look'
import { newIfaceId } from './migrate'
import { allVlans, macHex, vlanList, vlanText } from './extra'
import { CABLE_WORD, PORT, cidrText, guessKind, nameWord, parse, portName, quote, rawWord, typeWord, valueWord, type End, type Item, type TextError } from './texte'

export { portName, type TextError }

type Kind = (k?: string) => string
const word = (s: string) => s.trim().replace(/\s+/g, '-'), key = (s: string) => word(s).toLowerCase(), low = (s?: string) => (s || '').toLowerCase()
/** nom d'un port, écrit tel quel ou après « port » */
const portText = (s: string, bare = true) => { const w = s.trim(); return !w ? '' : bare && PORT.test(w) ? w : 'port ' + valueWord(w) }
const trunkText = (t?: string) => (allVlans(t) ? 'trunk' : 'trunk ' + (vlanText(vlanList(t)).replace(/-/g, '..') || t!.replace(/\s+/g, ',')))
/** le nom d'un VLAN s'écrit tel quel, sauf s'il contient un signe de l'écriture */
const labelText = (s: string) => (/[#>→"«»]|\d+\.\d+\.\d+\.\d+/.test(s) ? quote(s) : s)
const vlanName = (z: InkEl) => zoneText(z).name.replace(/vlan\s*\d+\s*[—–-]?\s*/i, '').replace(/\(\s*\)/g, '').replace(/\s*[—–-]\s*$/, '').trim()

const plain = (s: string) => s.replace(/"/g, '\'')
/** le nom de chaque équipement dans le texte : deux équipements du même nom (ou sans nom) restent distincts */
function labels(g: Graph): Map<InkEl, string> {
  const o = new Map<InkEl, string>(), all = new Set(g.nodes.map((n) => key(plain(g.name(n))))), used = new Set<string>()
  for (const n of g.nodes) {
    const b = word(plain(g.name(n))) || '?'
    let s = b
    for (let i = 2; used.has(s.toLowerCase()) || (s !== b && all.has(s.toLowerCase())); i++) s = `${b}-${i}`
    used.add(s.toLowerCase())
    o.set(n, s)
  }
  return o
}
/** un nom libre (« COEUR », « Etage-2 ») qui porte un trunk ou réunit trois équipements est un switch */
function hubs(pairs: [string, string, boolean][]) {
  const around = new Map<string, Set<string>>()
  for (const [a, b, tr] of pairs) for (const [n, o] of [[a, b], [b, a]]) { const q = around.get(key(n)) || new Set<string>(); q.add(key(o)); if (tr) q.add(' trunk').add(' +'); around.set(key(n), q) }
  return (s: string) => !guessKind(s) && (around.get(key(s))?.size || 0) > 2
}

/** ce qui se dit d'une carte réseau, après son adresse */
const cardText = (f?: Iface) => f && [f.ip && cidrText(f.ip, f.mask), f.dhcp && 'dhcp', f.dns && 'dns ' + rawWord('dns', f.dns.split(/[\s,;]+/).filter(Boolean).join(','))].filter(Boolean).join(' ')
const macText = (f?: Iface) => (f?.mac ? 'mac ' + rawWord('mac', f.mac.trim().replace(/\s+/g, '-')) : '')
const hasCard = (f: Iface) => !!(f.ip || f.dhcp || f.dns || f.vip)

export function toText(doc: InkDoc, kind: Kind): string {
  const g = new Graph(doc, kind), o: string[] = [], said = new Set<InkEl>(), L = labels(g), nm = (n: InkEl) => nameWord(L.get(n)!)
  const put = (...x: (string | undefined | false)[]) => o.push(x.filter(Boolean).join(' ').trim())
  const gap = () => { if (o.length && o[o.length - 1]) o.push('') }
  for (const z of g.zones) {
    const t = zoneText(z), v = g.zoneVlan(z)
    if (v) put('vlan', v, labelText(vlanName(z)), t.net); else put('zone', valueWord(word(t.name) || 'Zone'), t.net)
  }
  gap()
  // ce que le nom ne dit pas
  const isHub = hubs(g.links.map((l) => [L.get(l.a)!, L.get(l.b)!, l.trunk]))
  for (const n of g.nodes) {
    const w = typeWord(n.k), f = (n.ifs || []).filter(hasCard).length > 1 ? undefined : n.ifs?.find(hasCard) || n.ifs?.[0]
    const x = [w && (guessKind(L.get(n)!) || (isHub(L.get(n)!) ? 'switch' : 'pc')) !== n.k && 'type ' + w, n.p?.os && 'os ' + valueWord(n.p.os), n.p?.role && 'role ' + valueWord(n.p.role), isHost(n) && macText(f)].filter(Boolean)
    if (x.length) { put(nm(n), ...x as string[]); said.add(n) }
  }
  gap()
  // interfaces qui ont une adresse
  const cabled = new Set(g.links.flatMap((l) => [l.fa, l.fb]))
  // une seule carte réglée : elle se dit sur la ligne de son câble ; si elle a un nom et pas de câble, sur la sienne
  const one = (n: InkEl) => { const F = (n.ifs || []).filter(hasCard); return isHost(n) && F.length < 2 && (!F[0]?.name || cabled.has(F[0])) ? F[0] : undefined }
  for (const n of g.nodes) {
    const F = (n.ifs || []).filter(hasCard), gw = n.p?.gw ? 'gw ' + rawWord('gw', n.p.gw) : ''
    if (one(n)) continue
    F.forEach((f) => {
      const sub = /\.(\d+)$/.exec(f.name || '')?.[1], v = vlanNum(f.vlan)
      put(nm(n), portText(f.name || ''), cardText(f), F.length === 1 && gw, F.length > 1 && isHost(n) && macText(f), !isHost(n) && !!f.mac && macText(f),
        isRouter(n) && !isSwitch(n) && v && v !== sub && 'vlan ' + v, f.vr && f.vip && `${f.vr} ${rawWord('hsrp', f.vip)}`, f.vip && f.vgrp && 'groupe ' + f.vgrp, f.vip && f.vprio && 'prio ' + f.vprio, f.vip && f.vtrk && 'suivi ' + valueWord(f.vtrk), f.vip && f.vtrk && f.vdec && 'baisse ' + f.vdec, f.off && !cabled.has(f) && 'off')
      said.add(n)
    })
    if (gw && F.length !== 1 && !(isHost(n) && !F.length)) { put(nm(n), gw); said.add(n) }
  }
  for (const n of g.nodes) for (const r of n.routes || []) if (r.net && r.via) { put(nm(n), `route ${r.net} via ${r.via}`); said.add(n) }
  for (const n of g.nodes) for (const s of n.ssid || []) if (s.name) { put(nm(n), 'ssid', valueWord(s.name), s.vlan && 'vlan ' + vlanNum(s.vlan)); said.add(n) }
  gap()
  // câbles
  const alone: string[] = [], zoned = new Set<InkEl>(), carded = new Set<InkEl>()
  // carte sans adresse d'une machine dont une autre carte branchée en a une : à la relecture, elle ne dit pas où est la machine (spareCard)
  const spare = (n: InkEl, f?: Iface) => !!f?.name && !f.ip && (n.ifs || []).some((x) => x !== f && x.name && x.ip && cabled.has(x))
  const zoneTok = (n: InkEl) => { const z = isSwitch(n) || isRouter(n) || zoned.has(n) ? undefined : g.zone(n); return z ? (g.zoneVlan(z) ? 'vlan ' + g.zoneVlan(z) : 'zone ' + valueWord(word(zoneText(z).name) || 'Zone')) : '' }
  const card = (n: InkEl, at?: Iface) => { const f = one(n); if (carded.has(n) || !isHost(n) || (!f && (n.ifs || []).some(hasCard)) || (f && f !== at && cabled.has(f))) return ''; carded.add(n); return [f && cardText(f), n.p?.gw && 'gw ' + rawWord('gw', n.p.gw)].filter(Boolean).join(' ') }
  for (const l of g.links) {
    let { a, b, fa, fb } = l
    if (isSwitch(a) && !isSwitch(b) && !isRouter(b)) [a, b, fa, fb] = [b, a, fb, fa]
    const pn = (f: Iface | undefined, lab?: string) => (f ? portText(f.name || '', !/^vlan\d+$/i.test(f.name || '')) : lab && PORT.test(word(lab)) && !/^vlan\d+$/i.test(word(lab)) ? word(lab) : '')
    const acc = (n: InkEl, f?: Iface) => (isSwitch(n) && f && !f.trunk && !f.ip && vlanNum(f.vlan) ? 'vlan ' + vlanNum(f.vlan) : '')
    const voc = (n: InkEl, f?: Iface) => (isSwitch(n) && f && !f.trunk && vlanNum(f.voice) ? 'voix ' + vlanNum(f.voice) : '')
    const nat = (f?: Iface) => (l.trunk && vlanNum(f?.native) ? 'natif ' + vlanNum(f!.native) : '')
    // un agrégat réglé sur les ports se dit aussi quand le câble n'est pas dessiné comme tel
    const inLag = l.c.cb === 'lacp' || (!CABLE_WORD[l.c.cb || ''] && !!fa?.lag && fa.lag === fb?.lag), lag = inLag ? [fa?.lag, fb?.lag] : []
    if (!inLag) for (const [n, f] of [[a, fa], [b, fb]] as const) if (f?.lag && f.name) alone.push(`${nm(n)} ${portText(f.name)} lacp ${f.lag}`)
    const A = [offText(fa)], B = [offText(fb)]
    const w = inLag ? 'lacp' : CABLE_WORD[l.c.cb || ''] || ''
    if (w && lag[0] !== lag[1]) { A.push(`${w} ${lag[0] || ''}`.trim()); B.push(`${w} ${lag[1] || ''}`.trim()) } else B.push(w && lag[0] ? `${w} ${lag[0]}` : w)
    // réglage des ports : écrit une fois s'il est le même aux deux bouts
    const pa = l.trunk ? [fa?.trunk ? trunkText(fa.trunk) : acc(a, fa), nat(fa)] : [acc(a, fa), voc(a, fa)], pb = l.trunk ? [fb?.trunk ? trunkText(fb.trunk) : acc(b, fb), nat(fb)] : [acc(b, fb), voc(b, fb)]
    const sa = pa.filter(Boolean).join(' '), sb = pb.filter(Boolean).join(' '), diff = sa && sb && sa !== sb
    // « VM1 > Proxmox vlan 20 » : la zone est celle de la machine ; celle de l'hyperviseur s'écrit alors des deux côtés, ou à part
    const under = BEHIND.includes(b.k || '') && isGuest(a.k || ''), over = BEHIND.includes(a.k || '') && isGuest(b.k || '')
    let za = spare(a, fa) ? '' : zoneTok(a), zb = spare(b, fb) ? '' : zoneTok(b)
    if (under && zb && !za) zb = ''
    if (za) zoned.add(a)
    if (zb) zoned.add(b)
    if (za && za === zb && !under && !over) za = ''
    const set = sb || sa
    if (diff) { A.push(sa); B.push(sb) } else B.push(l.trunk && !/^(trunk|vlan)/.test(set) ? `trunk ${set}`.trim() : set)
    // la zone d'une machine et le VLAN de son port se disent d'un mot quand ils sont d'accord
    const tel = (n: InkEl, z: string) => n.k === 'ipphone' && !!z && set.includes('voix ' + z.slice(5))
    if (za && tel(a, za)) za = ''
    if (zb && tel(b, zb)) zb = ''
    if (za && over) A.push(za)
    else if (za) { if (!set) (zb ? A : B).push(za); else if (!(set + ' ').startsWith(za + ' ')) A.push(za) }
    if (zb && zb !== set) B.push(zb)
    put(nm(a), pn(fa, a === l.a ? l.c.l1 : l.c.l2), card(a, fa), ...A, '>', nm(b), pn(fb, b === l.b ? l.c.l2 : l.c.l1), card(b, fb), ...B)
    said.add(a).add(b)
  }
  o.push(...alone)
  // ports réglés mais sans câble : « SW1 Fa0/13..24 vlan 10 »
  for (const n of g.nodes) {
    let run: { pre: string; a: number; b: number; s: string } | null = null
    const end = () => { if (run) put(nm(n), run.pre + run.a + (run.b > run.a ? '..' + run.b : ''), run.s); run = null }
    for (const f of n.ifs || []) {
      if (!f.name || cabled.has(f) || hasCard(f)) continue
      const s = [isSwitch(n) && f.trunk ? trunkText(f.trunk) : isSwitch(n) && vlanNum(f.vlan) && !/^vlan/i.test(f.name) ? 'vlan ' + vlanNum(f.vlan) : '', f.trunk && vlanNum(f.native) ? 'natif ' + vlanNum(f.native) : '', isSwitch(n) && !f.trunk && vlanNum(f.voice) ? 'voix ' + vlanNum(f.voice) : '', f.lag && 'lacp ' + f.lag, f.off && 'off'].filter(Boolean).join(' ')
      if (!s) continue
      said.add(n)
      const m = PORT.test(f.name) && /^(.*\D)(\d+)$/.exec(f.name)
      if (!m) { end(); put(nm(n), portText(f.name), s); continue }
      if (run && run.pre === m[1] && run.s === s && run.b + 1 === +m[2] && run.b - run.a < 58) run.b++
      else { end(); run = { pre: m[1], a: +m[2], b: +m[2], s } }
    }
    end()
  }
  for (const n of g.nodes) { const z = zoneTok(n), c = card(n); if (z || c || !said.has(n)) put(nm(n), c, z) }
  return o.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
const offText = (f?: Iface) => (f?.off ? 'off' : '')

const NODE = ['gw', 'os', 'role'] as const, CARD = ['dhcp', 'dns', 'mac', 'vr', 'vip', 'vgrp', 'vprio', 'vtrk', 'vdec', 'off'] as const
type Pair = { a: End; b: End; id: string; sig: string }
/** les câbles d'un texte, dans l'ordre, avec ce qui les décrit */
function pairs(items: Item[]): Map<Item, Pair> {
  const n = new Map<string, number>(), o = new Map<Item, Pair>()
  for (const it of items) if (it.k === 'eq' && it.b) {
    const [x, y] = [it.a, it.b], id = [key(x.n), key(y.n)].sort().join('|'), i = n.get(id) || 0
    n.set(id, i + 1)
    const s = (e: End) => JSON.stringify([e.p, e.v, e.t, e.lag, e.tr, e.tv, e.voice, e.native, e.ip && 1])
    o.set(it, { a: x, b: y, id: `${id}#${i}`, sig: key(x.n) < key(y.n) ? s(x) + s(y) : s(y) + s(x) })
  }
  return o
}
/** ce qui change d'un texte à l'autre, ligne à ligne : morceaux [début, fin[ de l'ancien et du nouveau */
function hunks(a: string[], b: string[]): [number, number, number, number][] {
  let p = 0, x = a.length, y = b.length
  while (p < x && p < y && a[p] === b[p]) p++
  while (x > p && y > p && a[x - 1] === b[y - 1]) { x--; y-- }
  const n = x - p, m = y - p, o: [number, number, number, number][] = []
  if (!n && !m) return o
  if (n * m > 2e6) return [[p, x, p, y]]
  const T = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = a[p + i] === b[p + j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1])
  let i = 0, j = 0
  while (i < n || j < m) {
    const i0 = i, j0 = j
    while ((i < n || j < m) && !(i < n && j < m && a[p + i] === b[p + j])) if (j >= m || (i < n && T[i + 1][j] >= T[i][j + 1])) i++; else j++
    if (i > i0 || j > j0) o.push([p + i0, p + i, p + j0, p + j])
    while (i < n && j < m && a[p + i] === b[p + j]) { i++; j++ }
  }
  return o
}
const portKey = (n: string, p: string) => n + ' ' + low(p)
/** ports réglés sur leur propre ligne (« SW1 Fa0/1..4 vlan 10 ») : ce que ces lignes disent, la dernière gagne ; `sig` : pour voir si ça a changé */
function lineSets(items: Item[], nm: (s: string) => string): Map<string, { e: End; sig: string }> {
  const o = new Map<string, { e: End; sig: string }>()
  for (const it of items) if (it.k === 'eq' && !it.b && it.a.p) {
    const { v, tr, tv, voice, native, t, lag, off } = it.a, k = portKey(nm(it.a.n), it.a.p), w = o.get(k)
    if (!(v || tr || voice || native || t || off)) continue
    const e: End = { ...w?.e, n: it.a.n, p: it.a.p }
    if (tr) { Object.assign(e, { tr, tv }); delete e.v; delete e.voice } else if (v) { e.v = v; delete e.tr; delete e.tv }
    if (voice) e.voice = voice
    if (native) e.native = native
    o.set(k, { e, sig: (w?.sig || '') + JSON.stringify([v, tr, tv, voice, native, t, lag, off]) })
  }
  return o
}
const zoneOf1 = (e?: End) => (e?.v ? 'v' + e.v : e?.z ? 'z' + key(e.z) : '')
type KindOf = (name: string) => string
const isGuest = (k: string) => isHost({ t: 'stamp', k }) && !BEHIND.includes(k)
/**
 * Zone dite par une ligne pour le bout `e` : la sienne, sinon celle de l'autre bout.
 * Une machine derrière un hyperviseur ou un téléphone : « VM1 > Proxmox vlan 20 » parle de la machine, pas de l'hyperviseur.
 */
function zoneSig(e: End, o: End | undefined, k: KindOf, right: boolean) {
  if (o && BEHIND.includes(k(e.n)) && isGuest(k(o.n))) return right && !zoneOf1(o) ? '' : zoneOf1(e)
  // un téléphone vit dans le VLAN voix de son port
  const voice = e.voice || o?.voice
  if (voice && k(e.n) === 'ipphone' && (!e.v || e.voice)) return 'v' + voice
  return zoneOf1(e) || zoneOf1(o)
}
type Sets = ReturnType<typeof lineSets>
/** le VLAN voix d'un port, même écrit sur la ligne du port : c'est celui du téléphone */
const voiced = (o: End | undefined, S: Sets): End | undefined => { const v = o?.p && !o.voice ? S.get(portKey(key(o.n), o.p))?.e.voice : ''; return v ? { ...o!, voice: v } : o }
/** câble muet qui arrive sur un port réglé sur sa propre ligne : c'est elle qui dit le VLAN de la machine */
const byLine = (e: End, o: End | undefined, S: Sets): End | undefined => {
  const w = o?.p && !e.v && !e.z && !e.tr && !o.v && !o.z && !o.tr ? S.get(portKey(key(o.n), o.p))?.e : undefined
  return w && !w.tr && (w.v || w.voice) ? { ...o!, v: w.v, voice: o!.voice || w.voice } : undefined
}
/** zone écrite pour chaque machine (la première fois) ; à défaut, celle du port où elle est branchée */
function zoneSaid(items: Item[], k: KindOf, S: Sets) {
  const spare = spareCard(items), o = new Map<string, string>(), all = (by: (e: End, x?: End) => End | undefined) => { for (const it of items) if (it.k === 'eq') for (const [e, x, right] of [[it.a, it.b, false], [it.b, it.a, true]] as const) if (e && !o.has(key(e.n)) && !(x && spare(e))) { const s = zoneSig(e, by(e, x), k, right); if (s) o.set(key(e.n), s) } }
  all((_e, x) => voiced(x, S))
  all((e, x) => byLine(e, x, S))
  return o
}
/** cette ligne branche-t-elle une carte sans adresse d'une machine dont une autre carte, branchée aussi, en a une ? C'est alors l'autre qui dit où elle est */
function spareCard(items: Item[]) {
  const ip = new Map<string, Set<string>>(), up = new Map<string, Set<string>>(), put = (m: typeof ip, e: End) => m.set(key(e.n), (m.get(key(e.n)) || new Set()).add(low(e.p)))
  for (const it of items) if (it.k === 'eq') for (const e of [it.a, it.b]) if (e?.p) { if (e.ip) put(ip, e); if (it.b) put(up, e) }
  return (e: End) => !!e.p && !!ip.get(key(e.n)) && !ip.get(key(e.n))!.has(low(e.p)) && [...ip.get(key(e.n))!].some((p) => up.get(key(e.n))?.has(p))
}
const ends = (items: Item[]) => items.flatMap((it) => (it.k === 'eq' ? [it.a, ...(it.b ? [it.b] : [])] : []))
const names = (items: Item[]) => new Set(items.flatMap((it) => (it.k === 'eq' ? [key(it.a.n), ...(it.b ? [key(it.b.n)] : [])] : it.k === 'zone' ? [] : [key(it.n)])))

/**
 * Équipements renommés dans le texte : un nom a disparu, un autre porte la même adresse, le même port, ou est écrit à la même place.
 * `weak` : noms voisins d'une ligne pas comprise, où la place ne prouve rien.
 */
function renamed(from: string, text: string, now: Item[], hurt: Set<string>, weak?: Set<string>): Map<string, string> {
  const before = parse(from).items, B = names(before), N = names(now), gone = [...B].filter((x) => !N.has(x) && !hurt.has(x)), fresh = [...N].filter((x) => !B.has(x)), o = new Map<string, string>()
  if (!gone.length || !fresh.length) return o
  // lignes qui se répondent : dans chaque morceau modifié, à la même place
  const pos = [new Map<number, number>(), new Map<number, number>()]
  const F = from.split('\n'), T = text.split('\n'), rest = (l: string) => l.trim().replace(/^("[^"]*"|\S+)\s*/, '')
  hunks(F, T).forEach(([a0, a1, b0, b1], h) => {
    const even = a1 - a0 === b1 - b0
    for (let i = 0, j = 0; i < a1 - a0; i++) {
      // une ligne ajoutée juste à côté : celle qui dit la même chose, au nom près
      const k = even ? i : T.slice(b0 + j, b1).findIndex((l) => rest(F[a0 + i]) && rest(l) === rest(F[a0 + i])) + j
      if (!even && k < j) continue
      pos[0].set(a0 + i, h * 1e4 + i); pos[1].set(b0 + k, h * 1e4 + i); j = k + 1
    }
  })
  const traits = (L: Item[], n: string) => {
    const t = new Set<string>(), nth = new Map<number, number>()
    for (const it of L) {
      const i = nth.get(it.line) || 0
      nth.set(it.line, i + 1)
      if (it.k !== 'eq') continue
      for (const [e, x] of [[it.a, it.b], [it.b, it.a]] as const) if (e && key(e.n) === n) {
        if (e.ip) t.add('ip ' + e.ip.split('/')[0])
        if (e.mac) t.add('mac ' + macHex(e.mac))
        if (x?.p) t.add('port ' + key(x.n) + ' ' + low(x.p))
        const at = pos[L === now ? 1 : 0].get(it.line)
        if (!x?.p && at != null) t.add(`ligne ${at}.${i} ${e === it.a}`)
      }
    }
    return t
  }
  const C = gone.flatMap((a) => { const t = new Set([...traits(before, a)].filter((x) => !weak?.has(a) || !x.startsWith('ligne'))); return fresh.map((b) => [a, b, [...traits(now, b)].filter((x) => t.has(x)).length] as const) }).filter((c) => c[2]).sort((p, q) => q[2] - p[2])
  const taken = new Set<string>()
  for (const [a, b] of C) if (!taken.has(a) && !o.has(b)) { o.set(b, a); taken.add(a) }
  return o
}

/**
 * Applique le texte au schéma ; rend les lignes pas comprises (elles sont ignorées, le reste est fait).
 * `shown` : le texte qui décrivait le schéma juste avant (celui qu'on vient de modifier) ; ce qui y était et n'y est plus est effacé.
 * `owed` : textes plus anciens dont rien n'a pu être effacé, parce qu'une ligne n'était pas comprise à ce moment-là.
 */
// eslint-disable-next-line max-lines-per-function -- une seule passe : chaque étape se sert de ce que la précédente a noté
export function fromText(doc: InkDoc, kind: Kind, text: string, shown?: string, owed: string[] = []): { errors: TextError[]; fresh: Set<string> } {
  const g0 = new Graph(doc, kind), fresh = new Set<string>(), u = doc.u || 1
  /** équipements déjà dessinés que cette relecture transforme en switch */
  const retyped = new Set<InkEl>()
  const from = shown ?? toText(doc, kind), { items, errors, hurt } = parse(text), was = parse(from).items
  const err = (line: number, msg: string, ex?: string) => { errors.push({ line, msg, ex }) }
  const rid = (p: string) => p + Math.random().toString(36).slice(2, 9)
  const old = new Map<string, InkEl>([...labels(g0)].map(([n, s]) => [key(s), n])), safe = new Set(hurt.map(key)), near = new Set<string>()
  // une ligne pas comprise en remplace peut-être une autre : ce que disait celle-là ne disparaît pas non plus
  if (errors.length) for (const t of [from, ...owed]) for (const [a0, a1, b0, b1] of hunks(t.split('\n'), text.split('\n'))) if (errors.some((e) => e.line >= b0 && e.line < b1)) { const now = names(items); for (const n of names(parse(t.split('\n').slice(a0, a1).join('\n')).items)) if (!now.has(n)) near.add(n) }
  const moved = renamed(from, text, items, safe, near)
  for (const n of near) if (![...moved.values()].includes(n)) safe.add(n)
  for (const t of owed) for (const [b, a] of renamed(t, text, items, safe)) if (!moved.has(b) && !old.has(b) && old.has(a) && ![...moved.values()].includes(a)) moved.set(b, a)
  const back = (n: string) => moved.get(key(n)) || key(n)
  const wasPairs = new Map([...pairs(was).values()].map((p) => [p.id, p])), P = pairs(items)
  const zones = new Map<string, InkEl[]>(), nodes = new Map<string, InkEl>(), links: InkEl[] = [], auto = new Set<InkEl>(), setZone = new Map<InkEl, InkEl>(), keepZ = new Set<InkEl>()
  const at = { x: Math.max(60 * u, ...g0.nodes.map((n) => n.x! + 220 * u)), y: g0.nodes.length ? Math.min(...g0.nodes.map((n) => n.y!)) : 60 * u }
  const types = new Map<string, string>()
  for (const e of ends(items)) if (e.type) types.set(key(e.n), e.type)
  const hub = hubs([...P.values()].map((p) => [p.a.n, p.b.n, !!(p.a.tr || p.b.tr)]))
  const wasType = new Set(ends(was).filter((e) => e.type).map((e) => key(e.n)))
  const kindNow = (s: string) => types.get(key(s)) || (wasType.has(back(s)) ? '' : old.get(back(s))?.k) || guessKind(s) || (hub(s) ? 'switch' : 'pc'), kindWas = (s: string) => old.get(key(s))?.k || guessKind(s) || 'pc'
  const wasSets = lineSets(was, key), nowSets = lineSets(items, key), backSets = lineSets(items, back)
  /** la ligne propre de ce port a changé, ou une autre ligne qui en parle */
  const relined = (n: string, p?: string) => !!p && wasSets.get(portKey(n, p))?.sig !== backSets.get(portKey(n, p))?.sig
  const wasZone = zoneSaid(was, kindWas, wasSets), nowZone = zoneSaid(items, kindNow, nowSets)
  /** ce qui vient d'être écrit sur chaque équipement et chaque carte */
  const told = new Map<InkEl | Iface, Set<string>>(), tell = (x: InkEl | Iface, k: string) => { const s = told.get(x) || new Set<string>(); s.add(k); told.set(x, s) }
  const ipsOf = new Map<string, Set<string>>()
  for (const e of ends(items)) if (e.ip) { const s = ipsOf.get(key(e.n)) || new Set<string>(); s.add(e.ip.split('/')[0]); ipsOf.set(key(e.n), s) }

  // ---- zones. Deux sites peuvent avoir le même numéro de VLAN : chaque ligne garde la sienne
  const zk = (z: InkEl) => (g0.zoneVlan(z) ? 'v' + g0.zoneVlan(z) : 'z' + key(zoneText(z).name || 'Zone'))
  const newZone = (id: string, name: string) => {
    const used = [...g0.zones, ...[...zones.values()].flat()].map((q) => q.c), c = ZONE_COLORS.find((x) => !used.includes(x)) || ZONE_COLORS[keepZ.size % ZONE_COLORS.length]
    return { t: 'rect', id: rid('z'), c, w: 1.5 * u, f: 1, ns: 1, x1: at.x, y1: at.y, x2: at.x + 200 * u, y2: at.y + 140 * u, lb: id[0] === 'v' ? 'VLAN ' + id.slice(1) : name } as InkEl
  }
  const addZone = (id: string, z: InkEl) => { zones.set(id, [...(zones.get(id) || []), z]); keepZ.add(z) }
  const zl = items.filter((it) => it.k === 'zone')
  for (const id of new Set(zl.map((it) => (it.v ? 'v' + it.v : 'z' + key(it.name!))))) {
    const L = zl.filter((it) => (it.v ? 'v' + it.v : 'z' + key(it.name!)) === id), have = g0.zones.filter((z) => zk(z) === id)
    // la même ligne écrite deux fois sans réseau différent ne fait qu'une zone
    const same = (z: InkEl, it: { net: string; label?: string }) => zoneText(z).net === it.net && (!it.label || vlanName(z) === it.label)
    const uniq = L.filter((it, i) => { const dup = L.slice(0, i).filter((q) => q.net === it.net || !it.net).length; return !dup || dup < have.filter((z) => same(z, it)).length })
    const pick = uniq.map((it) => { const j = have.findIndex((z) => same(z, it)), i = j >= 0 ? j : have.findIndex((z) => it.net && zoneText(z).net === it.net); return i < 0 ? undefined : have.splice(i, 1)[0] })
    uniq.forEach((it, i) => {
      const z = pick[i] || have.shift() || newZone(id, (it.name || '').replace(/-/g, ' ')), t = zoneText(z), lb = it.v ? zoneLabel(`VLAN ${it.v} ${it.label}`, it.net) : zoneLabel(t.name, it.net)
      // on ne réécrit que ce qui change : un « VLAN 10 — Compta » garde son tiret
      if ((it.v ? vlanName(z) !== it.label : false) || t.net !== it.net) z.lb = lb
      addZone(id, z)
    })
  }
  // « vlan 10 Bureau … » retouché en « vlan 20 Bureau … » : le réseau suit la ligne, l'ancienne zone ne garde que son numéro pour les machines qui y sont encore
  if (!errors.length) for (const w of was) {
    if (w.k !== 'zone' || !w.v || !w.net || zones.has('v' + w.v)) continue
    if (zl.some((it) => it.v && it.net === w.net && !was.some((q) => q.k === 'zone' && q.v === it.v && q.net === it.net))) for (const z of g0.zones) if (zk(z) === 'v' + w.v && zoneText(z).net === w.net) z.lb = 'VLAN ' + w.v
  }
  const zone = (id: string, name: string, n: InkEl): InkEl => {
    const own = n.zn ? g0.byId.get(n.zn) : undefined
    if (own && own.t === 'rect' && zk(own) === id) { keepZ.add(own); return own }
    const L = zones.get(id) || []
    if (!L.length) { const z = g0.zones.find((q) => zk(q) === id) || newZone(id, name.replace(/-/g, ' ')); addZone(id, z); return z }
    if (L.length > 1) for (const f of n.ifs || []) { const a = ipNum(f.ip), z = a != null && L.find((q) => { const w = zoneText(q).net.split('/'), b = ipNum(w[0]); return b != null && netOf(a, +w[1]) === netOf(b, +w[1]) }); if (z) return z }
    return L[0]
  }

  // ---- équipements
  const node = (s: string): InkEl => {
    let n = nodes.get(key(s))
    if (n) return n
    n = old.get(back(s))
    const say = types.get(key(s)), guess = guessKind(s) || (hub(s) ? 'switch' : 'pc')
    if (n) {
      const L = back(s) !== key(s), wasNamed = guessKind(back(s)) || 'pc'
      if (say) {
        const sw = isSwitch(n)
        n.k = say
        // « COEUR vlan 10 192.168.10.254/24 », puis « COEUR type l3 » : ses adresses se relisent comme celles d'un switch
        if (!sw && isSwitch(n)) { retyped.add(n); delete n.zn }
      }
      // un nom qui ne dit rien (« PARIS ») ne change pas ce qu'est l'équipement
      else if (L && n.k === wasNamed) n.k = guessKind(s) || n.k
      else if (was.some((it) => it.k === 'eq' && [it.a, it.b].some((e) => e?.type && key(e.n) === back(s)))) n.k = guess
      // posé comme un PC à la première ligne, reconnu depuis à ses câbles (jamais si on l'a déjà rempli)
      else if (n.ns && n.k === 'pc' && hub(s) && !hub0(s) && !(n.ifs || []).some((f) => f.ip || f.mac || f.dhcp) && !n.p?.os && !n.p?.role && !n.p?.note) { n.k = 'switch'; n.ifs = []; delete n.zn; delete n.p?.gw }
      if (L) n.p = { ...n.p, name: s }
    } else {
      n = { t: 'stamp', id: rid('n'), k: say || guess, c: '#1d2033', s: ICON * u, x: at.x, y: at.y, ns: 1, p: { name: s }, pv: ['name', 'ip', 'mask'] }
      fresh.add(n.id!)
    }
    nodes.set(key(s), n)
    return n
  }
  const hub0 = hubs([...pairs(was).values()].map((p) => [p.a.n, p.b.n, !!(p.a.tr || p.b.tr)]))
  /** la carte dont parle la ligne : par son nom, par son adresse, sinon celle dont on n'a encore rien dit */
  const iface = (n: InkEl, name: string, ip = '', own = false, vip = '', dhcp = false): Iface => {
    const L = (n.ifs ??= []), mine = ipsOf.get(key(nameOf(n))) || new Set()
    // une adresse sur une ligne, « dhcp » sur une autre : ce sont deux cartes
    const clash = (x: Iface) => !name && ((dhcp && (told.get(x)?.has('ip') || mine.has(x.ip || ''))) || (!!ip && !!told.get(x)?.has('dhcp')))
    let f = name ? L.find((x) => low(portName(x.name || '')) === low(portName(name))) : undefined
    if (!f && isHost(n) && L.length === 1 && (!name || !L[0].name) && !(ip && told.get(L[0])?.has('ip') && L[0].ip !== ip) && !clash(L[0])) f = L[0]
    if (!f && !name && ip) f = L.find((x) => x.ip === ip) || L.find((x) => x.ip && !x.name && !told.get(x)?.has('ip') && !mine.has(x.ip)) || (isHost(n) ? L.find((x) => !told.get(x)?.has('ip') && !(x.ip && mine.has(x.ip)) && !clash(x)) : undefined)
    // « R1 dhcp » : un routeur a plusieurs cartes, celle qui a déjà un nom ou une adresse n'est pas forcément la bonne
    if (!f && !name && !ip) f = isRouter(n) && !isSwitch(n) && !own ? L.find((x) => !x.name && !told.get(x)?.has('ip') && !mine.has(x.ip || '')) : L.find((x) => { const a = ipNum(x.ip), b = ipNum(vip), m = maskBits(x.mask) ?? 24; return a != null && b != null && netOf(a, m) === netOf(b, m) }) || L.find((x) => x.ip && !clash(x)) || (isHost(n) ? L.find((x) => !clash(x)) : undefined)
    if (!f) { f = { id: newIfaceId() }; L.push(f) }
    if (name && !f.name) f.name = name
    return f
  }
  const nameOf = (n: InkEl) => [...nodes].find(([, x]) => x === n)?.[0] || ''
  /** l'interface d'un switch pour cette adresse : celle du VLAN qui a ce réseau, sinon vlan1 */
  const home = (ip: string, any = 'vlan1') => { const a = ipNum(ip.split('/')[0]), V = new Set(items.flatMap((it) => { const [w, m] = it.k === 'zone' && it.v ? it.net.split('/') : [], b = ipNum(w); return it.k === 'zone' && a != null && b != null && netOf(a, +m!) === netOf(b, +m!) ? [it.v!] : [] })); return V.size === 1 ? 'vlan' + [...V][0] : any }
  // ce qui est écrit comme avant ne touche à rien : on note seulement que c'est toujours dit
  const endSig = (e: End, cable: boolean, n: string) => JSON.stringify([n, cable, e.p, e.ip, NODE.map((k) => e[k]), CARD.map((k) => (k === 'off' && cable ? '' : e[k])), cable ? '' : [e.v, e.t, e.lag, e.tr, e.tv, e.voice, e.native]])
  const sigs = (L: Item[], nm: (s: string) => string) => new Set(L.flatMap((it) => (it.k === 'eq' ? [endSig(it.a, !!it.b, nm(it.a.n)), ...(it.b ? [endSig(it.b, true, nm(it.b.n))] : [])] : [])))
  const before = sigs(was, key), after = sigs(items, back)
  // une ligne recopiée puis corrigée avait pris la place d'une autre : ce qu'elle disait n'y est plus, l'autre ligne vaut de nouveau
  const aim = (e: End, k: string, n: string) => `${n}\n${k}\n${k === 'port' ? low(portName(e.p || (e.v && e.ip ? 'vlan' + e.v : ''))) : ''}`, left = new Set<string>()
  /** « PC-01 192.168.10.1/24 » : une adresse sans nom de carte */
  const nameless = (e: End) => !e.p && !e.v && !!(e.ip || e.dhcp)
  for (const it of [...was, ...owed.flatMap((t) => parse(t).items)]) if (it.k === 'eq') for (const [e, o] of [[it.a, it.b], [it.b, it.a]]) if (e && !after.has(endSig(e, !!o, key(e.n)))) { for (const k of NODE) if (e[k]) left.add(aim(e, k, key(e.n))); if (nameless(e)) left.add(aim(e, 'card', key(e.n))); if (e.p || (e.v && e.ip)) left.add(aim(e, 'port', key(e.n))) }
  // deux câbles écrits sur le même port, dont un vient de partir : le port revient au réglage de celui qui reste
  const cables = (L: Item[], nm: (s: string) => string) => L.flatMap((it) => (it.k === 'eq' && it.b ? [it.a, it.b].filter((e) => e.p).map((e) => aim(e, 'port', nm(e.n))) : []))
  const count = (L: string[]) => { const m = new Map<string, number>(); for (const p of L) m.set(p, (m.get(p) || 0) + 1); return m }, kept1 = count(cables(items, back))
  for (const [p, n] of count(cables(was, key))) if (n > 1 && n > (kept1.get(p) || 0)) left.add(p)
  const again = (e: End, k: string) => left.has(aim(e, k, back(e.n))) && (k !== 'port' || !!e.p || !!(e.v && e.ip))
  const apply = (n: InkEl, e: End, cable: boolean) => {
    if (!retyped.has(n) && !again(e, 'port') && !(nameless(e) && left.has(aim(e, 'card', back(e.n)))) && !NODE.some((k) => e[k] && again(e, k)) && !fresh.has(n.id!) && before.has(endSig(e, cable, back(e.n))) && (cable || !relined(back(e.n), e.p))) {
      for (const k of NODE) if (e[k]) tell(n, k)
      const ip = e.ip?.split('/')[0], f = (n.ifs || []).find((x) => (!e.p || low(portName(x.name || '')) === low(portName(e.p))) && (!ip || x.ip === ip) && CARD.every((k) => !e[k] || k === 'off' || k === 'dns' || k === 'mac' || x[k] === e[k]) && (e.p || ip || CARD.some((k) => e[k] && x[k])))
      if (f) { for (const k of CARD) if (e[k]) tell(f, k); if (ip) tell(f, 'ip'); if (!cable) for (const [k, v] of [['vlan', e.v], ['trunk', e.tr], ['native', e.native], ['voice', e.voice], ['lag', e.t]]) if (v) tell(f, k!); tell(f, 'port') }
      return
    }
    for (const k of NODE) if (e[k]) { n.p = { ...n.p, [k]: e[k] }; tell(n, k) }
    const some = CARD.some((k) => e[k] && !(k === 'off' && cable)), sw = isSwitch(n), rt = isRouter(n)
    const port = !cable && !!e.p && (sw || rt)
    if (!e.ip && !some && !port && !(e.p && !cable)) return
    // « SW1 vlan 10 192.168.10.254/24 » : l'interface du VLAN 10
    const others = ipsOf.get(key(e.n)), still = (n.ifs || []).some((x) => x.ip && others?.has(x.ip))
    const vl = sw && e.ip && !e.p ? (e.v && !cable ? 'vlan' + e.v : home(e.ip, still ? '' : 'vlan1')) : '', taken = vl && (n.ifs || []).find((x) => low(x.name) === vl && x.ip !== e.ip!.split('/')[0] && told.get(x)?.has('ip')), svi = taken && !e.v ? '' : vl
    const bare1 = svi && retyped.has(n) ? (n.ifs || []).find((x) => !x.name && x.ip === e.ip!.split('/')[0]) : undefined
    if (bare1) bare1.name = svi
    const f = iface(n, e.p || svi, e.ip?.split('/')[0], !e.dhcp, e.vip, !!e.dhcp)
    tell(f, 'port')
    for (const k of CARD) if (e[k] && !(k === 'off' && cable)) { f[k] = e[k]; tell(f, k) }
    if (e.ip) { const [ip, m] = e.ip.split('/'); f.ip = ip; if (m && maskBits(f.mask) !== +m) f.mask = '/' + m; tell(f, 'ip') } else if (e.dhcp) { delete f.ip; delete f.mask }
    if (e.ip && !e.dhcp) delete f.dhcp
    const sub = /\.(\d+)$/.exec(f.name || '')
    if (sub && rt && !f.vlan) f.vlan = sub[1]
    if (!port) return
    // réglage d'un port sans câble
    if (e.tr && sw) { f.trunk = e.tv || 'tous'; delete f.vlan; delete f.voice; tell(f, 'trunk') } else if (e.v) { f.vlan = e.v; delete f.trunk; tell(f, 'vlan') }
    if (e.native) { f.native = e.native; tell(f, 'native') }
    if (e.voice) { f.voice = e.voice; tell(f, 'voice') }
    if (e.t === 'lacp') { f.lag = e.lag || '1'; tell(f, 'lag') }
  }
  const spare = spareCard(items)
  const place = (n: InkEl, e: End, o?: End, right = false) => {
    if (isSwitch(n) || isRouter(n) || isOutside(n) || setZone.has(n) || (o && spare(e))) return
    // « Portable-1 > AP1 wifi vlan 10 » parle du portable : la borne sert plusieurs VLAN, elle ne se range que sur sa propre ligne
    if (n.k === 'ap' && o && isGuest(kindNow(o.n))) return
    const id = zoneSig(e, o, kindNow, right)
    if (!id) return
    const same = !fresh.has(n.id!) && wasZone.get(back(e.n)) === nowZone.get(key(e.n))
    if (same) { const z = g0.zone(n); if (z) keepZ.add(z); if (n.zn || !z) return setKept(n) }
    setZone.set(n, zone(id, e.z || o?.z || '', n))
    if (isHost(n)) auto.add(n)
  }
  const kept = new Set<InkEl>(), setKept = (n: InkEl) => { kept.add(n) }
  const free: { c: InkEl; n: InkEl; o: InkEl; side: 1 | 2; trunk: boolean }[] = [], seen = new Set<InkEl>(), todo: { c: InkEl; p: Pair; q?: Pair; A: InkEl; neu: boolean; same: boolean; line: number }[] = []
  const routes = new Map<InkEl, Route[]>(), ssid = new Map<InkEl, Ssid[]>()
  for (const it of items) {
    if (it.k === 'zone') continue
    if (it.k === 'route') {
      const n = node(it.n)
      // la route par défaut est la passerelle
      if (it.net === '0.0.0.0/0' && !told.get(n)?.has('gw')) { n.p = { ...n.p, gw: it.via }; tell(n, 'gw') } else routes.set(n, [...(routes.get(n) || []), { net: it.net, via: it.via }])
      continue
    }
    if (it.k === 'ssid') { const n = node(it.n); if (n.k !== 'ap' && fresh.has(n.id!) && !types.has(key(it.n)) && !guessKind(it.n)) n.k = 'ap'; ssid.set(n, [...(ssid.get(n) || []), { name: it.name, ...(it.vlan ? { vlan: it.vlan } : {}) }]); continue }
    const { a, b } = it, A = node(a.n)
    if (!b) {
      apply(A, a, false)
      place(A, a)
      if (a.t && a.t !== 'lacp') err(it.line, `« ${CABLE_WORD[a.t]} » décrit un câble : il manque « > » et l'autre équipement`, `${a.n} > SW1 ${CABLE_WORD[a.t]}`)
      else if ((a.tr || a.voice || a.native) && !a.p) err(it.line, `« ${a.tr ? 'trunk' : a.voice ? 'voix' : 'natif'} » règle un port ou un câble : il manque le port`, `${a.n} Gi0/1 trunk 10,20`)
      continue
    }
    const B = node(b.n)
    if (A === B) { apply(A, a, false); err(it.line, 'un équipement ne se relie pas à lui-même', `${a.n} > SW1`); continue }
    apply(A, a, true); apply(B, b, true)
    place(A, a, voiced(b, nowSets)); place(B, b, voiced(a, nowSets), true)
    const known = g0.links.map((l) => l.c).filter((c) => !seen.has(c) && ((c.a1 === A.id && c.a2 === B.id) || (c.a1 === B.id && c.a2 === A.id)))
    const portOf = (c: InkEl, n: InkEl) => (n.ifs || []).find((f) => f.id === (c.a1 === n.id ? c.i1 : c.i2))?.name || ''
    const like = (c: InkEl) => +(!!a.p && low(portOf(c, A)) === low(a.p)) + +(!!b.p && low(portOf(c, B)) === low(b.p))
    let c = known.sort((p, q) => like(q) - like(p))[0]
    const pr = P.get(it)!, neu = !c, id = [back(a.n), back(b.n)].sort().join('|') + pr.id.slice(pr.id.lastIndexOf('#')), was1 = wasPairs.get(id), same = !neu && was1?.sig === (moved.size ? sigOf(pr) : pr.sig)
    const t = a.t || b.t, tr = !!(a.tr || b.tr), def = (x = a, y = b) => { const d = cableFor(A, B); return d === 'trunk' && (x.ip || y.ip || x.v || y.v) ? 'eth' : d }
    if (!c) c = { t: 'line', id: rid('l'), ns: 1, c: '#475069', w: 2 * u, a1: A.id, a2: B.id, x1: 0, y1: 0, x2: 0, y2: 0, cb: t || (tr ? 'trunk' : def()) }
    else if (!same) { if (t) c.cb = t; else if (tr) c.cb = 'trunk'; else if (c.cb && (CABLE_WORD[c.cb] || c.cb === 'trunk' || (c.cb === 'eth' && was1 && def(was1.a, was1.b) === 'eth'))) c.cb = def() }
    seen.add(c)
    links.push(c)
    for (const [n, o, e] of [[A, B, a], [B, A, b]] as const) {
      const side = c.a1 === n.id ? 1 : 2, had = side === 1 ? c.i1 : c.i2, cur = (n.ifs || []).find((f) => f.id === had), bind = (f: Iface) => { if (side === 1) c.i1 = f.id; else c.i2 = f.id }
      if (e.p) bind(cur && low(cur.name) === low(e.p) ? cur : iface(n, e.p, e.ip?.split('/')[0]))
      else if (e.ip && !isSwitch(n) && !isHost(n)) bind(iface(n, '', e.ip.split('/')[0]))
      else if (isSwitch(n) && (neu || (!cur && !same))) free.push({ c, n, o, side, trunk: tr || c.cb === 'trunk' })
      else if (neu && isHost(n) && n.ifs?.length === 1) bind(n.ifs[0])
    }
    todo.push({ c, p: pr, q: was1, A, neu, same, line: it.line })
  }
  for (const it of items) if (it.k === 'eq' && it.b) for (const [e, o, right] of [[it.a, it.b, false], [it.b, it.a, true]] as const) { const w = byLine(e, o, nowSets); if (w) place(node(e.n), e, w, right) }
  for (const q of free) {
    const f: Iface = { id: newIfaceId(), name: freePort(q.n, q.trunk || isSwitch(q.o) || isRouter(q.o)) }
    q.n.ifs = [...(q.n.ifs || []), f]
    if (q.side === 1) q.c.i1 = f.id; else q.c.i2 = f.id
  }
  // ---- réglage des ports de chaque câble. Une ligne inchangée ne touche à rien
  const byId = new Map([...nodes.values()].map((n) => [n.id!, n])), bound = new Set<Iface>()
  // un port qui a sa propre adresse est routé : son câble n'est pas un trunk
  for (const { c, p, neu, same } of todo) if ((neu || !same) && c.cb === 'trunk' && !p.a.tr && !p.b.tr && [[c.a1, c.i1], [c.a2, c.i2]].some(([n, i]) => byId.get(n!)?.ifs?.some((f) => f.id === i && (f.ip || f.dhcp)))) c.cb = 'eth'
  const portAt = (c: InkEl, side: 1 | 2) => byId.get((side === 1 ? c.a1 : c.a2)!)?.ifs?.find((x) => x.id === (side === 1 ? c.i1 : c.i2))
  /** un lien en fibre ou en agrégat entre deux switchs reste un trunk, comme sans ce mot ; un port ou un agrégat qui a son adresse est routé */
  const upLink = (c: InkEl, p: Pair) => {
    const E = [byId.get(c.a1!)!, byId.get(c.a2!)!], ifs = [portAt(c, 1), portAt(c, 2)]
    return ['fiber', 'lacp'].includes(c.cb || '') && ![p.a, p.b].some((e) => e.ip || e.v) && cableFor(E[0], E[1]) === 'trunk' && !E.some((n, i) => ifs[i]?.ip || ifs[i]?.dhcp || (c.cb === 'lacp' && isSwitch(n) && n.ifs?.some((f) => isAggregate(f.name) && (f.ip || f.dhcp || f.vlan))))
  }
  /** réglé sur sa propre ligne (« SW1 Fa0/1..4 vlan 10 ») : le câble qui y arrive ne dit rien de plus */
  const lined = new Set([...told].filter(([, s]) => s.has('vlan') || s.has('trunk')).map(([f]) => f)), setting = (e: End) => (e.tr ? `trunk ${e.tv && !allVlans(e.tv) ? vlanText(vlanList(e.tv)) : ''}`.trim() : e.v ? 'vlan ' + e.v : '')
  // d'abord ce que disent les lignes de ports, en entier : un réglage retiré du texte n'est pas recopié vers l'autre bout
  for (const n of nodes.values()) if (isSwitch(n)) for (const f of n.ifs || []) {
    const w = f.name && !f.ip && !fresh.has(n.id!) && relined(back(nameOf(n)), f.name) ? nowSets.get(portKey(nameOf(n), f.name))?.e : undefined
    if (w && (w.tr || w.v)) lineSet(f, w)
  }
  for (const { c, p, q, A, same, line } of todo) for (const side of [1, 2] as const) {
    const n = byId.get((side === 1 ? c.a1 : c.a2)!)!, f = n.ifs?.find((x) => x.id === (side === 1 ? c.i1 : c.i2)), [e, o] = n === A ? [p.a, p.b] : [p.b, p.a]
    if (f) {
      bound.add(f); tell(f, 'port')
      const was0 = q && [q.a, q.b].find((x) => key(x.n) === back(e.n))
      if (e.off) { f.off = '1'; tell(f, 'off') } else if (was0?.off && !told.get(f)?.has('off')) delete f.off
      if (e.tr || o.tr) tell(f, 'trunk'); else if (e.v || o.v) tell(f, 'vlan')
      for (const [k, v] of [['native', e.native || o.native], ['voice', e.voice || o.voice], ['lag', e.t === 'lacp' || o.t === 'lacp']] as const) if (v) tell(f, k)
      const says = e.tr || e.v ? e : o
      const own1 = e.p ? nowSets.get(portKey(key(e.n), e.p))?.e : undefined
      if (isSwitch(n) && own1) for (const [x, y] of [[setting(own1), setting(says)], ...(['voice', 'native'] as const).map((k) => [own1[k], e[k] ?? (e.tr || e.v ? undefined : o[k])].map((w) => (w ? `${k === 'voice' ? 'voix' : 'natif'} ${w}` : '')))]) if (x && y && x !== y) err(line, `le port ${e.p} de ${e.n} est réglé deux fois : « ${x.replace(/-/g, '..')} » sur sa ligne, « ${y.replace(/-/g, '..')} » ici`)
      // câble muet : il suit la ligne du port, de ce côté ou de l'autre
      const follow = same && !setting(says) && [e, o].some((x) => relined(back(x.n), x.p))
      if (!same || follow || (again(e, 'port') && setting(says))) {
        // écrit une fois : pour les deux bouts ; écrit des deux côtés : chacun le sien
        const own = !!(e.tr || e.v), s = own ? e : o, native = e.native ?? (e.tr ? undefined : o.native) ?? own1?.native, voice = e.voice ?? (e.v ? undefined : o.voice) ?? own1?.voice, set = (k: 'native' | 'voice' | 'lag', v?: string) => { if (v) f[k] = v; else delete f[k] }
        const g = portAt(c, side === 1 ? 2 : 1), quiet = !s.tr && !s.v
        if (quiet && lined.has(f) && isSwitch(n)) {
          const w = nowSets.get(portKey(key(e.n), f.name || ''))?.e
          if (w) lineSet(f, w)
          if (native) f.native = native
          if (voice && !f.trunk) f.voice = voice
        } else if (quiet && g && lined.has(g) && isSwitch(n) && !f.ip && isSwitch(byId.get((side === 1 ? c.a2 : c.a1)!))) for (const k of ['trunk', 'vlan', 'native', 'voice'] as const) { if (g[k]) { f[k] = g[k]; tell(f, k) } else delete f[k] }
        else if (isSwitch(n) && !f.ip) {
          if (s.tr || ((c.cb === 'trunk' || upLink(c, p)) && !s.v)) { f.trunk = s.tv || 'tous'; delete f.vlan; set('native', native); set('voice') } else { delete f.trunk; set('native'); if (s.v) f.vlan = s.v; else delete f.vlan; set('voice', voice) }
          for (const k of ['trunk', 'vlan', 'native', 'voice'] as const) if (f[k]) tell(f, k)
        } else if (isRouter(n) || n.k === 'ap') set('native', s.tr || o.tr ? native : undefined)
        if (c.cb === 'lacp') set('lag', e.lag || o.lag); else if (was0?.t === 'lacp' || (q && (q.a.t === 'lacp' || q.b.t === 'lacp'))) { if (!told.get(f)?.has('lag')) delete f.lag }
      }
    }
    const lb = f?.name || (f || !c[side === 1 ? 'l1' : 'l2'] ? '' : same ? c[side === 1 ? 'l1' : 'l2'] : '') || ''
    if (side === 1) { if (lb) c.l1 = lb; else delete c.l1 } else if (lb) c.l2 = lb; else delete c.l2
  }

  // ---- ce qui était écrit et ne l'est plus s'efface (jamais tant qu'une ligne n'est pas comprise)
  if (!errors.length) {
    const nodeWas = (n: string) => nodes.get([...moved].find(([, a]) => a === key(n))?.[0] || key(n))
    for (const it of [...was, ...owed.flatMap((t) => parse(t).items)]) {
      // la route par défaut est rangée comme passerelle
      if (it.k === 'route' && it.net === '0.0.0.0/0') { const n = nodeWas(it.n); if (n?.p?.gw === it.via && !fresh.has(n.id!) && !told.get(n)?.has('gw')) delete n.p.gw }
      for (const [e, o] of it.k === 'eq' ? [[it.a, it.b] as const, ...(it.b ? [[it.b, it.a] as const] : [])] : []) {
        if (after.has(endSig(e, !!o, key(e.n)))) continue
        const n = nodeWas(e.n)
        if (!n || fresh.has(n.id!)) continue
        for (const k of NODE) if (e[k] && !told.get(n)?.has(k) && n.p) delete n.p[k]
        const L = n.ifs || [], f = e.p ? L.find((x) => low(portName(x.name || '')) === low(portName(e.p!))) : e.ip ? L.find((x) => x.ip === e.ip!.split('/')[0]) || (isHost(n) ? L[0] : undefined) : isHost(n) ? (e.dhcp && L.find((x) => x.dhcp)) || L.find((x) => x.ip) || L[0] : L.find((x) => CARD.some((k) => e[k] && x[k] === e[k] && !told.get(x)?.has(k)) && (!x.name || (!e.dhcp && !!x.ip)))
        if (!f) continue
        const s = told.get(f) || new Set()
        for (const k of CARD) if (e[k] && !s.has(k)) delete f[k]
        if (e.ip && !s.has('ip') && f.ip === e.ip.split('/')[0]) { delete f.ip; delete f.mask; if (isHost(n) && n.zn && nowZone.has(nameOf(n))) auto.add(n) }
        // un port qui a toujours un câble suit ce câble, déjà réglé plus haut
        if (!o || !bound.has(f)) bare(n, f, !!e.p || (!f.name && !f.ip && (!isHost(n) || (L.length > 1 && !f.dhcp && !f.mac && !f.dns))) || /^vlan\d/i.test(f.name || ''), (k) => (k === 'lag' ? e.t === 'lacp' || o?.t === 'lacp' : !!({ trunk: e.tr || o?.tr, vlan: (e.v || o?.v) && isSwitch(n) && !/^vlan\d/i.test(f.name || ''), native: e.native || o?.native, voice: e.voice || o?.voice } as Record<string, unknown>)[k]))
      }
    }
    // port donné tout seul à un câble (« PC-1 > SW1 vlan 10 ») : il part avec lui
    for (const l of g0.links) for (const [n, f] of [[l.a, l.fa], [l.b, l.fb]] as const) if (f && !f.ip && isSwitch(n) && byId.has(n.id!) && !bound.has(f) && n.ifs?.includes(f)) bare(n, f, true, () => true)
  }
  /** règle un port comme le disent ses propres lignes, ni plus ni moins */
  function lineSet(f: Iface, w: End) {
    if (w.tr) { f.trunk = w.tv || 'tous'; delete f.vlan } else if (w.v) { f.vlan = w.v; delete f.trunk }
    for (const k of ['native', 'voice'] as const) if (w[k]) f[k] = w[k]; else delete f[k]
  }
  /** retire d'un port ce que plus rien ne dit, et le port lui-même s'il n'a plus rien */
  function bare(n: InkEl, f: Iface, drop: boolean, was1: (k: string) => boolean) {
    const s = told.get(f) || new Set<string>()
    for (const k of ['trunk', 'vlan', 'native', 'voice', 'lag'] as const) if (was1(k) && !s.has(k)) delete f[k]
    if (drop && !s.size && !f.desc && !bound.has(f) && !(isSwitch(n) && f.ip)) n.ifs = (n.ifs || []).filter((x) => x !== f)
  }
  const whole = !errors.length
  for (const n of nodes.values()) {
    for (const [k, M] of [['routes', routes], ['ssid', ssid]] as const) {
      const had = (n[k] || []) as Route[] & Ssid[], txt = (x: unknown) => plain(JSON.stringify(x).replace(/\\"/g, '\''))
      // ce que le texte ne sait pas dire reste : une route à moitié remplie, un guillemet dans un nom
      const half = had.filter((x: Partial<Route & Ssid>) => (k === 'routes' ? !x.net || !x.via : !x.name))
      const now = [...((M.get(n) || []) as (Route | Ssid)[]).map((x) => (had as (Route | Ssid)[]).find((y) => txt(y) === txt(x)) || x), ...(whole ? half : [])] as Route[] & Ssid[]
      if (whole) { if (now.length) (n[k] as unknown) = now; else delete n[k] } else (n[k] as unknown) = [...had, ...now.filter((x) => !had.some((y) => txt(y) === txt(x)))]
      if (!n[k]?.length) delete n[k]
    }
  }

  // ---- ce qui n'est plus écrit s'en va ; le reste du dessin (traits, textes, images) ne bouge pas
  const saved = new Set<InkEl>([...safe].map((s) => old.get(s)).filter((n): n is InkEl => !!n))
  const keepN = new Set([...nodes.values(), ...saved]), keepL = new Set(links)
  for (const l of g0.links) if ((saved.has(l.a) || saved.has(l.b)) && keepN.has(l.a) && keepN.has(l.b)) keepL.add(l.c)
  if (errors.length) for (const z of g0.zones) keepZ.add(z)
  for (const n of keepN) if (n.zn && g0.byId.get(n.zn) && !setZone.has(n) && (kept.has(n) || saved.has(n))) keepZ.add(g0.byId.get(n.zn)!)
  // une zone qui en contient une autre reste tant que celle-ci est là
  for (let i = 0; i < 4; i++) for (const z of [...keepZ]) { const p = z.zn && g0.byId.get(z.zn); if (p && p.t === 'rect' && whole === false) keepZ.add(p) }
  const gone = new Set(g0.nodes.filter((n) => !keepN.has(n)).map((n) => n.id)), zoneOnly = new Set(g0.zones.filter((z) => z.ns))
  doc.els = doc.els.filter((e) => (isStamp(e) ? keepN.has(e) : isConn(e) && e.a1 && e.a2 && [e.a1, e.a2].every((id) => g0.byId.get(id)?.t === 'stamp') ? keepL.has(e) : zoneOnly.has(e) ? keepZ.has(e) : true))
  for (const e of doc.els) if (isConn(e)) { if (gone.has(e.a1)) delete e.a1; if (gone.has(e.a2)) delete e.a2 }
  const has = new Set(doc.els)
  doc.els.unshift(...[...keepZ].filter((z) => !has.has(z)))
  doc.els.push(...links.filter((c) => !has.has(c)), ...[...keepN].filter((n) => !has.has(n)))
  for (const n of keepN) {
    const z = setZone.get(n)
    if (z) n.zn = z.id
    else if (whole && !kept.has(n) && !isSwitch(n) && !isRouter(n) && n.zn && !nowZone.has(nameOf(n))) delete n.zn
  }
  // ---- adresses et passerelles manquantes
  for (const n of keepN) {
    if (!isHost(n) || saved.has(n)) continue
    const g = new Graph(doc, kind), z = n.zn ? g.byId.get(n.zn) : undefined, dhcp = (n.ifs || []).some((f) => f.dhcp)
    if (auto.has(n) && !dhcp && !(n.ifs || []).some((f) => f.ip)) { const a = freeIp(g, z, n); if (a) { const f = iface(n, ''); f.ip = a.ip; f.mask = a.mask } }
    const net = g.zoneNet(z), gw = ipNum(n.p?.gw), inside = net && (n.ifs || []).some((f) => { const a = ipNum(f.ip); return a != null && netOf(a, net.bits) === netOf(net.net, net.bits) })
    if (net && inside && !dhcp && !told.get(n)?.has('gw') && (gw == null || netOf(gw, net.bits) !== netOf(net.net, net.bits))) { const w = gatewayOf(g, z); if (w && !ownOfPair(g, w)) n.p = { ...n.p, gw: w } }
  }
  errors.sort((a, b) => a.line - b.line)
  return { errors, fresh }

  /** signature d'un câble quand un de ses bouts vient d'être renommé : comparée dans l'ordre des anciens noms */
  function sigOf(p: Pair) { const s = (e: End) => JSON.stringify([e.p, e.v, e.t, e.lag, e.tr, e.tv, e.voice, e.native, e.ip && 1]); return back(p.a.n) < back(p.b.n) ? s(p.a) + s(p.b) : s(p.b) + s(p.a) }
}
export type { Link }
