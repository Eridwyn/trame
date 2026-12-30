/**
 * Schémas d'une note partagée : la fiche des équipements part avec l'image (au survol sur l'écran, en tableau sur
 * le papier), avec seulement ce qui est coché. Les données modifiables du dessin ne partent jamais dans une page :
 * ce qui n'est pas coché est absent du fichier, pas caché.
 */
import type { JSONContent } from '@tiptap/core'
import type { Note } from '../model'
import { KEEP, type Col, type Keep } from '../drawing/net/fiche'
import { migrateDoc } from '../drawing/net/migrate'
import { planRows, type PlanRow } from '../drawing/net/plan'
import { Graph } from '../drawing/net/graph'
import { shownIn, type InkDoc } from '../drawing/net/types'
import { inlineUrl, isAssetRef, load } from '../store/assets'
import { solidNotes } from '../secret/redact'
import { figureOf, type Figure } from '../drawing/bridge'

export type NetNodes = Figure['nodes']

const isSvg = (s: unknown): s is string => typeof s === 'string' && /^data:image\/svg\+xml/i.test(s)
function bodyOf(src: string): string | null {
  const i = src.indexOf(','), b = src.slice(i + 1)
  try { return /;base64/i.test(src.slice(0, i)) ? new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))) : decodeURIComponent(b) } catch { return null }
}
const urlOf = (s: string) => 'data:image/svg+xml;charset=utf-8,' + s.replace(/[\r\n\t]+/g, ' ').replace(/[%#"<>&]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/[^\x20-\x7E]+/g, encodeURIComponent)
/** le dessin est un schéma réseau (au moins un équipement) */
export const isNetSrc = (src: unknown) => isSvg(src) && /inkdata/.test(src) && /(%22|")t\1(?::|%3A)\1stamp\1/i.test(/;base64/i.test(src.slice(0, 60)) ? bodyOf(src) ?? '' : src)
/** l'image sans ses données modifiables */
export function bareSvg(src: string): string {
  if (!isSvg(src) || (!/;base64/i.test(src.slice(0, 60)) && !src.includes('inkdata'))) return src
  const s = bodyOf(src)
  return s && s.includes('inkdata') ? urlOf(s.replace(/<metadata\b[^>]*>[\s\S]*?<\/metadata>/g, '')) : src
}

/** la même chose pour une image rangée à part : '' si elle part telle quelle (une référence ne change jamais de contenu) */
const bared = new Map<string, string>()
async function bareAsset(ref: string): Promise<string> {
  const hit = bared.get(ref)
  if (hit != null) return hit
  const a = await load(ref)
  if (!a) return '' // pas encore reçue : revue la fois suivante
  const src = /svg/i.test(a.type) ? await inlineUrl(ref) : '', out = src ? bareSvg(src) : ''
  bared.set(ref, out === src ? '' : out)
  return bared.get(ref)!
}

export function drawingsOf(doc: JSONContent): JSONContent[] {
  const out: JSONContent[] = []
  const walk = (n: JSONContent) => { if (n.type === 'drawing') out.push(n); n.content?.forEach(walk) }
  walk(doc)
  return out
}
/** ces notes contiennent un schéma réseau : le choix de ce qui part a un sens */
export const hasNet = (notes: Note[]) => notes.some((n) => drawingsOf(n.doc).some((d) => isNetSrc(d.attrs?.src)))

/** colonnes du tableau d'adressage, selon ce qui est coché (libellés de net/plan.ts, même un peu retouchés) ; '' : part toujours */
const PLAN: [RegExp, keyof Keep | ''][] = [
  [/^(equipements?|noms?|type|vlan|zones?)$/, ''],
  [/^((adresses?|ip|v?ip|masque|dns|passerelle|gw|mac|routes?)( (ip|mac|de secours|reseau|par defaut))*)$/, 'ip'],
  [/^(interfaces?( distantes?)?|ports?( distants?)?|cartes?|relie a|branche( sur)?|cables?|liaisons?|infos? liaison|wi ?fi|ssid)$/, 'port'],
  [/^(systeme( modele)?|modele|os|roles?( services?)?|services?)$/, 'role'],
  [/^(remarques?|notes?|commentaires?)$/, 'note'],
]
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const colOf = (h: string) => PLAN.find(([re]) => re.test(fold(h)))?.[1]
const textOf = (n: JSONContent): string => n.text ?? (n.content || []).map(textOf).join('')
const mapText = (n: JSONContent, f: (s: string) => string): JSONContent => (n.text != null ? { ...n, text: f(n.text) || ' ' } : n.content ? { ...n, content: n.content.map((c) => mapText(c, f)) } : n)
const noIp = (n: JSONContent) => mapText(n, (s) => s.replace(/\s*\(?\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b\)?/g, ''))
/** réglages d'un port écrits dans la colonne VLAN : il ne reste que le numéro du VLAN */
const noPort = (n: JSONContent) => mapText(n, (s) => (/^\s*\d+\s*(,|$)/.exec(s) ? s.replace(/,.*$/s, '') : ''))
const tight = (s: string) => fold(s).replace(/ /g, '')

/** les données d'un dessin, sans ouvrir l'outil ; `lh` : ses calques masqués, gardés à la demande */
export function dataOf(src: string, lh = false): InkDoc | null {
  const m = /<metadata\b[^>]*id=['"]inkdata['"][^>]*>([\s\S]*?)<\/metadata>/.exec(bodyOf(src) || '')
  if (!m) return null
  try {
    const d = JSON.parse(m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')) as InkDoc & { lh?: unknown }
    if (!lh) delete d.lh
    migrateDoc(d)
    return d
  } catch { return null }
}
/** ce que les schémas partagés contiennent de décoché : reconnu dans un tableau dont l'en-tête a été retiré ou renommé */
export function hiddenValues(docs: InkDoc[], keep: Keep): Set<string> {
  const out = new Set<string>(), COL: [keyof Keep, (keyof PlanRow)[]][] = [['ip', ['ip', 'dns', 'vip', 'mac', 'gw', 'routes']], ['port', ['itf', 'pitf', 'cable', 'info', 'ssid']], ['role', ['os', 'role']], ['note', ['note']]]
  for (const d of docs) for (const r of planRows(d, (k) => k || '')) {
    for (const [k, F] of COL) if (!keep[k]) for (const f of F) { const v = tight(String(r[f])); if (v) out.add(v) }
    if (!keep.port && /\D/.test(r.vlan)) out.add(tight(r.vlan))
  }
  return out
}
/** équipements et zones d'un calque masqué : un tableau ajouté avant de masquer le calque les cite encore */
export function maskedNames(docs: InkDoc[]): Set<string> {
  const off = new Set<string>(), on = new Set<string>()
  for (const d of docs) { const show = shownIn(d), g = new Graph(d); for (const n of g.nodes) (show(n) ? on : off).add(tight(g.name(n))); for (const z of g.zones) (show(z) ? on : off).add(tight(String(z.lb).split('\n')[0])) }
  on.add('')
  return new Set([...off].filter((x) => !on.has(x)))
}
/** retire du tableau les lignes de ces équipements, et leur nom ailleurs */
export function unmask(t: JSONContent, masked: Set<string>): JSONContent {
  if (!masked.size) return t
  const is = (c?: JSONContent) => !!c && masked.has(tight(textOf(c)))
  let skip = 0
  const rows = (t.content || []).flatMap((r) => {
    const a = r.content?.[0]
    if (skip > 0) { skip--; return [] }
    if (is(a) && !holds(r)) { skip = (Number(a!.attrs?.rowspan) || 1) - 1; return [] }
    // « Relié à » et l'interface d'en face qui le suit ; « Zone », seule ou emboîtée
    let peer = false
    return [{ ...r, content: (r.content || []).map((c) => { const hit = is(c), next = peer; peer = hit; return hit || next || textOf(c).split('›').some((x) => masked.has(tight(x))) ? mapText(c, () => '') : c }) }]
  })
  return { ...t, content: rows }
}
/** le tableau d'adressage ajouté sous le schéma perd les mêmes détails que lui */
export function reducePlan(t: JSONContent, keep: Keep, secret: Set<string> = new Set()): JSONContent {
  if (keep.ip && keep.port && keep.role && keep.note) return t
  const rows = t.content || [], names = (r?: JSONContent) => (r?.content || []).flatMap((c) => [textOf(c).trim(), ...Array<string>((Number(c.attrs?.colspan) || 1) - 1).fill('')])
  // l'en-tête n'est plus forcément la première ligne (titre ajouté au-dessus), ou n'est plus là du tout
  const hr = rows.slice(0, 3).findIndex((r) => names(r).filter((h) => colOf(h) != null).length > 1), head = hr < 0 ? [] : names(rows[hr])
  const col = head.map(colOf), out = new Set(col.flatMap((k, i) => (k && !keep[k] ? [i] : [])))
  const hold = holds(t) // un dessin rangé dans une cellule reste : la colonne est vidée, pas retirée
  const clean = (c: JSONContent, at: number): JSONContent => {
    const h = fold(head[at] || '')
    if (out.has(at) && hold) return mapText(c, () => '')
    if (col[at] == null && secret.has(tight(textOf(c)))) return mapText(c, () => '')
    if (!keep.port && h === 'vlan') c = noPort(c)
    return !keep.ip && (col[at] == null || col[at] === 'port' || h === 'zone') ? noIp(c) : c
  }
  const busy: number[] = [] // lignes encore couvertes, par colonne, par une cellule fusionnée
  return { ...t, content: rows.map((r, y) => {
    let x = 0
    const cells = (r.content || []).flatMap((c) => {
      while (busy[x] > 0) busy[x++]--
      const at = x, w = Number(c.attrs?.colspan) || 1
      for (let i = 0; i < w; i++) busy[x++] = (Number(c.attrs?.rowspan) || 1) - 1
      const left = hold ? w : Array.from({ length: w }, (_, i) => at + i).filter((i) => !out.has(i)).length
      if (!left) return []
      const q = y === hr ? c : clean(c, at)
      return [left === w ? q : { ...q, attrs: { ...q.attrs, colspan: left, colwidth: null } }]
    })
    while (x < head.length) { if (busy[x] > 0) busy[x]--; x++ }
    return { ...r, content: cells }
  }) }
}
const holds = (n: JSONContent): boolean => n.type === 'drawing' || !!n.content?.some(holds)

/** Copies des notes prêtes à partager : dessins sans leurs données, schémas avec les fiches choisies (attribut `net`). */
/** prépare des notes (déjà passées par cleanForShare) à sortir : images floutées remplacées, schémas réduits à ce qui est coché */
export async function shareNets(whole: Note[], keep: Keep = KEEP): Promise<Note[]> {
  const notes = await solidNotes(whole)
  const one = async (src: string): Promise<Record<string, unknown>> => {
    if (!isNetSrc(src)) return { src: bareSvg(src) }
    let f: Figure | null
    try { f = await figureOf(src, keep) } catch (e) {
      // l'outil ne démarre pas : l'image telle quelle convient seulement si rien n'est à en retirer
      if (!keep.ip || !keep.port || !keep.role) throw new Error('Le schéma n’a pas pu être préparé sans les détails décochés. Réessaie, ou coche-les.', { cause: e })
      console.warn('Trame : fiches du schéma', e)
      return { src: bareSvg(src) }
    }
    return f ? { src: bareSvg(f.redo && f.src ? f.src : src), net: f.nodes } : { src: bareSvg(src) }
  }
  const walk = async (n: JSONContent): Promise<JSONContent> => {
    if (n.type === 'image' && isAssetRef(n.attrs?.src)) { const src = await bareAsset(n.attrs.src); return src ? { ...n, attrs: { ...n.attrs, src } } : n }
    if (n.type === 'drawing' && isSvg(n.attrs?.src)) return { ...n, attrs: { ...n.attrs, ...(await one(n.attrs.src)) } }
    if (n.type === 'image' && isSvg(n.attrs?.src)) return { ...n, attrs: { ...n.attrs, src: bareSvg(n.attrs.src) } } // un schéma téléchargé en SVG, puis déposé comme image
    if (n.type === 'table' && n.attrs?.cls === 'inkplan') n = reducePlan(unmask(n, masked), keep, secret) // ses cellules peuvent contenir un dessin
    return n.content ? { ...n, content: await Promise.all(n.content.map(walk)) } : n
  }
  // le tableau peut être dans une autre note que son schéma
  const nets = notes.flatMap((n) => drawingsOf(n.doc).map((d) => d.attrs?.src).filter(isNetSrc) as string[])
  const secret = keep.ip && keep.port && keep.role && keep.note ? new Set<string>() : hiddenValues(nets.flatMap((s) => dataOf(s) ?? []), keep)
  const masked = maskedNames(nets.flatMap((s) => dataOf(s, true) ?? []))
  const image = (n: JSONContent): boolean => (n.type === 'image' && (isSvg(n.attrs?.src) || isAssetRef(n.attrs?.src))) || !!n.content?.some(image)
  const table = (n: JSONContent): boolean => (n.type === 'table' && n.attrs?.cls === 'inkplan') || !!n.content?.some(table)
  return Promise.all(notes.map(async (n) => (drawingsOf(n.doc).length || (nets.length && table(n.doc)) || image(n.doc) ? { ...n, doc: await walk(n.doc) } : n)))
}

const COLS: [Col, string][] = [['role', 'Rôle'], ['zone', 'Zone'], ['ip', 'Adresses'], ['port', 'Branché']]
/** l'image devient un cadre avec, sur chaque équipement, sa fiche ; et un tableau dessous, pour le papier */
export function dressNet(img: HTMLElement, nodes: NetNodes) {
  const d = img.ownerDocument
  const el = (tag: string, cls = '', text?: string) => { const e = d.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
  let fig = img.parentElement!
  if (fig.tagName !== 'FIGURE') { fig = el('figure'); img.replaceWith(fig); fig.append(img); if (img.style.width) { fig.style.width = img.style.width; img.style.width = '100%' } }
  fig.classList.add('netfig')
  for (const c of ['center', 'right']) if (img.classList.contains(c)) fig.classList.add(c)
  const box = el('div', 'net')
  img.replaceWith(box)
  box.append(img)
  for (const { f, x, y, w, h } of nodes) {
    const s = el('span', 'spot' + (y + h / 2 > 50 ? ' up' : '') + (x + w / 2 > 50 ? ' lf' : '')), c = el('span', 'fc')
    s.tabIndex = 0
    s.setAttribute('style', `left:${x}%;top:${y}%;width:${w}%;height:${h}%`)
    c.append(el('b', '', f.name), el('i', '', f.type))
    for (const [k, v] of f.rows) { const r = el('span', 'fr'); r.append(el('span', '', k), ' ', el('span', '', v)); c.append(r) }
    if (f.note) c.append(el('span', 'fn', f.note))
    s.append(c)
    box.append(s)
  }
  if (!nodes.length) return
  const cols = COLS.filter(([k]) => nodes.some((n) => n.f.rows.some((r) => r[2] === k))), note = nodes.some((n) => n.f.note)
  const t = el('table', 'nettab'), hd = el('tr')
  for (const s of ['Équipement', ...cols.map((c) => c[1]), ...(note ? ['Remarque'] : [])]) hd.append(el('th', '', s))
  const tb = el('tbody'), th = el('thead')
  th.append(hd)
  for (const { f } of nodes) {
    const r = el('tr'), a = el('td')
    a.append(el('b', '', f.name), el('div', 'ty', f.type))
    r.append(a)
    for (const [k] of cols) {
      const c = el('td')
      for (const [l, v] of f.rows.filter((q) => q[2] === k)) c.append(el('div', '', k === 'zone' || k === 'role' || l === 'Adresse' ? v : `${l} ${v}`))
      r.append(c)
    }
    if (note) r.append(el('td', '', f.note || ''))
    tb.append(r)
  }
  t.append(th, tb)
  fig.after(t)
}
