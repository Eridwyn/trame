/**
 * Page HTML autonome : un seul fichier, lisible dans n'importe quel navigateur, hors ligne,
 * images et dessins compris, avec les liens [[ ]] cliquables entre les notes partagées.
 * Imprimée (« Enregistrer en PDF »), elle donne un PDF dont les liens renvoient aux bonnes pages.
 */
import { cleanElement, RAW_FORBID } from '../sanitize'
import { generateHTML, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../editor/schema'
import { exportSommaire } from '../editor/sommaire'
import { dressTables } from '../editor/table/export'
import { netFor } from '../editor/table/view'
import { visibleDoc } from '../editor/table/visible'
import { maskDoc } from '../secret/mask'
import { BAR } from '../secret/words'
import { inkBlurred } from '../secret/ink'
import { HIDDEN_IMAGE, zoned } from '../secret/redact'
import { colorize, loadCodeColors } from '../editor/code'
import * as media from '../store/media'
import type { Note } from '../model'
import { backlinks } from './collect'
import { dressNet, drawingsOf, shareNets, type NetNodes } from './net'
import type { Keep } from '../drawing/net/fiche'
import { anchor, pageFromBodies, loadNoteCss, type PageOpts } from './page'
export { anchor, noteCss, loadNoteCss, type PageOpts } from './page'


/** Remplace les références internes (asset:…, dessins dont les images sont à part) par des data: autonomes. */
export async function inlineDoc(doc: JSONContent, inline: (src: string) => Promise<string> = media.inlineUrl): Promise<JSONContent> {
  const walk = async (n: JSONContent): Promise<JSONContent> => {
    const out: JSONContent = { ...n }
    if (n.attrs) {
      out.attrs = { ...n.attrs }
      for (const k of ['src', 'href'] as const) {
        const v = n.attrs[k]
        if (typeof v === 'string' && n.type !== 'noteLink' && n.type !== 'youtube' && (v.startsWith('asset:') || v.startsWith('data:image/svg'))) out.attrs[k] = (await inline(v)) || v
      }
    }
    if (n.content) out.content = await Promise.all(n.content.map(walk))
    return out
  }
  return walk(doc)
}

/** Retire tout ce qui pourrait s'exécuter dans la page partagée (scripts, gestionnaires, liens javascript:). */
export function sanitize(root: ParentNode) {
  if (root instanceof Element) { cleanElement(root); return }
  const box = document.createElement('div')
  box.append(...root.childNodes)
  cleanElement(box)
  ;(root as Element | DocumentFragment).append(...box.childNodes)
}

/** Couleurs des blocs de code dans une page partagée, l'aperçu ou l'impression (après le nettoyage : on n'ajoute que des <span class>). */
function colorCode(box: HTMLElement) {
  for (const code of box.querySelectorAll<HTMLElement>('pre > code')) {
    const lang = /(?:^|\s)language-(\S+)/.exec(code.className)?.[1] ?? null
    const text = code.textContent ?? ''
    const { spans } = colorize(text, lang)
    if (!spans.length) continue
    const d = box.ownerDocument
    const frag = d.createDocumentFragment()
    let at = 0
    for (const [a, b, cls] of spans) {
      if (a < at) continue // classes imbriquées : déjà couvert
      if (a > at) frag.append(text.slice(at, a))
      const s = d.createElement('span'); s.className = cls; s.textContent = text.slice(a, b)
      frag.append(s); at = b
    }
    frag.append(text.slice(at))
    code.replaceChildren(frag)
  }
}

function hideZoned(n: JSONContent): JSONContent {
  if (zoned(n) || ((n.type === 'drawing' || n.type === 'image') && inkBlurred(n.attrs?.src))) return { ...n, attrs: { ...n.attrs, src: HIDDEN_IMAGE, text: null } }
  return n.content ? { ...n, content: n.content.map(hideZoned) } : n
}
/** HTML du contenu d'une note, liens [[ ]] réécrits vers les ancres de la page. */
/** (`id` : la note, pour les ancres de son sommaire quand la page en contient plusieurs) */
export function noteBody(doc: JSONContent, shared: Set<string>, id = ''): string {
  return noteBodyNode(doc, shared, id).innerHTML
}

/** la barre d'une donnée retirée : un trait plein, sans jour entre ses caractères */
function drawBars(box: HTMLElement) {
  const walker = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT), found: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if ((n as Text).data.includes(BAR)) found.push(n as Text)
  for (let text of found) {
    for (let at = text.data.indexOf(BAR); at >= 0; at = text.data.indexOf(BAR)) {
      const bar = text.splitText(at), rest = bar.splitText(BAR.length), span = box.ownerDocument.createElement('span')
      span.className = 'gone'; bar.replaceWith(span); span.append(bar); text = rest
    }
  }
}

/**
 * Contenu d'une note en NŒUDS nettoyés (document inerte) : l'aperçu de l'explorateur les importe tels quels,
 * sans réanalyser une chaîne nettoyée (mXSS).
 */
export function noteBodyNode(whole: JSONContent, shared: Set<string>, id = ''): HTMLElement {
  // filet : une image floutée arrivée jusqu'ici avec son original n'est pas montrée
  const doc = hideZoned(maskDoc(visibleDoc(whole)))
  const html = generateHTML(doc, schemaExtensions())
  const box = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild as HTMLElement
  // schémas : leurs fiches (attribut `net`, posé par shareNets) vont à l'image du même rang
  const nets = drawingsOf(doc).map((d) => d.attrs?.net as NetNodes | undefined), inks = nets.some(Boolean) ? [...box.querySelectorAll<HTMLElement>('img.ink')] : []
  exportSommaire(box, anchor(id))
  // blocs « HTML brut » repris de l'ancien carnet : affichés, mais nettoyés (sans MathML ni SVG, comme dans l'éditeur)
  for (const raw of box.querySelectorAll<HTMLElement>('div[data-raw]')) {
    raw.innerHTML = raw.textContent ?? ''
    cleanElement(raw, { forbidTags: RAW_FORBID })
    raw.removeAttribute('data-raw'); raw.className = 'raw'
  }
  for (const a of box.querySelectorAll<HTMLAnchorElement>('a.notelink')) {
    let id = (a.getAttribute('href') ?? '').replace(/^#note=/, '')
    try { id = decodeURIComponent(id) } catch { /* tel quel */ }
    if (shared.has(id)) a.setAttribute('href', '#' + anchor(id))
    else {
      const s = box.ownerDocument.createElement('span')
      s.className = 'notelink off'; s.title = 'Note non incluse dans ce partage'; s.textContent = a.textContent
      a.replaceWith(s)
    }
  }
  for (const a of box.querySelectorAll<HTMLAnchorElement>('a[href]:not(.notelink)')) {
    if (!a.getAttribute('href')!.startsWith('#')) { a.target = '_blank'; a.rel = 'noopener noreferrer' }
  }
  for (const a of box.querySelectorAll<HTMLAnchorElement>('a.pdfatt')) a.setAttribute('download', a.dataset.name || 'document.pdf')
  for (const a of box.querySelectorAll<HTMLAnchorElement>('a.yt')) { a.target = '_blank'; a.rel = 'noopener noreferrer' }
  // image réglée à une largeur, avec légende : la largeur porte sur l'ensemble, la légende se cale dessous (comme dans la note)
  for (const img of box.querySelectorAll<HTMLElement>('figure > img')) {
    if (img.style.width) { img.parentElement!.style.width = img.style.width; img.style.width = '100%' }
  }
  for (const t of box.querySelectorAll('table')) { const w = box.ownerDocument.createElement('div'); w.className = 'tableWrapper'; t.replaceWith(w); w.append(t) }
  sanitize(box)
  drawBars(box)
  dressTables(box) // après le nettoyage : n'ajoute que des classes et du texte
  inks.forEach((img, i) => { if (nets[i] && box.contains(img)) dressNet(img, nets[i]!) })
  // audit 0.3.8 : chez le lecteur, la case d'une tâche montre l'état mais ne se coche pas (elle n'aurait aucun effet)
  for (const c of box.querySelectorAll<HTMLInputElement>('li[data-checked] input[type="checkbox"]')) c.setAttribute('disabled', '')
  colorCode(box)
  keepHyphenated(box)
  // rien ne déborde d'un bloc brut (lien géant posé sur la page)
  for (const raw of box.querySelectorAll<HTMLElement>('div.raw')) raw.style.contain = 'paint'
  return box
}

/**
 * Audit 0.3.8 ter : dans un tableau, un nom à tirets (« RTR-EDGE-01 ») ne passe plus à la ligne après un tiret
 * (la page partagée n'a pas le calcul des largeurs de l'appli) : le tableau défile plutôt que de couper le nom.
 * Seulement les mots courts (moins de 24 caractères), pour qu'une longue phrase à tirets puisse encore se couper.
 */
export function keepHyphenated(box: HTMLElement) {
  const doc = box.ownerDocument
  const walk = doc.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text
    if (t.parentElement?.closest('td,th') && !t.parentElement.closest('.nw') && /\S-\S/.test(t.data)) texts.push(t)
  }
  for (const t of texts) {
    const parts = t.data.split(/(\s+)/)
    if (!parts.some((w) => isHyphenName(w))) continue
    const frag = doc.createDocumentFragment()
    for (const w of parts) {
      if (isHyphenName(w)) { const s = doc.createElement('span'); s.className = 'nw'; s.textContent = w; frag.append(s) } else if (w) frag.append(w)
    }
    t.replaceWith(frag)
  }
}
const isHyphenName = (w: string) => w.length < 24 && /\S-\S/.test(w) && !/\s/.test(w)

/** Construit la page complète. Les notes doivent déjà avoir leurs fichiers intégrés (inlineDoc). */
export function buildPage(notes: Note[], opts: PageOpts): string {
  const shared = new Set(notes.map((n) => n.id))
  const back = backlinks(notes)
  return pageFromBodies(notes.map((n) => ({ id: n.id, title: n.title, folder: n.folder, updated: n.updated, html: noteBody(n.doc, shared, n.id), back: (back.get(n.id) ?? []).map((b) => ({ id: b.id, title: b.title })) })), opts)
}

/** Tout en un : intègre les fichiers puis construit la page (inline : conversion des fichiers, gardée en mémoire par l'entretien des liens). */
export async function makePage(notes: Note[], opts: PageOpts, inline?: (src: string) => Promise<string>, keep?: Keep): Promise<string> {
  await netFor(notes.map((n) => n.doc))
  await loadCodeColors() // chargées à la demande : la page partagée a ses couleurs dès la première fois
  await loadNoteCss() // styles des notes, chargés à la demande aussi
  const ready = await Promise.all((await shareNets(notes, keep)).map(async (n) => ({ ...n, doc: await inlineDoc(n.doc, inline) })))
  return buildPage(ready, opts)
}
