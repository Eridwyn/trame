/** Le fil et les réseaux : reconnaître qu'une adresse a quitté le sien, et où irait chacune des autres. */
import { cidr, ipNum, ipStr, maskOfBits, netOf } from '../drawing/net/ip'
import type { Motif, Place } from './find'

export interface Net { n: number; bits: number }
const split = (s: string) => { const [ip, b] = s.trim().split('/'); return { n: ipNum(ip), bits: b === undefined ? null : Number(b) } }
/** d'un réseau à un autre de même taille ; `whole` : c'est l'adresse du réseau lui-même qu'on a changée */
export interface Move { from: Net; to: Net; whole: boolean }

/** L'ancienne et la nouvelle adresse sont-elles dans deux réseaux ? `bits` : le masque, s'il est connu ailleurs que dans le texte */
export function moveOf(old: string, now: string, bits?: number | null): Move | null {
  const a = split(old), b = split(now)
  if (a.n === null || b.n === null || a.n === b.n) return null
  const size = a.bits ?? bits ?? b.bits ?? 24
  // un réseau d'une autre taille : la fin des adresses n'y voudrait plus dire la même chose
  if ((b.bits !== null && b.bits !== size) || size < 16 || size > 30) return null
  const from = netOf(a.n, size), to = netOf(b.n, size), whole = a.n === from
  return from === to || whole !== (b.n === to) ? null : { from: { n: from, bits: size }, to: { n: to, bits: size }, whole }
}
export const netText = (x: Net) => cidr(x.n, x.bits)
export const inNet = (x: Net, ip: string) => { const n = ipNum(ip); return n !== null && netOf(n, x.bits) === x.n }
/** la même machine dans l'autre réseau : elle garde la fin de son adresse */
export const movedIp = (m: Move, ip: string) => ipStr(((ipNum(ip)! & ~maskOfBits(m.from.bits)) | m.to.n) >>> 0)
/** toutes les adresses d'un réseau */
export const netMotif = (x: Net): Motif => ({
  re: /(?:\d{1,3}\.){3}\d{1,3}/g, before: /[\d.]$/, after: /^\d|^\.\d/, ok: (s) => inNet(x, s),
  needle: ipStr(x.n).split('.').slice(0, Math.floor(x.bits / 8)).join('.') + '.', part: (s) => s, label: 'Ce réseau', kind: 'ip',
})
export const foundIn = (p: Place) => p.line.slice(p.from, p.from + p.size)

export interface Machine { ip: string; to: string; who: string; /** c'est l'adresse du réseau lui-même */ net?: boolean; places: Place[] }
/**
 * Les endroits d'un réseau, machine par machine, dans l'ordre des adresses. Une adresse donnée à deux machines (deux
 * sites, deux clients) ne suit que celle de la note de départ, ou la plus citée ; une adresse d'arrivée déjà prise, rien.
 */
export function machines(places: Place[], m: Move, home: string, taken: ReadonlyMap<string, string>): Machine[] {
  const by = new Map<string, Place[]>()
  for (const p of places) { const ip = foundIn(p); by.set(ip, [...(by.get(ip) ?? []), p]) }
  return [...by].sort((a, b) => ipNum(a[0])! - ipNum(b[0])!).map(([ip, L]) => {
    const to = movedIp(m, ip), count = new Map<string, number>(), net = ipNum(ip) === m.from.n
    for (const p of L) if (p.who) count.set(p.who, (count.get(p.who) ?? 0) + (p.note === home ? 1000 : 1))
    const who = net ? '' : [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '', at = taken.get(to)
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase(), noteOwner = new Map(L.filter((p) => p.who).map((p) => [p.note, p.who!]))
    // déjà écrite à cette place pour la même machine : elle y est, le reste la rejoint
    const busy = at && who && same(at, who) ? undefined : at
    return { ip, to, who: net ? 'Le réseau' : who, net, places: L.map((p): Place => {
      const other = net ? undefined : p.who ?? noteOwner.get(p.note)
      const why = p.why || (busy !== undefined ? (busy ? `${to} est déjà à ${busy}.` : `${to} est déjà dans tes notes.`) : other && who && !same(other, who) ? `Ici, cette adresse est à ${other}.` : '')
      return { ...p, to, why }
    }) }
  })
}
