/** Document Word (.docx) → note modifiable (titres, listes, tableaux, gras…, images rangées dans le coffre). */
import { generateJSON, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../editor/schema'
import * as assets from '../store/assets'
import { clean } from './web'

export async function docxToDoc(file: Blob, name: string): Promise<{ title: string; doc: JSONContent; warnings: number }> {
  const mammoth = (await import('mammoth')).default
  const ab = await file.arrayBuffer()
  // navigateur : arrayBuffer ; Node (tests) : buffer
  const input = (typeof globalThis.Buffer === 'function' ? { buffer: globalThis.Buffer.from(ab) } : { arrayBuffer: ab }) as { arrayBuffer: ArrayBuffer }
  const r = await mammoth.convertToHtml(input, {
    convertImage: mammoth.images.imgElement(async (img) => {
      const b64 = await img.readAsBase64String()
      return { src: (await assets.fromDataUrl(`data:${img.contentType};base64,${b64}`)) ?? '' }
    }),
  })
  const box = new DOMParser().parseFromString(`<div>${r.value}</div>`, 'text/html').body.firstElementChild as HTMLElement
  clean(box)
  const doc = generateJSON(box.innerHTML || '<p></p>', schemaExtensions())
  const firstHeading = box.querySelector('h1,h2')?.textContent?.trim()
  return { title: firstHeading || name.replace(/\.docx$/i, ''), doc, warnings: r.messages.filter((m) => m.type === 'warning').length }
}
