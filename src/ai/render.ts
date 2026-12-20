/**
 * Affichage du panneau IA : réponse mise en forme au fil de l'eau (sans clignoter), zone de saisie
 * qui s'agrandit, touche Entrée.
 */
import type { JSONContent } from '@tiptap/core'
import { cleanFragment } from '../sanitize'
import { parseAnswer, previewHtml, type Objs } from './markers'

// ------------------------------------------------------------------ saisie

/** Entrée envoie ; Maj+Entrée va à la ligne ; pendant une saisie IME (japonais, accents composés…), rien. */
export function isSendKey(e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing'> & { keyCode?: number; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): boolean {
  if (e.key !== 'Enter' || e.shiftKey || e.altKey) return false
  // 229 : touche « en composition » de certains navigateurs (Safari) où isComposing reste faux
  if (e.isComposing || e.keyCode === 229) return false
  return true
}

/** Hauteur au contenu, jusqu'à `max` px ; au-delà, la zone défile. */
export function autoGrow(ta: HTMLTextAreaElement, max: number) {
  ta.style.height = 'auto'
  const want = ta.scrollHeight + 2
  const h = Math.max(Math.min(want, max), 0)
  ta.style.height = h + 'px'
  ta.style.overflowY = want > max ? 'auto' : 'hidden'
}

// ------------------------------------------------------------------ réponse au fil de l'eau

/**
 * Texte en cours d'arrivée → texte analysable : on retire la balise ou l'entité coupée à la fin
 * (« <tab », « &am », « [lien:1 ») pour ne pas l'afficher une fraction de seconde en clair.
 */
export function settled(text: string): string {
  return text
    .replace(/<[^>]*$/, '')
    .replace(/&[#\w]*$/, '')
    .replace(/\[(?:img|obj|video|pj|lien)?:?\d*$/, '')
    // un schéma en cours d'écriture : son JSON n'a pas d'intérêt à l'écran
    .replace(/```[ \t]*schema[^\n]*\n(?:(?!```)[\s\S])*$/i, '\n\n🖧 Schéma en préparation…\n\n')
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/**
 * HTML d'une réponse de « Questions à mes notes » : les [lien:N] deviennent des boutons qui ouvrent la
 * note (au clic, à Entrée ou à Espace).
 */
export function answerHtml(blocks: JSONContent[], refs: Objs): string {
  return previewHtml(blocks, { list: [] }).replace(/<span class="ai-chip">❔ lien:(\d+)<\/span>/g, (_m, n) => {
    const r = refs.list[+n - 1]
    return r ? `<button type="button" class="ai-ref" data-id="${esc(String(r.attrs!.id))}">📝 ${esc(String(r.attrs!.title))}</button>` : ''
  })
}

/** Remplace le contenu de `target` par `frag` en gardant les premiers blocs identiques (pas de clignotement). */
export function patchChildren(target: Element, frag: DocumentFragment) {
  const next = [...frag.childNodes]
  const cur = [...target.childNodes]
  let i = 0
  while (i < next.length && i < cur.length && cur[i].isEqualNode(next[i])) i++
  for (const n of cur.slice(i)) n.remove()
  for (const n of next.slice(i)) target.append(n)
}

/** audit 0.3.8 : balises qui chargent quelque chose toutes seules (image, son, vidéo, cadre, SVG…). */
const AUTOLOAD_TAGS = 'img,picture,source,track,video,audio,iframe,frame,frameset,object,embed,applet,svg,math,image,use,link,meta,input[type="image" i]'
/** audit 0.3.8 : attributs qui portent une adresse chargée sans clic (href reste : lien cliquable seulement). */
const AUTOLOAD_ATTR = ['src', 'srcset', 'poster', 'background', 'data', 'lowsrc', 'dynsrc', 'xlink:href', 'imagesrcset']

/**
 * audit 0.3.8 : HTML d'une réponse de l'IA → nœuds sans RIEN qui se charge tout seul. En plus du nettoyeur
 * commun (qui garde les images https d'une page clippée), on retire tout média et tout style avec une
 * adresse : l'adresse d'une image écrite par l'IA pourrait emporter des extraits des notes.
 * Les marqueurs [img:N] sont affichés en pastilles, donc rien de légitime n'est perdu ici.
 */
export function answerFragment(html: string): DocumentFragment {
  const frag = cleanFragment(html)
  for (const el of [...frag.querySelectorAll(AUTOLOAD_TAGS)]) el.remove()
  for (const el of [...frag.querySelectorAll('*')]) {
    for (const a of AUTOLOAD_ATTR) el.removeAttribute(a)
    const st = el.getAttribute('style')
    if (st && /url\s*\(|image-set|image\s*\(|@import|\\/i.test(st)) el.removeAttribute('style')
  }
  return frag
}

/** Met `text` (HTML ou Markdown de l'IA) en forme dans `target`, avec le nettoyeur de Trame (sans média : audit 0.3.8). */
export function renderInto(target: Element, text: string, toHtml: (blocks: JSONContent[]) => string) {
  let blocks: JSONContent[]
  try { blocks = parseAnswer(settled(text)) } catch { return } // morceau pas encore analysable : on attend le suivant
  patchChildren(target, answerFragment(toHtml(blocks)))
}

/**
 * Affichage au fil de l'eau, au plus une fois par image (et toutes les 80 ms au plus) : l'analyse de la
 * réponse entière à chaque mot ralentirait l'écran sur une longue réponse.
 */
export function liveRender(paint: (text: string) => void, every = 80) {
  let last = 0, pending: string | null = null, timer = 0
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f: FrameRequestCallback) => setTimeout(() => f(0), 16) as unknown as number
  const flush = () => {
    timer = 0
    if (pending === null) return
    const t = pending
    pending = null
    last = Date.now()
    paint(t)
  }
  return {
    push(text: string) {
      pending = text
      if (timer) return
      const wait = Math.max(0, every - (Date.now() - last))
      timer = setTimeout(() => raf(flush), wait) as unknown as number
    },
    /** dernier affichage tout de suite (fin de la réponse) */
    done() { if (timer) clearTimeout(timer); timer = 0; flush() },
    cancel() { if (timer) clearTimeout(timer); timer = 0; pending = null },
  }
}
