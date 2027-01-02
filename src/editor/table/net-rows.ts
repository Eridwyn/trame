/** Un tableau de réseau, ligne par ligne : quel équipement, sur quel port de quel switch, dans quel VLAN. Fonctions pures. */
import { titlesOf } from './dress'
import { address, ipColumn } from './network'
import { lines, nameColumn, textOf, type Seen } from './shapes'
import { device, fold, ipText, isPort } from './values'

export interface NetRow { row: number; name: string; kind: string | null; ip: string; net: string; port: string; vlan: string; /** switch écrit dans la ligne */ on: string; /** nom du switch quand rien ne le dit */ hub: string; note: string }
export interface NetColumns { name: number; ip: number; port: number; vlan: number; on: number }
export function netColumns(s: Seen): NetColumns {
  const { g, d } = s, titles = titlesOf(g).map(fold), named = d.roles.indexOf('nom'), port = d.roles.indexOf('port')
  const name = named >= 0 ? named : nameColumn(s)
  return { name, ip: ipColumn(g, d.roles), port, vlan: d.roles.indexOf('vlan'), on: titles.findIndex((t, c) => c !== name && c !== port && /\b(switch|commutateur|relie a|branche sur)\b/.test(t) && !d.roles[c]?.match(/port|ip|vlan/)) }
}
export const ipOf = (x: string) => x.split('/')[0].trim()
export const maskOf = (x: string) => (x.includes('/') ? '/' + x.split('/')[1].trim() : undefined)
export function netRows(s: Seen): NetRow[] {
  const c = netColumns(s), { g } = s, at = (r: number, i: number) => (i < 0 ? '' : textOf(g, r, i)), hub = /\b(sw[-\w]*\d[-\w]*)/i.exec(titlesOf(g).join(' '))?.[1] ?? 'Switch'
  const note = s.d.roles.findIndex((k, i) => !k && i !== c.name && i !== c.on)
  return lines(s).flatMap((row) => {
    const name = at(row, c.name), a = address(at(row, c.ip)), vlan = /^\d{1,4}$/.test(at(row, c.vlan)) ? String(+at(row, c.vlan)) : ''
    if (!name) return []
    return [{ row, name, kind: device(name), ip: a ? at(row, c.ip) : '', net: a ? `${ipText(a.base)}/${a.mask ?? 24}` : '', port: isPort(at(row, c.port)) ? at(row, c.port) : '', vlan, on: at(row, c.on), hub, note: at(row, note) }]
  })
}
/** assez d'équipements nommés pour un schéma, pas trop pour rester lisible */
export const canDraw = (s: Seen) => { const c = netColumns(s); if (c.ip < 0 && c.port < 0 && c.vlan < 0) return false; const n = new Set(netRows(s).map((r) => fold(r.name))).size; return n > 1 && n <= 120 }
export const canConfigure = (s: Seen) => netRows(s).some((r) => /\d\/\d/.test(r.port))
