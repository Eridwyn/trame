/**
 * Clipper web : une page devient une note normale, modifiable et annotable.
 * La page est récupérée par le petit serveur local (le navigateur ne peut pas lire un autre site),
 * ou envoyée telle quelle par le favori « Envoyer à Trame » (utile pour les pages derrière un mot de passe).
 * Le contenu principal est extrait (Readability : sans menus ni pubs), nettoyé, et les images sont
 * téléchargées et rangées dans le coffre : la note reste lisible hors ligne.
 */
import { cleanElement } from '../sanitize'
import { generateJSON, type JSONContent } from '@tiptap/core'
import { Readability } from '@mozilla/readability'
import { schemaExtensions } from '../editor/schema'
import * as assets from '../store/assets'

const MAX_IMAGES = 80

/** Le serveur local de Trame (relais) est-il là ? Il n'existe pas dans une version en ligne. */
export async function hasRelay(): Promise<boolean> {
  try { return (await fetch('__trame/ping', { cache: 'no-store' })).ok } catch { return false }
}

/**
 * `typed` : adresse donnée par la personne (la page à capturer), qui peut viser son réseau local (NAS…).
 * Sinon (images d'une page capturée), le relais refuse toute adresse locale, même après redirection,
 * sauf si `from` (adresse finale de la page, rendue par le relais lui-même) est elle-même locale.
 */
export async function fetchViaRelay(url: string, typed = false, from?: string): Promise<Response> {
  const q = '__trame/clip?url=' + encodeURIComponent(url) + (typed ? '&tapee=1' : '') + (from ? '&depuis=' + encodeURIComponent(from) : '')
  const r = await fetch(q, { headers: { 'X-Trame': '1' }, cache: 'no-store' })
  if (!r.ok) throw new Error(relayError(r.status, r.headers.get('content-type') || '', await r.text().catch(() => '')))
  return r
}

/** Protection anti-robot (Cloudflare, etc.) : la page reçue n'est qu'une vérification. */
export const isBotWall = (html: string) => /<title>\s*(just a moment|attention required|un instant|vérification|checking your browser|access denied|ddos-guard)/i.test(html) || /cf-browser-verification|challenge-platform|cf_chl_|captcha-delivery/i.test(html)

export const BOT_MSG = 'ce site bloque la capture automatique (protection anti-robot). Copie la page dans ton navigateur (Ctrl+A puis Ctrl+C) et colle-la dans « Coller une page ».'

/** Message court et clair, jamais le HTML de la page d'erreur. */
export function relayError(status: number, type: string, body: string): string {
  if (/^(Relais|Adresse|Requête|Redirection)/.test(body)) return body // message du serveur de Trame lui-même
  if (isBotWall(body) || status === 403 || status === 429 || status === 503) return BOT_MSG
  if (status === 404 || status === 410) return 'page introuvable (adresse à vérifier)'
  if (status === 413) return 'page trop lourde'
  if (status === 502 && /^Site injoignable/.test(body)) return 'site injoignable (adresse ou connexion à vérifier)'
  if (status === 508) return 'trop de redirections'
  if (!/html/.test(type) && body.length < 200) return body || 'erreur ' + status
  return 'le site a répondu par une erreur (' + status + ')'
}

/** Rend les adresses absolues et choisit la vraie image quand le site la charge « à la demande ». */
export function absolutize(doc: Document, base: string) {
  const abs = (v: string | null) => { if (!v) return null; try { return new URL(v.trim(), base).href } catch { return null } }
  for (const img of doc.querySelectorAll('img')) {
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original')
    const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset')
    let best = lazy || img.getAttribute('src')
    if (srcset) {
      const c = srcset.split(',').map((x) => x.trim().split(/\s+/)).map(([u, w]) => [u, parseFloat(w) || 1] as const).sort((a, b) => b[1] - a[1])[0]
      if (c && (!best || best.startsWith('data:image/gif') || best.startsWith('data:image/svg'))) best = c[0]
    }
    const a = abs(best)
    if (a) img.setAttribute('src', a); else img.remove()
    img.removeAttribute('srcset'); img.removeAttribute('data-srcset'); img.removeAttribute('loading')
  }
  for (const a of doc.querySelectorAll('a[href]')) {
    const h = a.getAttribute('href')!
    if (h.startsWith('#')) { a.removeAttribute('href'); continue }
    const v = abs(h); if (v) a.setAttribute('href', v); else a.removeAttribute('href')
  }
}

/** Retire tout ce qui pourrait s'exécuter ou charger quelque chose de l'extérieur à l'ouverture de la note. */
export function clean(root: Element) {
  cleanElement(root, {
    forbidTags: ['input', 'button', 'select', 'textarea', 'svg', 'canvas'],
    forbidAttr: ['style', 'class', 'id'],
  })
}

export interface Clip { title: string; doc: JSONContent; images: { ok: number; failed: number } }

/**
 * Transforme le HTML d'une page en note. `selection` : seulement le passage sélectionné.
 * `getImage` : télécharge une image (par le relais) ; null = impossible.
 */
export async function clipHtml(html: string, url: string, opts: { title?: string; selection?: string; getImage?: (u: string) => Promise<Blob | null> } = {}): Promise<Clip> {
  const page = new DOMParser().parseFromString(html, 'text/html')
  absolutize(page, url)
  let title = opts.title || page.title || url
  let content: string, byline: string | null = null, site: string | null = null
  if (opts.selection) {
    const d = new DOMParser().parseFromString(`<div>${opts.selection}</div>`, 'text/html')
    absolutize(d, url)
    content = d.body.innerHTML
  } else {
    const art = new Readability(page.cloneNode(true) as Document, { charThreshold: 200, keepClasses: false }).parse()
    content = art?.content || page.body?.innerHTML || ''
    title = art?.title || title
    // « Titre | Nom du site » → « Titre » quand la page a le même titre en h1
    const h1 = page.querySelector('article h1, main h1, h1')?.textContent?.trim()
    if (h1 && h1.length > 3 && title.startsWith(h1)) title = h1
    byline = art?.byline ?? null
    site = art?.siteName ?? null
  }
  const box = new DOMParser().parseFromString(`<div>${content}</div>`, 'text/html').body.firstElementChild as HTMLElement
  clean(box)
  // images : téléchargées et rangées dans le coffre
  let ok = 0, failed = 0
  const imgs = [...box.querySelectorAll('img')]
  for (const [i, img] of imgs.entries()) {
    const src = img.getAttribute('src') || ''
    const blob = i < MAX_IMAGES && /^https?:/.test(src) && opts.getImage ? await opts.getImage(src).catch(() => null) : null
    if (blob && blob.type.startsWith('image/') && blob.size > 0) {
      img.setAttribute('src', await assets.fromFile(blob)); ok++
    } else if (src.startsWith('data:image/') && !src.startsWith('data:image/svg')) {
      img.setAttribute('src', (await assets.fromDataUrl(src)) ?? ''); ok++
    } else {
      // jamais d'image chargée depuis Internet à l'ouverture d'une note : un lien à la place
      const a = box.ownerDocument.createElement('a')
      a.href = src; a.textContent = '🖼 image : ' + (img.getAttribute('alt') || src.split('/').pop() || 'voir')
      img.replaceWith(a); failed++
    }
  }
  // figures → image + légende simple
  const body = generateJSON(box.innerHTML, schemaExtensions())
  const when = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
  const meta: JSONContent[] = [
    { type: 'text', text: '🌐 Source : ' },
    { type: 'text', text: site || hostOf(url), marks: [{ type: 'link', attrs: { href: url } }] },
    { type: 'text', text: ` · capturée le ${when}` + (byline ? ` · ${byline}` : '') },
  ]
  const head: JSONContent = { type: 'callout', attrs: { kind: 'info' }, content: [{ type: 'paragraph', content: meta }] }
  return { title: title.trim().slice(0, 200), doc: { type: 'doc', content: [head, ...(body.content?.length ? body.content : [{ type: 'paragraph' }])] }, images: { ok, failed } }
}

const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u } }

/** Récupère et transforme une page à partir de son adresse (par le relais local). */
export async function clipUrl(url: string): Promise<Clip> {
  const r = await fetchViaRelay(url, true)
  const type = r.headers.get('content-type') || ''
  if (!/html|xml/.test(type)) throw new Error('ce n’est pas une page web (' + (type.split(';')[0] || 'type inconnu') + ')')
  const final = decodeURI(r.headers.get('x-trame-final-url') || url)
  const buf = await r.arrayBuffer()
  const cs = /charset=([\w-]+)/i.exec(type)?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(buf.slice(0, 4096)))?.[1] || 'utf-8'
  let html: string
  try { html = new TextDecoder(cs).decode(buf) } catch { html = new TextDecoder().decode(buf) }
  if (isBotWall(html)) throw new Error(BOT_MSG)
  // images d'une page du réseau local (NAS, intranet) : permises au réseau local ; d'une page publique : jamais
  return clipHtml(html, final, { getImage: (u) => relayImage(u, final) })
}

export async function relayImage(u: string, from?: string): Promise<Blob | null> {
  const r = await fetchViaRelay(u, false, from)
  const b = await r.blob()
  return b.type.startsWith('image/') ? b : null
}

/** Le lien « favori » à glisser dans la barre de favoris du navigateur. */
export function bookmarklet(origin: string): string {
  // L'adresse de la page part toujours dans le lien (#clip=…) : si le site empêche Trame de lui parler
  // (beaucoup de sites coupent le lien entre onglets, « COOP »), Trame capture la page par son adresse.
  const code = `(()=>{const T=${JSON.stringify(origin)};let sel='';const s=getSelection();if(s&&s.rangeCount&&!s.isCollapsed){const d=document.createElement('div');for(let i=0;i<s.rangeCount;i++)d.append(s.getRangeAt(i).cloneContents());sel=d.innerHTML}const u=T+'/#clip='+encodeURIComponent(location.href);const w=open(u,'trame');if(!w){location.href=u;return}const m={trame:'clip',url:location.href,title:document.title,html:document.documentElement.outerHTML,sel};const f=e=>{if(e.origin===T&&e.data&&e.data.trame==='clip-ready'){w.postMessage(m,T);removeEventListener('message',f)}};addEventListener('message',f);setTimeout(()=>removeEventListener('message',f),600000)})()`
  return 'javascript:' + encodeURIComponent(code).replace(/%2C/g, ',').replace(/%3D/g, '=').replace(/%3A/g, ':').replace(/%2F/g, '/')
}
