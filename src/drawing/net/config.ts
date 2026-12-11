/**
 * Génération de configuration depuis le schéma (première version) :
 * Cisco IOS (routeurs, switchs), Debian (/etc/network/interfaces), Windows (PowerShell).
 * Le texte produit est un point de départ à relire, pas une config prête pour la production.
 */
import { isConn, isStamp, L2, ROUTERS, type Iface, type InkDoc, type InkEl } from './types'
import { ipNum, ipStr, maskBits, maskOfBits, netOf } from './ip'
import { endIface } from './check'

export type Target = 'cisco' | 'debian' | 'windows'
export const TARGETS: [Target, string][] = [['cisco', 'Cisco IOS'], ['debian', 'Linux Debian'], ['windows', 'Windows (PowerShell)']]

export function defaultTarget(e: InkEl): Target {
  if ([...ROUTERS, ...L2].includes(e.k || '')) return 'cisco'
  return /windows|win\s?\d|server 20/i.test(e.p?.os || '') || ['pc', 'laptop', 'dc'].includes(e.k || '') ? 'windows' : 'debian'
}

const nameOf = (e?: InkEl) => e?.p?.name || String(e?.lb || '').split('\n')[0] || e?.k || '?'

/** à qui chaque interface est reliée (pour les descriptions) */
function peers(doc: InkDoc, e: InkEl): Map<Iface, string[]> {
  const byId = new Map(doc.els.filter((x) => isStamp(x) && x.id).map((x) => [x.id!, x]))
  const m = new Map<Iface, string[]>()
  for (const c of doc.els.filter(isConn)) for (const side of [1, 2] as const) {
    if ((side === 1 ? c.a1 : c.a2) !== e.id) continue
    const f = endIface(e, side === 1 ? c.i1 : c.i2)
    if (!f) continue
    const O = byId.get((side === 1 ? c.a2 : c.a1) || '')
    if (!O) continue
    const g = endIface(O, side === 1 ? c.i2 : c.i1)
    m.set(f, [...(m.get(f) || []), nameOf(O) + (g?.name ? ' ' + g.name : '')])
  }
  return m
}

const ipMask = (f: Iface) => {
  const ip = ipNum(f.ip), b = maskBits(f.mask)
  return ip == null ? null : { ip: ipStr(ip), bits: b, mask: b == null ? null : ipStr(maskOfBits(b)) }
}
const vl = (v?: string) => String(v || '').replace(/\D/g, '')
const safe = (s: string) => s.replace(/[^\w.\-]/g, '-')

export function genConfig(doc: InkDoc, e: InkEl, target: Target = defaultTarget(e)): string {
  const ifs = e.ifs || [], P = peers(doc, e), host = safe(e.p?.name || 'equipement'), gw = ipNum(e.p?.gw)
  const L: string[] = []
  if (target === 'cisco') {
    const isSw = L2.includes(e.k || ''), rt = ROUTERS.includes(e.k || '')
    L.push('! ' + nameOf(e) + ' — généré par Trame depuis le schéma, à relire', 'hostname ' + host, '!')
    const vlans = new Set<string>()
    for (const f of ifs) { if (vl(f.vlan)) vlans.add(vl(f.vlan)); for (const x of String(f.trunk || '').split(/[\s,;]+/)) if (/^\d+$/.test(x)) vlans.add(x) }
    if (isSw && vlans.size) { for (const v of [...vlans].sort((a, b) => +a - +b)) L.push('vlan ' + v); L.push('!') }
    ifs.forEach((f, i) => {
      const a = ipMask(f), name = f.name || (a ? 'GigabitEthernet0/' + i : 'FastEthernet0/' + (i + 1))
      L.push('interface ' + name + (f.name ? '' : '   ! nom à préciser'))
      const d = f.desc || (P.get(f) ? 'vers ' + P.get(f)!.join(', ') : '')
      if (d) L.push(' description ' + d)
      const sub = /\.\d+$/.test(name)
      if (sub && vl(f.vlan)) L.push(' encapsulation dot1Q ' + vl(f.vlan))
      if (a) L.push(' ip address ' + a.ip + ' ' + (a.mask || '255.255.255.0   ! masque à préciser'))
      else if (isSw && !/^vlan/i.test(name)) {
        if (f.trunk) { L.push(' switchport mode trunk'); if (!/tous|all/i.test(f.trunk)) L.push(' switchport trunk allowed vlan ' + f.trunk.replace(/\s+/g, '')) }
        else { L.push(' switchport mode access'); if (vl(f.vlan)) L.push(' switchport access vlan ' + vl(f.vlan)) }
      }
      if (f.mac && !isSw) L.push(' mac-address ' + f.mac)
      L.push(' no shutdown', '!')
    })
    if (gw != null) L.push(rt ? 'ip route 0.0.0.0 0.0.0.0 ' + ipStr(gw) : 'ip default-gateway ' + ipStr(gw), '!')
    L.push('end')
    return L.join('\n')
  }
  const gwIface = (f: Iface) => { const a = ipNum(f.ip), b = maskBits(f.mask); return gw != null && a != null && b != null && netOf(a, b) === netOf(gw, b) }
  const gwOn = ifs.find(gwIface) || ifs.find((f) => ipNum(f.ip) != null)
  if (target === 'debian') {
    L.push('# ' + nameOf(e) + ' — généré par Trame depuis le schéma, à relire', '# hostnamectl set-hostname ' + host, '# /etc/network/interfaces', '', 'auto lo', 'iface lo inet loopback')
    ifs.forEach((f, i) => {
      const a = ipMask(f), name = f.name || 'eth' + i
      L.push('', '# ' + (f.desc || (P.get(f) ? 'vers ' + P.get(f)!.join(', ') : name)) + (f.name ? '' : ' (nom à vérifier : ip link)'))
      L.push('auto ' + name)
      if (!a) { L.push('iface ' + name + ' inet manual'); return }
      L.push('iface ' + name + ' inet static', '    address ' + a.ip + (a.bits != null ? '/' + a.bits : '/24   # masque à préciser'))
      if (f === gwOn && gw != null) L.push('    gateway ' + ipStr(gw))
      if (f.mac) L.push('    hwaddress ether ' + f.mac)
    })
    return L.join('\n')
  }
  L.push('# ' + nameOf(e) + ' — généré par Trame depuis le schéma, à relire (PowerShell en administrateur)', `Rename-Computer -NewName "${host}"`)
  ifs.forEach((f, i) => {
    const a = ipMask(f), alias = f.name || (i ? 'Ethernet ' + (i + 1) : 'Ethernet')
    if (!a) return
    L.push('', '# ' + (f.desc || (P.get(f) ? 'vers ' + P.get(f)!.join(', ') : alias)) + (f.name ? '' : ' (nom à vérifier : Get-NetAdapter)'))
    L.push(`New-NetIPAddress -InterfaceAlias "${alias}" -IPAddress ${a.ip} -PrefixLength ${a.bits ?? 24}` + (f === gwOn && gw != null ? ' -DefaultGateway ' + ipStr(gw) : ''))
  })
  return L.join('\n')
}
