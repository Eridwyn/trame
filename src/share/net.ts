/**
 * Schémas d'une note partagée : la fiche des équipements part avec l'image (au survol sur l'écran, en tableau sur
 * le papier), avec seulement ce qui est coché. Les données modifiables du dessin ne partent jamais dans une page :
 * ce qui n'est pas coché est absent du fichier, pas caché.
 */
import type { JSONContent } from '@tiptap/core'
import type { Note } from '../model'
import { KEEP, type Col, type Keep } from '../drawing/net/fiche'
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

export function drawingsOf(doc: JSONContent): JSONContent[] {
  const out: JSONContent[] = []
  const walk = (n: JSONContent) => { if (n.type === 'drawing') out.push(n); n.content?.forEach(walk) }
  walk(doc)
  return out
}
/** ces notes contiennent un schéma réseau : le choix de ce qui part a un sens */
export const hasNet = (notes: Note[]) => notes.some((n) => drawingsOf(n.doc).some((d) => isNetSrc(d.attrs?.src)))

/** Copies des notes prêtes à partager : dessins sans leurs données, schémas avec les fiches choisies (attribut `net`). */
export async function shareNets(notes: Note[], keep: Keep = KEEP): Promise<Note[]> {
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
    if (n.type === 'drawing' && isSvg(n.attrs?.src)) return { ...n, attrs: { ...n.attrs, ...(await one(n.attrs.src)) } }
    return n.content ? { ...n, content: await Promise.all(n.content.map(walk)) } : n
  }
  return Promise.all(notes.map(async (n) => (drawingsOf(n.doc).length ? { ...n, doc: await walk(n.doc) } : n)))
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
