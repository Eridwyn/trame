/**
 * Vérification de l'adressage d'un schéma (modèle par interfaces).
 *
 * Par interface : IP / masque invalides, adresse réseau ou broadcast, IP en double (dans tout le schéma),
 * IP ou VLAN différents de la zone dessinée autour (« VLAN 10 — 192.168.10.0/24 »).
 * Par équipement : nom / MAC en double, deux interfaces du même nom, passerelle invalide, hors des réseaux
 * de l'équipement, ou absente du schéma.
 * Par liaison : les équipements qui se « voient » (câble direct, ou à travers des switchs dans le même VLAN)
 * doivent être dans le même sous-réseau ; VLAN différents ou trunk d'un côté / accès de l'autre.
 */
import { isConn, isHost, isLoop, isStamp, isSwitch, L2, ROUTERS, type Iface, type InkDoc, type InkEl } from './types'
import { ipNum, ipStr, maskBits, netOf, bcOf, cidr } from './ip'
import { BEHIND, Graph, carriesData } from './graph'
import { hasPort, weakDrop } from './relais'
import { VR_NAME, allVlans, dnsList, dropOf, groupOf, nativeOf, netParse, prioOf, routesOf, unread, vipsOf, vlanClean } from './extra'

export interface Zone { el: InkEl; label: string; net?: number; bits?: number; vlan?: string }

const center = (n: InkEl) => [(n.x || 0) + (n.s || 0) / 2, (n.y || 0) + (n.s || 0) / 2]
const inside = (z: InkEl, n: InkEl) => {
  const [cx, cy] = center(n)
  return cx > Math.min(z.x1!, z.x2!) && cx < Math.max(z.x1!, z.x2!) && cy > Math.min(z.y1!, z.y2!) && cy < Math.max(z.y1!, z.y2!)
}
export function zoneInfo(z: InkEl): Zone {
  const lb = String(z.lb || ''), o: Zone = { el: z, label: lb.split('\n')[0] }
  const m = /\b((?:\d{1,3}\.){3}\d{1,3})\/(\d{1,2})\b/.exec(lb)
  if (m && ipNum(m[1]) != null && +m[2] <= 32) { o.bits = +m[2]; o.net = netOf(ipNum(m[1])!, o.bits) }
  const v = /\bvlan\s*(\d{1,4})\b/i.exec(lb)
  if (v) o.vlan = v[1]
  return o
}
/** zones (rectangles étiquetés) qui contiennent l'icône, la plus petite d'abord */
export function zonesOf(doc: InkDoc, n: InkEl): Zone[] {
  if (!isStamp(n)) return []
  // une icône rangée dans une zone y est, même si le rectangle n'a pas encore été redessiné autour
  return doc.els.filter((z) => z.t === 'rect' && z.lb && z.sh !== 'dia' && ((n.zn && z.id === n.zn) || inside(z, n)))
    .sort((a, b) => Math.abs((a.x2! - a.x1!) * (a.y2! - a.y1!)) - Math.abs((b.x2! - b.x1!) * (b.y2! - b.y1!)))
    .sort((a, b) => +(!!n.zn && b.id === n.zn) - +(!!n.zn && a.id === n.zn))
    .map(zoneInfo)
}

const vlanNum = (v?: string) => String(v || '').replace(/\D/g, '')
/**
 * VLAN d'une interface logique (SVI « vlan1 », sous-interface « Gi0/0.10 ») : le champ VLAN, sinon celui que dit son nom.
 * Vide si on ne sait pas : on ne la rapproche alors d'aucun VLAN précis, plutôt que de la croire dans tous.
 */
export function logicalVlan(f: Iface): string {
  const v = vlanNum(f.vlan)
  if (v) return v
  const m = /^vlan[\s_-]*0*(\d{1,4})$/i.exec(String(f.name || '').trim()) || /^[a-z].*\.0*(\d{1,4})$/i.exec(String(f.name || '').trim())
  return m ? m[1] : ''
}
export const ifaceLabel = (f: Iface) => f.name || f.ip || ''

/** Interface à un bout de liaison : celle rattachée, sinon la seule de l'équipement. */
export function endIface(eq: InkEl | undefined, iid: string | undefined): Iface | undefined {
  if (!eq?.ifs?.length) return undefined
  if (iid) return eq.ifs.find((f) => f.id === iid)
  return eq.ifs.length === 1 ? eq.ifs[0] : undefined
}

export function trunkCarries(f: Iface, v: string) {
  const t = String(f.trunk || '').trim().toLowerCase()
  if (!t || /tous|all/.test(t)) return true
  return vlanClean(t).split(/[\s,;]+/).some((x) => {
    const r = /^(\d+)-(\d+)$/.exec(x)
    return r ? +v >= +r[1] && +v <= +r[2] : x === v
  })
}

export const isPrivate = (ip: number) => [[0x0a000000, 8], [0xac100000, 12], [0xc0a80000, 16]].some(([n, b]) => netOf(ip, b) === n)

export interface CheckResult {
  /** problèmes par équipement (icône) */
  byEl: Map<InkEl, string[]>
  /** problèmes par liaison */
  byLink: Map<InkEl, string[]>
  /** les mêmes problèmes, une seule fois chacun et avec leur nature, pour proposer une correction (issues.ts) */
  list: Finding[]
}
export interface Finding { at: InkEl; code: string; msg: string; f?: Iface; z?: Zone; e2?: InkEl; f2?: Iface }

type Add = (e: InkEl, m: string, code?: string, x?: Partial<Finding>) => void
/** un routeur a une interface par réseau ; passerelles de secours ; routes */
function checkRouter(e: InkEl, SS: InkEl[], g0: Graph, allIps: Set<number>, nm: (e: InkEl) => string, add: Add) {
  const F = (e.ifs || []).filter((f) => ipNum(f.ip) != null && !isLoop(f.name))
  F.forEach((f, i) => {
    const a = ipNum(f.ip)!, b = maskBits(f.mask), q = b == null ? undefined : F.slice(0, i).find((x) => { const c = maskBits(x.mask); return c != null && ipNum(x.ip) !== a && netOf(ipNum(x.ip)!, Math.min(b, c)) === netOf(a, Math.min(b, c)) })
    if (q) add(e, `${q.name || q.ip} et ${f.name || f.ip} sont dans le même réseau (${cidr(a, b!)})`, 'net-twice', { f })
  })
  for (const f of e.ifs || []) if (f.vr && ipNum(f.vip) == null) {
    const w = f.name ? f.name + ' : ' : ''
    if (f.vip) add(e, `${w}adresse partagée ${VR_NAME[f.vr]} invalide « ${f.vip} »`, 'vip-bad', { f }); else add(e, `${w}${VR_NAME[f.vr]} est choisi, mais sans adresse partagée`, 'vip-none', { f })
  }
  for (const f of vipsOf(e)) {
    const vip = ipNum(f.vip)!, a = ipNum(f.ip), b = maskBits(f.mask) ?? 24, P = VR_NAME[f.vr!], w = f.name ? f.name + ' : ' : ''
    if (a == null) { add(e, `${w}il faut une adresse propre en plus de l'adresse ${P} ${f.vip}`, 'vip-alone', { f }); continue }
    if (netOf(a, b) !== netOf(vip, b)) add(e, `${w}l'adresse ${P} ${f.vip} est hors de son réseau (${cidr(a, b)})`, 'vip-out', { f })
    const own = SS.flatMap((x) => (x.ifs || []).filter((y) => ipNum(y.ip) === vip).map((y) => ({ x, y })))[0]
    // en VRRP, un des routeurs a le droit de porter lui-même l'adresse partagée
    const same = !!own && own.y.vr === f.vr && ipNum(own.y.vip) === vip
    if (own && !(same && f.vr === 'vrrp') && !g0.apart(own.x, e)) {
      // les autres routeurs du groupe n'y sont pour rien : dit une seule fois, sur celui qui la porte
      if (same) add(e, `${w}${f.vip} est à la fois l'adresse de ${nm(own.x)} et l'adresse partagée`, own.x === e ? 'vip-used' : undefined, { f, e2: own.x, f2: own.y })
      else add(e, `${w}l'adresse partagée ${P} ${f.vip} est déjà celle de ${nm(own.x)}`, 'vip-used', { f, e2: own.x, f2: own.y })
    }
    const mates = SS.filter((x) => x !== e && !g0.apart(x, e)).flatMap((x) => vipsOf(x).filter((y) => { const c = ipNum(y.ip); return c != null && netOf(c, b) === netOf(a, b) }).map((y) => ({ x, y })))
    const near = mates.filter(({ y }) => groupOf(y) === groupOf(f) || ipNum(y.vip) === vip), odd = near.find(({ y }) => y.vr !== f.vr || ipNum(y.vip) !== vip || groupOf(y) !== groupOf(f))
    if (odd) add(e, `${w}${nm(odd.x)} n'a pas le même réglage de secours : ${VR_NAME[odd.y.vr!]} ${odd.y.vip} groupe ${groupOf(odd.y)}, ici ${P} ${f.vip} groupe ${groupOf(f)}`, SS.indexOf(odd.x) < SS.indexOf(e) ? 'vip-diff' : undefined, { f, e2: odd.x, f2: odd.y })
    else if (f.vtrk && !hasPort(g0, e, f.vtrk)) add(e, `${w}le lien suivi, ${f.vtrk}, n'existe pas sur ${nm(e)}`, 'track-none', { f })
    else if (weakDrop(g0, e, f)) add(e, `${w}si ${f.vtrk} tombe, la priorité passe de ${prioOf(f)} à ${prioOf(f) - dropOf(f)} : pas assez pour passer la main`, 'track-low', { f })
    else if (!mates.length) add(e, `${w}aucun autre routeur ne partage l'adresse ${P} ${f.vip}`, 'vip-lone', { f })
  }
  for (const r of e.routes || []) {
    const via = ipNum(r.via)
    if (!netParse(r.net) || via == null) { add(e, `Route mal écrite « ${r.net || '?'} via ${r.via || '?'} »`, 'route-bad'); continue }
    const nets = F.map((f) => [ipNum(f.ip)!, maskBits(f.mask) ?? 24] as const)
    if (nets.length && !nets.some(([a, b]) => netOf(a, b) === netOf(via, b))) add(e, `La route vers ${r.net} passe par ${r.via}, hors de ses réseaux`, 'route-out')
    else if (nets.some(([a]) => a === via)) add(e, `La route vers ${r.net} passe par sa propre adresse, ${r.via}`, 'route-self')
    else if (!allIps.has(via)) add(e, `La route vers ${r.net} passe par ${r.via}, absent du schéma`, 'route-absent')
  }
  for (const r of routesOf(e)) if (F.some((f) => maskBits(f.mask) === r.bits && netOf(ipNum(f.ip)!, r.bits) === r.net)) add(e, `La route vers ${r.r.net} est inutile : il y est déjà branché`, 'route-self')
}

/** cette passerelle est-elle du côté d'Internet ou de l'opérateur ? Son équipement n'est alors jamais sur le schéma. */
function toOperator(g: Graph, e: InkEl, gw: number) {
  // un modem, un boîtier fibre ou un switch peut se trouver entre les deux
  const way = g.wayOut(e, gw), L = g.linksOf(e), out = way ? [way[0].l] : []
  return out.length > 0 && (e.ifs || []).some((f) => {
    const a = ipNum(f.ip), b = maskBits(f.mask) ?? 24
    return a != null && netOf(a, b) === netOf(gw, b) && (out.some((l) => g.portOf(l, e) === f) || (out.some((l) => !g.portOf(l, e)?.ip) && !L.some((l) => g.portOf(l, e) === f)))
  })
}
/** passerelle par défaut */
function checkGateway(e: InkEl, rt: boolean, g0: Graph, routed: boolean, allIps: Set<number>, bitsOf: (e: InkEl, f: Iface) => number | null, add: Add) {
  const gwS = e.p?.gw, ifs = e.ifs || []
  if (!gwS) return
  const gw = ipNum(gwS)
  if (gw == null) add(e, `Passerelle invalide « ${gwS} »`, 'gw-bad')
  else {
    const auto = ifs.some((f) => f.dhcp && ipNum(f.ip) == null), nets = ifs.map((f) => { const ip = ipNum(f.ip), b = bitsOf(e, f); return ip != null && b != null ? { ip, b } : null }).filter((x): x is { ip: number; b: number } => !!x)
    if (ifs.some((f) => ipNum(f.ip) === gw) && !rt) add(e, `La passerelle ${gwS} est l'adresse de l'équipement lui-même`, 'gw-self')
    // PPPoE : une adresse /32, et la passerelle de l'opérateur ailleurs
    else if (rt && nets.some((x) => x.b === 32) && g0.wayOut(e, gw)) return
    else if (nets.length && !auto && !nets.some((x) => netOf(gw, x.b) === netOf(x.ip, x.b))) add(e, `Passerelle ${gwS} hors des réseaux de l'équipement (${nets.map((x) => cidr(x.ip, x.b)).join(', ')})`, 'gw-out')
    else if (!allIps.has(gw) && routed && !(rt && toOperator(g0, e, gw))) add(e, `Aucun équipement du schéma n'a l'adresse de la passerelle ${gwS}`, 'gw-absent')
  }
}

/** liaison directe : VLAN, trunk / accès */
function checkCable(c: InkEl, byId: Map<string, InkEl>, nm: (e: InkEl) => string, addL: Add) {
  const ifn = (e: InkEl, f: Iface) => nm(e) + (f.name ? ' ' + f.name : '')
  const A = c.a1 ? byId.get(c.a1) : undefined, B = c.a2 ? byId.get(c.a2) : undefined
  if (!A || !B) return
  const fa = c.i1 ? endIface(A, c.i1) : undefined, fb = c.i2 ? endIface(B, c.i2) : undefined
  if (c.i1 && !fa) addL(c, `Interface rattachée introuvable côté ${nm(A)}`, 'if-lost')
  if (c.i2 && !fb) addL(c, `Interface rattachée introuvable côté ${nm(B)}`, 'if-lost')
  if (fa && fb && L2.includes(A.k || '') && L2.includes(B.k || '')) {
    // une borne parle sans étiquette pour elle-même, et étiquette ses réseaux Wi-Fi : son port n'a rien à régler
    if (!!fa.trunk !== !!fb.trunk) { if (isSwitch(fa.trunk ? B : A)) addL(c, `${ifn(A, fa)} est en ${fa.trunk ? 'trunk' : 'accès'} mais ${ifn(B, fb)} en ${fb.trunk ? 'trunk' : 'accès'}`, 'trunk-one', { f: fa, f2: fb }) } else if (!fa.trunk && vlanNum(fa.vlan) && vlanNum(fb.vlan) && vlanNum(fa.vlan) !== vlanNum(fb.vlan)) addL(c, `VLAN ${vlanNum(fa.vlan)} d'un côté, VLAN ${vlanNum(fb.vlan)} de l'autre`, 'vlan-diff', { f: fa, f2: fb })
  }
}

/** noms des interfaces et listes de VLAN mal écrits */
function checkNames(e: InkEl, add: (e: InkEl, m: string, code?: string, x?: Partial<Finding>) => void) {
  const ifs = e.ifs || []
  const names = new Map<string, number>()
  for (const f of ifs) if (f.name) names.set(f.name.toLowerCase(), (names.get(f.name.toLowerCase()) || 0) + 1)
  for (const f of ifs) {
    for (const m of unread(f)) add(e, (f.name ? f.name + ' : ' : '') + m, 'value-bad', { f })
    if (!f.ip && ipNum(String(f.name || '').trim().split('/')[0]) != null) add(e, `L'adresse ${f.name!.trim()} est écrite à la place du nom de la carte réseau`, 'ip-name', { f })
    if (f.trunk && !allVlans(f.trunk) && vlanClean(f.trunk).split(/[\s,;]+/).filter(Boolean).some((x) => !/^\d+(-\d+)?$/.test(x))) add(e, `${f.name ? f.name + ' : ' : ''}liste de VLAN pas comprise « ${f.trunk} »`, 'trunk-bad', { f })
  }
  for (const [n, c] of names) if (c > 1) add(e, `Deux interfaces s'appellent « ${ifs.find((f) => f.name?.toLowerCase() === n)!.name} »`, 'if-name')
}

/** machines reliées en Wi-Fi : dans quel VLAN les range leur borne */
function wifi(g: Graph, SS: InkEl[], zones: (e: InkEl) => Zone[]) {
  /** la borne à l'autre bout du câble de cette machine */
  const apOf = (e: InkEl, c: InkEl) => { const o = g.byId.get((c.a1 === e.id ? c.a2 : c.a1) || ''); return o?.k === 'ap' && isHost(e) ? o : undefined }
  /** VLAN d'une machine reliée en Wi-Fi : la borne ne l'écrit pas sur un port, c'est sa zone, l'unique SSID ou celui de son adresse qui le dit */
  const air = (e: InkEl, c: InkEl) => {
    const o = apOf(e, c), V = (o?.ssid || []).map((s) => vlanNum(s.vlan))
    if (!o) return ''
    const byIp = () => (e.ifs || []).filter((f) => ipNum(f.ip) != null).map((f) => g.netVlan(e, f)).find((v) => v && V.includes(v)) || ''
    return zones(e).find((z) => z.vlan)?.vlan || (V.length === 1 ? V[0] : byIp())
  }
  /** le réseau de ce VLAN est-il écrit quelque part (cadre ou adresse de routeur) ? */
  const known = (v: string) => g.zones.some((z) => g.zoneVlan(z) === v && g.zoneNet(z)) || SS.some((r) => ROUTERS.includes(r.k || '') && (r.ifs || []).some((f) => ipNum(f.ip) != null && g.ifVlan(f) === v))
  /** borne à plusieurs réseaux Wi-Fi, sans rien qui dise lequel cette machine a choisi : on ne peut pas la comparer */
  const unsure = (e: InkEl, c: InkEl) => { const V = (apOf(e, c)?.ssid || []).map((s) => vlanNum(s.vlan)); return new Set(V).size > 1 && !air(e, c) && !V.every((v) => v && known(v)) }
  return { air, unsure }
}

export function checkDoc(doc: InkDoc, kindName: (k?: string) => string = (k) => k || '?'): CheckResult {
  const byEl = new Map<InkEl, string[]>(), byLink = new Map<InkEl, string[]>()
  const list: Finding[] = []
  const note = (at: InkEl, msg: string, code?: string, x?: Partial<Finding>) => { if (code) list.push({ at, msg, code, ...x }) }
  const add = (e: InkEl, m: string, code?: string, x?: Partial<Finding>) => { const L = byEl.get(e) || []; if (!L.includes(m)) { L.push(m); note(e, m, code, x) } byEl.set(e, L) }
  const addL = (c: InkEl, m: string, code?: string, x?: Partial<Finding>) => { const L = byLink.get(c) || []; if (!L.includes(m)) { L.push(m); note(c, m, code, x) } byLink.set(c, L) }
  const SS = doc.els.filter(isStamp), CC = doc.els.filter(isConn), g0 = new Graph(doc, kindName)
  const byId = new Map(SS.filter((e) => e.id).map((e) => [e.id!, e]))
  const nm = (e: InkEl) => e.p?.name || String(e.lb || '').split('\n')[0].replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/g, '').trim() || kindName(e.k)
  const fnm = (e: InkEl, f: Iface) => nm(e) + (f.name ? ' ' + f.name : '')
  const isRt = (e: InkEl) => ROUTERS.includes(e.k || '')

  // bits connus d'une interface : son masque, sinon celui de la zone (sauf routeurs, qui en traversent plusieurs)
  const zc = new Map<InkEl, Zone[]>()
  const zones = (e: InkEl) => { if (!zc.has(e)) zc.set(e, zonesOf(doc, e)); return zc.get(e)! }, { air, unsure } = wifi(g0, SS, (e) => zones(e))
  const bitsOf = (e: InkEl, f: Iface) => {
    const b = maskBits(f.mask)
    if (b != null || isRt(e)) return b
    return zones(e).find((z) => z.bits != null)?.bits ?? null
  }

  // doublons dans tout le schéma
  const dup = (code: string, key: (e: InkEl, f?: Iface) => string | null, perIface: boolean, msg: (k: string, others: string) => string) => {
    const m = new Map<string, { e: InkEl; f?: Iface }[]>()
    for (const e of SS) for (const f of perIface ? e.ifs || [] : [undefined]) {
      const k = key(e, f)
      if (k) m.set(k, [...(m.get(k) || []), { e, f }])
    }
    // deux sites qui ne se rejoignent que par Internet peuvent avoir les mêmes adresses privées
    const far = (x: { e: InkEl; f?: Iface }, y: { e: InkEl }) => code === 'ip-dup' && isPrivate(ipNum(x.f?.ip)!) && g0.apart(x.e, y.e)
    for (const all of m.values()) for (const x of all) {
      const L = all.filter((y) => y === x || !far(x, y))
      if (L.length < 2) continue
      // la première garde son adresse (ou son nom), c'est la suivante qu'on propose de changer
      const others = L.filter((y) => y !== x).map((y) => (y.e === x.e && y.f ? 'son interface ' + (y.f.name || '?') : nm(y.e))).join(', ')
      add(x.e, msg(perIface ? ifaceLabel(x.f!) : '', others), x === L[0] ? undefined : code, { f: x.f, e2: L[0].e, f2: L[0].f })
    }
  }
  dup('ip-dup', (_e, f) => { const n = ipNum(f?.ip); return n == null ? null : String(n) }, true, (_k, o) => `IP en double (avec ${o})`)
  dup('mac-dup', (_e, f) => (f?.mac ? f.mac.replace(/[^0-9a-f]/gi, '').toLowerCase() || null : null), true, (_k, o) => `Adresse MAC en double (avec ${o})`)
  dup('name-dup', (e) => (e.p?.name ? e.p.name.toLowerCase() : null), false, () => 'Nom en double')

  const allIps = new Set<number>()
  for (const e of SS) for (const f of e.ifs || []) for (const x of [f.ip, f.vip]) { const n = ipNum(x); if (n != null) allIps.add(n) }

  for (const e of SS) {
    const ifs = e.ifs || [], rt = isRt(e), zs = zones(e)
    checkNames(e, add)
    // une machine à plusieurs cartes est dans la zone par l'une d'elles : les autres vont où elles veulent
    const zn = zs.find((q) => q.bits != null), inZone = (f: Iface) => { const a = ipNum(f.ip); return !zn || (a != null && netOf(a, zn.bits!) === zn.net) }
    const main = ifs.find((f) => ipNum(f.ip) != null && inZone(f)) || ifs.find((f) => ipNum(f.ip) != null)
    for (const f of ifs) {
      const w = f.name ? f.name + ' : ' : ''
      const ip = ipNum(f.ip), b = maskBits(f.mask)
      if (f.ip && ip == null) add(e, `${w}adresse IP invalide « ${f.ip} »`, 'ip-bad', { f })
      if (f.mask && b == null) add(e, `${w}masque invalide « ${f.mask} »`, 'mask-bad', { f })
      const bits = bitsOf(e, f)
      if (ip != null && bits != null && bits <= 30) {
        if (ip === netOf(ip, bits)) add(e, `${w}${f.ip} est l'adresse du réseau ${cidr(ip, bits)} : pas utilisable pour un équipement`, 'ip-net', { f })
        else if (ip === bcOf(ip, bits)) add(e, `${w}${f.ip} est l'adresse de diffusion (broadcast) de ${cidr(ip, bits)}`, 'ip-bc', { f })
      }
      for (const d of dnsList(f.dns)) if (ipNum(d) == null) add(e, `${w}serveur DNS invalide « ${d} »`, 'dns-bad', { f })
      if (!rt && ip != null && (f === main || inZone(f))) {
        const z = zs.find((q) => q.bits != null)
        if (z && netOf(ip, z.bits!) !== z.net) add(e, `${w}IP hors du réseau de la zone « ${z.label} » (${ipStr(z.net!)}/${z.bits})`, 'ip-zone', { f, z })
        if (z && b != null && b !== z.bits) add(e, `${w}masque /${b} différent de celui de la zone (/${z.bits})`, 'mask-zone', { f, z })
        const zv = zs.find((q) => q.vlan)?.vlan, fv = vlanNum(f.vlan)
        if (zv && fv && zv !== fv) add(e, `${w}VLAN ${fv} alors que la zone est en VLAN ${zv}`, 'vlan-zone', { f, z: zs.find((q) => q.vlan) })
      }
    }
    checkGateway(e, rt, g0, SS.some(isRt), allIps, bitsOf, add)
  }

  for (const e of SS) if (isRt(e)) checkRouter(e, SS, g0, allIps, nm, add)

  for (const c of CC) checkCable(c, byId, nm, addL)

  // même réseau local : on suit les câbles à travers les équipements de niveau 2 (en respectant les VLAN)
  const linksOf = new Map<string, { c: InkEl; side: 1 | 2 }[]>()
  for (const c of CC) for (const side of [1, 2] as const) {
    const id = side === 1 ? c.a1 : c.a2
    if (id && byId.has(id)) linksOf.set(id, [...(linksOf.get(id) || []), { c, side }])
  }
  const portOf = (e: InkEl, c: InkEl, side: 1 | 2) => (side === 1 ? (c.i1 ? endIface(e, c.i1) : L2.includes(e.k || '') ? undefined : endIface(e, undefined)) : (c.i2 ? endIface(e, c.i2) : L2.includes(e.k || '') ? undefined : endIface(e, undefined)))
  type Hit = { e: InkEl; f: Iface; via: InkEl }
  const reach = (e: InkEl, f: Iface): Hit[] => {
    const hits: Hit[] = [], seen = new Set<string>()
    const walk = (c: InkEl, side: 1 | 2, tag: string | null, first: InkEl) => {
      const other = side === 1 ? 2 : 1, oid = other === 1 ? c.a1 : c.a2, O = oid ? byId.get(oid) : undefined
      if (!O || O === e || !carriesData({ c })) return
      // derrière un hyperviseur ou un téléphone, chacun son VLAN : on ne compare que s'il est le même
      if (first === c && isHost(e) && isHost(O) && (BEHIND.includes(e.k || '') || BEHIND.includes(O.k || ''))) { const [p, q] = [e, O].map((x) => zones(x).find((z) => z.vlan)?.vlan || (x.ifs || []).map((y) => g0.addrVlan(y.ip)).find(Boolean) || ''); if (p !== q) return }
      if (unsure(O, c)) return
      const oa = air(O, c)
      if (oa && ((tag && oa !== tag) || (!tag && first !== c))) return
      const g = portOf(O, c, other)
      // l'adresse d'une borne sur un trunk est dans le VLAN natif du port ; ses clients, eux, passent à travers
      const from = byId.get((side === 1 ? c.a1 : c.a2)!)!, up = O.k === 'ap' ? portOf(from, c, side) : undefined
      // pareil pour l'adresse posée sur le port même d'un routeur au bout d'un trunk ; ses sous-interfaces ont chacune leur VLAN
      const phys = isRt(O) && !L2.includes(O.k || '') && isSwitch(from) && g && ipNum(g.ip) != null && !/\.\d+$/.test(g.name || '') && tag ? portOf(from, c, side) : undefined
      if (phys?.trunk && nativeOf(phys) !== tag) { if (g!.name) for (const s of O.ifs || []) if (s.name?.startsWith(g!.name + '.') && ipNum(s.ip) != null && logicalVlan(s) === tag) hits.push({ e: O, f: s, via: first }); return }
      if (g && ipNum(g.ip) != null && up?.trunk) { if (tag && vlanNum(up.native) === tag) hits.push({ e: O, f: g, via: first }) } else if (g && ipNum(g.ip) != null) { hits.push({ e: O, f: g, via: first }); return }
      if (!g && !L2.includes(O.k || '')) {
        const withIp = (O.ifs || []).filter((x) => ipNum(x.ip) != null)
        if (withIp.length === 1) hits.push({ e: O, f: withIp[0], via: first })
        return
      }
      if (!L2.includes(O.k || '')) {
        // port physique d'un routeur : ses sous-interfaces (Gi0/0.10) dans le VLAN qui arrive
        if (g?.name) for (const s of O.ifs || []) if (s.name?.startsWith(g.name + '.') && ipNum(s.ip) != null && (!tag || logicalVlan(s) === tag)) hits.push({ e: O, f: s, via: first })
        return
      }
      // entrée dans un switch
      let t = tag
      if (g && !g.trunk && vlanNum(g.vlan)) { if (t && t !== vlanNum(g.vlan) && t !== vlanNum(g.voice)) return; t = e.k === 'ipphone' && vlanNum(g.voice) ? vlanNum(g.voice) : t && t === vlanNum(g.voice) ? t : vlanNum(g.vlan) }
      if (g && g.trunk && t && !trunkCarries(g, t)) return
      // une machine sur un trunk, sans VLAN écrit : on ne sait pas dans lequel elle parle
      if (g?.trunk && !t && first === c && (isHost(e) || e.k === 'ap')) { t = vlanNum(g.native); if (!t) return }
      const key = O.id + '|' + (t || '')
      if (seen.has(key)) return
      seen.add(key)
      // interfaces IP du switch (SVI) dans ce VLAN
      for (const s of O.ifs || []) if (ipNum(s.ip) != null && !(linksOf.get(O.id!) || []).some((x) => (x.side === 1 ? x.c.i1 : x.c.i2) === s.id) && (!t || logicalVlan(s) === t)) hits.push({ e: O, f: s, via: first })
      for (const { c: k, side: ks } of linksOf.get(O.id!) || []) {
        if (k === c) continue
        const h = ks === 1 ? (k.i1 ? endIface(O, k.i1) : undefined) : (k.i2 ? endIface(O, k.i2) : undefined)
        if (h && ipNum(h.ip) != null) continue
        if (h && t) { if (h.trunk ? !trunkCarries(h, t) : vlanNum(h.vlan) && vlanNum(h.vlan) !== t && vlanNum(h.voice) !== t) continue }
        const far = byId.get((ks === 1 ? k.a2 : k.a1) || ''), out = h && !h.trunk ? (far?.k === 'ipphone' && vlanNum(h.voice)) || vlanNum(h.vlan) : ''
        if (out && t && out !== t) continue
        if (h?.trunk && isHost(far) && (!t || vlanNum(h.native) !== t)) continue
        walk(k, ks, out || t, first)
      }
    }
    for (const { c, side } of linksOf.get(e.id || '') || []) {
      const p = portOf(e, c, side)
      if (p !== f || unsure(e, c)) continue
      // l'adresse du port même d'un routeur, au bout d'un trunk, part sans étiquette : dans le VLAN natif
      const far = byId.get((side === 1 ? c.a2 : c.a1) || ''), q = isRt(e) && !isSwitch(e) && isSwitch(far) ? portOf(far!, c, side === 1 ? 2 : 1) : undefined
      walk(c, side, f.trunk ? null : vlanNum(f.vlan) || air(e, c) || (q?.trunk ? nativeOf(q) : null), c)
    }
    return hits
  }
  /** VLAN écrit sur le port de switch de cette machine */
  const access = (e: InkEl) => g0.linksOf(e).map((l) => { const o = g0.other(l, e), p = g0.portOf(l, o); return isSwitch(o) && !p?.trunk ? vlanNum(p?.vlan) : '' }).find(Boolean) || ''
  const routed = (ip: number, b: number) => SS.some((r) => isRt(r) && (r.ifs || []).some((x) => { const a = ipNum(x.ip); return a != null && netOf(a, b) === netOf(ip, b) }))
  const done = new Set<string>()
  for (const e of SS) for (const f of e.ifs || []) {
    const ip = ipNum(f.ip)
    if (ip == null) continue
    for (const h of reach(e, f)) {
      const ip2 = ipNum(h.f.ip)!, k = [e.id + f.id, h.e.id + h.f.id].sort().join('~')
      if (done.has(k)) continue
      done.add(k)
      const b1 = bitsOf(e, f), b2 = bitsOf(h.e, h.f)
      const ba = b1 ?? b2, bb = b2 ?? b1
      if (ba == null || bb == null) continue
      // un seul des deux ports a son VLAN écrit, et chacun a son routeur : ce sont deux VLAN, il n'y a rien à signaler
      if (isHost(e) && isHost(h.e) && !access(e) !== !access(h.e) && netOf(ip, ba) !== netOf(ip2, ba) && routed(ip, ba) && routed(ip2, bb)) continue
      const direct = (h.via.a1 === e.id && h.via.a2 === h.e.id) || (h.via.a2 === e.id && h.via.a1 === h.e.id)
      const where = direct ? 'reliés par un câble' : 'dans le même réseau local'
      if (netOf(ip, ba) !== netOf(ip2, ba) || netOf(ip, bb) !== netOf(ip2, bb)) {
        const m = `${fnm(e, f)} (${f.ip}${b1 != null ? '/' + b1 : ''}) et ${fnm(h.e, h.f)} (${h.f.ip}${b2 != null ? '/' + b2 : ''}) sont ${where} mais pas dans le même sous-réseau` + (direct ? '' : ' (VLAN à préciser sur les ports du switch ?)')
        add(e, m, 'net-diff', { f, e2: h.e, f2: h.f }); add(h.e, m); if (direct) addL(h.via, m)
      } else if (b1 != null && b2 != null && b1 !== b2) {
        const m = `${fnm(e, f)} est en /${b1} mais ${fnm(h.e, h.f)} en /${b2} sur le même réseau`
        add(e, m, 'mask-diff', { f, e2: h.e, f2: h.f }); add(h.e, m); if (direct) addL(h.via, m)
      }
    }
  }
  // problèmes de liaison : aussi signalés sur les équipements des deux bouts
  for (const [c, L] of byLink) for (const id of [c.a1, c.a2]) { const e = id ? byId.get(id) : undefined; if (e) L.forEach((m) => add(e, m)) }
  return { byEl, byLink, list }
}
