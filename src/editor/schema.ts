/**
 * Le schéma des notes : TOUT ce qu'une note peut contenir.
 * Il sert à la fois à l'éditeur et à la conversion de l'ancien carnet (mêmes règles de lecture du HTML).
 * Chaque élément de l'ancien carnet a ici une règle de lecture ; ce qui n'en a pas finit dans un
 * bloc « HTML brut » (rawHtml) plutôt que d'être perdu.
 */
import { cellTone } from './cell-tone'
import { FONT_IDS } from '../ui/fonts'
import { Extension, Mark, Node, mergeAttributes, type AnyExtension } from '@tiptap/core'
import { cleanStyle, safeCssValue, safeUrl } from '../sanitize'
import StarterKit from '@tiptap/starter-kit'
import TextAlign from '@tiptap/extension-text-align'
import { TextStyle, TextStyleKit } from '@tiptap/extension-text-style'
import Highlight from '@tiptap/extension-highlight'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table'
import { Code } from '@tiptap/extension-code'
import { CodeBlock } from '@tiptap/extension-code-block'
import { codeColors, codeBlockView } from './code'
import { FoldAttrs, FoldBlock } from './fold'
import { InsertBelowMedia, KeepMedia } from './keep-media'
import { Sommaire } from './sommaire'
import { crossesHidden, deleteSeenRows, FILTERED } from './table/edit'
import { openText, zoneOf } from './table/model'
import { ctx } from './context'
import { imageView, drawingView, videoView, youtubeView, noteLinkView, pdfView, rawView, ytUrl } from './views'
import type { Node as PmNode } from '@tiptap/pm/model'

// ---------------------------------------------------------------- utilitaires
const styleWidth = (el: HTMLElement) => {
  const w = el.style?.width
  return w && /^\d+(\.\d+)?(%|px)$/.test(w) ? w : null
}
/** Déclaration « prop: valeur » seulement si la valeur passe la liste blanche CSS (attribut d'un paquet reçu : jamais « red;background:url(…) »). */
const css = (prop: string, v: unknown): string | null => (v && safeCssValue(prop, v) ? `${prop}:${String(v)}` : null)
const caption = (fig: Element) => fig.querySelector(':scope > figcaption')?.textContent?.trim() || null
const extraClasses = (el: Element, known: string[]) =>
  [...el.classList].filter((c) => !known.includes(c)).join(' ') || null

// ---------------------------------------------------------------- encadrés
declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: { toggleCallout: (kind: string) => ReturnType }
    trameMedia: {
      insertImage: (attrs: { src: string; alt?: string }) => ReturnType
      insertDrawing: (src: string) => ReturnType
    }
  }
}

/** L'encadré commence déjà par un emoji tapé à la main : son icône ferait doublon, elle n'est pas affichée (classe calculée, jamais enregistrée). */
const ownIcon = (n: PmNode) => /^\s*\p{Extended_Pictographic}/u.test(n.firstChild?.textContent ?? '')
const calloutClass = (n: PmNode) => `callout ${n.attrs.kind}${ownIcon(n) ? ' emoji' : ''}`

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return {
      kind: {
        default: 'info',
        parseHTML: (el) => ['warn', 'ok', 'info'].find((k) => el.classList.contains(k)) ?? 'info',
        renderHTML: (a) => ({ class: `callout ${a.kind}` }),
      },
    }
  },
  parseHTML: () => [{ tag: 'div.callout' }],
  renderHTML: ({ node, HTMLAttributes }) => ['div', { ...HTMLAttributes, class: calloutClass(node) }, 0],
  // dans la note, la classe suit ce qu'on tape
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div')
      dom.className = calloutClass(node)
      return { dom, contentDOM: dom, update: (n) => { if (n.type !== node.type) return false; const c = calloutClass(n); if (dom.className !== c) dom.className = c; return true } }
    }
  },
  addCommands() {
    return {
      toggleCallout:
        (kind) =>
        ({ editor, commands }) => {
          if (editor.isActive('callout', { kind })) return commands.lift('callout')
          if (editor.isActive('callout')) return commands.updateAttributes('callout', { kind })
          return commands.wrapIn('callout', { kind })
        },
    }
  },
})

// ---------------------------------------------------------------- images
const mediaAttrs = {
  src: { default: null as string | null },
  alt: { default: null as string | null },
  width: { default: null as string | null },
  align: { default: null as string | null },
  caption: { default: null as string | null },
}

function imgAttrs(img: HTMLElement, fig?: Element | null) {
  return {
    src: img.getAttribute('src'),
    alt: img.getAttribute('alt'),
    width: styleWidth(img),
    align: img.classList.contains('center') ? 'center' : img.classList.contains('right') ? 'right' : null,
    caption: fig ? caption(fig) : null,
  }
}

function renderMedia(tag: 'img', attrs: Record<string, unknown>, cls: string | null, extra: Record<string, string | null> = {}) {
  const a: Record<string, string> = {}
  if (attrs.src) a.src = String(attrs.src)
  if (attrs.alt) a.alt = String(attrs.alt)
  const classes = [cls, (attrs.align as string | null) || null, attrs.small ? 'small' : null, attrs.cls as string | null].filter(Boolean)
  if (classes.length) a.class = classes.join(' ')
  const w = css('width', attrs.width)
  if (w) a.style = w
  for (const [k, v] of Object.entries(extra)) if (v) a[k] = v
  const img = [tag, a] as const
  return attrs.caption ? (['figure', {}, img, ['figcaption', {}, String(attrs.caption)]] as const) : img
}

export const Image = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      ...mediaAttrs,
      small: { default: false },
      /** réduite à une ligne dans la note (pliage) */
      folded: { default: false },
      /** classes d'origine à conserver (ex. pdfpg = page de PDF importée) */
      cls: { default: null as string | null },
      /** texte d'une page de PDF importée (pour la recherche) */
      text: { default: null as string | null },
    }
  },
  parseHTML: () => [
    {
      tag: 'figure',
      getAttrs: (el) => {
        const img = (el as HTMLElement).querySelector(':scope > img:not(.ink)') as HTMLElement | null
        return img ? { ...imgAttrs(img, el), small: img.classList.contains('small'), cls: extraClasses(img, ['center', 'right', 'small']), text: img.getAttribute('data-text') } : false
      },
    },
    {
      tag: 'img:not(.ink)',
      getAttrs: (el) => {
        const img = el as HTMLElement
        if (img.closest('a.yt')) return false
        return { ...imgAttrs(img), small: img.classList.contains('small'), cls: extraClasses(img, ['center', 'right', 'small']), text: img.getAttribute('data-text') }
      },
    },
  ],
  renderHTML: ({ node }) => renderMedia('img', node.attrs, null, { 'data-text': node.attrs.text }) as never,
  addNodeView: () => imageView,
  addCommands() {
    return {
      insertImage:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: 'image', attrs }),
      insertDrawing:
        (src) =>
        ({ commands }) =>
          commands.insertContent({ type: 'drawing', attrs: { src } }),
    }
  },
})

/** Dessin / schéma (module de dessin de l'ancien carnet) : image SVG qui contient ses propres données. */
export const Drawing = Node.create({
  name: 'drawing',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({ ...mediaAttrs, folded: { default: false } }),
  parseHTML: () => [
    {
      tag: 'figure',
      priority: 60,
      getAttrs: (el) => {
        const img = (el as HTMLElement).querySelector(':scope > img.ink') as HTMLElement | null
        return img ? imgAttrs(img, el) : false
      },
    },
    { tag: 'img.ink', priority: 60, getAttrs: (el) => imgAttrs(el as HTMLElement) },
  ],
  renderHTML: ({ node }) => renderMedia('img', node.attrs, 'ink') as never,
  addNodeView: () => drawingView,
})

/** Rangée d'images côte à côte. */
export const ImageRow = Node.create({
  name: 'imageRow',
  group: 'block',
  content: '(image|drawing)+',
  addAttributes: () => ({
    size: { default: null as string | null, parseHTML: (el) => (el.classList.contains('rs-sm') ? 'sm' : el.classList.contains('rs-md') ? 'md' : null) },
    center: { default: false, parseHTML: (el) => el.classList.contains('center') },
  }),
  parseHTML: () => [{ tag: 'div.imgrow' }],
  renderHTML: ({ node }) => ['div', { class: ['imgrow', node.attrs.size && 'rs-' + node.attrs.size, node.attrs.center && 'center'].filter(Boolean).join(' ') }, 0],
})

export const Video = Node.create({
  name: 'video',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({ src: { default: null }, width: { default: null } }),
  parseHTML: () => [{ tag: 'video', getAttrs: (el) => ({ src: (el as HTMLElement).getAttribute('src') ?? (el as HTMLElement).querySelector('source')?.getAttribute('src') ?? null, width: styleWidth(el as HTMLElement) }) }],
  renderHTML: ({ node }) => ['video', { src: node.attrs.src, controls: 'true', style: css('width', node.attrs.width) }],
  addNodeView: () => videoView,
})

/** Carte « vidéo YouTube » (vignette + lien). */
export const Youtube = Node.create({
  name: 'youtube',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({ href: { default: null }, width: { default: null } }),
  parseHTML: () => [
    { tag: 'a.yt', priority: 70, getAttrs: (el) => ({ href: ytUrl((el as HTMLElement).getAttribute('href')), width: styleWidth(el as HTMLElement) ?? styleWidth((el as HTMLElement).querySelector('img') as HTMLElement ?? (el as HTMLElement)) }) },
  ],
  renderHTML: ({ node }) => ['a', { class: 'yt', href: ytUrl(node.attrs.href), style: css('width', node.attrs.width) }, '▶ Vidéo YouTube'],
  addNodeView: () => youtubeView,
})

/** Pièce jointe PDF (le fichier d'origine). */
export const PdfAttachment = Node.create({
  name: 'pdfAttachment',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ href: { default: null }, name: { default: 'document.pdf' }, size: { default: null } }),
  parseHTML: () => [
    {
      tag: 'a.pdfatt',
      priority: 70,
      getAttrs: (el) => {
        const a = el as HTMLElement
        return { href: safeAttachment(a.getAttribute('href')), name: a.getAttribute('data-name') || a.textContent?.replace(/^📎\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').trim(), size: a.querySelector('small')?.textContent?.replace(/[()]/g, '').trim() ?? null }
      },
    },
  ],
  renderHTML: ({ node }) => ['a', { class: 'pdfatt', href: safeAttachment(node.attrs.href), 'data-name': node.attrs.name }, `📎 ${node.attrs.name}${node.attrs.size ? ` (${node.attrs.size})` : ''}`],
  renderText: ({ node }) => `📎 ${node.attrs.name}`,
  addNodeView: () => pdfView,
})

/** Lien vers une autre note : il pointe sur l'identifiant, donc il suit la note si elle est renommée ou déplacée. */
export const NoteLink = Node.create({
  name: 'noteLink',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ id: { default: null }, title: { default: '' } }),
  parseHTML: () => [
    {
      tag: 'a[href^="#note="]',
      priority: 80,
      getAttrs: (el) => {
        const a = el as HTMLElement
        const raw = (a.getAttribute('href') || '').slice(6)
        let id = raw
        try { id = decodeURIComponent(raw) } catch { /* tel quel */ }
        return { id, title: a.textContent?.trim() || a.getAttribute('data-nt') || '' }
      },
    },
  ],
  renderHTML: ({ node }) => ['a', { class: 'notelink', href: '#note=' + encodeURIComponent(node.attrs.id), 'data-nt': node.attrs.title }, node.attrs.title || 'Note'],
  renderText: ({ node }) => node.attrs.title || 'Note',
  addNodeView: () => noteLinkView,
})

/** Filet de sécurité : tout élément non reconnu est gardé tel quel, affiché, jamais perdu. */
export const RawHtml = Node.create({
  name: 'rawHtml',
  group: 'block',
  atom: true,
  addAttributes: () => ({ html: { default: '' } }),
  parseHTML: () =>
    ['details', 'svg', 'canvas', 'iframe', 'object', 'embed', 'audio', 'dl', 'math', 'div[data-raw]'].map((tag) => ({
      tag,
      priority: 90,
      getAttrs: (el: HTMLElement | string) => ({ html: (el as HTMLElement).hasAttribute?.('data-raw') ? (el as HTMLElement).textContent : (el as HTMLElement).outerHTML }),
    })),
  renderHTML: ({ node }) => ['div', { 'data-raw': '' }, node.attrs.html],
  addNodeView: () => rawView,
})

export const Kbd = Mark.create({
  name: 'kbd',
  parseHTML: () => [{ tag: 'kbd' }],
  renderHTML: () => ['kbd', 0],
})

// ---------------------------------------------------------------- tableaux
const cellAttrs = {
  background: {
    default: null as string | null,
    // data-bg : tableau collé (paste.ts). En style, la couleur surlignerait aussi le texte de la case
    parseHTML: (el: HTMLElement) => el.style.backgroundColor || el.dataset.bg || null,
    // le ton (case claire ou foncée) donne la couleur du texte, lisible quel que soit le thème
    renderHTML: (a: Record<string, unknown>) => { const st = css('background-color', a.background); return st ? { style: st, 'data-ton': cellTone(String(a.background)) } : {} },
  },
  nowrap: {
    default: false,
    parseHTML: (el: HTMLElement) => el.classList.contains('nw'),
    renderHTML: (a: Record<string, unknown>) => (a.nowrap ? { class: 'nw' } : {}),
  },
  valign: {
    default: null as string | null,
    parseHTML: (el: HTMLElement) => el.style.verticalAlign || null,
    renderHTML: (a: Record<string, unknown>) => { const st = css('vertical-align', a.valign); return st ? { style: st } : {} },
  },
}

const TrameTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      cls: { default: null, parseHTML: (el) => el.getAttribute('class') || null, renderHTML: (a) => (a.cls ? { class: a.cls } : {}) },
      // 0.3.10 : tableau centré dans la page (largeur ajustée au contenu), gardé dans le PDF et le partage
      align: { default: null, parseHTML: (el) => (el.getAttribute('data-align') === 'center' ? 'center' : null), renderHTML: (a) => (a.align === 'center' ? { 'data-align': 'center' } : {}) },
    }
  },
  // un filtre cache des lignes : on ne retire que celles qui se voient, et on ne fusionne pas par-dessus
  addCommands() {
    const base = this.parent?.() ?? {}
    return {
      ...base,
      deleteRow: () => (p) => {
        const z = zoneOf(p.state)
        if (!z || !crossesHidden(z)) return base.deleteRow!()(p)
        if (p.dispatch) deleteSeenRows(p.tr, z)
        return true
      },
      mergeCells: () => (p) => {
        if (!crossesHidden(zoneOf(p.state))) return base.mergeCells!()(p)
        if (p.dispatch) ctx.toast(FILTERED)
        return false
      },
    }
  },
})
const TrameCell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...cellAttrs } } })
const TrameHeader = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...cellAttrs } } })

// ---------------------------------------------------------------- listes de tâches (ul.checklist de l'ancien carnet)
const TrameTaskList = TaskList.extend({
  parseHTML() { return [...(this.parent?.() ?? []), { tag: 'ul.checklist', priority: 60 }] },
})
/** Nom de la case d'une tâche pour les lecteurs d'écran (Tiptap le donne en anglais : « Task item checkbox for… »). */
export const taskCheckboxLabel = (node: { textContent: string }, checked: boolean) =>
  `${checked ? 'Tâche faite' : 'Tâche à faire'} : ${node.textContent.trim() || 'tâche vide'}`
const TrameTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      checked: {
        default: false,
        keepOnSplit: false,
        parseHTML: (el) => el.getAttribute('data-checked') === 'true' || el.classList.contains('checked'),
        renderHTML: (a) => ({ 'data-checked': a.checked }),
      },
    }
  },
  parseHTML() { return [...(this.parent?.() ?? []), { tag: 'ul.checklist > li', priority: 60 }] },
}).configure({ nested: true, a11y: { checkboxLabel: (n, checked) => taskCheckboxLabel({ textContent: openText(n) ?? n.textContent }, checked) } })

const TrameCodeBlock = CodeBlock.extend({
  // un mot de passe dans une configuration se floute aussi
  marks: 'secret',
  addAttributes() {
    return {
      ...this.parent?.(),
      keep: { default: false, parseHTML: (el) => el.classList.contains('pkeep'), renderHTML: (a) => (a.keep ? { class: 'pkeep' } : {}) },
      // 0.3.10 : choix « ▶ Générer » (accolades décochées, textes devenus variables), voir modules/braces.ts
      vars: { default: null, parseHTML: (el) => el.getAttribute('data-vars'), renderHTML: (a) => (a.vars ? { 'data-vars': a.vars } : {}) },
      // 0.3.10 : bloc tiré d'une commande de 🧩 (« ⚡ En commande ») : son id, et l'empreinte du texte posé
      // (différente : retouché à la main depuis, signalé avant toute mise à jour)
      cmd: { default: null, parseHTML: (el) => el.getAttribute('data-cmd'), renderHTML: (a) => (a.cmd ? { 'data-cmd': a.cmd } : {}) },
      cmdSum: { default: null, parseHTML: (el) => el.getAttribute('data-cmd-sum'), renderHTML: (a) => (a.cmdSum ? { 'data-cmd-sum': a.cmdSum } : {}) },
    }
  },
  addProseMirrorPlugins() { return [...(this.parent?.() ?? []), codeColors(this.name)] },
  addNodeView() { return codeBlockView({ toast: (m) => ctx.toast(m), toCommand: () => ctx.codeToCommand, generate: () => ctx.generateCommand, ask: (title, value) => ctx.ask(title, value) }) as never },
})

/** Le style rendu d'une marque passe la liste blanche CSS (couleur ou taille venues d'un paquet reçu). */
const withCleanStyle = (attrs: Record<string, unknown>) => {
  if (attrs.style == null) return attrs
  const style = cleanStyle(attrs.style)
  return { ...attrs, style: style || null }
}
const TrameTextStyle = TextStyle.extend({
  // police d'un passage (menu « Aa ») : un nom de la liste de Trame dans data-font, jamais une police venue d'ailleurs
  // (une page web ou un Word collés gardent ainsi la police de la note)
  addAttributes() {
    return {
      ...this.parent?.(),
      font: {
        default: null,
        parseHTML: (el: HTMLElement) => { const f = el.getAttribute('data-font'); return f && FONT_IDS.has(f) ? f : null },
        renderHTML: (a: Record<string, unknown>) => (typeof a.font === 'string' && FONT_IDS.has(a.font) ? { 'data-font': a.font } : {}),
      },
    }
  },
  parseHTML() {
    // règle d'origine (span avec style, styles imbriqués fusionnés) + span qui n'a qu'une police de Trame
    const base = this.parent?.() ?? []
    return [...base, { tag: 'span[data-font]', consuming: false }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', withCleanStyle(mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)), 0]
  },
})

// surlignage : <mark> et <span style="background-color">
const TrameHighlight = Highlight.extend({
  renderHTML({ HTMLAttributes }) {
    return ['mark', withCleanStyle(mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)), 0]
  },
  parseHTML() {
    return [
      { tag: 'mark', getAttrs: (el) => ({ color: (el as HTMLElement).style.backgroundColor || (el as HTMLElement).getAttribute('data-color') || null }) },
      { style: 'background-color', getAttrs: (v) => (v && !/transparent|rgba\(0, 0, 0, 0\)/.test(v as string) ? { color: v } : false) },
    ]
  },
}).configure({ multicolor: true })

/** Extensions communes : schéma des notes. */
/** Commentaire en marge sur un passage (annotation) : le texte est souligné, le commentaire s'affiche au survol. */
export const Comment = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',
  addAttributes: () => ({ text: { default: '', parseHTML: (el) => el.getAttribute('data-comment') || '' } }),
  parseHTML: () => [{ tag: 'span[data-comment]' }],
  renderHTML: ({ mark }) => ['span', { class: 'cmt', 'data-comment': mark.attrs.text, title: '💬 ' + mark.attrs.text }, 0],
})

/**
 * Donnée confidentielle : le texte reste entier dans la note (chiffrée comme le reste), il est caché à l'écran et
 * retiré de tout ce qui sort (secret/mask.ts). Un Trame d'avant la 0.4.0 ne connaît pas cette marque : il ouvre la
 * note en lecture seule, et ne peut donc pas la perdre.
 */
export const Secret = Mark.create({
  name: 'secret',
  // autour de toutes les autres : un passage flouté, même en gras à moitié, reste d'un seul tenant
  priority: 1001,
  inclusive: false,
  // `ref` : seulement dans une copie, pour retrouver la donnée en la recollant (secret/copy.ts)
  addAttributes: () => ({ ref: { default: null, parseHTML: () => null, renderHTML: (a) => (a.ref ? { 'data-ref': a.ref } : {}) } }),
  parseHTML: () => [{ tag: 'span[data-secret]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', { ...HTMLAttributes, class: 'secret', 'data-secret': '', spellcheck: 'false' }, 0],
})
/** le code n'accepte toujours aucune autre mise en forme, sauf le flou */
const TrameCode = Code.extend({ excludes: 'code bold italic strike underline link textStyle highlight subscript superscript kbd comment' })

export function schemaExtensions(): AnyExtension[] {
  return [
    KeepMedia,
    InsertBelowMedia,
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      codeBlock: false,
      code: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https', HTMLAttributes: { rel: 'noopener noreferrer', target: null } },
      undoRedo: { depth: 300 },
    }),
    TrameCode,
    Secret,
    TrameCodeBlock,
    TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right', 'justify'] }),
    TextStyleKit.configure({ backgroundColor: false, fontFamily: false, lineHeight: false, textStyle: false }),
    TrameTextStyle,
    TrameHighlight,
    Subscript,
    Superscript,
    Kbd,
    TrameTaskList,
    TrameTaskItem,
    TrameTable.configure({ resizable: true, lastColumnResizable: true, allowTableNodeSelection: true }),
    TableRow,
    TrameHeader,
    TrameCell,
    Callout,
    FoldAttrs,
    FoldBlock,
    Sommaire,
    Image,
    Drawing,
    ImageRow,
    Video,
    Youtube,
    PdfAttachment,
    NoteLink,
    RawHtml,
    Comment,
  ]
}

export { Extension, mergeAttributes }

/** Pièce jointe : un fichier du coffre (asset:), ou une adresse sûre ; sinon rien (jamais javascript:). */
function safeAttachment(href: unknown): string | null {
  if (typeof href !== 'string') return null
  return href.startsWith('asset:') ? href : safeUrl(href)
}
