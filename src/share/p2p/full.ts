/**
 * audit 0.3.8 : scellé de la version complète d'un lien direct, sans geler l'écran (constat I1 du second audit).
 * Avant, à chaque nouveau scellé d'un lien « toujours à jour », les 20 Mo de data: des photos passaient par
 * generateHTML, DOMParser, le nettoyage, JSON.stringify, l'encodage et le chiffrement, dans le fil de la page, et
 * les notes inchangées étaient refaites aussi. Maintenant :
 * - chaque fichier du coffre est remplacé par un jeton AVANT generateHTML (un jeton `asset:…` passe le nettoyage
 *   comme le data: qu'il remplace : il n'est utilisé que si ce data: est lui-même permis et n'a aucun caractère que
 *   la sérialisation changerait) ; le HTML de chaque note est donc petit ;
 * - ce HTML est gardé par (note, date de modification, notes du lien) : seule la note modifiée est refaite ;
 * - la page, les data: (gardés dans le Worker), JSON, UTF-8, deflate et chiffrement passent dans un Web Worker.
 * Le résultat est le même qu'avant, octet pour octet (essai : tests/audit38-scelle.test.ts) : FullDoc v2, lire.html
 * n'a rien à changer.
 */
import * as assets from '../../store/assets'
import * as media from '../../store/media'
import { hex, random } from '../../crypto/bytes'
import { safeUrl } from '../../sanitize'
import { loadCodeColors } from '../../editor/code'
import { netFor } from '../../editor/table/view'
import type { Note } from '../../model'
import { inlineDoc, noteBody } from '../render'
import { pageFromBodies, loadNoteCss } from '../page'
import { backlinks } from '../collect'
import { SealCore, tokenText, type FullMeta, type SealFile, type SealReply, type SealRequest, type Slot } from './seal-core'

const NONCE = hex(random(12))
let counter = 0
/** type de chaque fichier (immuable : la référence est l'empreinte du contenu) */
const typeOf = new Map<string, string>()
/** type ou data: sans caractère que la sérialisation HTML ou JSON changerait */
const CLEAN_TYPE = /^[\w.+/;=-]+$/
const CLEAN_URL = /^data:[\w.+/;=-]+;base64,[A-Za-z0-9+/=]*$/

interface Body { updated: number; html: string; slots: [number, Slot][] }
const bodies = new Map<string, Body>()
const BODIES_MAX = 400

/** HTML de la note avec ses fichiers en jetons (gardé tant que la note et les notes du lien ne changent pas). */
async function bodyOf(n: Note, shared: Set<string>, sharedKey: string): Promise<Body> {
  const key = n.id + '\n' + sharedKey
  const hit = bodies.get(key)
  if (hit && hit.updated === n.updated) { bodies.delete(key); bodies.set(key, hit); return hit }
  const slots: [number, Slot][] = []
  let complete = true
  const tok = (s: Slot) => { const k = counter++; slots.push([k, s]); return tokenText(NONCE, k) }
  const doc = await inlineDoc(n.doc, async (src) => {
    if (assets.isAssetRef(src)) {
      let type = typeOf.get(src)
      if (type === undefined) {
        const a = await assets.load(src)
        if (!a) { complete = false; return '' } // introuvable (pas encore reçu ?) : gardé tel quel, comme avant, et refait la fois suivante
        type = a.type; typeOf.set(src, type)
      }
      if (CLEAN_TYPE.test(type) && safeUrl(`data:${type};base64,`)) return tok({ ref: src })
      const u = await assets.inlineUrl(src) // cas rare (type que le nettoyage retire…) : comme avant
      if (!u) complete = false
      return u
    }
    const v = await media.inlineUrl(src) // dessin dont les images sont à part
    return v && CLEAN_URL.test(v) && safeUrl(v) ? tok({ text: v }) : v
  })
  const b: Body = { updated: n.updated, html: noteBody(doc, shared, n.id), slots }
  bodies.delete(key)
  if (complete) {
    bodies.set(key, b)
    for (const k of bodies.keys()) { if (bodies.size <= BODIES_MAX) break; bodies.delete(k) }
  }
  return b
}

// ---------------------------------------------------------------- Worker (ou, à défaut, dans la page)
const local = new SealCore()
let worker: Worker | null | undefined
const sent = new Set<string>()
const waiting = new Map<number, { ok: (r: SealReply) => void; ko: (e: unknown) => void }>()
let nextId = 0

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    if (typeof Worker === 'undefined') throw new Error('pas de Worker')
    const w = new Worker(new URL('./seal.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<{ id: number; sealed?: Uint8Array; missing?: string[]; error?: string }>) => {
      const p = waiting.get(e.data.id)
      if (!p) return
      waiting.delete(e.data.id)
      if (e.data.error !== undefined) p.ko(new Error(e.data.error))
      else p.ok(e.data.sealed ? { sealed: e.data.sealed } : { missing: e.data.missing ?? [] })
    }
    // Worker qui ne démarre pas (politique, fichier introuvable…) : tout repasse dans la page
    w.onerror = (e) => { e.preventDefault?.(); dropWorker(new Error('Worker de scellé indisponible')) }
    worker = w
  } catch { worker = null }
  return worker
}
function dropWorker(err: unknown) {
  worker?.terminate(); worker = null; sent.clear()
  for (const p of waiting.values()) p.ko(err)
  waiting.clear()
}

async function loadFiles(refs: Iterable<string>, copy: boolean): Promise<SealFile[]> {
  const out: SealFile[] = []
  for (const ref of refs) {
    const a = await assets.load(ref)
    // disparu entre-temps : la référence reste telle quelle, comme avant (inlineDoc gardait la valeur d'origine)
    out.push(a ? { ref, type: a.type, data: copy ? a.data.slice(0) : a.data } : { ref, type: '', data: new ArrayBuffer(0), gone: true })
  }
  return out
}

async function sealIn(key: CryptoKey, req: Omit<SealRequest, 'files'>): Promise<Uint8Array> {
  const refs = [...new Set(req.slots.flatMap(([, s]) => (s.ref !== undefined ? [s.ref] : [])))]
  const w = getWorker()
  if (w) {
    try {
      let files = await loadFiles(refs.filter((r) => !sent.has(r)), true)
      for (let i = 0; i < 2; i++) {
        const id = nextId++
        const reply = await new Promise<SealReply>((ok, ko) => {
          waiting.set(id, { ok, ko })
          w.postMessage({ id, key, req: { ...req, files } }, files.map((f) => f.data))
        })
        for (const f of files) sent.add(f.ref)
        if ('sealed' in reply) return reply.sealed
        for (const r of reply.missing) sent.delete(r)
        files = await loadFiles(reply.missing, true)
      }
    } catch { /* Worker perdu : dans la page */ }
  }
  let reply = await local.run(key, { ...req, files: [] })
  if ('missing' in reply) reply = await local.run(key, { ...req, files: await loadFiles(reply.missing, false) })
  if ('missing' in reply) throw new Error('Fichiers introuvables pour le scellé')
  return reply.sealed
}

/** Plus aucun lien « toujours à jour » : fichiers convertis et HTML gardés ne servent plus à rien. */
export function forgetSealCache() {
  bodies.clear(); typeOf.clear(); local.forget(); sent.clear()
  worker?.postMessage({ id: -1, forget: true })
}

/** Version complète scellée (FullDoc v2) des notes, pour la clé `full`. */
export async function sealFull(notes: Note[], title: string, expires: number | null, pdf: boolean, full: CryptoKey, /** ce qui part avec les schémas : change le HTML d'une même note */ net = ''): Promise<Uint8Array> {
  await netFor(notes.map((n) => n.doc))
  await loadCodeColors() // chargées à la demande : la page partagée a ses couleurs dès la première fois
  const shared = new Set(notes.map((n) => n.id))
  const sharedKey = [...shared].sort().join('\n') + net
  const back = backlinks(notes)
  const list = await Promise.all(notes.map((n) => bodyOf(n, shared, sharedKey)))
  await loadNoteCss()
  const page = pageFromBodies(notes.map((n, i) => ({ id: n.id, title: n.title, folder: n.folder, updated: n.updated, html: list[i].html, back: (back.get(n.id) ?? []).map((b) => ({ id: b.id, title: b.title })) })), { title })
  const meta: FullMeta = { title, expires, pdf, updated: Math.max(0, ...notes.map((n) => n.updated)) }
  return sealIn(full, { meta, page, nonce: NONCE, slots: list.flatMap((b) => b.slots) })
}
