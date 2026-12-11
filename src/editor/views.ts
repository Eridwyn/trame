/**
 * Affichage interactif des objets dans l'éditeur (images, dessins, vidéos, liens de notes…).
 * Le document ne stocke que des attributs ; ici on les rend visibles et manipulables.
 */
import type { NodeViewRendererProps, NodeViewRenderer } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { ctx, linkPainters } from './context'
import { insertPlanAfter } from './plan'

type Props = NodeViewRendererProps

function setAttrs(p: Props, attrs: Record<string, unknown>) {
  const pos = typeof p.getPos === 'function' ? p.getPos() : undefined
  if (pos == null) return
  const { state, dispatch } = p.editor.view
  const node = state.doc.nodeAt(pos)
  if (!node) return
  dispatch(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }))
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  parent?.append(e)
  return e
}

/**
 * Chargement à la demande : le fichier n'est lu dans le magasin que quand l'objet approche de
 * l'écran (une note avec 40 captures n'en charge que quelques-unes à l'ouverture).
 */
let observer: IntersectionObserver | null = null
const pending = new WeakMap<Element, () => void>()
function whenNear(dom: Element, run: () => void) {
  if (typeof IntersectionObserver === 'undefined') { run(); return }
  observer ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue
      observer!.unobserve(e.target)
      const f = pending.get(e.target)
      pending.delete(e.target)
      f?.()
    }
  }, { rootMargin: '1200px 0px' })
  pending.set(dom, run)
  observer.observe(dom)
}
function forget(dom: Element) { if (pending.delete(dom)) observer?.unobserve(dom) }

/** Image, dessin : cadre + poignée de redimensionnement + légende modifiable. */
function mediaView(kind: 'image' | 'drawing'): NodeViewRenderer {
  return (p: Props) => {
    let node = p.node as PMNode
    const dom = el('figure', 'tr-media tr-' + kind)
    dom.contentEditable = 'false'
    const img = el('img', '', dom)
    img.draggable = false
    const handle = el('span', 'tr-resize', dom)
    handle.title = 'Glisser pour redimensionner'
    const cap = el('figcaption', 'tr-cap', dom)
    cap.contentEditable = 'true'
    cap.dataset.placeholder = 'Légende…'

    let shownSrc = ''
    let near = false
    const load = () => { const s = shownSrc; void ctx.displayUrl(s || '').then((u) => { if (shownSrc === s) img.src = u }) }
    const paint = () => {
      const a = node.attrs
      if (a.src !== shownSrc) {
        shownSrc = a.src
        if (near) load()
        else whenNear(dom, () => { near = true; load() })
      }
      img.alt = a.alt || ''
      dom.style.width = a.width || ''
      dom.dataset.align = a.align || ''
      if (document.activeElement !== cap) cap.textContent = a.caption || ''
      dom.classList.toggle('has-cap', !!a.caption)
      if (kind === 'image') dom.classList.toggle('small', !!a.small)
    }
    paint()

    cap.addEventListener('blur', () => {
      const t = cap.textContent?.trim() || null
      if (t !== node.attrs.caption) setAttrs(p, { caption: t })
    })
    cap.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); cap.blur() } })

    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation()
      const parentW = (dom.parentElement?.clientWidth || 800)
      const startX = e.clientX, startW = dom.getBoundingClientRect().width
      handle.setPointerCapture(e.pointerId)
      const move = (ev: PointerEvent) => { dom.style.width = Math.max(60, Math.min(parentW, startW + ev.clientX - startX)) + 'px' }
      const up = () => {
        handle.removeEventListener('pointermove', move)
        handle.removeEventListener('pointerup', up)
        const pct = Math.min(100, Math.round((dom.getBoundingClientRect().width / parentW) * 100))
        setAttrs(p, { width: pct + '%', ...(kind === 'image' ? { small: false } : {}) })
      }
      handle.addEventListener('pointermove', move)
      handle.addEventListener('pointerup', up)
    })

    if (kind === 'drawing') {
      img.addEventListener('dblclick', () => ctx.editDrawing(node.attrs.src, (src, plan) => {
        setAttrs(p, { src })
        const pos = typeof p.getPos === 'function' ? p.getPos() : undefined
        if (plan && pos != null) insertPlanAfter(p.editor, pos, plan)
      }))
      img.title = 'Double-clic pour modifier le dessin'
    } else {
      img.addEventListener('dblclick', () => ctx.editDrawing(node.attrs.src, (src, plan) => {
        // une image annotée devient un dessin (même comportement que l'ancien carnet)
        const pos = typeof p.getPos === 'function' ? p.getPos() : undefined
        if (pos == null) return
        const { state, dispatch } = p.editor.view
        const { caption, width, align, alt } = node.attrs
        dispatch(state.tr.replaceWith(pos, pos + node.nodeSize, state.schema.nodes.drawing.create({ src, caption, width, align, alt })))
        if (plan) insertPlanAfter(p.editor, pos, plan)
      }))
    }

    return {
      dom,
      update: (n) => { if (n.type !== node.type) return false; node = n as PMNode; paint(); return true },
      selectNode: () => dom.classList.add('sel'),
      deselectNode: () => dom.classList.remove('sel'),
      stopEvent: (e) => cap.contains(e.target as Node) || (e.target === handle),
      ignoreMutation: () => true,
      destroy: () => forget(dom),
    }
  }
}

export const imageView = mediaView('image')
export const drawingView = mediaView('drawing')

export const videoView: NodeViewRenderer = (p) => {
  let node = p.node as PMNode
  const dom = el('figure', 'tr-media tr-video')
  dom.contentEditable = 'false'
  const v = el('video', '', dom)
  v.controls = true
  v.preload = 'metadata'
  const paint = () => { const s = node.attrs.src || ''; whenNear(dom, () => void ctx.displayUrl(s).then((u) => { if ((node.attrs.src || '') === s) v.src = u })); dom.style.width = node.attrs.width || '' }
  paint()
  return {
    dom,
    update: (n) => { if (n.type !== node.type) return false; const ch = n.attrs.src !== node.attrs.src; node = n as PMNode; if (ch) paint(); else dom.style.width = node.attrs.width || ''; return true },
    selectNode: () => dom.classList.add('sel'),
    deselectNode: () => dom.classList.remove('sel'),
    stopEvent: (e) => e.target === v && e.type !== 'dragstart',
    ignoreMutation: () => true,
    destroy: () => forget(dom),
  }
}

export function ytId(url: string): string | null {
  const m = /(?:youtu\.be\/|v=|\/embed\/|\/shorts\/)([\w-]{11})/.exec(url || '')
  return m ? m[1] : null
}

export const youtubeView: NodeViewRenderer = (p) => {
  let node = p.node as PMNode
  const dom = el('figure', 'tr-media tr-yt')
  dom.contentEditable = 'false'
  const a = el('a', 'yt', dom)
  const img = el('img', '', a)
  el('span', 'play', a).textContent = '▶'
  const cap = el('span', 'cap', a)
  const paint = () => {
    const id = ytId(node.attrs.href)
    a.href = node.attrs.href || '#'
    img.src = id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : ''
    cap.textContent = '▶ Vidéo YouTube — double-clic pour ouvrir'
    dom.style.width = node.attrs.width || ''
  }
  paint()
  a.addEventListener('click', (e) => e.preventDefault())
  a.addEventListener('dblclick', () => window.open(node.attrs.href, '_blank', 'noopener'))
  return {
    dom,
    update: (n) => { if (n.type !== node.type) return false; node = n as PMNode; paint(); return true },
    selectNode: () => dom.classList.add('sel'),
    deselectNode: () => dom.classList.remove('sel'),
    ignoreMutation: () => true,
  }
}

export const pdfView: NodeViewRenderer = (p) => {
  let node = p.node as PMNode
  const dom = el('a', 'pdfatt')
  dom.contentEditable = 'false'
  const paint = () => { dom.textContent = `📎 ${node.attrs.name}${node.attrs.size ? ` (${node.attrs.size})` : ''}`; dom.title = 'Ouvrir le PDF' }
  paint()
  dom.addEventListener('click', async (e) => {
    e.preventDefault()
    const u = await ctx.displayUrl(node.attrs.href || '')
    if (u) window.open(u, '_blank', 'noopener')
  })
  return {
    dom,
    update: (n) => { if (n.type !== node.type) return false; node = n as PMNode; paint(); return true },
    ignoreMutation: () => true,
  }
}

export const noteLinkView: NodeViewRenderer = (p) => {
  let node = p.node as PMNode
  const dom = el('a', 'notelink')
  dom.contentEditable = 'false'
  const paint = () => {
    const live = ctx.noteTitle(node.attrs.id)
    dom.textContent = live ?? node.attrs.title ?? 'Note'
    dom.classList.toggle('broken', live === null)
    dom.title = live === null ? 'Note introuvable (supprimée ?)' : 'Ouvrir la note (clic)'
    dom.href = '#note=' + encodeURIComponent(node.attrs.id)
  }
  paint()
  linkPainters.add(paint)
  dom.addEventListener('click', (e) => { e.preventDefault(); ctx.openNote(node.attrs.id) })
  return {
    dom,
    update: (n) => { if (n.type !== node.type) return false; node = n as PMNode; paint(); return true },
    destroy: () => linkPainters.delete(paint),
    ignoreMutation: () => true,
  }
}

/** HTML non reconnu : affiché dans un cadre isolé (aucun script), modifiable seulement en le supprimant. */
export const rawView: NodeViewRenderer = (p) => {
  const dom = el('div', 'tr-raw')
  dom.contentEditable = 'false'
  dom.title = 'Contenu importé gardé tel quel'
  const root = dom.attachShadow({ mode: 'open' })
  root.innerHTML = sanitize(String(p.node.attrs.html || ''))
  return { dom, ignoreMutation: () => true }
}

/** Retire tout ce qui peut exécuter du code. */
export function sanitize(html: string): string {
  const d = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  d.querySelectorAll('script,iframe,object,embed,link,meta,base,form').forEach((x) => x.remove())
  d.querySelectorAll('*').forEach((x) => {
    for (const a of [...x.attributes]) {
      if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) x.removeAttribute(a.name)
    }
  })
  return d.body.innerHTML
}
