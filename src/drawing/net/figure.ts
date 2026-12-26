/**
 * Un schéma vu hors de l'outil (note, page web, PDF) : ce qui n'est pas gardé est retiré du dessin lui-même
 * avant de le redessiner, jamais caché par-dessus.
 */
import { isConn, isStamp, isSwitch, isVirtual, shownIn, type InkDoc, type InkEl } from './types'
import { lookFull } from './types'
import { endLabel, stampLabel } from './label'
import type { Keep } from './fiche'

const IP = /\b(?:\d{1,3}\.){3}\d{1,3}(?:\s*\/\s*\d{1,2})?\b/g
/** étiquette sans ses adresses (et sans la ligne ou la ponctuation qui ne portait qu'elles) */
export const noAddress = (s: string) => s.split('\n').map((l) => (l.search(IP) < 0 ? l : l.replace(IP, '').replace(/\b(GW|Passerelle|Masque)\s*$/i, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').replace(/^[\s·,;:|–—-]+|[\s·,;:|–—(-]+$/g, ''))).filter(Boolean).join('\n')

/** à l'ancien style, le câble d'un équipement masqué reste dessiné : il ne dit plus son port ni son adresse ; vrai si l'image change */
export function muteHidden(doc: InkDoc): boolean {
  const show = shownIn(doc), off = new Set(doc.els.filter((e) => e.id && !show(e)).map((e) => e.id))
  let hit = false
  if (off.size) for (const e of doc.els) if (isConn(e) && !e.ns) for (const [a, i, l] of [['a1', 'i1', 'l1'], ['a2', 'i2', 'l2']] as const) if (off.has(e[a]) && (e[l] || e[i])) { hit = true; delete e[l]; delete e[i] }
  return hit
}

/** retire du dessin ce qui n'est pas gardé ; vrai si l'image change (à redessiner) */
export function reduce(doc: InkDoc, k: Keep, pdef: string[]): boolean {
  // le texte tel qu'il a été tapé (commentaires compris) ne sort jamais de l'outil
  delete doc.tx
  const muted = muteHidden(doc), seen = (n: InkEl, f: string) => (n.pv || pdef).includes(f)
  if (k.ip && k.port && k.role && (k.note || !doc.els.some((n) => isStamp(n) && n.p?.note && seen(n, 'note')))) return muted
  const ports = new Map<string, InkEl>()
  for (const n of doc.els) if (isStamp(n)) {
    if (n.id) ports.set(n.id, n)
    const own = !!(n.p || n.ifs), p = n.p
    if (p && !k.note) delete p.note
    if (p && !k.role) { delete p.role; delete p.os }
    if (p && !k.ip) { delete p.gw; delete p.ip; delete p.mask; delete p.mac }
    for (const f of n.ifs || []) {
      if (!k.ip) for (const q of ['ip', 'mask', 'mac', 'dns', 'dhcp', 'vr', 'vip', 'vgrp', 'vprio', 'vtrk', 'vdec'] as const) delete f[q]
      if (!k.port) { delete f.name; delete f.lag; delete f.vtrk }
      delete f.desc
    }
    if (!k.ip) delete n.routes
    if (!k.port) delete n.ssid
    // l'interface d'administration d'un switch ne sert plus à rien sans adresse
    if (!k.ip && isSwitch(n)) n.ifs = (n.ifs || []).filter((f) => !isVirtual(f.name || ''))
    if (own) { const lb = stampLabel(n.p || {}, n.ifs || [], n.pv || pdef); if (lb) n.lb = lb; else delete n.lb } else if (!k.ip && n.lb) n.lb = noAddress(n.lb)
  }
  for (const e of doc.els) {
    if (isConn(e)) {
      for (const [a, i, l] of [['a1', 'i1', 'l1'], ['a2', 'i2', 'l2']] as const) {
        if (!k.port) { delete e[l]; continue }
        const f = e[i] ? ports.get(e[a] || '')?.ifs?.find((x) => x.id === e[i]) : undefined, t = f ? endLabel(f) : e[l] && !k.ip ? noAddress(e[l]) : e[l]
        if (t) e[l] = t; else delete e[l]
      }
      if (!k.port) delete e.lm; else if (!k.ip && e.lm) e.lm = noAddress(e.lm)
    } else if (!isStamp(e) && e.lb && !k.ip) e.lb = noAddress(e.lb)
  }
  if (!k.port || !k.ip) doc.lk2 = { ...lookFull(doc), port: k.port && lookFull(doc).port, ip: k.ip && lookFull(doc).ip }
  return true
}
