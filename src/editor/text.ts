import type { JSONContent } from '@tiptap/core'
import { maskDoc } from '../secret/mask'

const BLOCKS = new Set(['paragraph', 'heading', 'codeBlock', 'listItem', 'taskItem', 'tableCell', 'tableHeader', 'blockquote', 'callout'])

/** Texte brut d'une note (recherche, aperçu dans la liste, questions à l'IA) : ce qui est flouté n'y est jamais. */
export function docText(doc: JSONContent | undefined): string {
  const out: string[] = []
  const walk = (n: JSONContent) => {
    if (n.type === 'text') out.push(n.text || '')
    else if (n.type === 'hardBreak') out.push('\n')
    else if (n.type === 'noteLink') out.push(n.attrs?.title || '')
    else if ((n.type === 'image' || n.type === 'drawing') && n.attrs?.caption) out.push(' ' + n.attrs.caption + ' ')
    else if (n.type === 'image' && n.attrs?.text) out.push(' ' + n.attrs.text + ' ')
    else if (n.type === 'pdfAttachment') out.push(' ' + n.attrs?.name + ' ')
    n.content?.forEach(walk)
    if (n.type && BLOCKS.has(n.type)) out.push('\n')
  }
  if (doc) walk(maskDoc(doc))
  return out.join('').replace(/\n{2,}/g, '\n').trim()
}

/** Texte des dessins (étiquettes du SVG), pour la recherche. */
export function drawingText(doc: JSONContent | undefined): string {
  const out: string[] = []
  const walk = (n: JSONContent) => {
    if (n.type === 'drawing' && typeof n.attrs?.src === 'string') {
      const s = n.attrs.src as string
      const i = s.indexOf(',')
      try {
        const svg = s.slice(0, i).includes('base64') ? atob(s.slice(i + 1)) : decodeURIComponent(s.slice(i + 1))
        for (const m of svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)) out.push(m[1])
      } catch { /* illisible */ }
    }
    n.content?.forEach(walk)
  }
  if (doc) walk(doc)
  return out.join(' ')
}
