/**
 * Le fil : où vit AUSSI la valeur d'une case. Les autres notes (texte, listes, commandes, tableaux), le reste de la
 * note ouverte et les schémas (leurs fiches, zones et textes). Fonctions pures : rien n'est écrit ici (voir change.ts).
 */
import type { JSONContent } from '@tiptap/core'
import { decimals, device, eur, fold, isIp, isPrice, num } from '../editor/table/values'
import { blurredCells, isSecret } from '../secret/mask'
import { bodyOf, inkBlurred } from '../secret/ink'
import { dataOf } from '../drawing/net/read'
import { isMask } from '../drawing/net/blur'
import { slotsOf } from '../drawing/net/rewrite'
import type { Role } from '../editor/table/options'

// ---------------------------------------------------------------- la valeur suivie
export interface Motif {
  re: RegExp
  /** ce qui peut toucher la valeur sans que ce soit elle (« 10.0.0.1 » dans « 10.0.0.12 ») */
  before: RegExp
  after: RegExp
  /** le bout trouvé convient-il ? (une adresse d'un réseau) */
  ok?(found: string): boolean
  /** bout de texte, plié comme l'index de recherche, que contient forcément une note concernée */
  needle: string
  /** la partie suivie de ce qu'on a écrit dans la case (une adresse sans son masque) ; null : plus la même sorte de valeur */
  part(x: string): string | null
  /** « Cette adresse », « Ce prix »… */
  label: string
  kind: 'ip' | 'price' | 'phone' | 'name' | 'code'
}
const rx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PHONE = /^(?:\+33|0)[\s.]?\d(?:[\s.-]?\d\d){4}$/, MAC = /^[\da-f]{2}([:-])(?:[\da-f]{2}\1){4}[\da-f]{2}$/i, MAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i
/** référence ou numéro de série : lettres et chiffres mêlés, d'un seul tenant */
const SERIAL = /^(?=.*\d)(?=.*[a-z])[a-z\d][a-z\d._/-]{6,}$/i
const word = (v: string, label: string, kind: Motif['kind']): Motif => ({ re: new RegExp(rx(v).replace(/\s+/g, '\\s+'), 'giu'), before: /[\p{L}\p{N}_-]$/u, after: /^[\p{L}\p{N}_]|^-[\p{L}\p{N}]/u, needle: fold(v).split(' ')[0], part: (x) => x.trim().replace(/\s+/g, ' ') || null, label, kind })
/** un nom qui ne désigne qu'une chose : « SW-02 », « Epson EB-W51 », « Salle B204 », mais ni « Réunion » ni « Pommes » */
const distinct = (v: string) => v.length > 4 && !/^[\d\s.,/€%-]+$/.test(v) && v.length < 80 && (/\p{L}.*\d|\d.*\p{L}/u.test(v) || v.trim().split(/\s+/).filter((w) => w.length > 2).length > 1)

/** « 10 », « oui », un état, une date ou un VLAN ne sont pas suivis : ils sont partout, et n'y veulent pas dire la même chose */
export function motifOf(role: Role | null, value: string, isKey: boolean): Motif | null {
  const v = value.trim()
  if (!v || v.includes('\n')) return null
  if (isIp(v)) {
    const ip = v.split('/')[0]
    if (/^(0|127|255)\./.test(ip)) return null
    return { re: new RegExp(rx(ip), 'g'), before: /[\d.]$/, after: /^\d|^\.\d/, needle: ip, part: (x) => (isIp(x) ? x.trim().split('/')[0] : null), label: 'Cette adresse', kind: 'ip' }
  }
  if (role === 'prix') {
    const n = isPrice(v) ? num(v) : null
    if (n === null || n < 10) return null
    const [whole, cents] = n.toFixed(2).split('.'), first = whole.length % 3 || 3
    const groups = [whole.slice(0, first), ...(whole.slice(first).match(/\d{3}/g) ?? [])]
    // avec son signe seulement : « 1 290 » tout seul peut être n'importe quoi
    const re = new RegExp(groups.join('[\\s\u00a0\u202f.]?') + (cents === '00' ? '(?:[.,]00)?' : '[.,]' + cents.replace(/0$/, '0?')) + '[\\s\u00a0\u202f]?(?:€|euros?)', 'gi')
    return { re, before: /\d[\s\u00a0\u202f]?$|[.,]$/, after: /^[\p{L}\p{N}]/u, needle: groups[0], part: (x) => { const m = isPrice(x) ? num(x) : null; return m === null ? null : eur(m, decimals(x)) }, label: 'Ce prix', kind: 'price' }
  }
  if (PHONE.test(v)) return { re: new RegExp([...v.replace(/[\s.-]/g, '')].map(rx).join('[\\s.\u00a0-]?'), 'g'), before: /\d$/, after: /^\d/, needle: v.replace(/[\s.-].*/, '').slice(0, 2), part: (x) => (PHONE.test(x.trim()) ? x.trim() : null), label: 'Ce numéro', kind: 'phone' }
  if (role === 'nom') return v.length > 2 && !/^\d+$/.test(v) ? word(v, 'Cet équipement', 'name') : null
  if (role === 'qui') return /\p{L}\s+\p{L}/u.test(v) ? word(v, 'Ce nom', 'name') : null
  if (role && role !== 'texte') return null
  if (MAC.test(v) || MAIL.test(v)) return word(v, MAIL.test(v) ? 'Cette adresse mail' : 'Cette adresse MAC', 'code')
  if (isKey && distinct(v)) return word(v, device(v) ? 'Cet équipement' : 'Ce nom', 'name')
  return SERIAL.test(v) && !/^https?:|^www\./i.test(v) ? word(v, 'Cette référence', 'code') : null
}
/** les deux valeurs se suivent-elles ? ce qu'il faut écrire à la place, ou null (rien n'a vraiment changé) */
export function replacement(m: Motif, old: string, now: string): string | null {
  const a = m.part(old), b = m.part(now)
  return a === null || b === null || a === b ? null : b
}
export function hits(m: Motif, text: string): { at: number; size: number }[] {
  const out: { at: number; size: number }[] = []
  for (const x of text.matchAll(m.re)) if (m.ok?.(x[0]) !== false && !m.before.test(text.slice(0, x.index)) && !m.after.test(text.slice(x.index + x[0].length))) out.push({ at: x.index, size: x[0].length })
  return out
}

// ---------------------------------------------------------------- les endroits
export interface Place {
  note: string
  title: string
  kind: 'Texte' | 'Commande' | 'Tableau' | 'Schéma'
  /** place du bloc dans le document (rang à chaque niveau), et de la valeur dans son texte */
  path: number[]
  at: number
  size: number
  /** texte entier du bloc, flouté compris : s'il a changé depuis, on n'y touche pas */
  block: string
  /** la ligne montrée, et la valeur dedans */
  line: string
  from: number
  /** décoché d'office : pourquoi */
  why: string
  /** montré, mais pas changé d'ici (image d'un schéma dont les données manquent) */
  fixed: boolean
  /** schéma : où la valeur est rangée dans ses données ; `block` est alors cette valeur entière */
  ink?: string[]
  /** la machine à qui est cette adresse, quand l'endroit le dit */
  who?: string
  /** ce qui la remplace ici, quand ce n'est pas partout la même chose */
  to?: string
  /** floutée à cet endroit : `line` la tait, `block` la garde (pour l'écrire, jamais pour la montrer) */
  secret?: true
  /** à cacher dans le fil : floutée ici, ou là d'où l'on part */
  veil?: true
  /** adresse d'une fiche : son masque, rangé à part ; et ce qu'il devient, si on le change avec elle */
  mask?: { key: string; value: string; to?: string }
}
export interface Origin {
  note: string
  /** case de départ : son tableau, puis sa rangée et son rang ; sinon le bloc de texte, ou le schéma */
  path: number[]
  /** parti d'une phrase ou d'une commande : place de la valeur dans le bloc. Parti d'un schéma : null (les adresses de ses fiches viennent d'y être écrites) */
  at?: number | null
  /** nom de la ligne (« SW-02 »), et s'il s'agit de la case elle-même */
  me: string
  isKey: boolean
  /** autres noms du même tableau : une ligne qui parle de l'un d'eux n'est sans doute pas la bonne */
  others: string[]
}
/** Texte d'un bloc (sans ce qui y est flouté), une position par caractère, comme les positions de l'éditeur : une image ou un lien de note compte pour un. */
export const HOLE = '\uFFFC'
export const blockText = (n: JSONContent) => (n.content ?? []).map((c) => (c.type === 'text' ? (isSecret(c) ? HOLE.repeat(c.text?.length ?? 0) : c.text ?? '') : c.type === 'hardBreak' ? '\n' : HOLE)).join('')
/** le même, tout entier : pour chercher et pour écrire, jamais pour montrer */
export const rawText = (n: JSONContent) => (n.content ?? []).map((c) => (c.type === 'text' ? c.text ?? '' : c.type === 'hardBreak' ? '\n' : HOLE)).join('')
export const isTextBlock = (n: JSONContent) => n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock'

const MONTHS = 'janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre'
const DATED_LINE = new RegExp(`^\\W*(?:le |du )?(?:\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|\\d{4}-\\d\\d-\\d\\d|\\d{1,2}(?:er)? (?:${MONTHS}))\\b`)
const DATED_TITLE = new RegExp(`\\b\\d{1,2}(?:er)? (?:${MONTHS})\\b|\\b\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4}\\b|\\b\\d{4}-\\d\\d-\\d\\d\\b`)
const has = (text: string, name: string) => name.length > 1 && new RegExp(`(?<![\\p{L}\\p{N}_-])${rx(name)}(?![\\p{L}\\p{N}_])(?!-[\\p{L}\\p{N}])`, 'iu').test(text)
const machine = (text: string, me: string) => (text.match(/[\p{L}][\p{L}\p{N}]*(?:[-_][\p{L}\p{N}]+)+|[\p{L}]{2,}\d{1,3}\b/gu) ?? []).find((w) => device(w) !== null && w.toLowerCase() !== me.toLowerCase())

const DATED = 'Note datée : peut-être à garder telle quelle.'
/** compte rendu : sa première ligne commence par une date. Le changer à moitié serait pire que tout laisser. */
function datedNote(doc: JSONContent): boolean {
  for (const n of doc.content ?? []) {
    if (!isTextBlock(n)) return false
    const t = blockText(n).trim()
    if (t) return DATED_LINE.test(fold(t))
  }
  return false
}
/** pourquoi un endroit n'est pas coché d'avance ; '' : il l'est */
function doubt(m: Motif, o: Origin, title: string, line: string, around: string): string {
  if (DATED_LINE.test(fold(line))) return 'Ligne datée : peut-être à garder telle quelle.'
  if (DATED_TITLE.test(fold(title))) return DATED
  if (o.isKey || (o.at !== undefined && !o.me && m.kind === 'ip') || m.kind === 'code' || m.kind === 'phone' || (o.me && has(around, o.me))) return ''
  const other = o.others.find((n) => has(around, n)) ?? (m.kind === 'ip' ? machine(around, o.me) : undefined)
  if (other) return `Cette ligne parle de ${other}.`
  return m.kind === 'price' ? (o.me ? `Même prix, mais rien ne parle de ${o.me}.` : 'Même prix, peut-être autre chose.') : ''
}
const startsWith = (path: number[], head: number[]) => head.every((x, i) => path[i] === x)
const svgOf = (src: unknown): string => (typeof src === 'string' ? bodyOf(src) ?? '' : '')
const plain = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')

/** ce que l'image d'un schéma montre, ligne par ligne */
export const drawnText = (src: unknown) => [...svgOf(src).matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((x) => plain(x[1]))

/** tous les endroits d'une note ; `all` : ceux qui sont floutés aussi, signalés par `secret` */
export function placesIn(note: { id: string; title: string; doc: JSONContent }, m: Motif, o: Origin, all = false): Place[] {
  const out: Place[] = [], own = note.id === o.note, loose = o.at !== undefined, held = new Set<JSONContent>(), title = note.title || 'Sans titre', dated = datedNote(note.doc)
  interface More { fixed?: boolean; ink?: string[]; lead?: string; tail?: string; who?: string; mask?: Place['mask']; /** le même texte, sans ce qui y est flouté */ shown?: string }
  const add = (kind: Place['kind'], path: number[], block: string, around: string | null, x: More = {}) => {
    const L = hits(m, block), shown = x.shown ?? block, start = own && loose && !x.ink && path.length === o.path.length && startsWith(path, o.path)
    for (const h of L) {
      if (start && h.at === o.at) continue
      const secret = shown.slice(h.at, h.at + h.size) !== block.slice(h.at, h.at + h.size)
      if (secret && !all) continue
      const said = secret ? shown.slice(0, h.at) + HOLE.repeat(h.size) + shown.slice(h.at + h.size) : shown
      const a = said.lastIndexOf('\n', h.at - 1) + 1, z = said.indexOf('\n', h.at + h.size), text = said.slice(a, z < 0 ? undefined : z), lead = x.lead ?? '', line = lead + text + (x.tail ?? '')
      const why = x.fixed ? 'À changer dans le schéma.' : doubt(m, o, title, line, around ?? line) || (dated ? DATED : '')
      // la première adresse d'une ligne est celle de la machine nommée ; les suivantes sont souvent sa passerelle
      const first = m.kind === 'ip' && !secret && !x.ink && !/(?:\d{1,3}\.){3}\d{1,3}/.test((kind === 'Tableau' ? around! : line).split(block.slice(h.at, h.at + h.size))[0])
      const who = x.ink ? x.who : first ? (kind === 'Tableau' ? around!.split(' · ')[0].trim().replace(/^[\d./]+$/, '') : kind === 'Texte' ? machine(line, '') : '') : ''
      out.push({ note: note.id, title, kind, path, at: h.at, size: h.size, block, line, from: lead.length + h.at - a, why, fixed: !!x.fixed, ...(x.ink ? { ink: x.ink } : {}), ...(who ? { who } : {}), ...(x.mask ? { mask: x.mask } : {}), ...(secret ? { secret } : {}) })
    }
  }
  const drawing = (src: unknown, path: number[]) => {
    const d = typeof src === 'string' ? dataOf(src, true) : null
    if (!d) { for (const t of new Set(drawnText(src))) add('Schéma', path, t, t, { fixed: true }); return }
    for (const s of slotsOf(d, d.els.some(isMask) ? drawnText(src).join('\n') : '', all)) {
      const mine = (s.who || s.hid) && s.keys[0].endsWith('.ip'), loud = /\.(s|note|desc|lm|lb|role)$/.test(s.keys[0])
      if (mine && own && o.at === null && path.join() === o.path.join()) continue
      add('Schéma', path, s.value, mine ? s.who : loud ? null : '', { ink: s.keys, lead: s.lead, tail: s.tail, who: mine ? s.who : '', mask: s.mask, ...(s.hid ? { shown: HOLE.repeat(s.value.length) } : {}) })
    }
  }
  const walk = (n: JSONContent, path: number[], row: string | null, shut = false) => {
    if (own && !loose && path.length === o.path.length && startsWith(path, o.path)) return
    if (isTextBlock(n)) {
      const text = rawText(n), shown = shut ? HOLE.repeat(text.length) : blockText(n), name = shut ? row?.split(' · ')[0].trim() : ''
      if (n.type === 'codeBlock') add('Commande', path, text, shown, { shown })
      // le même prix sur une autre ligne du même tableau : sans rapport
      else if (!(own && !loose && m.kind === 'price' && row !== null && startsWith(path, o.path.slice(0, -2)) && !has(row, o.me))) add(row === null ? 'Texte' : 'Tableau', path, text, row, { shown, ...(name ? { lead: name + ' · ' } : {}) })
      return
    }
    if (n.type === 'drawing') { drawing(n.attrs?.src, path); return }
    // une case d'une colonne floutée ne se montre pas ici, pas même comme ligne d'à côté
    if (n.type === 'table') for (const c of blurredCells(n)) held.add(c)
    if (held.has(n)) { if (!all) return; shut = true }
    n.content?.forEach((c, i) => walk(c, [...path, i], n.type === 'tableRow' ? rowText(n, held) : row, shut))
  }
  walk(note.doc, [], null)
  return out
}
const deep = (n: JSONContent): string => (isTextBlock(n) ? blockText(n) : (n.content ?? []).map(deep).join(' '))
const rowText = (n: JSONContent, held: ReadonlySet<JSONContent>) => (n.content ?? []).filter((c) => !held.has(c)).map(deep).join(' · ')
/** tout ce qui est flouté dans une note, texte par texte : pour savoir s'il faut y chercher, jamais pour le montrer */
export function secretTexts(doc: JSONContent): string[] {
  const out: string[] = []
  const walk = (n: JSONContent, shut: boolean) => {
    if (isTextBlock(n)) { if (shut || n.content?.some(isSecret)) out.push(rawText(n)); return }
    if (n.type === 'drawing') { const d = inkBlurred(n.attrs?.src) ? dataOf(n.attrs!.src as string, true) : null; if (d) for (const s of slotsOf(d, d.els.some(isMask) ? drawnText(n.attrs!.src).join('\n') : '', true)) if (s.hid) out.push(s.value); return }
    const held = n.type === 'table' ? blurredCells(n) : null
    for (const c of n.content ?? []) if (held?.size) for (const x of c.content ?? []) walk(x, shut || held.has(x)); else walk(c, shut)
  }
  walk(doc, false)
  return out
}
export const MAX_PLACES = 300

// ---------------------------------------------------------------- une valeur changée au fil d'un texte
/** ce qui se reconnaît dans une phrase ou une commande : une valeur qui ne désigne qu'une chose */
const TOKENS: [RegExp, Role | null][] = [
  [/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?(?!\d|\.\d)/g, 'ip'],
  [/(?<![\da-f:-])[\da-f]{2}([:-])(?:[\da-f]{2}\1){4}[\da-f]{2}(?![\da-f:-])/gi, null],
  [/[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}/gi, null],
  [/(?<![\d+])(?:\+33|0)[\s.]?\d(?:[\s.-]?\d\d){4}(?!\d)/g, null],
  [/(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f.]?\d{3})*(?:,\d{1,2})?[ \u00a0\u202f]?€/g, 'prix'],
  [/(?<![\p{L}\p{N}_-])\p{L}[\p{L}\p{N}]*(?:[-_][\p{L}\p{N}]+)+(?![\p{L}\p{N}_-])/gu, 'nom'],
]
const fits = (role: Role | null, v: string) => (role === 'ip' ? v.split('/')[0].split('.').every((x) => Number(x) < 256) && Number(v.split('/')[1] ?? 0) <= 32 : role !== 'nom' || (/\d/.test(v) && device(v) !== null))
export interface Token { at: number; text: string; role: Role | null }
/** la valeur à cet endroit d'un texte (`a` à `b` compris) */
export function tokenAt(s: string, a: number, b = a): Token | null {
  for (const [re, role] of TOKENS) for (const x of s.matchAll(re)) if (x.index <= a && x.index + x[0].length >= b && fits(role, x[0])) return { at: x.index, text: x[0], role }
  return null
}
/** la valeur changée entre deux états d'un même texte ; null : autre chose a bougé, ou ce n'est pas une valeur qu'on suit */
export function changedToken(a: string, b: string): { old: string; now: string; at: number; role: Role | null } | null {
  let p = 0, s = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  const x = tokenAt(a, p, a.length - s), y = x && tokenAt(b, p, b.length - s)
  return x && y && x.at === y.at && x.role === y.role && x.text !== y.text ? { old: x.text, now: y.text, at: y.at, role: y.role } : null
}
/** de quoi suivre une valeur lue dans un texte (sans ce qui y est flouté) : de quelle machine parle la ligne */
export function textOrigin(note: string, path: number[], block: string, t: Token): { origin: Origin; motif: Motif } | null {
  const motif = motifOf(t.role, t.text, t.role === 'nom')
  if (!motif) return null
  const a = block.lastIndexOf('\n', t.at - 1) + 1, z = block.indexOf('\n', t.at), line = block.slice(a, z < 0 ? undefined : z), name = t.role === 'nom'
  return { motif, origin: { note, path, at: t.at, me: name ? t.text : machine(line, '') ?? '', isKey: name, others: [] } }
}
