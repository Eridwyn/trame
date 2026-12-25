/** La fiche d'un équipement (au survol) : la même dans l'outil, dans la note, dans une page web, et en tableau au PDF. */
import { isHost, isStamp, isSwitch, type InkDoc, type InkEl } from './types'
import { Graph, portLabel } from './graph'
import { zoneText } from './look'
import { maskBits } from './ip'

/** ce qu'on accepte d'envoyer avec un schéma */
export interface Keep { ip: boolean; port: boolean; role: boolean; note: boolean }
export const KEEP: Keep = { ip: true, port: true, role: true, note: false }
export const KEEP_ALL: Keep = { ip: true, port: true, role: true, note: true }
export const KEEP_NAMES: [keyof Keep, string][] = [['ip', 'Adresses'], ['port', 'Ports et câbles'], ['role', 'Rôles'], ['note', 'Tes remarques']]

/** colonne du tableau (au PDF) où va une ligne de la fiche */
export type Col = 'role' | 'zone' | 'ip' | 'port'
export interface Fiche { id: string; name: string; type: string; rows: [string, string, Col][]; note?: string }

export function ficheOf(g: Graph, n: InkEl, k: Keep = KEEP_ALL): Fiche {
  const R: [string, string, Col][] = [], z = g.zone(n), F = n.ifs || [], one = isHost(n) && F.filter((f) => f.ip).length < 2
  if (k.role && n.p?.role) R.push(['Rôle', n.p.role, 'role'])
  if (k.role && n.p?.os) R.push(['Système', n.p.os, 'role'])
  if (z) R.push(['Zone', zoneText(z).name || (k.ip ? zoneText(z).net : 'Sans nom'), 'zone'])
  if (k.ip) {
    for (const f of F) if (f.ip) { const b = maskBits(f.mask); R.push([one ? 'Adresse' : f.name || (isSwitch(n) ? 'Administration' : 'Adresse'), f.ip + (b == null ? '' : '/' + b), 'ip']) }
    if (n.p?.gw) R.push(['Passerelle', n.p.gw, 'ip'])
    for (const f of F) if (f.mac) R.push(['MAC' + (one || !f.name ? '' : ' ' + f.name), f.mac, 'ip'])
  }
  if (k.port) for (const l of g.linksOf(n)) {
    const f = g.portOf(l, n), v = l.trunk ? 'trunk' : f?.vlan ? 'VLAN ' + String(f.vlan).replace(/^\D+/, '') : ''
    R.push([portLabel(l, l.a === n ? 'a' : 'b') || 'Câble', `vers ${g.name(g.other(l, n))}${v ? `, ${v}` : ''}`, 'port'])
  }
  return { id: n.id!, name: g.name(n), type: g.kindName(n.k), rows: R, ...(k.note && n.p?.note ? { note: n.p.note } : {}) }
}
export const fichesOf = (doc: InkDoc, kind: (k?: string) => string, k: Keep = KEEP_ALL, show: (e: InkEl) => boolean = () => true): Fiche[] => { const g = new Graph(doc, kind); return g.nodes.filter((n) => n.id && isStamp(n) && show(n)).map((n) => ficheOf(g, n, k)) }

const xe = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
export const ficheHtml = (f: Fiche) => `<b>${xe(f.name)}</b><i>${xe(f.type)}</i>${f.rows.length ? `<dl>${f.rows.map(([a, b]) => `<dt>${xe(a)}</dt><dd>${xe(b)}</dd>`).join('')}</dl>` : ''}${f.note ? `<div class="pv">${xe(f.note)}</div>` : ''}`
/** place la fiche près de l'équipement, toujours entière dans la fenêtre */
export function placeCard(c: HTMLElement, r: { left: number; right: number; top: number; bottom: number }, W = innerWidth, H = innerHeight) {
  const w = c.offsetWidth, h = c.offsetHeight, m = 10
  const x = r.right + m + w < W ? r.right + m : r.left - m - w > 0 ? r.left - m - w : Math.max(m, Math.min(W - w - m, (r.left + r.right - w) / 2))
  const beside = x >= r.right || x + w <= r.left
  const y = beside ? r.top : r.bottom + m + h < H ? r.bottom + m : r.top - m - h
  c.style.left = x + 'px'
  c.style.top = Math.max(m, Math.min(H - h - m, y)) + 'px'
}
