/**
 * Page HTML autonome : un seul fichier, lisible dans n'importe quel navigateur, hors ligne,
 * images et dessins compris, avec les liens [[ ]] cliquables entre les notes partagées.
 * Imprimée (« Enregistrer en PDF »), elle donne un PDF dont les liens renvoient aux bonnes pages.
 */
import { cleanElement, RAW_FORBID } from '../sanitize'
import { generateHTML, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../editor/schema'
import { colorize, loadCodeColors } from '../editor/code'
import * as media from '../store/media'
import type { Note } from '../model'
import { backlinks } from './collect'
import appCss from '../styles.css?raw'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
export const anchor = (id: string) => 'n-' + id.replace(/[^\w-]/g, '_')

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

/** HTML du contenu d'une note, liens [[ ]] réécrits vers les ancres de la page. */
export function noteBody(doc: JSONContent, shared: Set<string>): string {
  return noteBodyNode(doc, shared).innerHTML
}

/**
 * Contenu d'une note en NŒUDS nettoyés (document inerte) : l'aperçu de l'explorateur les importe tels quels,
 * sans réanalyser une chaîne nettoyée (mXSS).
 */
export function noteBodyNode(doc: JSONContent, shared: Set<string>): HTMLElement {
  const html = generateHTML(doc, schemaExtensions())
  const box = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstElementChild as HTMLElement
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
  for (const t of box.querySelectorAll('table')) { const w = box.ownerDocument.createElement('div'); w.className = 'tableWrapper'; t.replaceWith(w); w.append(t) }
  sanitize(box)
  colorCode(box)
  // rien ne déborde d'un bloc brut (lien géant posé sur la page)
  for (const raw of box.querySelectorAll<HTMLElement>('div.raw')) raw.style.contain = 'paint'
  return box
}

/** Les règles de mise en forme des notes, reprises de l'appli (le thème sombre suit celui de l'appareil). */
export function noteCss(css = appCss): string {
  const out: string[] = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').matchAll(re)) {
    const sel = m[1].trim()
    if (sel === ':root') out.push(`:root{${m[2]}}`)
    else if (sel === '[data-theme="dark"]') out.push(`@media (prefers-color-scheme:dark){:root{${m[2]}}}`)
    else if (/(^|,)\s*\.editor\b/.test(sel) && !/ProseMirror|is-editor-empty|selectedCell|column-resize|resize-cursor/.test(sel)) out.push(`${sel}{${m[2]}}`)
  }
  return out.join('\n')
}

const PAGE_CSS = `
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text);font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif;font-size:15px}
.wrap{display:flex;min-height:100vh}
nav{width:270px;flex:none;background:var(--side);border-right:1px solid var(--border);padding:18px 14px;position:sticky;top:0;height:100vh;overflow:auto}
nav h1{font-size:17px;margin:0 0 4px}
nav .sub{color:var(--muted);font-size:12.5px;margin:0 0 14px}
nav h2{font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);margin:14px 0 4px}
nav a{display:block;padding:5px 8px;border-radius:7px;color:var(--text);text-decoration:none;font-size:14px}
nav a:hover{background:var(--hover)}
main{flex:1;min-width:0;padding:28px clamp(16px,5vw,60px) 80px}
main>section{display:none;max-width:860px;margin:0 auto;background:var(--panel);border-radius:14px;box-shadow:var(--shadow);padding:28px clamp(16px,4vw,44px)}
main>section:target{display:block}
main:not(:has(>section:target))>section:first-of-type{display:block}
section>h1.title{font-size:28px;margin:0 0 4px}
section>.meta{color:var(--muted);font-size:13px;margin-bottom:18px}
.back{margin-top:28px;padding-top:12px;border-top:1px solid var(--border);font-size:13.5px;color:var(--muted)}
.back a{color:var(--accent)}
main .editor{min-height:0}
.editor img{max-width:100%;height:auto;border-radius:8px}
.editor img.center{display:block;margin:8px auto}.editor img.right{display:block;margin:8px 0 8px auto}
.editor figure{margin:10px 0}.editor figcaption{color:var(--muted);font-size:13px;text-align:center}
.editor video{max-width:100%}
.editor .notelink{background:var(--accent-soft);border-radius:5px;padding:0 5px;text-decoration:none}
.editor .notelink.off{color:var(--muted);background:var(--hover);cursor:help}
.editor .pdfatt,.editor .yt{display:inline-block;border:1px solid var(--border);border-radius:9px;padding:6px 12px;text-decoration:none;margin:4px 0}
.editor li[data-checked]{list-style:none}.editor li[data-checked]::before{content:"☐ ";margin-left:-20px}.editor li[data-checked="true"]::before{content:"☑ "}
.editor .callout{border-radius:10px;padding:8px 14px;margin:10px 0}
.foot{color:var(--muted);font-size:12px;text-align:center;margin-top:30px}
@media (max-width:760px){.wrap{display:block}nav{position:static;width:auto;height:auto;border-right:none;border-bottom:1px solid var(--border)}main{padding:14px 8px 60px}main>section{border-radius:10px}}
@media print{
  nav{position:static;height:auto;width:auto;border:none;background:none;break-after:page}
  .wrap{display:block} main{padding:0} .foot{display:none}
  main>section,main>section:target,main:not(:has(>section:target))>section:first-of-type{display:block;box-shadow:none;border-radius:0;padding:0;max-width:none;break-before:page}
  .back{display:none} .editor pre{white-space:pre-wrap}
}`

export interface PageOpts { title: string; when?: Date }

/** Construit la page complète. Les notes doivent déjà avoir leurs fichiers intégrés (inlineDoc). */
export function buildPage(notes: Note[], opts: PageOpts): string {
  const shared = new Set(notes.map((n) => n.id))
  const back = backlinks(notes)
  const when = (opts.when ?? new Date()).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
  const byFolder = new Map<string, Note[]>()
  for (const n of notes) byFolder.set(n.folder, [...(byFolder.get(n.folder) ?? []), n])
  const nav = [...byFolder].map(([f, list]) => (byFolder.size > 1 ? `<h2>${esc(f)}</h2>` : '') + list.map((n) => `<a href="#${anchor(n.id)}">${esc(n.title || 'Sans titre')}</a>`).join('')).join('')
  const sections = notes.map((n) => {
    const bl = back.get(n.id) ?? []
    return `<section id="${anchor(n.id)}"><h1 class="title">${esc(n.title || 'Sans titre')}</h1>` +
      `<div class="meta">${esc(n.folder)} · modifiée le ${new Date(n.updated).toLocaleDateString('fr-FR')}</div>` +
      `<div class="editor">${noteBody(n.doc, shared)}</div>` +
      `<div class="back">${bl.length ? 'Notes qui renvoient ici : ' + bl.map((b) => `<a href="#${anchor(b.id)}">${esc(b.title || 'Sans titre')}</a>`).join(', ') : ''}</div></section>`
  }).join('\n')
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:; media-src data:; style-src 'unsafe-inline'; frame-src 'none'">
<meta name="generator" content="Trame">
<title>${esc(opts.title)}</title><style>${noteCss()}\n${PAGE_CSS}</style></head>
<body><div class="wrap"><nav><h1>${esc(opts.title)}</h1><p class="sub">${notes.length} note${notes.length > 1 ? 's' : ''} · partagé le ${when}</p>${nav}</nav>
<main>${sections}<p class="foot">Partagé depuis Trame</p></main></div></body></html>`
}

/** Tout en un : intègre les fichiers puis construit la page. */
export async function makePage(notes: Note[], opts: PageOpts): Promise<string> {
  await loadCodeColors() // chargées à la demande : la page partagée a ses couleurs dès la première fois
  const ready = await Promise.all(notes.map(async (n) => ({ ...n, doc: await inlineDoc(n.doc) })))
  return buildPage(ready, opts)
}
