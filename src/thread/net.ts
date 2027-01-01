/** Le fil et les réseaux : reconnaître qu'une adresse a quitté le sien (ou qu'il a changé de taille), et où irait chacune des autres. */
import { bcOf, cidr, ipNum, ipStr, maskBits, maskOfBits, netOf } from '../drawing/net/ip'
import type { Motif, Place } from './find'

export interface Net { n: number; bits: number }
const split = (s: string) => { const [ip, b] = s.trim().split('/'); return { n: ipNum(ip), bits: b === undefined ? null : Number(b) } }
/** d'un réseau à un autre ; `whole` : c'est le réseau lui-même qu'on a changé (son adresse, ou seulement sa taille) */
export interface Move { from: Net; to: Net; whole: boolean }
const usual = (b: number) => b >= 16 && b <= 30

/** L'ancienne et la nouvelle adresse sont-elles dans deux réseaux ? `bits` : le masque, s'il est connu ailleurs que dans le texte */
export function moveOf(old: string, now: string, bits?: number | null): Move | null {
  const a = split(old), b = split(now)
  if (a.n === null || b.n === null) return null
  const size = a.bits ?? bits ?? b.bits ?? 24, next = b.bits ?? size
  if (!usual(size) || !usual(next)) return null
  const from = netOf(a.n, size), to = netOf(b.n, next), net = a.n === from
  // l'adresse d'un réseau ne devient pas celle d'une machine
  if (net !== (b.n === to) && (net || size === next) || (from === to && size === next)) return null
  return { from: { n: from, bits: size }, to: { n: to, bits: next }, whole: net || a.n === b.n }
}
export const sized = (m: Move) => m.from.bits !== m.to.bits
export const netText = (x: Net) => cidr(x.n, x.bits)
export const inNet = (x: Net, ip: string) => { const n = ipNum(ip); return n !== null && netOf(n, x.bits) === x.n }
/**
 * La même machine dans l'autre réseau : elle garde la fin de son adresse. Un réseau agrandi ou réduit sur place ne
 * déplace personne. null : elle n'y tient pas, et personne ne peut deviner où la mettre.
 */
export function movedIp(m: Move, ip: string): string | null {
  const n = ipNum(ip)!, last = bcOf(m.to.n, m.to.bits)
  if (n === m.from.n) return ipStr(m.to.n)
  if (!sized(m)) return ipStr(((n & ~maskOfBits(m.from.bits)) | m.to.n) >>> 0)
  if (n === bcOf(m.from.n, m.from.bits)) return ipStr(last)
  const small = Math.min(m.from.bits, m.to.bits), inside = netOf(m.from.n, small) === netOf(m.to.n, small), to = inside ? n : n - m.from.n + m.to.n
  return to > m.to.n && to < last ? ipStr(to) : null
}
const IP = '(?:\\d{1,3}\\.){3}\\d{1,3}', GAP = '[ \\t]+(?:(?:netmask|mask)[ \\t]+)?'
const maskText = (b: number) => ipStr(maskOfBits(b)), wild = (b: number) => ipStr(~maskOfBits(b) >>> 0), rx = (s: string) => s.replace(/\./g, '\\.')
/** toutes les adresses d'un réseau. `m` : il change de taille, le masque écrit juste après l'adresse vient avec elle */
export function netMotif(x: Net, size = false): Motif {
  // « 10.0.0.0/26 » n'est pas « 10.0.0.0/24 » : une adresse suivie d'un autre masque parle d'un autre réseau
  const re = size ? new RegExp(`${IP}(?:/${x.bits}(?!\\d)|${GAP}${rx(maskText(x.bits))}(?![\\d.])|[ \\t]+${rx(wild(x.bits))}(?![\\d.]))?(?!/\\d|${GAP}255\\.|[ \\t]+0\\.0\\.)`, 'g') : new RegExp(IP, 'g')
  return {
    re, before: /[\d.]$/, after: /^\d|^\.\d/, ok: (s) => inNet(x, ipIn(s)),
    needle: ipStr(x.n).split('.').slice(0, Math.floor(x.bits / 8)).join('.') + '.', part: (s) => s, label: 'Ce réseau', kind: 'ip',
  }
}
const ipIn = (s: string) => /^[\d.]+/.exec(s)![0]
export const foundIn = (p: Place) => p.block.slice(p.at, p.at + p.size)
/** « 10.0.0.9/24 » → « 10.0.1.9/25 » : l'adresse, et le masque écrit avec elle */
const rewritten = (m: Move, found: string, to: string) => to + found.slice(ipIn(found).length).replace(new RegExp(`/${m.from.bits}$`), '/' + m.to.bits).replace(maskText(m.from.bits), maskText(m.to.bits)).replace(new RegExp(`(\\s)${rx(wild(m.from.bits))}$`), `$1${wild(m.to.bits)}`)

export interface Machine { ip: string; /** null : ne tient pas dans le nouveau réseau */ to: string | null; who: string; /** c'est l'adresse du réseau lui-même */ net?: boolean; /** ses adresses sont floutées : ni `ip` ni `to` ne se montrent */ veil?: boolean; places: Place[] }
/** ce qu'un endroit devient ; null : il reste juste tel quel, ou parle d'un autre réseau */
function placed(m: Move, p: Place, to: string | null): Place | null {
  const found = foundIn(p)
  if (!sized(m)) return { ...p, to: to! }
  if (p.mask && maskBits(p.mask.value) !== m.from.bits) return null
  if (to === null) return { ...p, why: `Ne tient pas dans ${netText(m.to)} : à toi de la placer.`, fixed: true }
  const text = rewritten(m, found, to), mask = p.mask && { ...p.mask, to: p.mask.value.includes('.') ? maskText(m.to.bits) : p.mask.value.replace(/\d+/, String(m.to.bits)) }
  return text === found && !mask ? null : { ...p, to: text, ...(mask ? { mask } : {}) }
}
/**
 * Les endroits d'un réseau, machine par machine, dans l'ordre des adresses. Une adresse donnée à deux machines (deux
 * sites, deux clients) ne suit que celle de la note de départ, ou la plus citée ; une adresse d'arrivée déjà prise, rien.
 */
export function machines(places: Place[], m: Move, home: string, taken: ReadonlyMap<string, string>): Machine[] {
  const by = new Map<string, Place[]>(), veiled: Place[] = []
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  for (const p of places) {
    const ip = ipIn(foundIn(p)), to = movedIp(m, ip), q = placed(m, p, to)
    if (!q) continue
    if (p.secret) veiled.push({ ...q, why: to !== null && to !== ip && taken.has(to) ? 'Floutée, et sa nouvelle adresse est déjà prise.' : q.why })
    else by.set(ip, [...(by.get(ip) ?? []), q])
  }
  const out = [...by].sort((a, b) => ipNum(a[0])! - ipNum(b[0])!).map(([ip, L]): Machine => {
    const to = movedIp(m, ip), count = new Map<string, number>(), net = ipNum(ip) === m.from.n
    for (const p of L) if (p.who) count.set(p.who, (count.get(p.who) ?? 0) + (p.note === home ? 1000 : 1))
    const who = net ? '' : [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '', at = to === null || to === ip ? undefined : taken.get(to)
    const noteOwner = new Map(L.filter((p) => p.who).map((p) => [p.note, p.who!]))
    // déjà écrite à cette place pour la même machine : elle y est, le reste la rejoint
    const busy = at && who && same(at, who) ? undefined : at
    return { ip, to, who: net ? 'Le réseau' : who, net, places: L.map((p): Place => {
      const other = net ? undefined : p.who ?? noteOwner.get(p.note)
      const why = p.why || (busy !== undefined ? (busy ? `${to} est déjà à ${busy}.` : `${to} est déjà dans tes notes.`) : other && who && !same(other, who) ? `Ici, cette adresse est à ${other}.` : '')
      return { ...p, why }
    }) }
  })
  return veiled.length ? [...out, { ip: '', to: '', who: 'Données floutées', veil: true, places: veiled }] : out
}
