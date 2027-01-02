/**
 * LE nettoyeur HTML de Trame (audit du 16/12) : tout HTML venu d'ailleurs (page clippée, import Word,
 * Markdown, bloc « HTML brut », note partagée) passe par ici avant d'être affiché.
 *
 * Les adresses sont jugées sur une LISTE BLANCHE de schémas, après avoir retiré ce que le navigateur ignore
 * (avant, `java&#9;script:` passait). Les animations SVG (qui peuvent réécrire un lien) sont retirées.
 * Adresses permises : http(s), mailto, tel, blob:, asset: (fichiers du coffre), images en data:, et les
 * adresses relatives (#ancre, /chemin). Jamais javascript:, vbscript:, data:text/html…
 * Les images https restent permises ici (notes de l'appli) ; une page partagée les retient (cleanPage), et les réponses de l’IA passent en plus par
 * `answerFragment` (src/ai/render.ts), qui retire tout ce qui se charge sans clic.
 */

/** Adresses autorisées dans href / src / xlink:href… (testées après retrait des espaces et caractères de contrôle). */
export const SAFE_URL = /^(?:(?:https?|mailto|tel|blob|asset):|data:(?:image\/(?:png|jpe?g|gif|webp|bmp|avif|svg\+xml)|video\/[\w.+-]+|application\/pdf)[;,]|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i

/** L'adresse est-elle sûre à mettre dans un lien ou une image ? (même règle que le nettoyeur) */
export function safeUrl(u: unknown): string | null {
  if (typeof u !== 'string') return null
  // le navigateur ignore espaces, tabulations et retours à la ligne dans le schéma : on fait pareil avant de tester
  // eslint-disable-next-line no-control-regex -- ces caractères invisibles sont justement ceux à retirer
  const v = u.replace(/[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/g, '')
  return SAFE_URL.test(v) ? u : null
}

export interface CleanOptions {
  /** balises retirées en plus (avec leur contenu) */
  forbidTags?: string[]
  /** attributs retirés en plus */
  forbidAttr?: string[]
}

/** Toujours retirées, avec leur contenu (code, cadres, formulaires, animations SVG capables de changer un lien…).
 *  xmp/noembed/noframes/plaintext/mglyph/malignmark : leur contenu change de sens d'une analyse à l'autre (mXSS). */
const FORBID = ['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'meta', 'base', 'form', 'style', 'template', 'noscript', 'portal', 'animate', 'set', 'animatemotion', 'animatetransform', 'handler', 'listener', 'foreignobject', 'xmp', 'noembed', 'noframes', 'plaintext', 'mglyph', 'malignmark']
/** Blocs « HTML brut » : en plus, ni MathML ni SVG (espaces de noms étrangers, terrain des mXSS). */
export const RAW_FORBID = ['math', 'svg']
/** Attributs qui portent une adresse : vérifiés par safeUrl. */
const URL_ATTR = new Set(['href', 'src', 'xlink:href', 'poster', 'background', 'cite', 'longdesc', 'data', 'codebase', 'dynsrc', 'lowsrc'])
/** Toujours retirés. */
const DROP_ATTR = new Set(['srcset', 'formaction', 'action', 'ping', 'srcdoc', 'http-equiv', 'xmlns:xlink', 'attributename'])

// ---------------------------------------------------------------- styles en liste blanche
/**
 * Propriétés CSS gardées dans un attribut style : de quoi garder l'apparence d'une note (couleurs, polices,
 * alignement, bordures, marges, tailles…), jamais de quoi sortir du cadre de la note (position, z-index,
 * transform…) ni charger quoi que ce soit (url(), image-set()…). Valeur : règle propre à la propriété, sinon
 * la règle générale (VALUE).
 */
const KEYWORD = /^[a-z-]+(?:\s+[a-z-]+)*$/i
const STYLE_PROPS: Record<string, RegExp | null> = {
  color: null, 'background-color': null, background: null,
  font: null, 'font-family': null, 'font-size': null, 'font-weight': null, 'font-style': null, 'font-variant': null,
  'text-decoration': null, 'text-decoration-line': null, 'text-decoration-color': null, 'text-decoration-style': null, 'text-decoration-thickness': null,
  'text-align': KEYWORD, 'text-indent': null, 'text-transform': KEYWORD, 'text-shadow': null, 'text-overflow': KEYWORD,
  'line-height': null, 'letter-spacing': null, 'word-spacing': null, 'white-space': KEYWORD, 'word-break': KEYWORD, 'overflow-wrap': KEYWORD, 'word-wrap': KEYWORD,
  'vertical-align': null, direction: KEYWORD,
  'list-style-type': KEYWORD, 'list-style-position': KEYWORD,
  border: null, 'border-top': null, 'border-right': null, 'border-bottom': null, 'border-left': null,
  'border-color': null, 'border-style': null, 'border-width': null, 'border-radius': null, 'border-collapse': KEYWORD, 'border-spacing': null,
  'border-top-color': null, 'border-right-color': null, 'border-bottom-color': null, 'border-left-color': null,
  'border-top-style': KEYWORD, 'border-right-style': KEYWORD, 'border-bottom-style': KEYWORD, 'border-left-style': KEYWORD,
  'border-top-width': null, 'border-right-width': null, 'border-bottom-width': null, 'border-left-width': null,
  margin: null, 'margin-top': null, 'margin-right': null, 'margin-bottom': null, 'margin-left': null,
  padding: null, 'padding-top': null, 'padding-right': null, 'padding-bottom': null, 'padding-left': null,
  width: null, height: null, 'min-width': null, 'max-width': null, 'min-height': null, 'max-height': null,
  display: /^(?:block|inline|inline-block|flex|inline-flex|grid|list-item|none|table|table-row|table-cell|table-caption|table-header-group|table-row-group|table-footer-group|table-column|table-column-group)$/i,
  'box-sizing': KEYWORD, float: KEYWORD, clear: KEYWORD, overflow: KEYWORD, 'overflow-x': KEYWORD, 'overflow-y': KEYWORD,
  'table-layout': KEYWORD, 'caption-side': KEYWORD, 'empty-cells': KEYWORD,
  'flex-direction': KEYWORD, 'flex-wrap': KEYWORD, 'justify-content': KEYWORD, 'align-items': KEYWORD, gap: null,
  // pas de texte presque invisible par-dessus autre chose
  opacity: /^(?:0?\.[2-9]\d*|1(?:\.0*)?)$/,
}
/** Fonctions CSS permises dans une valeur (couleurs, calculs, dégradés) : jamais url(), image-set(), element()… */
const CSS_FUNC = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'calc', 'min', 'max', 'clamp', 'var', 'linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient'])

/** Une valeur CSS sans danger pour cette propriété ? (sans échappement, commentaire, url(), ni marge négative) */
export function safeCssValue(prop: string, value: unknown): boolean {
  if (typeof value !== 'string') return false
  const p = prop.trim().toLowerCase()
  if (!(p in STYLE_PROPS)) return false
  const v = value.trim().replace(/\s*!important$/i, '')
  // \ (échappement : u\rl), commentaires (u/**/rl), fin de déclaration ou de bloc, chevrons, @import, expression()
  if (!v || v.length > 300 || /[\\;{}<>@]|\/\*|expression|javascript:/i.test(v) || /\p{Cc}/u.test(v.replace(/[\t\n\r\f]/g, ' '))) return false
  for (const m of v.matchAll(/([a-z-]*)\s*\(/gi)) if (!CSS_FUNC.has(m[1].toLowerCase())) return false
  if (/^(?:margin|padding)/.test(p) && /(?:^|[\s(,])-\s*[\d.]/.test(v)) return false
  const rule = STYLE_PROPS[p]
  return rule ? rule.test(v) : true
}

/** Garde seulement les déclarations sûres d'un attribut style (liste blanche) ; '' si rien ne reste. */
export function cleanStyle(style: unknown): string {
  if (typeof style !== 'string') return ''
  // une valeur avec « ; » entre guillemets (font-family: "a;b") est rare : la déclaration est simplement perdue
  if (/\\|\/\*/.test(style)) return ''
  const out: string[] = []
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':')
    if (i < 1) continue
    const prop = decl.slice(0, i).trim().toLowerCase(), value = decl.slice(i + 1).trim()
    if (safeCssValue(prop, value)) out.push(`${prop}: ${value}`)
  }
  return out.join('; ')
}

/** Nettoie un élément EN PLACE. */
export function cleanElement(root: Element, o: CleanOptions = {}): void {
  const forbid = new Set([...FORBID, ...(o.forbidTags ?? []).map((t) => t.toLowerCase())])
  const dropAttr = new Set([...DROP_ATTR, ...(o.forbidAttr ?? []).map((a) => a.toLowerCase())])
  const walk = (el: Element) => {
    for (const child of [...el.children]) {
      if (forbid.has(child.localName.toLowerCase()) || forbid.has(child.tagName.toLowerCase())) { child.remove(); continue }
      for (const a of [...child.attributes]) {
        const n = a.name.toLowerCase()
        if (n.startsWith('on') || dropAttr.has(n)) child.removeAttribute(a.name)
        else if (URL_ATTR.has(n) || n.endsWith(':href')) { if (!safeUrl(a.value)) child.removeAttribute(a.name) }
        // styles en liste blanche : ni pisteur (url(), u\rl(), image-set()), ni lien invisible posé sur toute l'appli
        else if (n === 'style') { const s = cleanStyle(a.value); if (s) child.setAttribute('style', s); else child.removeAttribute('style') }
      }
      walk(child)
    }
  }
  walk(root)
}

/**
 * Nettoie une chaîne HTML et rend les NŒUDS nettoyés, prêts à insérer dans `into` (document de la page).
 * À préférer à cleanHtml : une chaîne nettoyée puis réanalysée n'est pas forcément l'arbre nettoyé (mXSS).
 */
export function cleanFragment(html: string, o: CleanOptions = {}, into: Document = document): DocumentFragment {
  const d = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  cleanElement(d.body, o)
  const frag = into.createDocumentFragment()
  for (const n of [...d.body.childNodes]) frag.append(into.importNode(n, true))
  return frag
}

/** Nettoie une chaîne HTML et rend le HTML sûr (pour un fichier exporté ; à l'écran, préférer cleanFragment). */
export function cleanHtml(html: string, o: CleanOptions = {}): string {
  const d = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  cleanElement(d.body, o)
  return d.body.innerHTML
}

/**
 * Politique de la page d'un partage par lien. Les images du web n'y sont pas : les charger montrerait l'adresse IP du
 * lecteur au site qui les garde. Elles ne s'affichent qu'à sa demande (`web` de cleanPage).
 */
export const PAGE_CSP = "default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; frame-src 'none'"

const WEB_CSS = '.web-img{display:inline-block;max-width:100%;box-sizing:border-box;padding:10px 14px;border:1px solid rgba(127,127,160,.4);border-radius:10px;font-size:13px;line-height:1.4;color:inherit;text-decoration:none;overflow-wrap:anywhere}'

/** Chaque image gardée sur un autre site → une carte qui dit où elle est, et qui l'ouvre à part au clic. */
function holdWebImages(body: Element, web: boolean): void {
  for (const img of body.querySelectorAll('img')) {
    const src = (img.getAttribute('src') ?? '').trim()
    const kind = /^(https?):/i.exec(src)?.[1].toLowerCase()
    if (!kind || (web && kind === 'https')) continue
    let host: string
    try { host = new URL(src).hostname } catch { img.remove(); continue }
    // pas de lien dans un lien : la page est relue sous forme de texte, il serait coupé en deux
    const card = body.ownerDocument.createElement(img.closest('a') ? 'span' : 'a')
    card.className = kind === 'https' ? 'web-img' : 'web-img seule' // http : jamais chargée ici, seulement ouverte à part
    if (card.localName === 'a') { card.setAttribute('href', src); card.setAttribute('target', '_blank'); card.setAttribute('rel', 'noopener noreferrer') }
    const alt = img.getAttribute('alt')?.trim()
    card.textContent = `🖼 ${alt ? alt + ' : image' : 'Image'} gardée sur ${host}, pas chargée pour ne pas lui montrer ton adresse IP`
    img.replaceWith(card)
  }
}

/** Nombre d'images du web qui attendent l'accord du lecteur, dans une page rendue par cleanPage. */
export const heldImages = (page: string): number => page.match(/<(?:a|span) class="web-img"/g)?.length ?? 0

/**
 * Page complète d'un partage par lien, reconstruite avant affichage (lire.html) : n'importe qui peut chiffrer
 * sa propre page et forger un lien. On ne garde que le titre, les feuilles de style sans adresse ni import,
 * et le corps nettoyé (sans meta : pas de redirection vers un faux écran ; ni MathML ni SVG), sous notre CSP.
 * `web` : le lecteur a demandé les images gardées sur d'autres sites.
 */
export function cleanPage(html: string, web = false): string {
  const d = new DOMParser().parseFromString(html, 'text/html')
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
  const css = [...d.querySelectorAll('style')].map((s) => s.textContent ?? '')
    .filter((t) => !/url\s*\(|image-set|@import|\\|expression|<\//i.test(t))
    .join('\n')
  cleanElement(d.body, { forbidTags: RAW_FORBID })
  holdWebImages(d.body, web)
  return `<!DOCTYPE html>\n<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">` +
    `<meta http-equiv="Content-Security-Policy" content="${web ? PAGE_CSP.replace('img-src data:', 'img-src data: https:') : PAGE_CSP}"><title>${esc(d.title)}</title><style>${css}\n${WEB_CSS}</style></head>` +
    `<body>${d.body.innerHTML}</body></html>`
}
