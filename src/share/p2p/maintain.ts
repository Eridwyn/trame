/**
 * Entretien des partages servis par cet appareil (coffre ouvert) : versions « toujours à jour » refaites quand
 * les notes changent, partages révoqués ou expirés retirés, révocation d'un lien.
 * audit 0.3.8 : sorti de create.ts, et chargé à la demande, sans la version allégée (lite.ts, codage des
 * vignettes) ni la fenêtre du lien (QR code) : rien de tout ça ne pèse plus sur le démarrage.
 */
import * as envelope from '../../crypto/envelope'
import * as db from '../../store/db'
import * as media from '../../store/media'
import * as assets from '../../store/assets'
import { fromB64, random, utf8 } from '../../crypto/bytes'
import type { Note } from '../../model'
import { makePage } from '../render'
import { loadLinks, isActive } from '../links'
import { hexOf, aesKey, b64u } from './format'
import { putServed, delServed, listServed, queueRevoke, pendingRevokes, confirmedRevokes } from './served'
import { hostIdOf } from '../../../rdv/src/room'
import { startSharing, flushRevokes, setVaultHalves } from './service'
import { cleanForShare } from '../collect'

export interface FullDoc { v: 2; title: string; html: string; expires: number | null; pdf: boolean; updated: number }

/** Secret d'hôte du coffre (le même sur tous mes appareils, par la synchro). */
export async function hostSecret(): Promise<{ secret: string; hostId: string }> {
  let rec = await db.get<{ secret: string }>('meta', 'partage-hote')
  if (!rec?.secret) { rec = { secret: b64u(random(32)) }; await db.put('meta', rec, 'partage-hote') }
  return { secret: rec.secret, hostId: await hostIdOf(rec.secret) }
}

export async function sealFull(notes: Note[], title: string, expires: number | null, pdf: boolean, full: CryptoKey, inline?: (src: string) => Promise<string>): Promise<Uint8Array> {
  const html = await makePage(notes, { title }, inline)
  const doc: FullDoc = { v: 2, title, html, expires, pdf, updated: Math.max(0, ...notes.map((n) => n.updated)) }
  return envelope.seal(full, utf8.encode(JSON.stringify(doc)))
}

/** version servie : la dernière modification parmi les notes du lien */
export const versionOf = (notes: Note[]) => Math.max(0, ...notes.map((n) => n.updated))

/**
 * Empreinte de ce qu'on scelle : notes (identifiant, date, titre), titre du lien, échéance, PDF.
 * Comparée à l'égalité (pas « plus récent que ») : une modification venue d'un appareil à l'horloge en retard,
 * une note mise à la corbeille ou une modification faite pendant le scellement sont toutes vues.
 */
export async function signature(notes: Note[], title: string, expires: number | null, pdf: boolean): Promise<string> {
  const raw = JSON.stringify([title, expires, pdf, notes.map((n) => [n.id, n.updated, n.title])])
  return hexOf(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(raw))))
}

/**
 * audit 0.3.8 : un lien « toujours à jour » n'est pas refait plus d'une fois toutes les RESEAL_GAP ms pendant
 * qu'on écrit (la première modification après un moment calme part tout de suite, 1 s après la pause ; les
 * suivantes attendent la fin de l'intervalle). La personne qui lit recharge de toute façon pour voir la suite.
 * Au passage en arrière-plan ou à la fermeture, tout part tout de suite (`now`).
 */
export const RESEAL_GAP = 20_000
const lastSeal = new Map<string, number>()

/**
 * audit 0.3.8 : fichiers joints déjà convertis (data:) gardés d'un scellement à l'autre : seule la note modifiée
 * coûte, plus toutes ses photos à chaque fois. Au plus INLINE_MAX caractères gardés (les plus anciens partent).
 */
const INLINE_MAX = 48 * 1024 * 1024
const inlined = new Map<string, string>()
let inlinedSize = 0
async function cachedInline(src: string): Promise<string> {
  if (!assets.isAssetRef(src)) return media.inlineUrl(src)
  const hit = inlined.get(src)
  if (hit !== undefined) { inlined.delete(src); inlined.set(src, hit); return hit }
  const url = await media.inlineUrl(src)
  if (url && url.length <= INLINE_MAX / 4) {
    inlined.set(src, url); inlinedSize += url.length
    for (const [k, v] of inlined) { if (inlinedSize <= INLINE_MAX) break; inlined.delete(k); inlinedSize -= v.length }
  }
  return url
}
const forgetInlined = () => { inlined.clear(); inlinedSize = 0 }

/**
 * Entretien (coffre ouvert) : remet les partages servis d'accord avec ma liste de liens (synchronisée).
 * - lien révoqué / expiré / inconnu de ma liste (ici ou sur un autre appareil) : plus servi ;
 * - « toujours à jour » : version complète refaite si une note a changé (ou si cet appareil ne l'a pas encore) ;
 *   plus aucune note (toutes à la corbeille) : plus servi ;
 * - « version figée » : servie seulement par l'appareil qui l'a créée.
 * Rend le délai (ms) au bout duquel relancer pour un lien dont le nouveau scellement a été repoussé, ou null.
 */
export async function maintainServed(getNote: (id: string) => Note | undefined, opts: { now?: boolean } = {}): Promise<number | null> {
  const links = (await loadLinks()).list.filter((l) => l.p2p)
  const byShare = new Map(links.map((l) => [l.p2p!.share, l]))
  // audit 0.3.8 : petites données seulement (les versions complètes ne sont plus relues ici)
  const served = new Map<string, Awaited<ReturnType<typeof listServed>>[number]>()
  for (const r of await listServed()) {
    const l = byShare.get(r.share)
    if (!l || !isActive(l)) { await delServed(r.share); lastSeal.delete(r.share) } else served.set(r.share, r)
  }
  // révoqué sur un autre de mes appareils (appris par la synchro) : on l'annonce aussi d'ici, au cas où
  // l'appareil qui a révoqué n'ait pas pu le faire (hors ligne, onglet fermé aussitôt)
  const confirmed = await confirmedRevokes(), pending = new Set((await pendingRevokes()).map((r) => r.share))
  for (const l of links) {
    const p = l.p2p!
    if (l.removed && !l.hidden && p.half && !confirmed.has(p.share) && !pending.has(p.share)) {
      const expired = l.expires !== null && l.removed >= l.expires
      if (!expired) await queueRevoke({ share: p.share, host: p.host, secret: p.secret, until: l.expires })
    }
  }
  // moitiés de clé de mes liens en cours : redonnées au point de rendez-vous à la connexion (s'il les avait perdues)
  setVaultHalves(links.filter((l) => isActive(l) && l.p2p!.half).map((l) => ({ host: l.p2p!.host, share: l.p2p!.share, k: l.p2p!.half!, until: l.expires })))
  let due: number | null = null
  let live = 0
  for (const l of links) {
    if (!isActive(l) || !l.p2p!.live) continue
    live++
    const p = l.p2p!
    const notes = p.noteIds.map(getNote).filter((n): n is Note => !!n && !n.trashed)
    if (!notes.length) { await delServed(p.share); continue }
    // empreinte et version prises AVANT de sceller : une modification faite pendant le scellement relancera
    const sig = await signature(notes, l.title, l.expires, p.pdf)
    const cur = served.get(p.share)
    if (cur?.sig === sig) continue
    // déjà servi ici, refait il y a peu : on attend la fin de l'intervalle (sauf départ de la page)
    const wait = cur && !opts.now ? RESEAL_GAP - (Date.now() - (lastSeal.get(p.share) ?? 0)) : 0
    if (wait > 0) { due = Math.min(due ?? Infinity, wait); continue }
    const v = versionOf(notes)
    const sealed = await sealFull(notes.map(cleanForShare), l.title, l.expires, p.pdf, await aesKey(fromB64(p.full)), cachedInline)
    // révoqué pendant le scellement : on n'écrit pas (sinon le lien serait de nouveau servi)
    const now = (await loadLinks()).list.find((x) => x.id === l.id)
    if (!now || !isActive(now)) continue
    await putServed({ share: p.share, host: p.host, secret: p.secret, auth: fromB64(p.auth), sealed, expires: l.expires, v, sig, live: true, half: p.half })
    lastSeal.set(p.share, Date.now())
  }
  // plus aucun lien « toujours à jour » : les fichiers convertis ne servent plus à rien
  if (!live) forgetInlined()
  void flushRevokes()
  await startSharing()
  return due
}

/** Révocation d'un lien direct : plus servi ici, et annoncée au point de rendez-vous (mes autres appareils, même verrouillés). */
export async function revokeServed(p: { share: string; host: string; secret: string }, expires: number | null): Promise<boolean> {
  await delServed(p.share).catch(() => undefined)
  await queueRevoke({ share: p.share, host: p.host, secret: p.secret, until: expires }).catch(() => undefined)
  await flushRevokes()
  // un envoi déjà en cours (commencé avant cette révocation) : on en refait un
  if ((await pendingRevokes()).some((r) => r.share === p.share)) await flushRevokes()
  void startSharing()
  // reçue par le point de rendez-vous ? (sinon : renvoyée dès que possible, par cet appareil ou un autre)
  return !(await pendingRevokes()).some((r) => r.share === p.share)
}
