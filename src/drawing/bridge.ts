/**
 * Pont vers le module de dessin (legacy/dessin.html, repris de l'ancien carnet).
 * Il s'ouvre dans un cadre plein écran au-dessus de Trame.
 */
import * as media from '../store/media'
import * as db from '../store/db'
import { ctx } from '../editor/context'
import { inkKey, INK_DRAFT } from './ink-prefs'

interface InkWindow extends Window {
  TrameInk?: {
    open(src: string | null, notes: { id: string; title: string; folder: string }[], theme: string): Promise<{ src: string; plan: string | null } | null>
    importPdf(file: File, theme: string): Promise<string | null>
    // audit 0.3.8 v5 (données C1) : absents d'un cadre plus ancien (gardé en cache) : on fait alors sans
    pending?(): boolean
    snapshot?(): string | null
    finish?(): boolean
  }
}

let frame: HTMLIFrameElement | null = null
let ready: Promise<void> | null = null
let busy = false
let wired = false

/** Le cadre du dessin (celui d'aujourd'hui : un cadre abandonné après un démarrage raté ne compte plus). */
const fromFrame = (e: MessageEvent) => e.origin === location.origin && !!frame && e.source === frame.contentWindow

/**
 * Réglages du dessin (« Mes icônes », bibliothèque…) : audit 0.3.8 v4 (données I1), le dessin demande, l'appli
 * lit et écrit par db.ts (chiffrement, marque pour la synchro, annonce aux autres onglets, refus en lecture seule).
 */
export async function inkMeta(d: { op?: unknown; k?: unknown; v?: unknown }): Promise<unknown> {
  const k = inkKey(d.k)
  if (!k || k === INK_DRAFT) throw new Error('réglage inconnu')
  if (d.op === 'get') return db.get('meta', k)
  if (d.op !== 'set') throw new Error('demande inconnue')
  if (ctx.readOnly()) throw new db.ReadOnlyError()
  await db.put('meta', d.v, k)
  return undefined
}

/** Une seule fois pour tout le module (audit 0.3.8 v4, code M1 : plus d'écouteurs en double après un essai raté). */
function wire() {
  if (wired) return
  wired = true
  addEventListener('message', (e) => {
    if (!fromFrame(e)) return
    const d = e.data as { trame?: unknown; id?: unknown; n?: unknown; op?: unknown; k?: unknown; v?: unknown } | null
    if (d?.trame === 'openNote' && typeof d.id === 'string') ctx.openNote(d.id)
    else if (d?.trame === 'inkMeta' && typeof d.n === 'number') {
      const src = e.source as Window
      // false : valeur impossible à transmettre (ou cadre retiré entre-temps)
      const reply = (m: Record<string, unknown>) => { try { src.postMessage({ trame: 'inkMetaRes', n: d.n, ...m }, location.origin); return true } catch { return false } }
      inkMeta(d).then((v) => { if (!reply({ ok: true, v })) reply({ ok: false, err: 'réglage illisible' }) },
        (x: unknown) => reply({ ok: false, err: x instanceof Error ? x.message : String(x) }))
    }
  })
}

function ensureFrame(): Promise<void> {
  if (ready) return ready
  wire()
  frame = document.createElement('iframe')
  frame.className = 'ink-frame'
  frame.title = 'Dessin'
  frame.src = 'legacy/dessin.html'
  frame.hidden = true
  document.body.append(frame)
  let on: ((e: MessageEvent) => void) | null = null
  ready = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('le module de dessin ne répond pas')), 15000)
    on = (e: MessageEvent) => {
      if (!fromFrame(e) || (e.data as { trame?: unknown } | null)?.trame !== 'inkReady') return
      clearTimeout(t)
      // le module réseau (script à part) peut être prêt alors que les scripts du dessin ont été refusés
      // (empreintes de la CSP fausses) : le dire clairement, et recharger le cadre au prochain essai
      if ((frame?.contentWindow as InkWindow | null)?.TrameInk) res()
      else rej(new Error('le module de dessin n’a pas pu démarrer (scripts bloqués)'))
    }
    addEventListener('message', on)
  })
  const off = () => { if (on) removeEventListener('message', on); on = null }
  ready.then(off, () => { off(); frame?.remove(); frame = null; ready = null })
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
export async function openDrawing(src: string | null, done: (src: string, plan: string | null) => void, notes: { id: string; title: string; folder: string }[] = [], note: string | null = null) {
  if (busy) return
  busy = true
  const back = document.activeElement
  let end = () => {}
  const session: Session = { id: Math.random().toString(36).slice(2, 10), note, orig: src, saved: null, closed: new Promise<void>((r) => { end = r }) }
  let timer: ReturnType<typeof setInterval> | undefined
  try {
    await ensureFrame()
    const w = frame!.contentWindow as InkWindow
    const input = src ? await media.inlineUrl(src) : null
    frame!.hidden = false
    frame!.focus()
    drawing = session
    // coupure brutale (onglet tué, PC éteint) : copie de secours toutes les 30 s tant que des traits sont en attente
    timer = setInterval(() => void backupDrawing(), DRAFT_EVERY)
    const r = await w.TrameInk!.open(input, notes, document.documentElement.dataset.theme || 'light')
    frame!.hidden = true
    if (r) done(r.src, r.plan)
    // dessin versé dans la note (ou fermé exprès sans l'enregistrer) : sa copie de secours ne sert plus
    if (session.saved) await dropDraft(session.id).catch(() => {})
  } catch (e) {
    if (frame) frame.hidden = true
    ctx.toast('Dessin indisponible : ' + (e instanceof Error ? e.message : e))
  } finally {
    clearInterval(timer)
    if (drawing === session) drawing = null
    end()
    busy = false
    // audit 0.3.8 v4 (interface M2) : fermé sans rien changer (Annuler, Échap), le focus revient à la note
    if (!frame || frame.hidden) giveFocusBack(back)
  }
}

// ------------------------------------------------------------------ dessin en cours au verrouillage / à la fermeture
// audit 0.3.8 v5 (données C1, sécurité n°1, interface I1) : un dessin pas encore « Terminé » ne vit que dans le
// cadre. Au verrouillage (🔒, Ctrl+L, automatique, depuis un autre onglet) et à la fermeture de Trame.exe, il est
// versé dans la note par le même chemin que « Terminer » ; une copie de secours chiffrée est gardée d'abord, au
// cas où ça n'aboutirait pas, et proposée à la prochaine ouverture du coffre (takeDrafts).

interface Session { id: string; note: string | null; orig: string | null; saved: string | null; closed: Promise<void> }
/** Copie de secours d'un dessin : la note où il allait, le dessin qu'il remplaçait (null : nouveau), le dessin (SVG). */
export interface Draft { id: string; note: string | null; orig: string | null; src: string; at: number }

let drawing: Session | null = null
const DRAFT_EVERY = 30_000
const MAX_DRAFTS = 5
const inkWin = () => (frame?.contentWindow as InkWindow | null) ?? null
const isDraft = (x: unknown): x is Draft => !!x && typeof x === 'object' && typeof (x as Draft).id === 'string' && typeof (x as Draft).src === 'string' && /^data:image\/svg\+xml/.test((x as Draft).src)

/** Écritures des copies de secours l'une après l'autre (lire, changer, écrire). */
let draftQueue: Promise<unknown> = Promise.resolve()
function editDrafts(f: (l: Draft[]) => Draft[]): Promise<void> {
  const p = draftQueue.then(async () => {
    const cur = await db.get<unknown>('meta', INK_DRAFT).catch(() => undefined)
    const list = Array.isArray(cur) ? cur.filter(isDraft) : []
    const next = f(list)
    if (next.length) await db.put('meta', next, INK_DRAFT)
    else if (list.length || cur !== undefined) await db.del('meta', [INK_DRAFT])
  })
  draftQueue = p.catch(() => {})
  return p
}
const dropDraft = (id: string) => editDrafts((l) => l.filter((d) => d.id !== id))

/** Copies de secours en attente sur cet appareil (les plus récentes d'abord). */
export async function readDrafts(): Promise<Draft[]> {
  await draftQueue
  const v = await db.get<unknown>('meta', INK_DRAFT).catch(() => undefined)
  return Array.isArray(v) ? v.filter(isDraft).sort((a, b) => b.at - a.at) : []
}
/** Copies reprises (remises dans leur note) ou jetées : on les oublie. */
export const forgetDrafts = (ids: string[]) => editDrafts((l) => l.filter((d) => !ids.includes(d.id)))

/** Un dessin est ouvert avec des traits pas encore versés dans la note. */
export function drawingPending(): boolean {
  if (!drawing || !frame || frame.hidden) return false
  try { return !!inkWin()?.TrameInk?.pending?.() } catch { return false }
}

/** Range (chiffrée) une copie du dessin en cours, si des traits sont en attente. Vrai : une copie est rangée. */
export async function backupDrawing(): Promise<boolean> {
  const s = drawing
  if (!s || !drawingPending() || ctx.readOnly()) return !!s?.saved
  let src: string | null
  try { src = inkWin()?.TrameInk?.snapshot?.() ?? null } catch { src = null }
  if (!src) return !!s.saved
  if (src === s.saved) return true
  const d: Draft = { id: s.id, note: s.note, orig: s.orig, src, at: Date.now() }
  try {
    await editDrafts((l) => [d, ...l.filter((x) => x.id !== s.id)].slice(0, MAX_DRAFTS))
    s.saved = src
    return true
  } catch (e) { console.warn('Trame : copie de secours du dessin', e); return !!s.saved }
}

const within = <T>(p: Promise<T>, ms: number, late: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(late), ms))])

/**
 * Termine le dessin en cours comme « Terminer » (attente bornée) : il est versé dans la note.
 * 'none' : rien en attente ; 'done' : versé dans la note ; 'draft' : pas abouti, mais copie de secours rangée ;
 * 'lost' : ni l'un ni l'autre (le dessin est encore ouvert, rien n'est perdu tant qu'on ne recharge pas).
 */
export async function finishDrawing(ms = 3000): Promise<'none' | 'done' | 'draft' | 'lost'> {
  const s = drawing
  if (!s || !drawingPending()) return 'none'
  const t0 = Date.now()
  const saved = await within(backupDrawing(), ms, false)
  let asked = false
  try { asked = !!inkWin()?.TrameInk?.finish?.() } catch (e) { console.warn('Trame : fin du dessin', e) }
  const closed = asked && (await within(s.closed.then(() => true), Math.max(500, ms - (Date.now() - t0)), false))
  if (closed) return 'done'
  return saved || s.saved ? 'draft' : 'lost'
}

function giveFocusBack(back: Element | null) {
  const a = document.activeElement
  if (a && a !== document.body && a !== frame) return
  // dans la note : par l'éditeur, qui remet le curseur où il était (un simple focus() le mettrait au début)
  if (back instanceof HTMLElement && back.isConnected && back !== document.body && !back.closest('.ProseMirror')) back.focus({ preventScroll: true })
  else ctx.focusEditor()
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
