/**
 * Calcul IPv6 : lire, abréger (RFC 5952), développer, découper un préfixe.
 * Fonctions pures, une adresse = un BigInt de 128 bits : testées dans tests/ipv6.test.ts.
 */
import { ip2i, i2ip, validIp } from './reseau'

const ALL = (1n << 128n) - 1n
/** Lignes montrées au plus dans un découpage (un /48 en /64 en fait 65 536). */
export const MAX_ROWS = 256

/** Les 8 groupes de 16 bits. */
const groups = (a: bigint) => Array.from({ length: 8 }, (_, i) => Number((a >> BigInt(112 - 16 * i)) & 0xffffn))
const fromGroups = (g: number[]) => g.reduce((a, x) => (a << 16n) | BigInt(x), 0n)

/** Adresse seule, sans préfixe ni zone ; null si elle n'est pas valable. */
export function ip62n(s: string): bigint | null {
  let t = s.trim().toLowerCase()
  // fin écrite en IPv4 : ::ffff:192.168.1.10
  const v4 = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(t)
  if (v4) {
    if (!validIp(v4[2])) return null
    const n = ip2i(v4[2])
    t = `${v4[1]}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`
  }
  const halves = t.split('::')
  if (halves.length > 2) return null
  const parts = halves.map((h) => (h ? h.split(':') : []))
  if (parts.flat().some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null
  const count = parts.flat().length
  if (halves.length === 1 ? count !== 8 : count > 7) return null
  const [left, right = []] = parts
  return fromGroups([...left, ...Array<string>(8 - count).fill('0'), ...right].map((g) => parseInt(g, 16)))
}

/** Forme développée : 8 groupes de 4 chiffres. */
export const longIp6 = (a: bigint) => groups(a).map((g) => g.toString(16).padStart(4, '0')).join(':')

/** Forme abrégée de la RFC 5952 : minuscules, sans zéros de tête, « :: » sur la plus longue suite de groupes nuls (la première à égalité, jamais un seul groupe). */
export function shortIp6(a: bigint): string {
  if (a >> 32n === 0xffffn) return '::ffff:' + i2ip(Number(a & 0xffffffffn))
  const g = groups(a)
  let at = -1, len = 1
  for (let i = 0; i < 8; i++) {
    let n = 0
    while (i + n < 8 && g[i + n] === 0) n++
    if (n > len) { at = i; len = n }
  }
  const hex = (x: number[]) => x.map((v) => v.toString(16)).join(':')
  return at < 0 ? hex(g) : `${hex(g.slice(0, at))}::${hex(g.slice(at + len))}`
}

export type Parsed6 = { ip: bigint; p: number; note: string } | { err: string }
export function parseIp6(s: string): Parsed6 {
  const m = /^([^\s/%]+)(?:%[^\s/]+)?\s*(?:\/\s*(\d{1,3}))?$/.exec(s.trim())
  if (m && validIp(m[1])) return { err: 'C’est une adresse IPv4 : elle se calcule dans l’onglet « Calcul IP ».' }
  if (m && m[1].split('::').length > 2) return { err: '« :: » ne peut servir qu’une fois dans une adresse.' }
  const ip = m && ip62n(m[1])
  if (!m || ip === null) return { err: 'Adresse IPv6 invalide.' }
  const p = m[2] === undefined ? 64 : +m[2]
  if (p > 128) return { err: 'Le préfixe doit être entre /0 et /128.' }
  return { ip: ip!, p, note: m[2] === undefined ? 'Pas de préfixe indiqué : /64, la taille habituelle d’un réseau.' : '' }
}

export interface Net6 { net: bigint; last: bigint; count: bigint }
export function calcNet6(ip: bigint, p: number): Net6 {
  const host = ALL >> BigInt(p)
  const net = ip & (ALL ^ host)
  return { net, last: net | host, count: host + 1n }
}

/** « 65 536 », ou « 2⁶⁴ (≈ 1,8 × 10¹⁹) » quand le nombre ne se lit plus. */
export function countTxt(n: bigint): string {
  if (n < 1n << 32n) return n.toLocaleString('fr-FR')
  const sup = (x: number) => String(x).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+d])
  const [m, e] = Number(n).toExponential(1).split('e+')
  return `2${sup(n.toString(2).length - 1)} (≈ ${m.replace('.', ',')} × 10${sup(+e)})`
}

const SCOPES: Record<number, string> = { 1: 'cette machine', 2: 'ce lien', 4: 'administration', 5: 'site', 8: 'organisation', 14: 'Internet' }
const pfx = (s: string): [bigint, number] => { const [a, p] = s.split('/'); return [ip62n(a)!, +p] }
/** Plages connues, la plus précise d'abord. */
const TYPES: [bigint, number, string][] = ([
  ['::1/128', 'Bouclage (loopback)'], ['::/128', 'Non spécifiée : la machine n’a pas encore d’adresse'],
  ['::ffff:0:0/96', 'IPv4 écrite en IPv6 (::ffff:0:0/96)'], ['64:ff9b::/96', 'NAT64 (64:ff9b::/96)'],
  ['2001:db8::/32', 'Documentation (2001:db8::/32) : pour les exemples, pas routée'], ['3fff::/20', 'Documentation (3fff::/20) : pour les exemples, pas routée'],
  ['2001::/32', 'Teredo (2001::/32), obsolète'], ['2002::/16', '6to4 (2002::/16), obsolète'],
  ['fe80::/10', 'Lien local (fe80::/10) : ne passe pas les routeurs'], ['fc00::/7', 'Locale unique, ULA (fc00::/7) : l’équivalent d’une adresse privée'],
  ['2000::/3', 'Globale (2000::/3) : publique, routée sur Internet'],
] as [string, string][]).map(([s, t]) => [...pfx(s), t])

export function ip6Type(ip: bigint): string {
  if (ip >> 120n === 0xffn) {
    const scope = SCOPES[Number((ip >> 112n) & 0xfn)]
    return `Multicast (ff00::/8)${scope ? `, portée : ${scope}` : ''}`
  }
  return TYPES.find(([net, p]) => calcNet6(ip, p).net === net)?.[2] ?? 'Réservée'
}

/** Adresse MAC d'où vient l'identifiant d'interface (EUI-64 : ff:fe au milieu), sinon null. */
export function macOf(ip: bigint): string | null {
  const id = ip & 0xffffffffffffffffn
  if (((id >> 24n) & 0xffffn) !== 0xfffen) return null
  const mac = (((id >> 40n) << 24n) | (id & 0xffffffn)) ^ (2n << 40n)
  return mac.toString(16).padStart(12, '0').match(/../g)!.join(':')
}

/** Nom de l'enregistrement PTR (DNS inverse) d'une adresse. */
export const ptrOf = (ip: bigint) => [...ip.toString(16).padStart(32, '0')].reverse().join('.') + '.ip6.arpa'

export interface Subnet6 { n: number; net: string; last: string }
/** Découpe en réseaux de la taille /v (mode « p »), ou en v réseaux au moins (mode « s »). */
export function split6(net: bigint, p: number, v: number, mode: 'p' | 's'): { np: number; count: bigint; rows: Subnet6[] } | { err: string } {
  if (!Number.isFinite(v) || v < 1) return { err: mode === 'p' ? 'Indique la taille voulue, par exemple /64.' : 'Indique le nombre de sous-réseaux voulu.' }
  v = Math.floor(v)
  const np = mode === 'p' ? v : p + Math.ceil(Math.log2(v))
  if (np > 128) return { err: mode === 'p' ? 'Le préfixe doit être entre /0 et /128.' : `Impossible : un /${p} ne contient pas ${v.toLocaleString('fr-FR')} sous-réseaux.` }
  if (np < p) return { err: `Un /${np} est plus grand que le /${p} de départ : choisis un nombre plus grand que ${p}.` }
  const count = 1n << BigInt(np - p), size = 1n << BigInt(128 - np)
  const rows: Subnet6[] = []
  for (let i = 0; i < MAX_ROWS && BigInt(i) < count; i++) {
    const a = net + BigInt(i) * size
    rows.push({ n: i + 1, net: `${shortIp6(a)}/${np}`, last: shortIp6(a + size - 1n) })
  }
  return { np, count, rows }
}
