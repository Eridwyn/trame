/**
 * Le fil : où vit AUSSI la valeur d'une case. Les autres notes (texte, listes, commandes, tableaux), le reste de la
 * note ouverte et les étiquettes des schémas. Fonctions pures : rien n'est écrit ici (voir change.ts).
 */
import type { JSONContent } from '@tiptap/core'
import { decimals, device, eur, fold, isIp, isPrice, num } from '../editor/table/values'
import { blurredCells, isSecret } from '../secret/mask'
import type { Role } from '../editor/table/options'

// ---------------------------------------------------------------- la valeur suivie
export interface Motif {
  re: RegExp
  /** ce qui peut toucher la valeur sans que ce soit elle (« 10.0.0.1 » dans « 10.0.0.12 ») */
  before: RegExp
  after: RegExp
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
  for (const x of text.matchAll(m.re)) if (!m.before.test(text.slice(0, x.index)) && !m.after.test(text.slice(x.index + x[0].length))) out.push({ at: x.index, size: x[0].length })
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
  /** texte entier du bloc : s'il a changé depuis, on n'y touche pas */
  block: string
  /** la ligne montrée, et la valeur dedans */
  line: string
  from: number
  /** décoché d'office : pourquoi */
  why: string
  /** montré, mais pas changé d'ici (étiquette d'un schéma) */
  fixed: boolean
}
export interface Origin {
  note: string
  /** case de départ : son tableau, puis sa rangée et son rang */
  path: number[]
  /** nom de la ligne (« SW-02 »), et s'il s'agit de la case elle-même */
  me: string
  isKey: boolean
  /** autres noms du même tableau : une ligne qui parle de l'un d'eux n'est sans doute pas la bonne */
  others: string[]
}
/** Texte d'un bloc (sans ce qui y est flouté), une position par caractère, comme les positions de l'éditeur : une image ou un lien de note compte pour un. */
export const HOLE = '\uFFFC'
export const blockText = (n: JSONContent) => (n.content ?? []).map((c) => (c.type === 'text' ? (isSecret(c) ? HOLE.repeat(c.text?.length ?? 0) : c.text ?? '') : c.type === 'hardBreak' ? '\n' : HOLE)).join('')
export const isTextBlock = (n: JSONContent) => n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock'

const MONTHS = 'janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre'
const DATED_LINE = new RegExp(`^\\W*(?:le |du )?(?:\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|\\d{4}-\\d\\d-\\d\\d|\\d{1,2}(?:er)? (?:${MONTHS}))\\b`)
const DATED_TITLE = new RegExp(`\\b\\d{1,2}(?:er)? (?:${MONTHS})\\b|\\b\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4}\\b|\\b\\d{4}-\\d\\d-\\d\\d\\b`)
const has = (text: string, name: string) => name.length > 1 && new RegExp(`(?<![\\p{L}\\p{N}_-])${rx(name)}(?![\\p{L}\\p{N}_])(?!-[\\p{L}\\p{N}])`, 'iu').test(text)
const machine = (text: string, me: string) => (text.match(/[\p{L}][\p{L}\p{N}]*(?:[-_][\p{L}\p{N}]+)+|[\p{L}]{2,}\d{1,3}\b/gu) ?? []).find((w) => device(w) !== null && w.toLowerCase() !== me.toLowerCase())

/** pourquoi un endroit n'est pas coché d'avance ; '' : il l'est */
function doubt(m: Motif, o: Origin, title: string, line: string, around: string): string {
  if (DATED_LINE.test(fold(line))) return 'Ligne datée : peut-être à garder telle quelle.'
  if (DATED_TITLE.test(fold(title))) return 'Note datée : peut-être à garder telle quelle.'
  if (o.isKey || m.kind === 'code' || m.kind === 'phone' || (o.me && has(around, o.me))) return ''
  const other = o.others.find((n) => has(around, n)) ?? (m.kind === 'ip' ? machine(around, o.me) : undefined)
  if (other) return `Cette ligne parle de ${other}.`
  return m.kind === 'price' ? (o.me ? `Même prix, mais rien ne parle de ${o.me}.` : 'Même prix, peut-être autre chose.') : ''
}
const startsWith = (path: number[], head: number[]) => head.every((x, i) => path[i] === x)
const svgOf = (src: unknown): string => {
  if (typeof src !== 'string') return ''
  const i = src.indexOf(',')
  try { return src.slice(0, i).includes('base64') ? new TextDecoder().decode(Uint8Array.from(atob(src.slice(i + 1)), (c) => c.charCodeAt(0))) : decodeURIComponent(src.slice(i + 1)) } catch { return '' /* dessin illisible : rien à montrer */ }
}
const plain = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')

/** tous les endroits d'une note */
export function placesIn(note: { id: string; title: string; doc: JSONContent }, m: Motif, o: Origin): Place[] {
  const out: Place[] = [], own = note.id === o.note, held = new Set<JSONContent>(), title = note.title || 'Sans titre'
  const add = (kind: Place['kind'], path: number[], block: string, around: string | null, fixed = false) => {
    for (const h of hits(m, block)) {
      const a = block.lastIndexOf('\n', h.at - 1) + 1, z = block.indexOf('\n', h.at + h.size), line = block.slice(a, z < 0 ? undefined : z)
      const why = fixed ? 'À changer dans le schéma.' : doubt(m, o, title, line, around ?? line)
      out.push({ note: note.id, title, kind, path, at: h.at, size: h.size, block, line, from: h.at - a, why, fixed })
    }
  }
  const walk = (n: JSONContent, path: number[], row: string | null) => {
    if (own && path.length === o.path.length && startsWith(path, o.path)) return
    if (isTextBlock(n)) {
      const text = blockText(n)
      if (n.type === 'codeBlock') add('Commande', path, text, text)
      // le même prix sur une autre ligne du même tableau : sans rapport
      else if (!(own && m.kind === 'price' && row !== null && startsWith(path, o.path.slice(0, -2)) && !has(row, o.me))) add(row === null ? 'Texte' : 'Tableau', path, text, row)
      return
    }
    if (n.type === 'drawing') {
      const seen = new Set<string>()
      for (const x of svgOf(n.attrs?.src).matchAll(/<text[^>]*>([^<]*)<\/text>/g)) { const t = plain(x[1]); if (!seen.has(t)) { seen.add(t); add('Schéma', path, t, t, true) } }
      return
    }
    // une case d'une colonne floutée ne se montre pas ici, pas même comme ligne d'à côté
    if (n.type === 'table') for (const c of blurredCells(n)) held.add(c)
    if (held.has(n)) return
    n.content?.forEach((c, i) => walk(c, [...path, i], n.type === 'tableRow' ? rowText(n, held) : row))
  }
  walk(note.doc, [], null)
  return out
}
const deep = (n: JSONContent): string => (isTextBlock(n) ? blockText(n) : (n.content ?? []).map(deep).join(' '))
const rowText = (n: JSONContent, held: ReadonlySet<JSONContent>) => (n.content ?? []).filter((c) => !held.has(c)).map(deep).join(' · ')
export const MAX_PLACES = 300
