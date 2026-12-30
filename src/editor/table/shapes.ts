/**
 * Les autres façons de montrer un tableau : fiches, par état, calendrier, graphique, organigramme. Ici, seulement
 * ce que Trame comprend du tableau (fonctions pures) ; le dessin est dans view.ts et chart.ts. Une forme n'est
 * proposée que si le contenu s'y prête : un tableau de texte tout simple n'en propose aucune.
 */
import { canConfigure, canDraw } from './net-rows'
import { statesOf, type Dress, type Grid } from './dress'
import { columnKeys, type TableOptions, type View } from './options'
import { titlesOf } from './dress'
import { eur, decimals, fold, num, toDate, fullDate } from './values'

/** un tableau et ce qu'on en a compris */
export interface Seen { g: Grid; d: Dress; o: TableOptions }
export const textOf = (g: Grid, r: number, c: number) => g.cells[r]?.[c]?.text.trim() ?? ''
/** lignes à montrer : ni les titres, ni les lignes vides, ni celles qu'un filtre cache */
export const lines = ({ g, d }: Seen): number[] => g.cells.map((_, r) => r).filter((r) => (r > 0 || !g.header) && !d.off[r] && g.cells[r].some((c) => c && (c.text.trim() || !c.plain)))
const merged = (g: Grid) => g.cells.some((r) => r.some((c) => !c || c.rows > 1 || c.cols > 1))
export const isNetwork = (d: Dress) => d.roles.some((k) => k === 'ip' || k === 'port')
const isPlain = (k: Dress['roles'][number]) => !k || k === 'texte'

/** colonne qui nomme la ligne */
export const nameColumn = ({ g, d }: Seen) => { const i = d.roles.findIndex((k, c) => (isPlain(k) || k === 'nom') && !g.cells.some((r) => r[c]?.secret)); return i < 0 ? 0 : i }
export const dayOf = (s: Seen, r: number, c: number) => fullDate(textOf(s.g, r, c)) ?? toDate(textOf(s.g, r, c))
export const columnTitle = ({ g }: Seen, c: number) => textOf(g, 0, c)

// ---------------------------------------------------------------- mesures
const NUMBER = /^-?[\d\s\u202f\u00a0.,]+/
export const unitOf = (x: string) => x.trim().replace(NUMBER, '').trim()
/** colonnes de mesures : que des nombres, tous dans la même unité. Un code postal ou un numéro n'est pas une mesure. */
export function measures(s: Seen): number[] {
  const { g, d } = s, rows = lines(s)
  return d.roles.map((_, c) => c).filter((c) => {
    if (!(isPlain(d.roles[c]) || d.roles[c] === 'prix' || d.roles[c] === 'qte')) return false
    if (/^(n°|no\b|num|id$|code|cp$|tel|ref|annee|serie|vlan|port)/.test(fold(columnTitle(s, c)))) return false
    const all = rows.map((r) => textOf(g, r, c)).filter(Boolean)
    return all.length > 2 && all.every((x) => num(x) !== null && x.length < 22 && !/^0\d/.test(x) && !/\d/.test(unitOf(x))) && new Set(all.map((x) => fold(unitOf(x)).replace(/s$/, ''))).size === 1
  })
}
export const isEuro = (s: Seen, c: number) => s.d.roles[c] === 'prix' || /€|\beuros?\b/i.test(textOf(s.g, lines(s)[0], c))
/** une valeur calculée, écrite comme celles de la colonne */
export function say(s: Seen, c: number, v: number): string {
  if (isEuro(s, c)) return eur(v)
  const all = lines(s).map((r) => textOf(s.g, r, c)).filter(Boolean), unit = all.map(unitOf).reduce((a, u) => (u.length > a.length ? u : a), ''), digits = Math.max(0, ...all.map(decimals))
  return v.toLocaleString('fr-FR', { maximumFractionDigits: Math.min(digits, 8) }).replace(/\u202f/g, '\u00a0') + (unit ? '\u00a0' + (Math.abs(v) < 2 && unit.length > 2 ? unit.replace(/s$/, '') : unit) : '')
}
/** le sens d'une mesure, seulement quand son titre le dit : -1 = moins c'est mieux, 1 = plus c'est mieux, 0 = on ne sait pas */
export function better(s: Seen, c: number): -1 | 0 | 1 {
  const t = fold(columnTitle(s, c))
  if (s.d.roles[c] === 'prix' || /^(prix|cout|tarif|poids|bruit|conso|delai|latence|ping|panne)/.test(t)) return -1
  return /^(lumi|lumen|autonom|debit|vitesse|capacite|stockage|ram\b|memoire|note|score|garantie)/.test(t) ? 1 : 0
}

// ---------------------------------------------------------------- graphique
export type Chart =
  | { kind: 'line'; date: number; columns: number[]; days: { row: number; day: number }[] }
  | { kind: 'bar'; name: number; columns: number[]; rows: number[]; crossable: boolean }
  | { kind: 'xy'; name: number; x: number; y: number; choices: number[]; rows: number[]; barable: boolean }
const MANY = 30
export function chartOf(s: Seen): Chart | null {
  const { g, d, o } = s
  if (!g.header || merged(g)) return null
  const m = measures(s), rows = lines(s), date = d.roles.indexOf('date')
  if (!m.length || rows.length < 3) return null
  if (date >= 0) {
    const days = rows.map((row) => ({ row, day: dayOf(s, row, date) })).filter((x): x is { row: number; day: number } => x.day !== null).sort((a, b) => a.day - b.day)
    if (days.length > 3 && new Set(days.map((x) => x.day)).size === days.length) return { kind: 'line', date, columns: m.slice(0, 3), days }
  }
  const name = d.roles.findIndex((k, c) => (isPlain(k) || k === 'nom' || k === 'qui') && !m.includes(c))
  if (name < 0) return null
  const two = m.length > 1 && rows.length < 200, many = rows.length > MANY
  if (many && !two) return null
  if (two) {
    const keys = columnKeys(titlesOf(g)), set = o.chart.axes?.map((k) => keys.indexOf(k)) ?? []
    let [x, y] = set
    if (set.length !== 2 || x === y || !m.includes(x) || !m.includes(y)) { x = m.find((c) => d.roles[c] === 'prix') ?? m[0]; y = m.find((c) => c !== x)! }
    // les deux mesures ont un sens connu (prix et note…) : les croiser aide à choisir
    if (many || (o.chart.kind ? o.chart.kind === 'xy' : better(s, x) !== 0 && better(s, y) !== 0)) return { kind: 'xy', name, x, y, choices: m, rows, barable: !many }
  }
  return { kind: 'bar', name, columns: m.slice(0, 3), rows, crossable: two }
}

export interface Ratio { best: number[]; text(q: number): string; of(row: number): number | undefined }
/** meilleur rapport entre deux mesures croisées : seulement si l'une est à baisser et l'autre à monter ; à 2 % près, c'est une égalité */
export function ratioOf(s: Seen, c: Chart | null = chartOf(s)): Ratio | null {
  if (c?.kind !== 'xy') return null
  const a = better(s, c.x)
  if (!a || better(s, c.y) !== -a) return null
  const low = a < 0 ? c.x : c.y, high = a < 0 ? c.y : c.x
  const all = c.rows.flatMap((row) => { const l = num(textOf(s.g, row, low)), h = num(textOf(s.g, row, high)); return l === null || h === null ? [] : [{ row, l, h, q: h / l }] })
  if (all.length < 2 || all.some((p) => p.l <= 0 || p.h <= 0)) return null
  const first = all[0].row, euro = isEuro(s, low), per = euro ? 'euro' : unitOf(textOf(s.g, first, low)) || 'unité'
  const title = fold(columnTitle(s, high)), written = unitOf(textOf(s.g, first, high)), rated = /^(note|score)/.test(title)
  // « 13 lumens par euro », « 12,50 € le point de note », « 3 points par euro »
  const unit = /^\//.test(written) || !written ? (rated ? 'points' : '') : written, one = unit.length > 3 ? unit.replace(/s$/, '') : unit
  const round = (v: number) => v.toLocaleString('fr-FR', { maximumSignificantDigits: v >= 100 ? 3 : 2 }).replace(/\u202f/g, '\u00a0')
  const text = (q: number) => euro && q < 0.1 ? (unit ? `${eur(Math.round(100 / q) / 100)} le ${one}`.replace(/^(.*) le ([aeiouyhéè])/i, '$1 l’$2') : `${eur(Math.round(100 / q) / 100)} pour 1 (${columnTitle(s, high)})`) : unit ? `${round(q)} ${unit} par ${per}` : `${round(q)} (${columnTitle(s, high)}) par ${per}`
  all.sort((x, y) => y.q - x.q)
  const best = all.filter((p) => p.q >= all[0].q * 0.98 && !all.some((z) => z !== p && z.l <= p.l && z.h >= p.h && (z.l < p.l || z.h > p.h)))
  return best.length < all.length ? { best: best.map((p) => p.row), text, of: (row) => all.find((p) => p.row === row)?.q } : null
}

// ---------------------------------------------------------------- organigramme
/** une colonne qui cite les autres lignes (« Rattaché à », « Dépend de ») : le tableau est un arbre. -1 sinon. */
export function parentColumn(s: Seen): number {
  const { g } = s, rows = lines(s)
  if (!g.header || rows.length < 3) return -1
  const names = rows.map((r) => fold(textOf(g, r, 0))), at = new Map(names.map((n, i) => [n, i]))
  if (at.size < rows.length || at.has('')) return -1
  for (let c = 1; c < g.width; c++) {
    const up = rows.map((r) => fold(textOf(g, r, c))), full = up.filter(Boolean)
    if (full.length < 2 || full.length === rows.length || !full.every((v) => at.has(v))) continue
    // jamais de boucle : « A sous B » et « B sous A »
    if (up.every((v) => { let k = v, n = 0; while (k && n++ <= rows.length) k = up[at.get(k)!]; return n <= rows.length })) return c
  }
  return -1
}

// ---------------------------------------------------------------- formes possibles
const NAMES: Record<View, string> = { deux: 'Les deux', sch: 'Schéma', cfg: 'Config', fic: 'Fiches', etat: 'Par état', gr: 'Graphique', cal: 'Calendrier', org: 'Organigramme' }
export function shapesOf(s: Seen): { view: View; label: string }[] {
  const { g, d } = s, out: View[] = []
  if (!s.o.modern || !g.header || merged(g)) return []
  const all: Seen = { ...s, d: { ...d, off: g.cells.map(() => false) } }, rows = lines(all), net = isNetwork(d), state = d.roles.indexOf('etat'), date = d.roles.indexOf('date')
  if (rows.length < 2) return []
  if (net && canDraw(all)) { out.push('deux', 'sch'); if (canConfigure(all)) out.push('cfg') }
  if (!net && g.width > 2) out.push('fic')
  if (state >= 0 && /^(etat|statut|status|avancement)/.test(fold(columnTitle(s, state))) && statesOf(g, state).length < 8) out.push('etat')
  if (chartOf(all)) out.push('gr')
  if (date >= 0 && !net && !measures(all).some((_, i, L) => L.length === g.width - 1) && rows.some((r) => dayOf(s, r, date) !== null)) out.push('cal')
  if (parentColumn(all) >= 0) out.push('org')
  return out.map((view) => ({ view, label: NAMES[view] }))
}
/** la forme à montrer : celle qui a été choisie, si le tableau s'y prête encore ; sinon le tableau */
/** le tableau se voit encore (« Les deux » le garde, avec son schéma dessous) */
export const keepsTable = (v: View | null) => !v || v === 'deux'
export const viewOf = (s: Seen): View | null => (s.o.view && shapesOf(s).some((x) => x.view === s.o.view) && (s.o.view !== 'gr' || chartOf(s)) ? s.o.view : null)
