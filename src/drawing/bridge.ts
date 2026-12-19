/**
 * Pont vers le module de dessin (legacy/dessin.html, repris de l'ancien carnet).
 * Il s'ouvre dans un cadre plein écran au-dessus de Trame.
 */
import * as media from '../store/media'
import { ctx } from '../editor/context'

interface InkWindow extends Window { TrameInk?: { open(src: string | null, notes: { id: string; title: string; folder: string }[], theme: string): Promise<{ src: string; plan: string | null } | null>; importPdf(file: File, theme: string): Promise<string | null> } }

let frame: HTMLIFrameElement | null = null
let ready: Promise<void> | null = null
let busy = false

function ensureFrame(): Promise<void> {
  if (ready) return ready
  frame = document.createElement('iframe')
  frame.className = 'ink-frame'
  frame.title = 'Dessin'
  frame.src = 'legacy/dessin.html'
  frame.hidden = true
  document.body.append(frame)
  ready = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('le module de dessin ne répond pas')), 15000)
    addEventListener('message', function on(e) {
      if (e.origin !== location.origin || e.source !== frame?.contentWindow) return
      if (e.data?.trame !== 'inkReady') return
      clearTimeout(t)
      // le module réseau (script à part) peut être prêt alors que les scripts du dessin ont été refusés
      // (empreintes de la CSP fausses) : le dire clairement, et recharger le cadre au prochain essai
      if ((frame?.contentWindow as InkWindow | null)?.TrameInk) res()
      else rej(new Error('le module de dessin n’a pas pu démarrer (scripts bloqués)'))
    })
  })
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== frame?.contentWindow) return
    if (e.data?.trame === 'openNote' && typeof e.data.id === 'string') ctx.openNote(e.data.id)
  })
  ready.catch(() => { frame?.remove(); frame = null; ready = null })
  return ready
}

/** Précharge le module (appelé au démarrage, en tâche de fond). */
export function preloadDrawing() { void ensureFrame().catch(() => {}) }

/** Essai de Trame.exe en CI : le module de dessin démarre-t-il (CSP, fins de ligne…) ? */
export const drawingReady = (): Promise<void> => ensureFrame()


/**
 * Ouvre le dessin. src = dessin existant (SVG), image à annoter, ou null pour un nouveau dessin.
 * done() n'est appelé que si quelque chose a changé.
 */
export async function openDrawing(src: string | null, done: (src: string, plan: string | null) => void, notes: { id: string; title: string; folder: string }[] = []) {
  if (busy) return
  busy = true
  try {
    await ensureFrame()
    const w = frame!.contentWindow as InkWindow
    const input = src ? await media.inlineUrl(src) : null
    frame!.hidden = false
    frame!.focus()
    const r = await w.TrameInk!.open(input, notes, document.documentElement.dataset.theme || 'light')
    frame!.hidden = true
    if (r) done(r.src, r.plan)
  } catch (e) {
    if (frame) frame.hidden = true
    ctx.toast('Dessin indisponible : ' + (e instanceof Error ? e.message : e))
  } finally {
    busy = false
  }
}

/** Import d'un PDF avec l'outil de l'ancien carnet. Rend du HTML (pages en images, texte, ou pièce jointe), ou null. */
export async function importPdfLegacy(file: File): Promise<string | null> {
  if (busy) return null
  busy = true
  try {
    await ensureFrame()
    const w = frame!.contentWindow as InkWindow
    frame!.hidden = false
    frame!.classList.add('pdf')
    return await w.TrameInk!.importPdf(file, document.documentElement.dataset.theme || 'light')
  } catch (e) {
    ctx.toast('Import PDF impossible : ' + (e instanceof Error ? e.message : e))
    return null
  } finally {
    if (frame) { frame.hidden = true; frame.classList.remove('pdf') }
    busy = false
  }
}

interface InkAIWindow extends Window { InkAI?: { build(spec: unknown, base: string | null): string; specOf(src: string): unknown } }

/** Schéma réseau décrit par l'IA (JSON) → vrai dessin modifiable (data: URL SVG). */
export async function buildSchema(spec: unknown, base: string | null = null): Promise<string> {
  await ensureFrame()
  const w = frame!.contentWindow as InkAIWindow
  if (!w.InkAI) throw new Error('module de dessin trop ancien')
  return w.InkAI.build(spec, base ? await media.inlineUrl(base) : null)
}

/** Dessin existant → description JSON pour l'IA (null si ce n'est pas un schéma réseau). */
export async function schemaSpecOf(src: string): Promise<unknown> {
  await ensureFrame()
  const w = frame!.contentWindow as InkAIWindow
  try { return w.InkAI?.specOf(await media.inlineUrl(src)) ?? null } catch { return null }
}
