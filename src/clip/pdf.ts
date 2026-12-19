/**
 * PDF → note, sans fenêtre de choix (pour l'import d'un dossier) : pages en images annotables
 * (avec leur texte pour la recherche), texte modifiable, ou pièce jointe seule.
 * pdf.js est celui fourni avec Trame (legacy/pdfjs, copié de pdfjs-dist au build), chargé une fois, hors ligne.
 */
import type { JSONContent } from '@tiptap/core'
import * as assets from '../store/assets'
import { sizeLabel, withType } from './folder'

export type PdfMode = 'pages' | 'text' | 'attach'

interface PdfPage {
  getViewport(o: { scale: number }): { width: number; height: number }
  render(o: { canvas: HTMLCanvasElement | null; canvasContext: CanvasRenderingContext2D; viewport: unknown; background?: string }): { promise: Promise<void> }
  getTextContent(): Promise<{ items: { str?: string; transform: number[]; hasEOL?: boolean }[] }>
  cleanup(): void
}
interface PdfDoc { numPages: number; getPage(i: number): Promise<PdfPage>; destroy(): Promise<void> | void }
interface PdfLib { getDocument(o: { data: Uint8Array; isEvalSupported: boolean }): { promise: Promise<PdfDoc> }; GlobalWorkerOptions: { workerSrc: string } }

let lib: Promise<PdfLib> | null = null
function loadPdfJs(): Promise<PdfLib> {
  const w = window as unknown as { pdfjsLib?: PdfLib }
  if (w.pdfjsLib) return Promise.resolve(w.pdfjsLib)
  lib ??= new Promise<PdfLib>((ok, ko) => {
    const s = document.createElement('script')
    s.type = 'module' // pdf.js 4 et plus : module qui définit globalThis.pdfjsLib
    s.src = new URL('legacy/pdfjs/pdf.min.mjs', document.baseURI).href
    s.onload = () => {
      if (!w.pdfjsLib) return ko(new Error('lecteur PDF indisponible'))
      w.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('legacy/pdfjs/pdf.worker.min.mjs', document.baseURI).href
      ok(w.pdfjsLib)
    }
    s.onerror = () => ko(new Error('lecteur PDF indisponible'))
    document.head.append(s)
  })
  lib.catch(() => { lib = null })
  return lib
}

/** Texte d'une page en paragraphes (même règle que l'import PDF de la note). */
export function pageParas(items: { str?: string; transform: number[]; hasEOL?: boolean }[]): string[] {
  const lines: { t: string; y: number }[] = []
  let cur = '', lastY: number | null = null
  for (const it of items) {
    if (typeof it.str !== 'string') continue
    const y = it.transform[5]
    if (lastY !== null && Math.abs(y - lastY) > 2 && cur.trim()) { lines.push({ t: cur.trim(), y: lastY }); cur = '' }
    cur += it.str
    if (it.str) lastY = y
    if (it.hasEOL && cur.trim()) { lines.push({ t: cur.trim(), y }); cur = ''; lastY = null }
  }
  if (cur.trim()) lines.push({ t: cur.trim(), y: lastY ?? 0 })
  const hs: number[] = []
  for (let i = 1; i < lines.length; i++) { const d = Math.abs(lines[i - 1].y - lines[i].y); if (d > 0) hs.push(d) }
  hs.sort((a, b) => a - b)
  const lh = hs[Math.floor(hs.length / 2)] || 12
  const paras: string[] = []
  let p = ''
  lines.forEach((l, i) => {
    const gap = i ? Math.abs(lines[i - 1].y - l.y) : 0
    const bullet = /^([•\-–▪●◦►✓]|\d+[.)]\s)/.test(l.t)
    if (i && (gap > lh * 1.6 || bullet)) { paras.push(p); p = '' }
    p = p ? (p.endsWith('-') ? p.slice(0, -1) + l.t : p + ' ' + l.t) : l.t
  })
  if (p) paras.push(p)
  return paras
}

const para = (text: string, italic = false): JSONContent => ({ type: 'paragraph', content: text ? [{ type: 'text', text, ...(italic ? { marks: [{ type: 'italic' }] } : {}) }] : [] })
const pause = () => new Promise((r) => setTimeout(r, 0))

export interface PdfOpts { mode: PdfMode; withOriginal: boolean; width?: number; onPage?: (i: number, n: number) => void; stopped?: () => boolean }

/** Convertit un PDF en contenu de note. En cas de PDF illisible (protégé, abîmé) : pièce jointe seule. */
export async function pdfToDoc(file: File, o: PdfOpts): Promise<{ doc: JSONContent; pages: number; note?: string }> {
  const name = file.name.replace(/\.pdf$/i, '')
  const attach = async (): Promise<JSONContent> => ({ type: 'paragraph', content: [{ type: 'pdfAttachment', attrs: { href: await assets.fromFile(withType(file)), name: file.name, size: sizeLabel(file.size) } }] })
  if (o.mode === 'attach') return { doc: { type: 'doc', content: [await attach()] }, pages: 0 }
  let pdf: PdfDoc
  try {
    const L = await loadPdfJs()
    pdf = await L.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise
  } catch (e) {
    const why = /password/i.test(String((e as Error)?.name ?? e)) ? 'PDF protégé par un mot de passe' : 'PDF illisible'
    return { doc: { type: 'doc', content: [para(`(${why} : joint tel quel)`, true), await attach()] }, pages: 0, note: why }
  }
  const N = pdf.numPages
  const content: JSONContent[] = [
    { type: 'paragraph', content: [{ type: 'text', text: `📄 ${name} — ${N} page${N > 1 ? 's' : ''}` }, ...(o.withOriginal ? [{ type: 'text', text: ' · ' }, ...((await attach()).content ?? [])] : [])] },
  ]
  const width = o.width ?? 1700
  try {
    for (let i = 1; i <= N; i++) {
      if (o.stopped?.()) break
      o.onPage?.(i, N)
      const page = await pdf.getPage(i)
      let paras: string[] = []
      try { paras = pageParas((await page.getTextContent()).items) } catch { /* page sans texte lisible */ }
      if (o.mode === 'text') {
        if (N > 1) content.push({ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: `Page ${i}` }] })
        if (paras.length) content.push(...paras.map((t) => para(t)))
        else content.push(para('(page sans texte — probablement une image scannée)', true))
      } else {
        const v1 = page.getViewport({ scale: 1 })
        const vp = page.getViewport({ scale: Math.min(4, width / v1.width) })
        const c = document.createElement('canvas')
        c.width = Math.round(vp.width); c.height = Math.round(vp.height)
        const cx = c.getContext('2d')!
        cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height)
        await page.render({ canvas: cx.canvas, canvasContext: cx, viewport: vp, background: '#ffffff' }).promise
        let blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', 0.82))
        if (!blob || blob.type !== 'image/webp') blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85))
        c.width = c.height = 0
        if (blob) {
          const text = paras.join(' ').replace(/\s+/g, ' ').trim().slice(0, 20000)
          content.push({ type: 'image', attrs: { src: await assets.fromFile(blob), alt: `${name} — page ${i}`, cls: 'pdfpg', text: text || null } })
        }
      }
      page.cleanup()
      await pause() // l'appli reste utilisable pendant l'import
    }
  } finally { try { await pdf.destroy() } catch { /* déjà fermé */ } }
  return { doc: { type: 'doc', content }, pages: N }
}
