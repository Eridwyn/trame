/** Lire une configuration collée (Cisco IOS « show running-config ») : ajoute l'équipement, ou le met à jour. */
import { isRouter, isSwitch, type Iface, type InkDoc, type InkEl } from './types'
import { ipNum, ipStr, maskBits } from './ip'
import { Graph } from './graph'
import { ICON } from './look'
import { newIfaceId } from './migrate'
import { portName } from './saisie'

export interface Conf { name: string; kind: string; ifs: Iface[]; gw?: string }
export function readConf(text: string): Conf | null {
  const o: Conf = { name: '', kind: 'router', ifs: [] }
  let c: Iface | null = null, sw = false, off = new Set<Iface>()
  for (const raw of text.split('\n')) {
    const x = raw.trimEnd()
    let m: RegExpExecArray | null
    if ((m = /^\s*hostname\s+(\S+)/i.exec(x))) o.name = m[1]
    else if ((m = /^\s*interface\s+(\S+(?:\s+\d\S*)?)/i.exec(x))) { c = { id: newIfaceId(), name: portName(m[1].replace(/\s+/g, '')) }; o.ifs.push(c) } else if ((m = /^\s*ip route 0\.0\.0\.0 0\.0\.0\.0 (\d\S+)/i.exec(x)) || (m = /^\s*ip default-gateway (\S+)/i.exec(x))) { if (ipNum(m[1]) != null) o.gw = m[1] } else if (/^\S/.test(x) && !/^!/.test(x)) c = null
    else if (!c) continue
    else if ((m = /^\s+ip address (\S+) (\S+)(\s+secondary)?/i.exec(x))) { const b = maskBits(m[2]); if (ipNum(m[1]) != null && b != null && !m[3]) { c.ip = ipStr(ipNum(m[1])!); c.mask = '/' + b } } else if ((m = /^\s+encapsulation dot1q (\d+)/i.exec(x))) c.vlan = m[1]
    else if (/^\s+switchport mode trunk/i.test(x)) { sw = true; c.trunk ||= 'tous' } else if ((m = /^\s+switchport trunk allowed vlan (?:add )?([\d,-]+)/i.exec(x))) { sw = true; c.trunk = c.trunk && c.trunk !== 'tous' ? c.trunk + ',' + m[1] : m[1] } else if ((m = /^\s+switchport access vlan (\d+)/i.exec(x))) { sw = true; c.vlan = m[1] } else if (/^\s+switchport/i.test(x)) sw = true
    else if ((m = /^\s+description (.+)/i.exec(x))) c.desc = m[1].trim()
    else if (/^\s+shutdown/i.test(x)) off.add(c)
  }
  if (!o.name || !o.ifs.length) return null
  for (const f of o.ifs) { const v = /^vlan(\d+)$/i.exec(f.name || ''); if (v) { sw = true; f.vlan ||= v[1] } if (f.trunk && f.vlan) delete f.vlan }
  const routed = o.ifs.filter((f) => f.ip && !/^vlan|^lo/i.test(f.name || '')).length
  o.kind = !sw ? 'router' : routed || o.ifs.filter((f) => f.ip && /^vlan/i.test(f.name || '')).length > 1 ? 'l3switch' : 'switch'
  // un port sans réglage, ou éteint et vide, n'apprend rien
  o.ifs = o.ifs.filter((f) => f.ip || f.trunk || (f.vlan && !off.has(f)) || (f.desc && !off.has(f)))
  off = new Set()
  return o
}

export interface ConfDiff { node?: InkEl; lines: string[] }
const show = (f?: Iface) => (!f ? 'absente' : f.ip ? f.ip + (f.mask || '') : f.trunk ? 'trunk ' + f.trunk : f.vlan ? 'VLAN ' + f.vlan : 'sans réglage')
const same = (a: Iface, b: Iface) => (a.ip || '') === (b.ip || '') && maskBits(a.mask) === maskBits(b.mask) && (a.trunk || '') === (b.trunk || '') && (a.vlan || '') === (b.vlan || '')
export function diffConf(doc: InkDoc, kind: (k?: string) => string, c: Conf): ConfDiff {
  const g = new Graph(doc, kind), node = g.nodes.find((n) => g.name(n).toLowerCase() === c.name.toLowerCase()), lines: string[] = []
  if (node) {
    for (const f of c.ifs) { const p = node.ifs?.find((x) => (x.name || '').toLowerCase() === f.name!.toLowerCase()); if (!p || !same(p, f)) lines.push(`${f.name} : ${show(p)} sur le schéma, ${show(f)} dans la configuration`) }
    if (c.gw && node.p?.gw !== c.gw) lines.push(`Passerelle : ${node.p?.gw || 'aucune'} sur le schéma, ${c.gw} dans la configuration`)
  }
  return { node, lines }
}
/** rend l'équipement ajouté ou mis à jour (les câbles déjà branchés restent sur leurs ports) */
export function applyConf(doc: InkDoc, kind: (k?: string) => string, c: Conf): { node: InkEl; added: boolean } {
  const u = doc.u || 1, g = new Graph(doc, kind)
  let node = g.nodes.find((n) => g.name(n).toLowerCase() === c.name.toLowerCase())
  const added = !node
  if (!node) {
    node = { t: 'stamp', id: 'n' + Math.random().toString(36).slice(2, 9), k: c.kind, c: '#1d2033', s: ICON * u, ns: 1, p: { name: c.name }, pv: ['name', 'ip', 'mask'], x: Math.max(60 * u, ...g.nodes.map((n) => n.x! + 260 * u)), y: g.nodes.length ? Math.min(...g.nodes.map((n) => n.y!)) : 60 * u }
    doc.els.push(node)
  } else if (!isRouter(node) && !isSwitch(node)) node.k = c.kind
  const ifs = (node.ifs ??= [])
  for (const f of c.ifs) {
    const p = ifs.find((x) => (x.name || '').toLowerCase() === f.name!.toLowerCase())
    if (!p) { ifs.push({ ...f }); continue }
    for (const k of ['ip', 'mask', 'vlan', 'trunk'] as const) if (f[k]) p[k] = f[k]; else delete p[k]
    if (f.desc) p.desc = f.desc
  }
  if (c.gw) node.p = { ...node.p, gw: c.gw }
  return { node, added }
}
