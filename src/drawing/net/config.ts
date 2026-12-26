/**
 * Génération de configuration depuis le schéma :
 * Cisco IOS (routeurs, switchs, bornes), Debian (/etc/network/interfaces), Windows (PowerShell).
 * Le texte produit est un point de départ à relire, pas une config prête pour la production.
 *
 * Il doit pouvoir se coller tel quel : une remarque a toujours sa propre ligne (IOS prend un « ! » en fin de commande
 * pour la suite de la commande). Recollée dans Trame (conf.ts), la config Cisco redonne le même équipement.
 */
import { isLoop, isRouter, isSwitch, type Iface, type InkDoc, type InkEl } from './types'
import { ipNum, ipStr, maskBits, maskOfBits, netOf } from './ip'
import { logicalVlan } from './check'
import { Graph, vlanNum, type Link } from './graph'
import { allVlans, dnsList, dropOf, groupOf, nativeOf, routesOf, vipsOf, vlanList, vlanText } from './extra'
import { zoneText } from './look'
import { portName } from './texte'
import { dnsLine, linuxInterfaces } from './config-linux'

export type Target = 'cisco' | 'debian' | 'windows'
export const TARGETS: [Target, string][] = [['cisco', 'Cisco IOS'], ['debian', 'Linux Debian'], ['windows', 'Windows (PowerShell)']]

export function defaultTarget(e: InkEl): Target {
  if (isRouter(e) || isSwitch(e) || e.k === 'ap') return 'cisco'
  return /windows|win\s?\d|server 20/i.test(e.p?.os || '') || (['pc', 'laptop', 'dc'].includes(e.k || '') && !/linux|debian|ubuntu/i.test(e.p?.os || '')) ? 'windows' : 'debian'
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
const ascii = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
/** nom d'hôte sans accent ni espace */
export const hostName = (s: string) => ascii(s).trim().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'equipement'
const portKey = (s?: string) => portName(s || '').toLowerCase()
const isSvi = (f: Iface) => /^vlan\s*\d/i.test(f.name || ''), isLo = (f: Iface) => isLoop(f.name)

/** ce que les câbles disent des interfaces d'un équipement */
export interface Wired { /** « vers SW1 Gi0/1 » */ desc: Map<Iface, string>; /** groupe LACP */ lag: Map<Iface, string>; /** trunk dit par le câble seul */ trunk: Set<Iface> }
export function wired(g: Graph, e: InkEl): Wired {
  const o: Wired = { desc: new Map(), lag: new Map(), trunk: new Set() }, to = new Map<Iface, string[]>(), peers: InkEl[] = []
  for (const f of e.ifs || []) if (f.lag) o.lag.set(f, vlanNum(f.lag))
  const taken = new Set(o.lag.values()), num = new Map<InkEl, string>()
  for (const l of g.linksOf(e)) {
    const f = g.portOf(l, e) || (e.ifs?.length === 1 ? e.ifs[0] : undefined), p = g.other(l, e), q = g.portOf(l, p)
    if (!f) continue
    to.set(f, [...(to.get(f) || []), g.name(p) + (q?.name ? ' ' + q.name : '')])
    if ((l.trunk || g.quietTrunk(l)) && isSwitch(e) && !f.trunk && !vlanNum(f.vlan) && !f.ip && !f.dhcp) o.trunk.add(f)
    if (l.c.cb !== 'lacp') continue
    if (f.lag) { num.set(p, vlanNum(f.lag)); continue }
    if (!peers.includes(p)) peers.push(p)
  }
  for (const p of peers) {
    let n = num.get(p)
    if (!n) { let i = 1; while (taken.has(String(i))) i++; n = String(i); taken.add(n) }
    for (const l of g.linksOf(e)) if (l.c.cb === 'lacp' && g.other(l, e) === p) { const f = g.portOf(l, e); if (f && !o.lag.has(f)) o.lag.set(f, n) }
  }
  for (const [f, L] of to) o.desc.set(f, 'vers ' + clean(L.join(', ')))
  return o
}
/** le trunk réel d'un port, liste remise au propre (« tous », « 10,20-30 » ; vide : port d'accès) */
export const trunkOf = (f: Iface, w: Wired) => (f.trunk ? (allVlans(f.trunk) ? 'tous' : vlanText(vlanList(f.trunk)) || 'tous') : w.trunk.has(f) ? 'tous' : '')

const ipMask = (f: Iface) => {
  const ip = ipNum(f.ip), b = maskBits(f.mask)
  return ip == null ? null : { ip: ipStr(ip), bits: b ?? 24, sure: b != null, mask: ipStr(maskOfBits(b ?? 24)) }
}
/** nom de chaque VLAN d'après sa zone, tel que l'accepte un switch */
export function vlanNames(g: Graph): Map<string, string> {
  const o = new Map<string, string>(), two = new Set<string>()
  for (const z of g.zones) {
    const v = g.zoneVlan(z), n = hostName(zoneText(z).name.replace(/vlan\s*\d+\s*[—–-]?\s*/i, '') || '-').slice(0, 32)
    if (!v || n === 'equipement') continue
    if (o.has(v) && o.get(v) !== n) two.add(v)
    o.set(v, n)
  }
  // deux sites avec le même numéro : on ne choisit pas à la place de l'utilisateur
  for (const v of two) o.delete(v)
  const seen = new Set<string>()
  for (const [v, n] of o) if (seen.has(n.toLowerCase())) o.set(v, `${n.slice(0, 27)}-${v}`); else seen.add(n.toLowerCase())
  return o
}
/** une interface dont le réseau contient cette adresse */
const holds = (f: Iface, ip: number) => { const a = ipNum(f.ip), b = maskBits(f.mask) ?? 24; return a != null && netOf(a, b) === netOf(ip, b) }

/** tous les VLAN du schéma : zones, ports et trunks */
function knownVlans(g: Graph): string[] {
  const S = new Set<string>()
  for (const z of g.zones) S.add(g.zoneVlan(z))
  for (const n of g.nodes) for (const f of n.ifs || []) { S.add(logicalVlan(f)); S.add(vlanNum(f.voice)); S.add(vlanNum(f.native)); vlanList(f.trunk).forEach((v) => S.add(String(v))) }
  return [...S].filter(Boolean)
}
/** la radio d'une borne : ses réseaux y sont rattachés, un VLAN par sous-interface */
function radio(e: InkEl): string[] {
  const air = (e.ssid || []).filter((s) => s.name), V = [...new Set(air.map((s) => vlanNum(s.vlan)).filter(Boolean))]
  if (e.k !== 'ap' || !air.length) return []
  return ['! radio de la borne ; son nom dépend du modèle', 'interface Dot11Radio0', ...air.map((s) => ' ssid ' + clean(s.name)), ' no shutdown', '!',
    // le groupe 1 est celui de l'administration de la borne
    ...V.flatMap((v, i) => ['interface Dot11Radio0.' + v, ' encapsulation dot1Q ' + v, ' bridge-group ' + (i + 2), '!']),
    ...(V.length ? ['! à ajouter côté câble : la même sous-interface par VLAN, avec le même bridge-group'] : []),
    ...(air.length > 1 ? ['! plusieurs réseaux visibles : « mbssid guest-mode » sous chaque « dot11 ssid », et « mbssid » sous la radio'] : []), '!']
}

/** « Port-channel1 » → 1 */
const poNum = (f: Iface) => /^po(\d+)$/.exec(portKey(f.name))?.[1]
/** un port sans VLAN écrit prend celui de ce qui y est branché : la simulation, elle, laisse passer */
function accessOf(g: Graph, e: InkEl, f: Iface): string {
  const l = g.linksOf(e).find((x) => g.portOf(x, e) === f)
  return vlanNum(f.vlan) || (l ? g.quietVlan(l, e) : '')
}
/** VLAN natif réglé du seul côté du switch : le routeur doit l'envoyer sans étiquette, lui aussi */
function farNative(g: Graph, e: InkEl, base: string): string {
  const po = /^po(\d+)$/.exec(portKey(base))?.[1], L = g.linksOf(e).filter((l) => { const p = g.portOf(l, e); return p ? portKey(p.name) === portKey(base) || (!!po && vlanNum(p.lag) === po) : g.linksOf(e).filter((x) => isSwitch(g.other(x, e))).length === 1 })
  const V = new Set(L.map((l) => { const q = g.portOf(l, g.other(l, e)); return q?.trunk ? vlanNum(q.native) : '' }))
  return V.size === 1 ? [...V][0] : ''
}
/** adresse sur une carte au bout d'un trunk : hors du VLAN natif, elle part avec l'étiquette de son VLAN */
function tagOf(g: Graph, e: InkEl, f: Iface, by?: Link): string {
  if ((!ipMask(f) && !f.dhcp) || /\.\d+$/.test(f.name || '')) return ''
  const l = by || g.linksOf(e).find((x) => g.portOf(x, e) === f || (!g.portOf(x, e) && e.ifs?.length === 1))
  if (!l?.trunk) return ''
  const v = vlanNum(f.vlan) || g.addrVlan(f.ip) || g.vlan(e, f) || g.netVlan(e, f)
  return v === nativeOf(g.portOf(l, g.other(l, e))) ? '' : v
}

export function genConfig(doc: InkDoc, e: InkEl, target: Target = defaultTarget(e)): string {
  const g = new Graph(doc), ifs = e.ifs || [], w = wired(g, e)
  const title = clean(e.p?.name || String(e.lb || '').split('\n')[0] || e.k || '?')
  const host = hostName(e.p?.name || 'equipement'), gw = ipNum(e.p?.gw), routes = routesOf(e), dns = [...new Set(ifs.flatMap((f) => dnsList(f.dns)))].filter((x) => ipNum(x) != null)
  const about = (f: Iface) => clean(f.desc || w.desc.get(f) || '')
  if (target === 'cisco') return cisco()
  const gwOn = gw == null ? undefined : ifs.find((f) => holds(f, gw)) || ifs.find((f) => ipNum(f.ip) != null)
  const routeOn = (f: Iface) => routes.filter((r) => (ifs.find((x) => holds(x, r.via)) || gwOn || ifs[0]) === f)
  return target === 'debian' ? debian() : windows()

  function cisco() {
    const L: string[] = [], sw = isSwitch(e), rt = isRouter(e), l3 = e.k === 'l3switch', names = vlanNames(g)
    const used = new Set(ifs.map((f) => portKey(f.name)))
    const nameOf = (f: Iface) => {
      if (f.name) return clean(f.name)
      if (e.k === 'ap' && f.ip) return 'BVI1'
      let i = sw || e.k === 'ap' ? 1 : 0
      const pre = sw && !f.ip ? 'Fa0/' : 'Gi0/'
      while (used.has(portKey(pre + i))) i++
      used.add(portKey(pre + i))
      return pre.replace('Fa', 'FastEthernet').replace('Gi', 'GigabitEthernet') + i
    }
    L.push('! ' + title + ' — généré par Trame depuis le schéma, à relire', 'hostname ' + host, '!')
    if (l3) L.push('ip routing', '!')
    // liens surveillés par la passerelle de secours : un objet par port, valable en HSRP comme en VRRP
    const seen = rt ? [...new Set(vipsOf(e).filter((f) => f.vtrk).map((f) => clean(f.vtrk!)))] : []
    const track = (f: Iface, how: string) => (f.vtrk ? [` ${how} track ${seen.indexOf(clean(f.vtrk)) + 1} decrement ${dropOf(f)}`] : [])
    if (seen.length) L.push(...seen.map((p, i) => `track ${i + 1} interface ${p} line-protocol`), '!')
    if (sw) {
      const V = new Set<number>(), add = (v: string) => { if (+v > 1 && +v < 4095) V.add(+v) }
      for (const f of ifs) {
        const t = trunkOf(f, w)
        // « trunk » seul laisse tout passer, mais un switch ne relaie que les VLAN qu'il connaît
        if (t === 'tous') knownVlans(g).forEach(add)
        if (isSvi(f)) add(logicalVlan(f)); else if (t) { vlanList(t).forEach((v) => add(String(v))); add(vlanNum(f.native)) } else if (!f.ip) { add(accessOf(g, e, f)); add(vlanNum(f.voice)) }
      }
      const all = [...V].sort((a, b) => a - b), one = all.length <= 50 ? all : all.filter((v) => names.has(String(v)))
      for (const v of one) { L.push('vlan ' + v); if (names.has(String(v))) L.push(' name ' + names.get(String(v))) }
      if (one.length < all.length) L.push('vlan ' + vlanText(all.filter((v) => !one.includes(v))))
      if (all.length) L.push('!')
    }
    for (const s of e.ssid || []) if (s.name) L.push('dot11 ssid ' + clean(s.name), ...(vlanNum(s.vlan) ? [' vlan ' + vlanNum(s.vlan)] : []), ' authentication open', ' ! ouvert à tous : ajouter la sécurité (WPA2 ou WPA3)', '!')
    L.push(...radio(e))

    // agrégat de niveau 3 : tous ses ports le sont, pas seulement celui qui porte l'adresse
    const routed = new Set(ifs.filter((f) => (f.ip || f.dhcp) && (w.lag.has(f) || poNum(f))).map((f) => w.lag.get(f) || poNum(f)!))
    const port = (f: Iface): string[] => {
      const o: string[] = [], t = trunkOf(f, w)
      if (!sw || isSvi(f) || isLo(f) || f.ip || f.dhcp) return o
      if (l3 && routed.has(w.lag.get(f) || '-')) return [' no switchport']
      if (t) {
        if (l3) o.push(' ! demandé par les 3560/3750, inconnu des modèles plus récents', ' switchport trunk encapsulation dot1q')
        o.push(' switchport mode trunk')
        // le VLAN natif passe par la même liste que les autres
        if (t !== 'tous') o.push(' switchport trunk allowed vlan ' + (+vlanNum(f.native) > 1 ? vlanText([...new Set([...vlanList(t), +vlanNum(f.native)])].sort((a, b) => a - b)) : t))
        if (+vlanNum(f.native) > 1) o.push(' switchport trunk native vlan ' + vlanNum(f.native))
      } else {
        o.push(' switchport mode access')
        if (accessOf(g, e, f)) o.push(' switchport access vlan ' + accessOf(g, e, f))
        if (vlanNum(f.voice)) o.push(' switchport voice vlan ' + vlanNum(f.voice))
      }
      return o
    }
    const address = (f: Iface): string[] => {
      const o: string[] = [], a = ipMask(f)
      if (l3 && (a || f.dhcp) && !isSvi(f) && !isLo(f)) o.push(' no switchport')
      if (e.k === 'switch' && (a || f.dhcp) && f.name && !isSvi(f) && !isLo(f)) o.push(' ! refusé par un switch de niveau 2 : mettre l\'adresse sur une interface de VLAN, ou choisir un switch de niveau 3')
      if (f.dhcp) o.push(' ip address dhcp')
      else if (a) { if (!a.sure) o.push(' ! masque à préciser'); o.push(` ip address ${a.ip} ${a.mask}`) }
      const vip = ipNum(f.vip)
      if (rt && f.vr && vip != null) {
        const G = groupOf(f), p = /^\d+$/.test(f.vprio || '') ? f.vprio : ''
        if (f.vr === 'hsrp') o.push(...(+G > 255 ? [' standby version 2'] : []), ` standby ${G} ip ${ipStr(vip)}`, ...(p ? [` standby ${G} priority ${p}`] : []), ` standby ${G} preempt`, ...track(f, `standby ${G}`))
        else o.push(` vrrp ${G} ip ${ipStr(vip)}`, ...(p ? [` vrrp ${G} priority ${p}`] : []), ...track(f, `vrrp ${G}`))
      }
      return o
    }
    const parents = new Set<string>()
    const groups = new Map<string, Iface>()
    // les sous-interfaces d'un port en agrégat vont sur le Port-channel, écrit après ses ports
    const under = (f: Iface) => { const m = /^(.*)\.\d+$/.exec(clean(f.name || '')), p = m && ifs.find((x) => portKey(x.name) === portKey(m[1])); return p ? w.lag.get(p) : undefined }
    const one = (f: Iface, over = '') => {
      const own = nameOf(f), sub = /^(.*)\.(\d+)$/.exec(own), name = over ? `${over}.${sub![2]}` : own, G = w.lag.get(f)
      if (sub && !used.has(portKey(sub[1])) && !parents.has(portKey(sub[1]))) { parents.add(portKey(sub[1])); L.push('interface ' + sub[1], ...(l3 ? [' no switchport'] : []), ' no ip address', ' no shutdown', '!') }
      if (!f.name) L.push('! nom de l\'interface à vérifier')
      else if (/\s/.test(name)) L.push('! nom de port à remplacer par celui de l\'équipement')
      L.push('interface ' + name)
      if (about(f)) L.push(' description ' + about(f))
      if (f.mac) L.push(' ! adresse MAC notée sur le schéma : ' + clean(f.mac))
      if (sub) { const v = logicalVlan(f), p = ifs.find((x) => portKey(x.name) === portKey(sub[1])); if (v) L.push(` encapsulation dot1Q ${v}${(vlanNum(p?.native) || farNative(g, e, sub[1])) === v ? ' native' : ''}`) }
      if (G) {
        L.push(...port(f), ...(l3 && (f.ip || f.dhcp) ? [' no switchport'] : []), ` channel-group ${G} mode active`)
        if (!groups.has(G) || (f.ip && !groups.get(G)!.ip)) groups.set(G, f)
      } else L.push(...port(f), ...address(f))
      L.push(f.off ? ' shutdown' : ' no shutdown', '!')
    }
    for (const f of ifs) if (!under(f)) one(f)
    for (const [G, f] of groups) {
      const po = ifs.find((x) => poNum(x) === G)
      if (!po) L.push('interface Port-channel' + G, ...port(f), ...address(f), ...(rt && !port(f).length && !address(f).length ? [' no ip address'] : []), ' no shutdown', '!')
    }
    for (const f of ifs) { const G = under(f); if (G) one(f, 'Port-channel' + G) }
    const tail: string[] = []
    if (gw != null) tail.push(rt ? 'ip route 0.0.0.0 0.0.0.0 ' + ipStr(gw) : 'ip default-gateway ' + ipStr(gw))
    if (rt) for (const r of routes) tail.push(`ip route ${ipStr(r.net)} ${ipStr(maskOfBits(r.bits))} ${ipStr(r.via)}`)
    if (dns.length) tail.push('ip name-server ' + dns.join(' '))
    if (tail.length) L.push(...tail, '!')
    L.push('end')
    return L.join('\n')
  }

  function debian() {
    const L = ['# ' + title + ' — généré par Trame depuis le schéma, à relire', '# hostnamectl set-hostname ' + host, '# /etc/network/interfaces', '', 'auto lo', 'iface lo inet loopback']
    const address = (f: Iface, name: string) => {
      const a = ipMask(f), o = f.dhcp ? [`iface ${name} inet dhcp`] : [...(a!.sure ? [] : ['# masque à préciser']), `iface ${name} inet static`, `    address ${a!.ip}/${a!.bits}`]
      if (f === gwOn && gw != null && a && !f.dhcp) o.push('    gateway ' + ipStr(gw))
      return [...o, ...dnsLine(f), ...routeOn(f).map((r) => `    up ip route add ${ipStr(r.net)}/${r.bits} via ${ipStr(r.via)}`)]
    }
    return [...L, ...linuxInterfaces({ g, e, w, about, address, tag: (f, l) => tagOf(g, e, f, l), pve: e.k === 'vm' && /proxmox|pve/i.test(`${title} ${e.p?.os || ''}`) })].join('\n')
  }

  function windows() {
    const L = ['# ' + title + ' — généré par Trame depuis le schéma, à relire (PowerShell en administrateur)']
    if (host.length > 15) L.push('# plus de 15 caractères : Windows raccourcira ce nom sur le réseau')
    L.push(`Rename-Computer -NewName "${host}"`)
    // une carte écrite à part de ses câbles (« Hyper-V (LAN) », équipe de cartes) sort par la première carte en trunk
    const wires = g.linksOf(e).filter((l) => l.trunk && !ipMask(g.portOf(l, e) || {} as Iface))
    const virtual = ifs.filter((f) => ipMask(f) || f.dhcp).length > 1
    ifs.forEach((f, i) => {
      const a = ipMask(f), alias = clean(f.name || (i ? 'Ethernet ' + (i + 1) : 'Ethernet')).replace(/["`$]/g, ''), d = dnsList(f.dns).filter((x) => ipNum(x) != null), R = routeOn(f), on = ` -InterfaceAlias "${alias}"`
      if (!a && !f.dhcp && !d.length && !f.off && !R.length) return
      L.push('', '# ' + (about(f) || alias))
      if (!f.name) L.push('# nom de la carte à vérifier : Get-NetAdapter')
      if (f.mac) L.push('# adresse MAC notée sur le schéma : ' + clean(f.mac))
      // une adresse au bout d'un trunk part dans son VLAN, sinon la machine n'est pas joignable
      const vnic = /^(?:vethernet|hyper-?v)\s*\((.+)\)$/i.exec(alias)?.[1] || ''
      const team = f.lag || w.lag.has(f), v = tagOf(g, e, f, g.linksOf(e).find((l) => g.portOf(l, e) === f) || (wires.length ? wires[0] : undefined))
      if (team) L.push('# côté switch, ce câble fait partie d\'un agrégat LACP : créer la même équipe ici (New-NetLbfoTeam, mode Lacp)')
      if (v && e.k === 'vm') L.push(`# le port du switch est un trunk : l'adresse de l'hôte est dans le VLAN ${v}, sur le commutateur virtuel`, ...(virtual && !vnic ? ['# plusieurs cartes virtuelles : ajouter -VMNetworkAdapterName et le nom de celle-ci (Get-VMNetworkAdapter -ManagementOS)'] : []), `Set-VMNetworkAdapterVlan -ManagementOS${vnic ? ` -VMNetworkAdapterName "${vnic}"` : ''} -Access -VlanId ${v}`)
      else if (v) L.push(`# le port du switch est un trunk : cette adresse est dans le VLAN ${v}. Si la carte refuse, mettre le VLAN natif du port en ${v}`, `Set-NetAdapter -Name "${alias}" -VlanID ${v} -Confirm:$false`)
      if (f.dhcp) { L.push(`Set-NetIPInterface${on} -Dhcp Enabled`); if (!d.length) L.push(`Set-DnsClientServerAddress${on} -ResetServerAddresses`) } else if (a) {
        if (!a.sure) L.push('# masque à préciser')
        L.push(`New-NetIPAddress${on} -IPAddress ${a.ip} -PrefixLength ${a.bits}` + (f === gwOn && gw != null ? ' -DefaultGateway ' + ipStr(gw) : ''))
      }
      if (d.length) L.push(`Set-DnsClientServerAddress${on} -ServerAddresses ${d.map((x) => `"${x}"`).join(',')}`)
      for (const r of R) L.push(`New-NetRoute${on} -DestinationPrefix ${ipStr(r.net)}/${r.bits} -NextHop ${ipStr(r.via)}`)
      if (f.off) L.push(`Disable-NetAdapter -Name "${alias}" -Confirm:$false`)
    })
    return L.join('\n')
  }
}
