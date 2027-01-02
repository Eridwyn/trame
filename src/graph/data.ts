/**
 * Graphe des liens : qui pointe vers qui.
 * Nœuds : les notes, et en option les tags (#vlan), les pièces jointes et les équipements des schémas réseau.
 * Liens : [[ ]] entre notes, note → tag, note → pièce jointe, note → équipement (schéma de la note, ou nom cité dans le texte).
 * Fonctions pures (aucun accès au coffre) : faciles à tester, appelées à chaque ouverture ou changement de réglage.
 */
import type { JSONContent } from '@tiptap/core'
import type { Note } from '../model'
import { tagsOf } from '../ui/search'
import { fold } from '../ui/dom'
import { inFolder } from '../clip/folder'

export type Kind = 'note' | 'tag' | 'att' | 'eq'
export interface GNode { id: string; kind: Kind; label: string; folder: string; degree: number; noteId?: string }
export interface GLink { s: string; t: string; kind: Kind }
export interface Graph { nodes: GNode[]; links: GLink[] }

export type GroupKind = 'folder' | 'tag' | 'title'
export interface Group { kind: GroupKind; value: string; color: string }

export interface Filters {
  /** texte : seules les notes dont le titre le contient (et leurs voisines directes) */
  search: string
  /** dossiers montrés (vide = tous), sous-dossiers compris */
  folders: string[]
  /** tags exigés (vide = tous) */
  tags: string[]
  orphans: boolean
  showTags: boolean
  attachments: boolean
  equipment: boolean
  /** graphe local : profondeur autour de la note (0 = tout le carnet) */
  depth: number
}

export { DEFAULT_FILTERS } from './look'

/** Ce qu'une note contient d'utile au graphe (lu une fois par version de la note). */
export interface NoteFacts { links: string[]; atts: { href: string; name: string }[]; drawings: string[]; tags: string[] }

const factsMemo = new WeakMap<JSONContent, NoteFacts>()
export function factsOf(doc: JSONContent | undefined, text = ''): NoteFacts {
  if (doc) { const m = factsMemo.get(doc); if (m) return m }
  const f: NoteFacts = { links: [], atts: [], drawings: [], tags: tagsOf(text) }
  const walk = (n: JSONContent) => {
    if (n.type === 'noteLink' && typeof n.attrs?.id === 'string') f.links.push(n.attrs.id)
    else if (n.type === 'pdfAttachment' && typeof n.attrs?.href === 'string') f.atts.push({ href: n.attrs.href, name: String(n.attrs.name || 'Pièce jointe') })
    else if (n.type === 'drawing' && typeof n.attrs?.src === 'string') f.drawings.push(n.attrs.src)
    n.content?.forEach(walk)
  }
  if (doc) { walk(doc); factsMemo.set(doc, f) }
  return f
}

export interface Sources {
  notes: Note[]
  /** texte brut d'une note (pour les tags et les équipements cités) */
  text: (id: string) => string
  /** équipements d'un dessin (noms), s'ils ont déjà été lus ; undefined = pas encore */
  equipment?: (src: string) => string[] | undefined
}

/** Le graphe complet (sans filtre). */
export function buildGraph(src: Sources, f: Pick<Filters, 'showTags' | 'attachments' | 'equipment'>): Graph {
  const nodes = new Map<string, GNode>()
  const links: GLink[] = []
  const seen = new Set<string>()
  const link = (s: string, t: string, kind: Kind) => {
    if (s === t) return
    const k = s < t ? s + '\u0000' + t : t + '\u0000' + s
    if (seen.has(k)) return
    seen.add(k); links.push({ s, t, kind })
  }
  const notes = src.notes.filter((n) => !n.trashed)
  for (const n of notes) nodes.set(n.id, { id: n.id, kind: 'note', label: n.title || 'Sans titre', folder: n.folder, degree: 0, noteId: n.id })
  const eqNotes = new Map<string, { label: string; notes: Set<string> }>()
  for (const n of notes) {
    const text = src.text(n.id)
    const facts = factsOf(n.doc, text)
    for (const id of facts.links) if (nodes.has(id) && nodes.get(id)!.kind === 'note') link(n.id, id, 'note')
    if (f.showTags) for (const t of facts.tags) {
      const id = 'tag:' + t
      if (!nodes.has(id)) nodes.set(id, { id, kind: 'tag', label: '#' + t, folder: '', degree: 0 })
      link(n.id, id, 'tag')
    }
    if (f.attachments) for (const a of facts.atts) {
      const id = 'att:' + a.href
      if (!nodes.has(id)) nodes.set(id, { id, kind: 'att', label: '📎 ' + a.name, folder: n.folder, degree: 0, noteId: n.id })
      link(n.id, id, 'att')
    }
    if (f.equipment && src.equipment) for (const d of facts.drawings) {
      for (const name of src.equipment(d) ?? []) {
        const key = fold(name.trim())
        if (key.length < 2) continue
        const e = eqNotes.get(key) ?? { label: name.trim(), notes: new Set<string>() }
        e.notes.add(n.id); eqNotes.set(key, e)
      }
    }
  }
  if (f.equipment && eqNotes.size) {
    // une note qui cite l'équipement par son nom (mot entier, 3 lettres au moins) y est reliée aussi
    const named = [...eqNotes.entries()].filter(([k]) => k.length >= 3)
    if (named.length && named.length <= 400) {
      const res = named.map(([k]) => new RegExp('(^|[^\\p{L}\\p{N}_-])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}\\p{N}_-])', 'u'))
      for (const n of notes) {
        const t = fold(src.text(n.id))
        if (!t) continue
        named.forEach(([, e], i) => { if (!e.notes.has(n.id) && res[i].test(t)) e.notes.add(n.id) })
      }
    }
    for (const [k, e] of eqNotes) {
      const id = 'eq:' + k
      const first = [...e.notes][0]
      nodes.set(id, { id, kind: 'eq', label: '🖧 ' + e.label, folder: nodes.get(first)?.folder ?? '', degree: 0, noteId: first })
      for (const nid of e.notes) link(nid, id, 'eq')
    }
  }
  for (const l of links) { nodes.get(l.s)!.degree++; nodes.get(l.t)!.degree++ }
  return { nodes: [...nodes.values()], links }
}

/** Applique les filtres. `center` : note du graphe local. */
export function filterGraph(g: Graph, f: Filters, center: string | null, tagsByNote?: (id: string) => string[]): Graph {
  const byId = new Map(g.nodes.map((n) => [n.id, n]))
  const adj = new Map<string, string[]>()
  for (const l of g.links) {
    if (!adj.has(l.s)) adj.set(l.s, [])
    if (!adj.has(l.t)) adj.set(l.t, [])
    adj.get(l.s)!.push(l.t); adj.get(l.t)!.push(l.s)
  }
  let keep = new Set(g.nodes.map((n) => n.id))
  // notes hors des dossiers choisis, ou sans les tags exigés : retirées (avec ce qui ne pend qu'à elles)
  const folderOk = (n: GNode) => !f.folders.length || n.kind !== 'note' || f.folders.some((d) => inFolder(n.folder, d))
  const tagOk = (n: GNode) => !f.tags.length || n.kind !== 'note' || !tagsByNote || f.tags.every((t) => tagsByNote(n.id).includes(fold(t.replace(/^#/, ''))))
  for (const n of g.nodes) if (!folderOk(n) || !tagOk(n)) keep.delete(n.id)
  // tags, pièces jointes, équipements : gardés seulement s'ils touchent une note gardée
  for (const n of g.nodes) if (n.kind !== 'note' && keep.has(n.id) && !(adj.get(n.id) ?? []).some((x) => byId.get(x)?.kind === 'note' && keep.has(x))) keep.delete(n.id)
  const q = fold(f.search.trim())
  if (q) {
    const hit = g.nodes.filter((n) => keep.has(n.id) && fold(n.label).includes(q)).map((n) => n.id)
    const near = new Set(hit)
    for (const id of hit) for (const x of adj.get(id) ?? []) if (keep.has(x)) near.add(x)
    keep = near
  }
  if (center && f.depth > 0 && keep.has(center)) {
    const dist = new Map([[center, 0]])
    const queue = [center]
    while (queue.length) {
      const id = queue.shift()!
      const d = dist.get(id)!
      if (d >= f.depth) continue
      for (const x of adj.get(id) ?? []) if (keep.has(x) && !dist.has(x)) { dist.set(x, d + 1); queue.push(x) }
    }
    keep = new Set(dist.keys())
  }
  let links = g.links.filter((l) => keep.has(l.s) && keep.has(l.t))
  if (!f.orphans) {
    const linked = new Set(links.flatMap((l) => [l.s, l.t]))
    if (center) linked.add(center)
    keep = new Set([...keep].filter((id) => linked.has(id)))
    links = links.filter((l) => keep.has(l.s) && keep.has(l.t))
  }
  const deg = new Map<string, number>()
  for (const l of links) { deg.set(l.s, (deg.get(l.s) ?? 0) + 1); deg.set(l.t, (deg.get(l.t) ?? 0) + 1) }
  return { nodes: g.nodes.filter((n) => keep.has(n.id)).map((n) => ({ ...n, degree: deg.get(n.id) ?? 0 })), links }
}

/** Couleur d'un nœud : premier groupe qui correspond, sinon couleur automatique du dossier de la note. */
export function colorOf(n: GNode, groups: Group[], tagsOf: (id: string) => string[], auto: Map<string, number> | null, palette: string[], fallback: string, dark = false): string {
  for (const g of groups) {
    const v = fold(g.value.trim())
    if (!v) continue
    if (g.kind === 'folder' && n.kind !== 'tag' && inFolder(fold(n.folder), v)) return g.color
    if (g.kind === 'tag' && ((n.kind === 'tag' && n.label === '#' + v.replace(/^#/, '')) || (n.kind === 'note' && tagsOf(n.id).includes(v.replace(/^#/, ''))))) return g.color
    if (g.kind === 'title' && fold(n.label).includes(v)) return g.color
  }
  if (n.kind === 'tag') return palette[palette.length - 1]
  if (!auto || !n.folder) return fallback
  const i = auto.get(n.folder)
  return i === undefined ? fallback : autoColor(i, palette, dark)
}

export const topFolder = (f: string) => f.split(' / ')[0]

/**
 * Couleur automatique : chaque dossier (le dossier exact de la note, sous-dossier compris) prend sa
 * couleur, dans l'ordre alphabétique des chemins. Avant, seul le dossier de premier niveau comptait :
 * quand presque tout est rangé sous un même dossier (« Formation TSSR / … »), tout avait la même couleur.
 */
export function folderIndex(nodes: GNode[]): Map<string, number> {
  const all = [...new Set(nodes.filter((n) => n.folder && n.kind !== 'tag').map((n) => n.folder))].sort((a, b) => a.localeCompare(b, 'fr'))
  return new Map(all.map((t, i) => [t, i]))
}

/**
 * i-ième couleur automatique : d'abord celles de la palette (sauf la dernière, réservée aux tags),
 * puis des teintes calculées (angle d'or : deux dossiers voisins ont des teintes éloignées), plus
 * claires sur fond sombre pour rester lisibles.
 */
export function autoColor(i: number, palette: string[], dark = false): string {
  const base = palette.length - 1
  if (i < base) return palette[i]
  const k = i - base
  const hue = Math.round((k * 137.508 + 17) % 360)
  const light = (dark ? 64 : 44) + [0, 8, -6][Math.floor(k / 3) % 3]
  return `hsl(${hue} ${k % 2 ? 60 : 72}% ${light}%)`
}

/** Légende des couleurs automatiques : dossier → couleur, avec le nombre de notes. */
export function folderLegend(nodes: GNode[], auto: Map<string, number>, palette: string[], dark = false): { folder: string; color: string; count: number }[] {
  const count = new Map<string, number>()
  for (const n of nodes) if (n.kind === 'note' && n.folder) count.set(n.folder, (count.get(n.folder) ?? 0) + 1)
  return [...auto].filter(([f]) => count.has(f)).map(([folder, i]) => ({ folder, color: autoColor(i, palette, dark), count: count.get(folder)! }))
}

/** Noms des équipements d'un dessin (SVG du dessin, métadonnées « inkdata »). */
export function equipmentOfSvg(svg: string): string[] {
  if (svg.length > 5_000_000) return [] // garde-fou : un dessin n'est jamais aussi gros
  const at = svg.indexOf('inkdata')
  if (at < 0) return []
  // la recherche part de la balise <metadata> qui précède « inkdata » (pas de retour en arrière sur tout le fichier)
  svg = svg.slice(Math.max(0, svg.lastIndexOf('<metadata', at)))
  const m = /<metadata[^>]*id=['"]inkdata['"][^>]*>([\s\S]*?)<\/metadata>/.exec(svg)
  if (!m) return []
  const txt = m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&amp;/g, '&')
  let data: { els?: { t?: string; fl?: unknown; lb?: unknown; p?: { name?: unknown } }[] }
  try { data = JSON.parse(txt) } catch { return [] }
  const out = new Set<string>()
  for (const e of data.els ?? []) {
    // un nom flouté n'apparaît pas dans le graphe non plus
    if (e?.t !== 'stamp' || (Array.isArray(e.fl) ? e.fl.includes('name') : e.fl)) continue
    const name = typeof e.p?.name === 'string' && e.p.name.trim() ? e.p.name : typeof e.lb === 'string' ? e.lb.split('\n')[0] : ''
    if (name.trim() && name.length <= 60) out.add(name.trim())
  }
  return [...out]
}
