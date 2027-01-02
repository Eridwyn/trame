/** Un schéma dans la note : fiche au survol (et au clic, ses adresses à changer), couches, et « Simuler », « Dossier », « Modifier » à portée de clic. */
import { ficheHtml, KEEP_ALL, placeCard } from '../drawing/net/fiche'
import type { Editor } from '@tiptap/core'
import type { Figure } from '../drawing/bridge'
import { isNetSrc } from '../share/net'
import { ctx } from './context'

export type DrawView = 'way' | 'dossier' | 'flou' | undefined
const LAYERS: [string, string][] = [['all', 'Tout'], ['cab', 'Câblage'], ['vlan', 'VLAN'], ['ip', 'Adresses IP']]
let card: HTMLElement | null = null
const hideCard = () => { if (card) card.hidden = true }
let closeForm = () => {}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e }

export function netTools(dom: HTMLElement, img: HTMLImageElement, edit: (view?: DrawView) => void, elsewhere: () => boolean, editor: Editor, livePos: () => number | undefined) {
  const bar = el('div', 'tr-net')
  bar.contentEditable = 'false'
  img.after(bar)
  let src = '', layer = 'all', fig: Promise<Figure | null> | null = null, now: Figure | null = null, over = ''
  const bridge = () => import('../drawing/bridge')
  const load = (l = 'all') => bridge().then(async (b) => { const s = src; return b.figureOf(await import('../store/media').then((m) => m.inlineUrl(s)) || s, KEEP_ALL, l) }).catch(() => null)
  const ready = () => (fig ??= load().then((f) => { now = f; paint(); return f }))
  const btn = (name: string, title: string, run: () => void) => {
    const b = el('button', '', name)
    b.type = 'button'; b.title = title
    b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation() })
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); hideCard(); run() })
    return b
  }
  const paint = () => {
    bar.replaceChildren()
    const net = isNetSrc(src)
    bar.hidden = !net
    if (net && now?.fresh) {
      const seg = el('div', 'seg')
      seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Ce que montre le schéma')
      for (const [k, n] of LAYERS) { const b = btn(n, k === 'all' ? 'Tout le schéma' : `Seulement : ${n}`, () => void show(k)); b.setAttribute('aria-pressed', String(k === layer)); seg.append(b) }
      bar.append(seg)
    }
    if (!net) return
    bar.append(btn('Simuler', 'Suivre un trajet, essayer une coupure', () => !elsewhere() && edit('way')), btn('Dossier', 'Dossier technique, à imprimer ou en PDF', () => !elsewhere() && edit('dossier')))
    bar.append(btn('Modifier', 'Ouvrir le dessin (double-clic)', () => !elsewhere() && edit()))
  }
  // seule l'image affichée change : la note garde le schéma entier
  const show = async (k: string) => {
    layer = k; hideCard()
    const s = src
    if (k === 'all') { now = await load(); img.src = await ctx.displayUrl(s) } else { const f = await load(k); if (s !== src || layer !== k || !f?.src) return; now = f; img.src = f.src }
    paint()
  }
  const enter = () => { if (isNetSrc(src)) void ready() }
  dom.addEventListener('pointerenter', enter)
  dom.addEventListener('focusin', enter)
  const nodeUnder = (e: MouseEvent) => {
    const r = img.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 100, y = (e.clientY - r.top) / r.height * 100
    return now?.nodes.find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h)
  }
  const boxOf = (n: Figure['nodes'][number]) => { const r = img.getBoundingClientRect(); return { left: r.left + n.x * r.width / 100, right: r.left + (n.x + n.w) * r.width / 100, top: r.top + n.y * r.height / 100, bottom: r.top + (n.y + n.h) * r.height / 100 } }
  const at = (e: PointerEvent) => {
    const n = nodeUnder(e)
    if (!n || document.querySelector('.netedit')) { over = ''; hideCard(); return }
    if (over === n.f.id && card && !card.hidden) return
    over = n.f.id
    if (!card) { card = el('div', 'netcard'); card.setAttribute('role', 'tooltip'); document.body.append(card); addEventListener('scroll', hideCard, true) }
    card.innerHTML = ficheHtml(n.f)
    card.hidden = false
    placeCard(card, boxOf(n))
  }
  /** la machine touchée : sa fiche, avec ses adresses à changer si la note se modifie */
  const touch = async (e: PointerEvent) => {
    const s = src
    if (!isNetSrc(s) || e.detail > 1) return
    await ready()
    const n = nodeUnder(e)
    if (n && editor.isEditable && ctx.isMainEditor(editor)) {
      const m = await import('./net-edit')
      if (s !== src || !dom.isConnected || document.querySelector('.ink-frame:not([hidden])')) return
      closeForm = m.closeEdit
      if (m.openEdit(editor, s, livePos, n.f, () => boxOf(n))) { over = ''; hideCard(); return }
    }
    if (e.pointerType === 'touch') at(e)
  }
  img.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') at(e) })
  img.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') { over = ''; hideCard() } })
  img.addEventListener('click', (e) => void touch(e as PointerEvent))
  img.addEventListener('dblclick', () => closeForm())
  return {
    set(s: string) { if (s === src) return; src = s; layer = 'all'; fig = null; now = null; hideCard(); closeForm(); paint() },
    destroy: () => { hideCard(); closeForm() },
  }
}
