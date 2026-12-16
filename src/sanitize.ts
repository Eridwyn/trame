/**
 * LE nettoyeur HTML de Trame (audit du 16/12) : tout HTML venu d'ailleurs (page clippée, import Word,
 * Markdown, Notion, bloc « HTML brut », note partagée) passe par ici avant d'être affiché.
 *
 * Les adresses sont jugées sur une LISTE BLANCHE de schémas, après avoir retiré ce que le navigateur ignore
 * (avant, `java&#9;script:` passait). Les animations SVG (qui peuvent réécrire un lien) sont retirées.
 * Adresses permises : http(s), mailto, tel, blob:, asset: (fichiers du coffre), images en data:, et les
 * adresses relatives (#ancre, /chemin). Jamais javascript:, vbscript:, data:text/html…
 */

/** Adresses autorisées dans href / src / xlink:href… (testées après retrait des espaces et caractères de contrôle). */
export const SAFE_URL = /^(?:(?:https?|mailto|tel|blob|asset):|data:(?:image\/(?:png|jpe?g|gif|webp|bmp|avif|svg\+xml)|video\/[\w.+-]+|application\/pdf)[;,]|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i

/** L'adresse est-elle sûre à mettre dans un lien ou une image ? (même règle que le nettoyeur) */
export function safeUrl(u: unknown): string | null {
  if (typeof u !== 'string') return null
  // le navigateur ignore espaces, tabulations et retours à la ligne dans le schéma : on fait pareil avant de tester
  const v = u.replace(/[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/g, '')
  return SAFE_URL.test(v) ? u : null
}

export interface CleanOptions {
  /** balises retirées en plus (avec leur contenu) */
  forbidTags?: string[]
  /** attributs retirés en plus */
  forbidAttr?: string[]
}

/** Toujours retirées, avec leur contenu (code, cadres, formulaires, animations SVG capables de changer un lien…). */
const FORBID = ['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'meta', 'base', 'form', 'style', 'template', 'noscript', 'portal', 'animate', 'set', 'animatemotion', 'animatetransform', 'handler', 'listener', 'foreignobject']
/** Attributs qui portent une adresse : vérifiés par safeUrl. */
const URL_ATTR = new Set(['href', 'src', 'xlink:href', 'poster', 'background', 'cite', 'longdesc', 'data', 'codebase', 'dynsrc', 'lowsrc'])
/** Toujours retirés. */
const DROP_ATTR = new Set(['srcset', 'formaction', 'action', 'ping', 'srcdoc', 'http-equiv', 'xmlns:xlink', 'attributename'])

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
        // style="background:url(https://…)" : un pisteur chargé à l'ouverture de la note
        else if (n === 'style' && /url\s*\(|expression\s*\(|@import|javascript:/i.test(a.value)) child.removeAttribute(a.name)
      }
      walk(child)
    }
  }
  walk(root)
}

/** Nettoie une chaîne HTML et rend le HTML sûr. */
export function cleanHtml(html: string, o: CleanOptions = {}): string {
  const d = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  cleanElement(d.body, o)
  return d.body.innerHTML
}
