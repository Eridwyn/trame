/**
 * Affichage interactif des objets dans l'éditeur (images, dessins, vidéos, liens de notes…).
 * Le document ne stocke que des attributs ; ici on les rend visibles et manipulables.
 */
import { cleanFragment, cleanHtml, RAW_FORBID, safeUrl } from '../sanitize'
import { typeForName } from '../store/assets'
import type { NodeViewRendererProps, NodeViewRenderer } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { ctx, linkPainters } from './context'
import { allow } from '../secret/gate'
import { withZones, zonesOf } from '../secret/zones'
import { netTools, type DrawView } from './net-view'
import { drawingPlacer, leaveDrawing } from './place-drawing'

type Props = NodeViewRendererProps

let typedCaption: (() => void) | null = null
/** Légende en cours de frappe : écrite dans la note tout de suite, sans attendre que le curseur en sorte. */
export const commitCaption = () => typedCaption?.()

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
    // pliage : l'image est réduite à une ligne (et pas chargée tant qu'elle est pliée)
    const fold = el('button', 'tr-fold', dom)
    fold.type = 'button'
    fold.textContent = '▴'
    fold.title = kind === 'image' ? 'Replier l’image (une seule ligne)' : 'Replier le dessin (une seule ligne)'
    fold.setAttribute('aria-label', fold.title)
    const bar = el('button', 'tr-folded-bar', dom)
    bar.type = 'button'

    let tools: ReturnType<typeof netTools> | null = null
    let shownSrc = ''
    let near = false
    /** zones floutées : l'image montrée est une autre, sans elles ; `open` : l'original, le temps d'un regard */
    let shownCls = '', open = false, shut: ReturnType<typeof setTimeout> | undefined
    const zoneWords = () => (kind === 'image' ? withZones('', zonesOf(node.attrs.cls)) ?? '' : '')
    const load = () => {
      const s = shownSrc, z = shownCls, o = open
      void (z && !o ? import('../secret/redact').then((m) => m.blurredUrl(s, z)) : ctx.displayUrl(s || '')).then((u) => { if (shownSrc === s && shownCls === z && open === o) img.src = u })
    }
    const hide = () => { clearTimeout(shut); if (!open) return; open = false; img.removeAttribute('src'); load() }
    const paint = () => {
      const a = node.attrs
      const folded = !!a.folded
      dom.classList.toggle('folded', folded)
      const what = kind === 'image' ? 'Image' : 'Dessin'
      bar.textContent = `▸ ${kind === 'image' ? '🖼' : '✏️'} ${a.caption || a.alt || what + ' repliée'}`.replace('Dessin repliée', 'Dessin replié')
      bar.title = 'Cliquer pour afficher ' + (kind === 'image' ? 'l’image' : 'le dessin')
      bar.setAttribute('aria-label', bar.title)
      dom.classList.toggle('blurred', !!zoneWords())
      if (!folded && (a.src !== shownSrc || zoneWords() !== shownCls)) {
        if (zoneWords() !== shownCls) img.removeAttribute('src')
        shownSrc = a.src; shownCls = zoneWords(); open = false; clearTimeout(shut)
        tools?.set(a.src || '')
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

    for (const b of [fold, bar]) b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation() })
    fold.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); setAttrs(p, { folded: true }) })
    bar.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); setAttrs(p, { folded: false }) })

    const writeCaption = () => {
      const t = cap.textContent?.trim() || null, pos = typeof p.getPos === 'function' ? p.getPos() : undefined
      // un seul attribut changé : l'image reste sélectionnée, et le curseur dans la légende
      if (pos != null && t !== (node.attrs.caption || null)) p.editor.view.dispatch(p.editor.state.tr.setNodeAttribute(pos, 'caption', t))
    }
    cap.addEventListener('focus', () => { typedCaption = writeCaption })
    cap.addEventListener('blur', () => { writeCaption(); if (typedCaption === writeCaption) typedCaption = null })
    cap.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        cap.blur()
        // on continue d'écrire sous l'image, comme après « Terminer »
        const pos = typeof p.getPos === 'function' ? p.getPos() : undefined
        if (pos == null || !p.editor.isEditable) return
        p.editor.commands.setNodeSelection(pos)
        leaveDrawing(p.editor, true)
        p.editor.view.focus()
      }
      // Ctrl+A choisit la légende, pas toute la note (que la lettre suivante remplacerait)
      if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault(); e.stopPropagation()
        getSelection()?.selectAllChildren(cap)
      }
    })

    // un bouton du bloc a le clavier (touche Tab) et on se met à écrire : l'éditeur reprend la main, sinon le navigateur
    // écrirait lui-même à la place du bloc sélectionné
    dom.addEventListener('keydown', (e) => {
      if (!(e.target instanceof HTMLButtonElement) || ['Tab', 'Enter', ' ', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
      p.editor.view.focus()
      if (e.key === 'Backspace' || e.key === 'Delete') e.preventDefault()
    })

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

    // audit 0.3.8 v6 (cible M4) : dans un aperçu (« Versions »), le dessin n'est pas ouvert : « Terminer » viserait un
    // éditeur détruit, et les traits seraient perdus
    const elsewhere = () => {
      if (ctx.isMainEditor(p.editor)) return false
      ctx.toast('Aperçu d’une version : restaure d’abord cette version pour modifier le dessin')
      return true
    }
    const livePos = () => (typeof p.getPos === 'function' ? p.getPos() : undefined)
    if (kind === 'drawing') {
      const edit = (view?: DrawView) => {
        // « Modifier », « Simuler », « Dossier » : comme un double-clic, on écrira ensuite sous ce dessin
        const pos = livePos()
        if (pos != null) p.editor.commands.setNodeSelection(pos)
        ctx.editDrawing(node.attrs.src, drawingPlacer(p.editor, livePos, node), view)
      }
      img.addEventListener('dblclick', () => !elsewhere() && edit())
      tools = netTools(dom, img, edit, elsewhere, p.editor, livePos)
      tools.set(shownSrc)
      // « Flouter » de la barre : l'outil s'ouvre prêt à le faire
      dom.addEventListener('tr-flou', () => { if (!elsewhere()) edit('flou') })
      img.title = 'Double-clic pour modifier le dessin'
    } else {
      img.addEventListener('click', () => {
        if (!shownCls) return
        if (open) { hide(); return }
        void allow().then((ok) => { if (!ok || !dom.isConnected || !shownCls) return; open = true; load(); clearTimeout(shut); shut = setTimeout(hide, 8000) })
      })
      addEventListener('blur', hide); addEventListener('beforeprint', hide); document.addEventListener('visibilitychange', hide)
      img.addEventListener('dblclick', () => {
        if (!elsewhere()) annotate()
      })
      const annotate = () => ctx.editDrawing(node.attrs.src, drawingPlacer(p.editor, livePos, node))
    }

    return {
      dom,
      update: (n) => { if (n.type !== node.type) return false; node = n as PMNode; paint(); return true },
      selectNode: () => dom.classList.add('sel'),
      deselectNode: () => dom.classList.remove('sel'),
      stopEvent: (e) => cap.contains(e.target as Node) || e.target === handle || e.target === fold || e.target === bar || !!(e.target as HTMLElement).closest?.('.tr-net'),
      ignoreMutation: () => true,
      destroy: () => { if (typedCaption === writeCaption) typedCaption = null; forget(dom); tools?.destroy(); clearTimeout(shut); removeEventListener('blur', hide); removeEventListener('beforeprint', hide); document.removeEventListener('visibilitychange', hide) },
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

/** Adresse YouTube reconstruite depuis l'identifiant (jamais l'adresse reçue telle quelle : elle pourrait être javascript:). */
export function ytUrl(url: string | null | undefined): string | null {
  const id = ytId(String(url || ''))
  if (!id) return null
  const start = ytStart(String(url))
  return `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}` : ''}`
}

export function ytId(url: string): string | null {
  const m = /(?:youtu\.be\/|v=|\/embed\/|\/shorts\/)([\w-]{11})/.exec(url || '')
  return m ? m[1] : null
}

/** Début demandé dans l'adresse (?t=90, &t=1m30s, &start=90), en secondes. */
export function ytStart(url: string): number {
  const m = /[?&#](?:t|start)=(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?(?:&|$)/.exec(url || '')
  if (!m) return 0
  return (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0))
}

/**
 * Vidéo YouTube : vignette, puis lecture DANS la note (lecteur youtube-nocookie) au clic sur ▶
 * ou au double-clic. « Ouvrir sur YouTube » passe par le navigateur par défaut (dans Trame.exe aussi).
 */
export const youtubeView: NodeViewRenderer = (p) => {
  let node = p.node as PMNode
  const dom = el('figure', 'tr-media tr-yt')
  dom.contentEditable = 'false'
  const box = el('div', 'yt', dom)
  let frame: HTMLIFrameElement | null = null
  const stop = () => { frame?.remove(); frame = null; box.classList.remove('playing') }
  const play = () => {
    const id = ytId(node.attrs.href)
    if (!id || frame) return
    const start = ytStart(node.attrs.href)
    frame = el('iframe', 'yt-frame', box)
    frame.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1${start ? `&start=${start}` : ''}`
    frame.title = 'Vidéo YouTube'
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
    frame.allowFullscreen = true
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    box.classList.add('playing')
  }
  const open = () => { const u = ytUrl(node.attrs.href); if (u) window.open(u, '_blank', 'noopener') }
  const img = el('img', '', box)
  img.alt = ''
  const btn = el('button', 'play', box)
  btn.type = 'button'
  btn.title = 'Lire la vidéo ici'
  btn.textContent = '▶'
  const cap = el('span', 'cap', box)
  cap.append('Vidéo YouTube — ▶ pour lire ici · ')
  const ext = el('a', 'yt-ext', cap)
  ext.textContent = 'Ouvrir sur YouTube ↗'
  ext.title = 'Ouvrir dans le navigateur'
  const shut = el('button', 'yt-stop', box)
  shut.type = 'button'
  shut.title = 'Fermer le lecteur'
  shut.textContent = '✕'
  const paint = () => {
    const id = ytId(node.attrs.href)
    ext.href = ytUrl(node.attrs.href) || '#'
    img.src = id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : ''
    dom.style.width = node.attrs.width || ''
  }
  paint()
  btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); play() })
  shut.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); stop() })
  ext.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); open() })
  img.addEventListener('dblclick', (e) => { e.preventDefault(); play() })
  return {
    dom,
    update: (n) => {
      if (n.type !== node.type) return false
      const ch = n.attrs.href !== node.attrs.href
      node = n as PMNode
      if (ch) stop()
      paint()
      return true
    },
    selectNode: () => dom.classList.add('sel'),
    deselectNode: () => dom.classList.remove('sel'),
    // les boutons gardent leurs clics (sinon l'éditeur les prend pour une sélection)
    stopEvent: (e) => e.type !== 'dragstart' && e.target instanceof Element && !!e.target.closest('.play, .yt-stop, .yt-ext'),
    ignoreMutation: () => true,
    destroy: stop,
  }
}

export const pdfView: NodeViewRenderer = (p) => {
  let node = p.node as PMNode
  const dom = el('a', 'pdfatt')
  dom.contentEditable = 'false'
  // PDF, image, vidéo, texte : ouverts dans un onglet ; le reste (.zip, .xlsx…) : téléchargé sous son nom
  const opens = () => /\.(pdf|png|jpe?g|gif|webp|svg|mp4|webm|txt)$/i.test(String(node.attrs.name || '')) || !/\.[a-z0-9]{1,6}$/i.test(String(node.attrs.name || ''))
  const paint = () => { dom.textContent = `📎 ${node.attrs.name}${node.attrs.size ? ` (${node.attrs.size})` : ''}`; dom.title = opens() ? 'Ouvrir le fichier' : 'Télécharger le fichier' }
  paint()
  dom.addEventListener('click', async (e) => {
    e.preventDefault()
    // seulement un fichier du coffre (asset:) ou une adresse sûre ; jamais javascript:
    const href = String(node.attrs.href || '')
    if (!href.startsWith('asset:') && !safeUrl(href)) return
    let u = await ctx.displayUrl(href)
    if (!u || !safeUrl(u)) return
    if (u.startsWith('blob:')) {
      // le type du fichier vient de son extension, pas du paquet reçu : jamais un « .pdf » servi en text/html
      try {
        const b = await (await fetch(u)).blob()
        u = URL.createObjectURL(new Blob([b], { type: typeForName(String(node.attrs.name || '')) }))
        const made = u
        setTimeout(() => URL.revokeObjectURL(made), 120_000)
      } catch { return }
    }
    if (opens()) { window.open(u, '_blank', 'noopener'); return }
    const a = document.createElement('a')
    a.href = u; a.download = String(node.attrs.name || 'fichier')
    document.body.append(a); a.click(); a.remove()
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
  // rien ne déborde du cadre (un lien géant posé sur toute l'appli, par exemple)
  dom.style.contain = 'paint'
  const root = dom.attachShadow({ mode: 'open' })
  // les nœuds nettoyés sont insérés tels quels : jamais de chaîne nettoyée réanalysée (mXSS)
  root.append(rawNodes(String(p.node.attrs.html || '')))
  return { dom, ignoreMutation: () => true }
}

/** Nœuds sûrs d'un bloc « HTML brut » (voir src/sanitize.ts) : ni script, ni MathML/SVG, styles en liste blanche. */
export function rawNodes(html: string): DocumentFragment {
  return cleanFragment(html, { forbidTags: RAW_FORBID })
}

/** Retire tout ce qui peut exécuter du code ou charger quelque chose de l'extérieur (voir src/sanitize.ts). */
export function sanitize(html: string): string {
  return cleanHtml(html, { forbidTags: RAW_FORBID })
}
