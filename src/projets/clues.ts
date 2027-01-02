/**
 * Reconnaître le projet d'une note, sans IA : ce qu'elle contient (adresses, machines, domaines) est comparé à ce qui
 * est déjà rangé. Un indice qui ne départage rien se tait : mieux vaut ne rien proposer que proposer à tort.
 */
import type { JSONContent } from '@tiptap/core'
import { fold } from '../editor/table/values'
import { maskDoc } from '../secret/mask'
import { BAR } from '../secret/words'

export type Kind = 'ip' | 'net' | 'dom' | 'nom' | 'titre'
export interface Clue { k: string; kind: Kind; s: string; at: number }
export interface Line { kind: 'note' | 'tableau' | 'commande' | 'schéma'; s: string }
export interface Item { id: string; p: string | null; t: string; lines: Line[]; clues: Clue[] }
export interface Proof extends Clue { notes: Item[]; also: string[]; cuts: boolean }
export interface Guess { p: string; score: number; proofs: Proof[] }
export interface Decision { state: 'sur' | 'hesite' | 'rien'; list: Guess[] }
export interface Known { f: string; name: string; links: string[] }

const IP = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?!\d|\.\d)/g
const DOMAIN = /\b(?:[a-z\d-]+\.)+(?:local|lan|fr|com|net|org|eu|intra|corp|home)\b/gi
const NAME = /(?<![\p{L}\p{N}_.@/-])\p{L}[\p{L}\p{N}]*(?:[-_][\p{L}\p{N}]+)+(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_.@/-])\p{L}{2,}\d{1,3}(?![\p{L}\p{N}_-])/gu
const MACHINE = /^(srv|serv|serveur|sw|switch|rt|rtr|routeur|r|nas|pc|imp|print|cop|ap|wifi|borne|fw|parefeu|dc|ad|vm|esx|pve|hv|bkp|backup|sonde|cam|tel|box|dns|dhcp|web|sql|bdd|mail|ups|ond)[a-z]*\d*([-_].+)?$/
const COMMON = /^(vlan|win|windows|office|sha|md|aes|ipv|cat|rj|usb|port|raid|wpa|http|tls|smb|gi|fa|te|eth|ens|kb|cve|dhcpv)[-_]?\d/
const BANAL = new Set(['8.8.8.8', '8.8.4.4', '1.1.1.1', '1.0.0.1', '9.9.9.9']), SITES = /(^|\.)(google|microsoft|cisco|github|windows|synology|debian|ubuntu|gmail|outlook|lafibre)\./
const GENERIC = new Set(['client', 'clients', 'projet', 'site', 'infra', 'commune', 'commun', 'cabinet', 'boutique', 'garage', 'agence', 'societe', 'ecole', 'reseau', 'interne', 'maison', 'travail', 'cours', 'divers', 'saint', 'sainte'])
/** réseaux de box, les mêmes partout : l'adresse seule ne prouve pas grand-chose */
const BOX = /^(192\.168\.[01]|10\.0\.0)\./
const W: Record<Kind, number> = { ip: 4, dom: 5, nom: 3, titre: 4, net: 2 }
const weight = (c: Clue) => (c.kind === 'ip' && BOX.test(c.s) ? 2 : W[c.kind])

/** les indices d'un texte, une seule fois chacun */
export function clues(text: string): Clue[] {
  const out = new Map<string, Clue>(), add = (kind: Kind, key: string, s: string, at: number) => { const k = kind + ':' + key; if (!out.has(k)) out.set(k, { k, kind, s, at }) }
  for (const m of text.matchAll(IP)) {
    const o = m.slice(1).map(Number)
    if (o.some((x) => x > 255) || [0, 127, 255].includes(o[0]) || BANAL.has(m[0]) || o[3] === 255) continue
    if (o[3]) add('ip', m[0], m[0], m.index)
    if (!BOX.test(m[0])) add('net', o.slice(0, 3).join('.'), o.slice(0, 3).join('.') + '.x', m.index)
  }
  for (const m of text.matchAll(DOMAIN)) if (!SITES.test(m[0].toLowerCase())) add('dom', m[0].toLowerCase(), m[0], m.index)
  for (const m of text.matchAll(NAME)) { const f = fold(m[0]); if ((/\d/.test(f) || m[0] === m[0].toUpperCase()) && MACHINE.test(f) && !COMMON.test(f)) add('nom', f, m[0], m.index) }
  return [...out.values()]
}

const linesMemo = new WeakMap<JSONContent, Line[]>()
const svgTexts = (src: unknown): string[] => {
  if (typeof src !== 'string') return []
  const i = src.indexOf(',')
  try {
    const svg = src.slice(0, i).includes('base64') ? new TextDecoder().decode(Uint8Array.from(atob(src.slice(i + 1)), (c) => c.charCodeAt(0))) : decodeURIComponent(src.slice(i + 1))
    return [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1].trim()).filter(Boolean)
  } catch { return [] }
}
const flat = (n: JSONContent): string => (n.type === 'text' ? n.text ?? '' : n.type === 'hardBreak' ? '\n' : n.type === 'noteLink' ? n.attrs?.title ?? '' : (n.content ?? []).map(flat).join(''))
/** les lignes d'une note ; ce qui est flouté n'y est jamais */
export function linesOf(doc: JSONContent): Line[] {
  const c = linesMemo.get(doc)
  if (c) return c
  const out: Line[] = [], walk = (n: JSONContent) => {
    if (n.type === 'tableRow') { out.push({ kind: 'tableau', s: (n.content ?? []).map((x) => (x.content ?? []).map(flat).join(' ')).filter(Boolean).join(' · ') }); return }
    if (n.type === 'drawing') { const T = [...new Set(svgTexts(n.attrs?.src))]; T.forEach((t, i) => { const name = clues(t).some((x) => x.kind === 'nom'), ip = T[i + 1] && /^\d+\.\d+\.\d+\.\d+/.test(T[i + 1]) ? T[i + 1] : ''; out.push({ kind: 'schéma', s: name && ip ? `${t} · ${ip}` : t }) }); return }
    if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock') { for (const s of flat(n).split('\n')) if (s.trim()) out.push({ kind: n.type === 'codeBlock' ? 'commande' : 'note', s: s.trim() }); return }
    n.content?.forEach(walk)
  }
  walk(maskDoc(doc)); linesMemo.set(doc, out)
  return out
}
/** cette note a-t-elle déjà été lue, telle qu'elle est ? */
export const isRead = (n: { doc: JSONContent }) => itemMemo.has(n.doc)
const itemMemo = new WeakMap<JSONContent, { t: string; clues: Clue[] }>()
export function itemOf(n: { id: string; title: string; doc: JSONContent }, p: string | null): Item {
  const t = vague(n.title) ? '' : n.title, lines = linesOf(n.doc)
  let m = itemMemo.get(n.doc)
  if (!m || m.t !== t) itemMemo.set(n.doc, m = { t, clues: clues([t, ...lines.map((l) => l.s)].join('\n')) })
  return { id: n.id, p, t: n.title || 'Sans titre', lines, clues: m.clues }
}
export type Index = Map<string, Map<string, Item[]>>
/** indice → projet → notes où il est déjà */
export function indexOf(items: Item[]): Index {
  const m: Index = new Map()
  for (const n of items) if (n.p) for (const c of n.clues) { let q = m.get(c.k); if (!q) m.set(c.k, q = new Map()); const L = q.get(n.p); if (L) L.push(n); else q.set(n.p, [n]) }
  return m
}
/** les mots d'un nom de projet ; « Saint-Malo » compte aussi en entier */
const ownWords = (name: string) => [...fold(name).match(/[a-z\d]+(?:-[a-z\d]+)+/g) ?? [], ...fold(name).split(/[^a-z\d]+/)].filter((w) => w.length > 3 && !GENERIC.has(w))

export function decide(note: Item, projects: Known[], ix: Index, no: ReadonlySet<string> = new Set()): Decision {
  const by = new Map(projects.filter((p) => !no.has(p.f)).map((p) => [p.f, { p: p.f, score: 0, proofs: [] as Proof[] }])), links = new Map(projects.map((p) => [p.f, p.links])), exact = new Set<string>()
  const tell = (c: Clue, where: Map<string, Item[]>) => {
    let P = [...where.keys()].filter((f) => by.has(f))
    // entre projets liés, l'indice appartient à celui où il vit le plus
    P = P.filter((a) => !P.some((b) => b !== a && links.get(a)?.includes(b) && where.get(b)!.length >= 2 * where.get(a)!.length))
    for (const f of P) { const q = by.get(f)!; q.score += weight(c); q.proofs.push({ ...c, notes: where.get(f)!, also: P.filter((x) => x !== f), cuts: P.length === 1 }) }
    return P
  }
  for (const c of note.clues) if (c.kind !== 'net' && ix.has(c.k)) { const P = tell(c, ix.get(c.k)!); if (c.kind === 'ip') P.forEach((f) => exact.add(f + c.s.replace(/\.\d+$/, '.x'))) }
  // le réseau ne compte que si l'adresse exacte n'a pas déjà parlé
  for (const c of note.clues) if (c.kind === 'net' && ix.has(c.k)) { const w = new Map([...ix.get(c.k)!].filter(([f]) => !exact.has(f + c.s))); if (w.size) tell(c, w) }
  const text = [vague(note.t) ? '' : note.t, ...note.lines.map((l) => l.s)].join('\n'), low = fold(text)
  for (const p of projects) {
    const q = by.get(p.f); if (!q) continue
    for (const w of ownWords(p.name)) {
      if (!low.includes(w)) continue // presque toujours : inutile de lire la note mot à mot
      const m = [...text.matchAll(w.includes('-') ? /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+/gu : /[\p{L}\p{N}]+/gu)].find((x) => fold(x[0]) === w && !/[\w-]$/.test(text.slice(0, x.index)) && !/^(-|\.\p{L})/u.test(text.slice(x.index + x[0].length)))
      if (m) { q.score += W.titre; q.proofs.unshift({ k: 'titre:' + w, kind: 'titre', s: m[0], at: m.index, notes: [], also: [], cuts: true }); break }
    }
  }
  const list = [...by.values()].filter((q) => q.score >= 3).sort((a, b) => b.score - a.score)
  if (!list.length) return { state: 'rien', list }
  for (const q of list) q.proofs.sort((a, b) => Number(b.cuts) - Number(a.cuts))
  const near = list.filter((q) => list[0].score - q.score < 2), torn = near.length > 1
  const kept = (torn ? near : list).filter((q) => solid(q, note, ix))
  if (!kept.length || (!torn && kept[0] !== list[0])) return { state: 'rien', list: [] }
  // un choix ne devient jamais une certitude parce que l'autre projet a été écarté
  return { state: torn ? 'hesite' : 'sur', list: kept }
}
/**
 * « SRV1 » existe chez tout le monde. Un nom de machine seul ne vaut rien si la note parle d'un réseau que ce projet
 * n'a pas, ou si ce nom vit déjà dans trois projets.
 */
function solid(g: Guess, note: Item, ix: Index): boolean {
  if (g.proofs.some((p) => p.kind === 'dom' || p.kind === 'titre' || p.kind === 'ip')) return true
  const nets = note.clues.filter((c) => c.kind === 'ip').map((c) => 'net:' + c.s.replace(/\.\d+$/, ''))
  if (nets.length && !nets.some((n) => ix.get(n)?.has(g.p))) return false
  return g.proofs.some((p) => p.kind !== 'nom' || p.also.length < 2)
}

// ---------------------------------------------------------------- un titre clair, sans IA
const WHAT: [RegExp, string][] = [[/dhcp|\bbail\b|plus d['’]adresse/, 'DHCP'], [/\bdns\b|resolution de nom/, 'DNS'], [/sauvegarde|backup/, 'sauvegarde'], [/\bvpn\b/, 'VPN'], [/wi-?fi|borne/, 'Wi-Fi'], [/imprim/, 'impression'], [/disque|raid/, 'disque'], [/certificat/, 'certificat'], [/mot de passe|\bmdp\b/, 'mot de passe'], [/onduleur/, 'onduleur']]
const DO: [RegExp, string][] = [[/redemarre (?:tout )?seul|reboot/, 'Redémarrages'], [/ne (?:repond|marche|demarre|fonctionne)|n['’]arriv|\bpanne\b|\bhs\b|plante|plus (?:de|d['’])|bloque|coupe|erreur/, 'Panne'], [/\blent(?:e|s|eur)?\b|\brame\b/, 'Lenteurs'], [/remplac|change(?:r|ment)/, 'Remplacement'], [/install|mise en (?:place|service)/, 'Installation'], [/mises? a jour|\bmaj\b|migr/, 'Mise à jour'], [/configur|parametr/, 'Configuration'], [/visite|passe chez/, 'Visite']]
/** « mdp wifi : Bonjour2026 » : un titre se voit partout, ce qui suit n'y va jamais */
function sayless(s: string): string {
  const m = /(?<![\p{L}\p{N}])(mdp|mots? de passe|passwords?|passwd|pwd|pass|passe|code|pin|cl[ée]|psk|secret)(?![\p{L}\p{N}])/iu.exec(s)
  if (!m) return s
  const head = s.slice(0, m.index + m[0].length), rest = s.slice(head.length).replace(/\s*[:=].*$/s, '')
  return (head + rest.split(/(?<=\s)/).filter((w) => !(/\d/.test(w) || /[^\p{L}\s'’,()-]/u.test(w))).join('')).trim()
}
export function titleFrom(text: string): string {
  text = text.replaceAll(BAR, '').replace(/[ \t]{2,}/g, ' ')
  const f = fold(text), act = DO.find(([re]) => re.test(f))?.[1], what = WHAT.find(([re]) => re.test(f))?.[1], who = clues(text).find((c) => c.kind === 'nom')?.s
  if (act && (what || who)) return act + (what ? ' ' + what : '') + (who ? ` sur ${who}` : '')
  if (what && who) return `${what[0].toUpperCase() + what.slice(1)} de ${who}`
  const first = sayless(text.trim().split(/\n|[.!?](?=\s|$)/)[0].trim())
  return first.length > 48 ? first.slice(0, 48).replace(/\s+\S*$/, '') + '…' : first
}
/** un titre qui ne dit rien : seul celui-là est proposé au changement */
export const vague = (t: string) => /^(truc|trucs|machin)\b/.test(fold(t)) || /^(sans titre|test|tests|note|notes|nouveau|nouvelle|nouvelle note|nouveau document|a faire|a voir|divers|truc|trucs|doc|document|brouillon|copie|temp|tmp|bla|rdv|panne|urgent|important)?[\s\d._()!?-]*$/.test(fold(t.trim()))
