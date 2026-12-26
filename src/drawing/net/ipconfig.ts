/** Lire la sortie d'« ipconfig /all » (Windows en français ou en anglais, accents abîmés compris). */
import type { Iface } from './types'
import { ipNum, maskBits } from './ip'
import { newIfaceId } from './migrate'
import { fold, guessKind } from './texte'
import type { Conf } from './conf'

const ADDR = /(\d{1,3}(?:\.\d{1,3}){3})/
const letters = (s: string) => fold(s).replace(/[^a-z0-9]/g, '')
/** nom de la carte dans son titre ; null si ce n'est pas un titre */
function cardTitle(x: string): { name: string; tunnel: boolean; ppp?: boolean } | null {
  const en = /^(ethernet|wireless lan|unknown|ppp|tunnel|mobile broadband|token ring)\s+adapter\s+(.+?)\s*:\s*$/i.exec(x)
  if (en) return { name: en[2], tunnel: /tunnel/i.test(en[1]), ppp: /ppp/i.test(en[1]) }
  const fr = /^carte\s+(ethernet|r\S+\s+sans\s+fil|r\S+\s+local|inconnue?|ppp|tunnel)?\s*(.*?)\s*:\s*$/i.exec(x)
  return fr ? { name: fr[2] || fr[1] || 'Ethernet', tunnel: /tunnel/i.test(fr[1] || ''), ppp: /ppp/i.test(fr[1] || '') } : null
}
export const isIpconfig = (text: string) => text.split(/\r?\n/).some((x) => !!cardTitle(x.trim())) || /^\s*(windows ip configuration|configuration ip de windows)/im.test(text)

/** `skipped` : cartes laissées de côté (débranchées, tunnels, cartes virtuelles) */
export function readIpconfig(text: string): (Conf & { skipped: string[] }) | null {
  interface Card { name: string; f: Iface; gw?: string; more: string[]; skip: boolean; about: string; /** connexion VPN de Windows */ ppp?: boolean }
  const cards: Card[] = [], o = { name: '' }, names: string[] = []
  let c: Card | null = null, last = ''
  for (const raw of text.split(/\r?\n/)) {
    const x = raw.trimEnd()
    if (!x.trim()) continue
    const t = cardTitle(x.trim())
    if (t && !/^\s{2,}/.test(x)) { c = { name: t.name, f: { id: newIfaceId() }, more: [], skip: t.tunnel, about: '', ppp: t.ppp }; cards.push(c); last = ''; continue }
    const m = /^\s*(.+?)(?:\s*\.)+\s*:\s*(.*)$/.exec(x) || /^\s*([^:]{4,45}?)\s*:\s+(.*)$/.exec(x)
    let k = m ? letters(m[1]) : '', v = m ? m[2] : x.trim()
    if (!m) k = last // suite de la ligne précédente : un autre DNS, l'autre passerelle
    last = k
    if (/^(nomdelh|hostname)/.test(k)) { if (m && v.trim()) { o.name ||= v.trim(); if (!names.includes(v.trim())) names.push(v.trim()) } continue }
    if (!c) continue
    const a = ADDR.exec(v)?.[1], ip = a && ipNum(a) != null ? a : ''
    if (/^(statutdum|mediastate)/.test(k)) c.skip = true
    else if (/^description/.test(k)) c.about = v
    else if (/^(adressephysique|physicaladdress)/.test(k)) { v = v.trim(); if (/^([0-9a-f]{2}-){5}[0-9a-f]{2}$/i.test(v)) c.f.mac = v } else if (/^dhcp(activ|enabled)/.test(k)) { if (/oui|yes/i.test(v)) c.f.dhcp = '1' } else if (/^(adresseipv4|ipv4address|adresseip$|ipaddress$)/.test(k)) { if (ip && !ip.startsWith('169.254.')) { if (c.f.ip) c.more.push(ip); else c.f.ip = ip } } else if (/^(masquede|subnetmask)/.test(k)) { if (a && !c.f.mask && maskBits(a) != null) c.f.mask = '/' + maskBits(a) } else if (/^(passerelle|defaultgateway)/.test(k)) { if (ip && ip !== '0.0.0.0') c.gw ||= ip } else if (/^(serveursdns|dnsserver)/.test(k)) { if (ip) c.f.dns = c.f.dns ? c.f.dns + ',' + ip : ip }
  }
  if (!cards.length) return null
  // « Hyper-V Network Adapter » est la carte normale d'une machine virtuelle ; « Hyper-V Virtual Ethernet » est celle de l'hôte
  const virtual = (q: Card) => !q.gw && /loopback|virtualbox|vmware|vmnet|hyper-v.*virtu|virtu.*hyper-v|vethernet|wi-?fi direct|bluetooth|pseudo/i.test(q.name + ' ' + q.about)
  // un VPN ou le Wi-Fi peut être listé avant la carte câblée : la vraie carte passe d'abord
  const rank = (q: Card) => (q.ppp || /wintun|pangp|globalprotect|sonicwall|netextender|check ?point|juniper|pulse secure|ivanti|zscaler|nordlynx|\btap\b|tap-windows|openvpn|wireguard|tailscale|zerotier|anyconnect|forti|\bvpn\b/i.test(q.name + ' ' + q.about) ? 2 : /wi-?fi|wireless|sans fil|802\.11/i.test(q.name + ' ' + q.about) ? 1 : 0)
  const L = cards.filter((q) => !q.skip && q.f.ip && !virtual(q)).sort((a, b) => rank(a) - rank(b)), ifs: Iface[] = []
  for (const q of L) {
    if (!q.f.mask) q.f.mask = '/24'
    ifs.push({ ...q.f, name: q.name })
    q.more.forEach((ip, i) => ifs.push({ id: newIfaceId(), name: `${q.name} (${i + 2})`, ip, mask: q.f.mask }))
  }
  return { name: o.name, kind: guessKind(o.name) || 'pc', ifs, gw: L.find((q) => q.gw)?.gw, host: true, full: true, seen: new Set(), vlans: new Map(), routes: [], ssid: [], dns: [], skipped: cards.filter((q) => !L.includes(q)).map((q) => q.name), unread: [], several: names.length > 1 ? names : undefined, bare: new Set() }
}
