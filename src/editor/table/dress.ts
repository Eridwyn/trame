/**
 * L'habit d'un tableau : ce que chaque case montre, d'après le titre et le contenu de sa colonne. Le texte de la
 * note ne change jamais. Fonction pure, partagée par l'éditeur (extension.ts) et par le PDF et la page partagée
 * (export.ts) : les trois montrent la même chose.
 */
import { columnKeys, readOptions, type Role, type TableOptions } from './options'
import { BAR, isSecretTitle } from '../../secret/words'
import { compare, decimals, device, eur, fold, fullDate, hue, initials, isIp, isPort, isPrice, isTick, isUntick, mood, num, sayDate, toDate, today } from './values'

export interface GridCell {
  text: string
  head: boolean
  rows: number
  cols: number
  /** un seul paragraphe de texte : le seul contenu qu'on habille */
  plain: boolean
  /** place dans le document : rangée, et rang dans la rangée */
  row: number
  index: number
  /** texte à montrer quand un passage de la case est flouté */
  open?: string
  /** case d'une colonne floutée, une fois `maskGrid` passé */
  secret?: boolean
}
export interface Grid { cells: (GridCell | null)[][]; width: number; height: number; header: boolean }

/** range les cases (rangée par rangée, comme dans le document) dans une grille : une case fusionnée est à chacune de ses places */
export function gridOf(rows: Omit<GridCell, 'row' | 'index'>[][]): Grid {
  const cells: (GridCell | null)[][] = rows.map(() => [])
  rows.forEach((list, r) => {
    let c = 0
    list.forEach((cell, index) => {
      while (cells[r][c]) c++
      const g: GridCell = { ...cell, row: r, index }
      for (let y = 0; y < cell.rows && r + y < rows.length; y++) for (let x = 0; x < cell.cols; x++) cells[r + y][c + x] = g
      c += cell.cols
    })
  })
  const width = Math.max(0, ...cells.map((r) => r.length))
  for (const r of cells) for (let c = 0; c < width; c++) r[c] ??= null
  return { cells, width, height: rows.length, header: rows.length > 1 && rows[0].length > 0 && rows[0].every((c) => c.head) }
}

const TITLES: [Role, RegExp, (x: string) => boolean][] = [
  ['prix', /^(prix|cout|montant|tarif|budget|total|depense)\b/, isPrice],
  ['qte', /^(qte|quantite|nombre|nb)\b/, (x) => /^\d+$/.test(x)],
  ['date', /^(date|echeance|pour le|quand|debut|fin|livraison)\b/, (x) => toDate(x) !== null],
  // ni « Jour » (un emploi du temps écrit « lundi »), ni « Commande » (une colonne de commandes à taper)
  ['fait', /^(fait|ok|paye|recu|teste|essaye|vu|lu|present|valide|termine|livre)e?s? ?\??$/, (x) => isTick(x) || isUntick(x)],
  ['qui', /^(qui|personne|responsable|assigne)\b/, (x) => !/[\d@]|^www\./.test(x) && x.length < 28],
  ['ip', /^(ip|adresse ip)\b/, isIp],
]
/** une autre unité que l'euro dans le titre : « Prix ($) », « Budget (h) », « Total heures »… ne sont pas des prix en euros */
const otherUnit = (t: string) => /[$£%]|\b(chf|usd|gbp|k€)|k€/.test(t) || /\((?:h|heures?|kcal|pts?|points?|kg|km|jours?|min|minutes?|kwh|go|mo)\)/.test(t) || (/^(budget|total|depense|montant)\b/.test(t) && /\b(h|heures?|kcal|pts|points?|kg|km|jours?|minutes?)\b/.test(t))
/** titres d'un emploi du temps : « Lu » entre « Di » et « Ma » est un lundi */
const WEEKDAY = /^(ma|me|je|ve|sa|di|mar|mer|jeu|ven|sam|dim)$/
export const isHead = (g: Grid, r: number) => g.header && r === 0
const bodyRows = (g: Grid) => g.cells.map((_, r) => r).slice(g.header ? 1 : 0)
const textAt = (g: Grid, r: number, c: number) => g.cells[r][c]?.text.trim() ?? ''
export const titlesOf = (g: Grid) => Array.from({ length: g.width }, (_, c) => (g.header ? textAt(g, 0, c) : ''))

/**
 * Colonnes floutées : choisies à la main, ou reconnues à leur titre (« Mot de passe »). Une colonne choisie qu'on ne
 * retrouve plus (titre changé sur un appareil pas à jour) : on ne sait pas laquelle c'était, tout reste flouté.
 */
export function blurredColumns(g: Grid, o: TableOptions): boolean[] {
  const titles = titlesOf(g)
  if (!o.blur.size && !(o.modern && titles.some(isSecretTitle))) return titles.map(() => false)
  const keys = columnKeys(titles), lost = lostBlur(g, o)
  return keys.map((k, c) => o.blur.has(k) || (!o.clear.has(k) && (lost || (o.modern && isSecretTitle(titles[c])))))
}
export const lostBlur = (g: Grid, o: TableOptions) => { if (!o.blur.size) return false; const keys = columnKeys(titlesOf(g)); return [...o.blur].some((k) => !keys.includes(k)) }

/** la même grille, chaque donnée floutée remplacée : tout ce qui MONTRE un tableau part de celle-ci */
export function maskGrid(g: Grid, o: TableOptions): Grid {
  const off = blurredColumns(g, o), any = off.some(Boolean)
  if (!any && !g.cells.some((r) => r.some((c) => c?.open !== undefined))) return g
  const made = new Map<GridCell, GridCell>()
  const cells = g.cells.map((row, r) => row.map((x, c) => {
    if (!x) return x
    let m = made.get(x) ?? x
    if (any && off[c] && !isHead(g, r) && !m.secret && (x.text.trim() || !x.plain)) m = { ...x, text: BAR, plain: true, secret: true }
    else if (m === x && x.open !== undefined) m = { ...x, text: x.open }
    if (m !== x) made.set(x, m)
    return m
  }))
  // une case fusionnée peut être vue d'abord par une colonne qui n'est pas floutée
  return { ...g, cells: cells.map((row, r) => row.map((_, c) => { const x = g.cells[r][c]; return x && (made.get(x) ?? x) })) }
}

/** le rôle de chaque colonne : choisi à la main, sinon lu dans le titre ET confirmé par le contenu */
export function rolesOf(whole: Grid, o: TableOptions): (Role | null)[] {
  const g = maskGrid(whole, o), titles = titlesOf(g), keys = columnKeys(titles), blurred = blurredColumns(g, o)
  const guess = titles.map((title, c): Role | 'nom?' | null => {
    const set = o.roles.get(keys[c])
    if (blurred[c]) return null
    if (set) return set
    const all = bodyRows(g).map((r) => textAt(g, r, c)).filter(Boolean), t = fold(title)
    const most = (f: (x: string) => boolean, part = 0.6) => all.length > 0 && all.filter(f).length >= all.length * part
    if (/\bversion\b/.test(t)) return null
    if (most(isIp)) return 'ip'
    if (most(isPort)) return 'port'
    if (/\bvlan\b/.test(t) && most((x) => /^\d{1,4}$/.test(x))) return 'vlan'
    // « État » peut aussi être un pays : la colonne n'est habillée que si elle contient des états connus
    if (/^(etat|statut|status|protocol)\b/.test(t)) return !all.length || (most((x) => mood(x) !== '', 0.3) && most((x) => x.length < 28)) ? 'etat' : null
    for (const [role, re, fits] of TITLES) {
      if (!re.test(t) || (all.length && !most(fits))) continue
      if (role === 'prix' && (otherUnit(t) || (/^total$/.test(t) && !all.some((x) => /€/.test(x))))) return 'texte'
      // « Livre » (un livre) n'est pas « Livré » ; « Lu » d'un emploi du temps non plus
      if (role === 'fait' && (/^\s*livres?\b/i.test(title) || (t === 'lu' && titles.some((x) => WEEKDAY.test(fold(x)))))) return null
      return role
    }
    if (most((x) => /€$/.test(x) && isPrice(x), 1)) return 'prix'
    if (all.length > 1 && most((x) => fullDate(x) !== null, 1)) return 'date'
    return most((x) => device(x) !== null) ? 'nom?' : null
  })
  // un nom de machine ne compte que dans un tableau de réseau : ailleurs, « PT-2 » n'est pas un ordinateur
  const net = guess.some((k) => k === 'ip' || k === 'port' || k === 'vlan')
  return guess.map((k, c) => (k === 'texte' && !o.roles.has(keys[c]) ? null : k !== 'nom?' ? k : net || (titles[c] && /^(equipement|machine|poste|materiel|hote|switch)/.test(fold(titles[c]))) ? 'nom' : null))
}

export interface CellDress {
  /** classes de la case */
  cls: string[]
  /** classes et attributs de son paragraphe */
  text: string[]
  data: Record<string, string>
  /** le texte écrit est remplacé à l'affichage par data-alt */
  hide?: boolean
  /** bout de texte en retrait (masque d'une adresse) */
  soft?: [number, number]
}
export interface Progress { label: string; part: number }
export interface Dress {
  roles: (Role | null)[]
  /** habit des cases, dans l'ordre du document */
  cells: CellDress[][]
  /** lignes masquées par un filtre */
  off: boolean[]
  foot: { total: string | null; progress: Progress | null; shown: number; count: number; filtered: boolean }
}
export const COLORS = 8

const finished = (g: Grid, roles: (Role | null)[], r: number) => roles.some((k, c) => (k === 'etat' && mood(textAt(g, r, c)) === 'ok') || (k === 'fait' && isTick(textAt(g, r, c))))

function dressCell(role: Role, v: string, late: boolean, now: number): CellDress {
  const d: CellDress = { cls: ['tr-' + role], text: [], data: {} }
  if (role === 'fait') { if (isTick(v) || isUntick(v)) { d.text.push('tr-box'); d.data = { 'data-on': isTick(v) ? '1' : '0', role: 'img', 'aria-label': isTick(v) ? 'Coché' : 'Pas coché' }; d.hide = !!v }; return d }
  if (!v) return d
  if (role === 'prix' && isPrice(v)) { const t = eur(num(v)!, decimals(v)); if (t !== v) { d.data['data-alt'] = t; d.hide = true } }
  else if (role === 'date') {
    const n = fullDate(v)
    if (n !== null) {
      const t = sayDate(n, { weekday: 'short', day: 'numeric', month: 'short', ...(Math.abs(n - now) > 300 ? { year: 'numeric' } : {}) })
      d.data['data-alt'] = t; d.hide = true
      if (n === now) d.text.push('tr-now'); else if (n < now && late) d.text.push('tr-late')
    }
  } else if (role === 'etat') { d.text.push('tr-chip'); d.data['data-mood'] = mood(v) }
  else if (role === 'vlan' && /^\d{1,4}$/.test(v)) d.text.push('tr-chip', 'tr-c' + ((Math.floor(+v / 10) + +v) % COLORS))
  else if (role === 'ip') { const at = v.indexOf('/'); if (isIp(v) && at > 0) d.soft = [at, v.length] }
  else if (role === 'nom') { const k = device(v); if (k) d.text.push('tr-dev', 'tr-' + k) }
  else if (role === 'qui') { d.text.push('tr-who', 'tr-c' + hue(v, COLORS)); d.data['data-who'] = initials(v) }
  return d
}

/** étiquette d'une valeur dans un filtre */
export const EMPTY_LABEL = '(vide)'

/** lignes masquées : une ligne vide se voit toujours, on est sans doute en train de l'écrire */
export function hiddenRows(g: Grid, o: TableOptions): boolean[] {
  const none = g.cells.map(() => false)
  // une case fusionnée en hauteur serait coupée : pas de filtre
  if (!o.hidden.size || g.cells.some((r) => r.some((c) => c && c.rows > 1))) return none
  const keys = columnKeys(titlesOf(g)), cuts = [...o.hidden].map(([k, v]) => [keys.indexOf(k), new Set(v)] as const).filter(([c]) => c >= 0)
  return g.cells.map((row, r) => !isHead(g, r) && row.some((c) => c?.text.trim()) && cuts.some(([c, off]) => off.has(textAt(g, r, c))))
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`
export const filterNote = (f: Dress['foot']) => `${plural(f.shown, 'ligne', 'lignes')} sur ${f.count}`

function footOf(g: Grid, o: TableOptions, roles: (Role | null)[], off: boolean[]): Dress['foot'] {
  const rows = bodyRows(g), used = rows.filter((r) => g.cells[r].some((c) => c?.text.trim())), seen = used.filter((r) => !off[r])
  const p = roles.indexOf('prix'), q = roles.indexOf('qte'), f = roles.indexOf('fait'), e = roles.indexOf('etat')
  let total: string | null = null, progress: Progress | null = null
  if (p >= 0 && g.header) {
    const title = fold(textAt(g, 0, p)), times = q >= 0 && !/total|montant/.test(title)
    // une ligne « Total » écrite à la main ne se compte pas une deuxième fois
    const lines = seen.filter((r) => !g.cells[r].some((c, i) => i !== p && c && /^(sous[- ]?)?(total|somme)\b/.test(fold(c.text))))
    const counts = (r: number) => isPrice(textAt(g, r, p)) && (!times || !textAt(g, r, q) || num(textAt(g, r, q)) !== null)
    const priced = lines.filter(counts), left = lines.filter((r) => textAt(g, r, p) && !counts(r)).length
    const at = (r: number) => num(textAt(g, r, p))! * (times ? (num(textAt(g, r, q) || '1') ?? 1) : 1)
    if (priced.length > 1 && o.total !== 'no') {
      const sum = Math.round(priced.reduce((a, r) => a + at(r), 0) * 100) / 100
      if (o.total === 'avg') total = `Moyenne ${eur(Math.round((priced.reduce((a, r) => a + num(textAt(g, r, p))!, 0) / priced.length) * 100) / 100)}`
      else if (o.total === 'min') { const low = priced.reduce((a, r) => (num(textAt(g, r, p))! < num(textAt(g, a, p))! ? r : a)); total = `Le moins cher : ${textAt(g, low, p === 0 ? 1 : 0) || eur(num(textAt(g, low, p))!)}` }
      else total = `Total ${eur(sum)}${times ? ', quantités comprises' : ''}`
      if (left) total += ` (${plural(left, 'ligne non comptée', 'lignes non comptées')})`
    }
  }
  if (g.header && seen.length > 1) {
    if (f >= 0) { const n = seen.filter((r) => isTick(textAt(g, r, f))).length; progress = { label: `${textAt(g, 0, f)} : ${n} sur ${seen.length}`, part: n / seen.length } }
    else if (e >= 0 && !roles.includes('port') && !roles.includes('ip')) { const n = seen.filter((r) => mood(textAt(g, r, e)) === 'ok').length; if (n) progress = { label: `${n} sur ${seen.length}`, part: n / seen.length } }
  }
  // lignes cachées déjà retirées (partage) : on dit quand même combien il y en avait
  if (o.seen && o.seen[0] < o.seen[1]) return { total, progress, shown: o.seen[0], count: o.seen[1], filtered: true }
  return { total, progress, shown: seen.length, count: used.length, filtered: off.some(Boolean) }
}

export function dress(whole: Grid, cls: unknown, now = today()): Dress {
  const o = readOptions(cls), g = maskGrid(whole, o), roles = o.modern ? rolesOf(g, o) : [], off = o.modern ? hiddenRows(whole, o) : g.cells.map(() => false)
  const cells: CellDress[][] = g.cells.map(() => [])
  const due = roles.some((k) => k === 'etat' || k === 'fait')
  g.cells.forEach((row, r) => row.forEach((cell, c) => {
    if (!cell || cell.row !== r || cells[r][cell.index]) return
    const role = roles[c]
    cells[r][cell.index] = role && role !== 'texte' && cell.cols === 1 && !cell.secret && cell.open === undefined
      ? isHead(g, r) || cell.head || !cell.plain
        ? { cls: role === 'prix' || role === 'qte' ? ['tr-' + role] : [], text: [], data: {} }
        : dressCell(role, cell.text.trim(), due && !finished(g, roles, r), now)
      : { cls: [], text: [], data: {} }
  }))
  return { roles, cells, off, foot: footOf(g, o, roles, off) }
}

/** les états d'une colonne dans leur ordre naturel ; les trois habituels sont toujours proposés pour une liste de tâches */
export function statesOf(g: Grid, c: number): string[] {
  const list = [...new Set(bodyRows(g).map((r) => textAt(g, r, c)).filter(Boolean))], known = list.map(fold)
  if (!list.length || known.some((x) => /^(a faire|en cours|fait)$/.test(x))) for (const d of ['À faire', 'En cours', 'Fait']) if (!known.includes(fold(d))) list.push(d)
  const rank = { wait: 0, go: 1, '': 1.5, ok: 2, ko: 3 }
  return list.map((v, i) => ({ v, i })).sort((a, b) => rank[mood(a.v)] - rank[mood(b.v)] || a.i - b.i).map((x) => x.v)
}
/** les valeurs différentes d'une colonne, dans l'ordre, avec leur nombre de lignes */
export function valuesOf(g: Grid, c: number): { value: string; count: number }[] {
  const m = new Map<string, number>()
  for (const r of bodyRows(g)) if (g.cells[r].some((x) => x?.text.trim())) m.set(textAt(g, r, c), (m.get(textAt(g, r, c)) ?? 0) + 1)
  return [...m].map(([value, count]) => ({ value, count })).sort((a, b) => +!a.value - +!b.value || compare(a.value, b.value))
}
