/**
 * Ce que Trame relit et propose dans un tableau : la valeur suivante, en gris dans une case vide, et les points à
 * vérifier (adresse impossible ou en double, port pris deux fois, VLAN qui ne va pas avec le réseau). Fonctions pures.
 */
import { isHead, titlesOf, type Grid } from './dress'
import type { Role } from './options'
import { device, fold, ipNumber, ipText, isIp, readPart, series } from './values'

type Roles = (Role | null)[]
const textAt = (g: Grid, r: number, c: number) => g.cells[r]?.[c]?.text.trim() ?? ''
const rowsOf = (g: Grid) => g.cells.map((_, r) => r).filter((r) => !isHead(g, r))
export interface Address { n: number; mask: number | null; base: number; size: number; tail: string }
/** adresse lue, si elle existe vraiment */
export function address(x: string): Address | null {
  if (!isIp(x) || !possible(x)) return null
  const [ip, m] = x.trim().split('/'), n = ipNumber(ip), mask = m === undefined ? null : +m, size = 2 ** (32 - (mask ?? 24))
  return { n, mask, size, base: Math.floor(n / size) * size, tail: m === undefined ? '' : '/' + m }
}
const possible = (x: string) => { const [ip, m] = x.trim().split('/'); return ip.split('.').every((k) => +k <= 255) && (m === undefined || +m <= 32) }
/** la colonne des adresses de la ligne elle-même : ni la passerelle, ni le DNS, que plusieurs lignes partagent */
export const ipColumn = (g: Grid, roles: Roles) => { const t = titlesOf(g).map(fold); return roles.findIndex((k, c) => k === 'ip' && !/passerelle|gateway|gw|dns|masque|reseau|serveur|dhcp|destination|source/.test(t[c])) }
const isNet = (a: Address) => a.mask !== null && a.mask < 31 && a.n === a.base

/** première adresse libre du même réseau, après celle-ci */
export function freeAfter(g: Grid, c: number, from: string): string | null {
  const a = address(from)
  if (!a || (a.mask !== null && a.mask > 30)) return null
  const used = new Set(rowsOf(g).map((r) => address(textAt(g, r, c))?.n))
  if (isNet(a)) { for (let k = 1; k < 256; k++) { const n = a.base + a.size * k; if (n >= 2 ** 32) return null; if (!used.has(n)) return ipText(n) + a.tail } return null }
  for (let k = 1; k < Math.min(a.size, 4096); k++) {
    const n = a.base + ((a.n - a.base + k) % a.size)
    if (n !== a.base && n !== a.base + a.size - 1 && !used.has(n)) return ipText(n) + a.tail
  }
  return null
}
const family = (name: string) => /^[a-z]+/i.exec(name)?.[0].toLowerCase() ?? ''

/** ce que Trame propose dans une case vide, d'après les lignes au-dessus ; null : rien de sûr */
export function nextValue(g: Grid, roles: Roles, off: boolean[], row: number, col: number): string | null {
  const cell = g.cells[row]?.[col]
  if (!cell || isHead(g, row) || !cell.plain || cell.text.trim() || cell.rows > 1 || cell.cols > 1) return null
  const up = rowsOf(g).filter((r) => r < row && !off[r] && g.cells[r].some((c) => c?.text.trim()))
  if (!up.length) return null
  const role = roles[col], names = roles.indexOf('nom'), last = up.at(-1)!, mine = names >= 0 ? textAt(g, row, names) : ''
  // « PC-04 » suit les autres PC, pas le serveur de la ligne du dessus
  const like = (mine && up.filter((r) => family(textAt(g, r, names)) === family(mine)).at(-1)) || last
  if (role === 'ip') { const from = textAt(g, like, col); return col === ipColumn(g, roles) ? freeAfter(g, col, from) : from || null }
  if (role === 'vlan') {
    const at = ipColumn(g, roles), a = at >= 0 ? address(textAt(g, row, at)) : null
    if (!a) return textAt(g, like, col) || null
    const same = up.find((r) => { const b = address(textAt(g, r, at)); return b && b.base === a.base && b.size === a.size && textAt(g, r, col) })
    return same === undefined ? null : textAt(g, same, col)
  }
  const used = new Set(rowsOf(g).map((r) => textAt(g, r, col)))
  const go = (list: string[]) => { const s = series(list, titlesOf(g)[col]); if (s.same) return null; for (let k = 0; k < 99; k++) { const v = s.at(k); if (v === null) return null; if (!used.has(v)) return v } return null }
  if (role === 'port' || role === 'nom') return textAt(g, last, col) ? go([textAt(g, last, col)]) : null
  if (role && role !== 'texte' && role !== 'date') return null
  // hors réseau : seulement une suite déjà régulière, sur les deux lignes juste au-dessus (« TP 1 », « TP 2 »)
  const two = up.slice(-2).map((r) => textAt(g, r, col))
  if (two.length < 2 || !two[0] || !two[1] || last !== row - 1) return null
  // des nombres nus sont des notes ou des quantités, sauf dans une colonne de numéros
  if (two.every((x) => /^[\d\s.,]+$/.test(x)) && !/^(n°|no|num|numero|#|jour|semaine|etape)\b|^(n°|#)/.test(fold(titlesOf(g)[col]))) return null
  if (two.some((x) => /€|%/.test(x)) || readPart(two[0])?.kind !== readPart(two[1])?.kind) return null
  return go(two)
}

/** les cases vides juste sous les dernières remplies d'une colonne, chacune avec sa valeur suivante */
export function fillBelow(g: Grid, roles: Roles, off: boolean[], col: number): { row: number; text: string }[] {
  const rows = rowsOf(g).filter((r) => !off[r]), hole = rows.findIndex((r, i) => i > 0 && !textAt(g, r, col) && textAt(g, rows[i - 1], col)), out: { row: number; text: string }[] = []
  if (hole < 0) return out
  const now: Grid = { ...g, cells: g.cells.map((r) => [...r]) }
  for (const row of rows.slice(hole)) {
    const text = nextValue(now, roles, off, row, col), cell = now.cells[row][col]
    if (text === null || !cell) break
    now.cells[row][col] = { ...cell, text }
    out.push({ row, text })
  }
  return out
}

export interface Check { row: number; col: number; title: string; text: string; fix?: { label: string; value: string } }
export function checksOf(g: Grid, roles: Roles, off: boolean[] = []): Check[] {
  const out: Check[] = [], ci = ipColumn(g, roles), cp = roles.indexOf('port'), cv = roles.indexOf('vlan'), cn = roles.indexOf('nom'), first = roles.findIndex((k) => k === null || k === 'nom')
  if (ci < 0 && cp < 0) return out
  const name = (r: number) => (cn >= 0 && textAt(g, r, cn)) || (first >= 0 && textAt(g, r, first)) || `la ligne ${r + (g.header ? 0 : 1)}`, cap = (s: string) => s[0].toUpperCase() + s.slice(1)
  const rows = rowsOf(g).filter((r) => !off[r]), seen = new Map<number, number>(), nets = new Map<string, Map<string, number[]>>()
  for (const [c, k] of roles.entries()) if (k === 'ip') for (const r of rows) { const x = textAt(g, r, c); if (isIp(x) && !possible(x)) out.push({ row: r, col: c, title: `L’adresse de ${name(r)} n’existe pas`, text: `${x} : chaque nombre va de 0 à 255, et le masque de 0 à 32.` }) }
  if (ci >= 0) for (const r of rows) {
    const x = textAt(g, r, ci), a = address(x)
    if (!a || isNet(a)) continue
    const had = seen.get(a.n)
    if (had !== undefined) {
      const free = freeAfter(g, ci, x)
      out.push({ row: r, col: ci, title: `${cap(name(r))} et ${name(had)} ont la même adresse`, text: `${x.split('/')[0]} : la connexion coupera par moments.`, ...(free ? { fix: { label: `Donner ${free.split('/')[0]} à ${name(r)}`, value: free } } : {}) })
    } else seen.set(a.n, r)
    const v = cv >= 0 ? textAt(g, r, cv) : ''
    if (v && a.mask !== null) { const k = `${a.base}/${a.mask}`, m = nets.get(k) ?? new Map<string, number[]>(); nets.set(k, m); m.set(v, [...(m.get(v) ?? []), r]) }
  }
  if (cp >= 0 && cn >= 0) {
    // une ligne par port d'un même switch : le port n'est pris deux fois que sur CE switch
    const names = rows.map((r) => textAt(g, r, cn)).filter(Boolean), net = names.filter((n) => /switch|router/.test(device(n) ?? '')).length > names.length / 2
    const titles = titlesOf(g).map(fold), on = titles.findIndex((t, c) => c !== cn && c !== cp && /\b(switch|commutateur|sur|baie|relie a|branche)\b/.test(t)), own = net || new Set(names).size < names.length, ports = new Map<string, number>()
    for (const r of rows) {
      const x = textAt(g, r, cp)
      if (!x) continue
      const k = [fold(x).replace(/\s/g, ''), on >= 0 ? fold(textAt(g, r, on)) : '', own ? fold(textAt(g, r, cn)) : ''].join('|'), had = ports.get(k)
      if (had === undefined) { ports.set(k, r); continue }
      if (own && had !== undefined) { out.push({ row: r, col: cp, title: `${x} est écrit deux fois pour ${name(r)}`, text: 'Un port ne reçoit qu’un câble.' }); continue }
      const used = new Set(rows.map((i) => textAt(g, i, cp))), s = series([x])
      let free: string | null = null
      for (let i = 0; i < 99 && !s.same && !free; i++) { const v = s.at(i); if (v && !used.has(v)) free = v }
      out.push({ row: r, col: cp, title: `${cap(name(r))} et ${name(had)} sont sur le même port`, text: `${x} ne reçoit qu’un câble.`, ...(free ? { fix: { label: `Brancher ${name(r)} sur ${free}`, value: free } } : {}) })
    }
  }
  for (const m of nets.values()) {
    const [top, ...rest] = [...m].sort((a, b) => b[1].length - a[1].length)
    // sans majorité nette, on ne sait pas lequel est le bon
    for (const [v, list] of rest) if (top[1].length > list.length) for (const r of list) out.push({ row: r, col: cv, title: `${cap(name(r))} n’est pas dans le bon VLAN`, text: `Son réseau est celui du VLAN ${top[0]}, mais la case dit ${v}.`, fix: { label: `Passer en VLAN ${top[0]}`, value: top[0] } })
  }
  return out.sort((a, b) => a.row - b.row || a.col - b.col)
}
