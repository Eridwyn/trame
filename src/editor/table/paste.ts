/** Tableau copié d'ailleurs (Excel, page web, Word) : le contenu et les couleurs de cases, dans un tableau de Trame. */
import type { EditorView } from '@tiptap/pm/view'
import { tableAround } from './model'

/** règles `.classe{…}` écrites avec le tableau (Excel y met la couleur, le gras et l'alignement des cases) */
function classRules(css: string): Map<string, string> {
  const m = new Map<string, string>()
  for (const r of css.matchAll(/\.([\w-]{1,60})\s{0,9}\{([^{}]{0,2000})\}/g)) m.set(r[1], ((m.get(r[1]) ?? '') + ';' + r[2]).slice(-4000))
  return m
}
/** met de côté les feuilles de style AVANT toute analyse : une feuille piégée ferait tomber l'onglet */
function takeStyles(html: string): [string, string] {
  let css = ''
  return [html.replace(/<style\b[\s\S]*?(?:<\/style\s*>|$)/gi, (s) => { if (css.length < 2e5) css += s.slice(0, 2e5); return '' }), css]
}
const BLOCK = 'p,div,ul,ol,h1,h2,h3,h4,h5,h6,pre,blockquote,table,figure'

export function modernPaste(html: string, view: EditorView): string {
  if (!/<t[dh][\s>]/i.test(html)) return html
  const [bare, css] = takeStyles(html), d = new DOMParser().parseFromString(bare, 'text/html'), ours = !!d.querySelector('[data-pm-slice]'), rules = classRules(css)
  for (const c of d.querySelectorAll<HTMLElement>('td,th')) {
    if (!ours) {
      const own = [...c.classList].map((k) => rules.get(k) ?? '').join(';')
      const from = (p: string) => new RegExp(`(?:^|;)\\s*${p}\\s*:\\s*([^;]+)`, 'i').exec(own)?.[1].trim() ?? ''
      const color = c.style.backgroundColor || c.getAttribute('bgcolor') || from('background-color') || /#[0-9a-f]{6}/i.exec(from('background'))?.[0] || ''
      if (color && !/^(#ffffff|#fff|white|rgb\(255, 255, 255\)|transparent|initial|none|auto)$/i.test(color)) c.dataset.bg = color
      const align = c.style.textAlign || c.getAttribute('align') || from('text-align'), bold = /^(700|800|900|bold)$/.test(c.style.fontWeight || from('font-weight'))
      if (!c.querySelector(BLOCK)) {
        // une ligne de code source HTML n'est pas une ligne de la case : seul <br> compte
        const p = d.createElement('p'), inner: HTMLElement = bold && c.tagName === 'TD' ? d.createElement('strong') : p
        inner.append(...c.childNodes)
        if (inner !== p) p.append(inner)
        if (/^(center|right)$/.test(align)) p.style.textAlign = align
        c.append(p)
      }
      c.removeAttribute('style'); c.removeAttribute('width'); c.removeAttribute('height'); c.removeAttribute('class')
    } else if (c.style.backgroundColor) c.dataset.bg = c.style.backgroundColor
    // la couleur est celle de la case : laissée ici, elle surlignerait aussi le texte
    c.style.removeProperty('background-color')
  }
  if (!ours) for (const t of d.querySelectorAll('table')) {
    t.className = 'tr2'
    t.removeAttribute('style')
    for (const x of t.querySelectorAll('colgroup')) x.remove()
    // légende : un paragraphe juste avant le tableau
    for (const x of t.querySelectorAll('caption')) { if (x.textContent!.trim()) { const p = d.createElement('p'); p.append(...x.childNodes); t.before(p) } x.remove() }
    const first = t.rows[0], cells = first ? [...first.cells] : []
    // première ligne de titres : seulement pour un nouveau tableau (collé dans un autre, ce sont des lignes comme les autres)
    const titles = t.rows.length > 1 && cells.length > 1 && cells.every((c) => c.textContent!.trim() && !/^[\d\s.,€%/:-]+$/.test(c.textContent!.trim()))
    if (tableAround(view.state.selection.$from)) { for (const c of t.querySelectorAll('th')) rename(c, 'td') } else if (titles) for (const c of cells) if (c.tagName === 'TD') rename(c, 'th')
  }
  return d.body.innerHTML
}
function rename(c: Element, tag: string) {
  const n = c.ownerDocument.createElement(tag)
  for (const a of c.attributes) n.setAttribute(a.name, a.value)
  if (tag === 'th') for (const s of c.querySelectorAll('strong')) s.replaceWith(...s.childNodes)
  n.append(...c.childNodes)
  c.replaceWith(n)
}
