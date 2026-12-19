/**
 * Création d'un lien pair à pair, et entretien des partages servis par cet appareil :
 * versions « toujours à jour » refaites quand les notes changent, partages révoqués ou expirés retirés.
 */
import * as envelope from '../../crypto/envelope'
import * as db from '../../store/db'
import { fromB64, random, toB64, utf8 } from '../../crypto/bytes'
import type { Note } from '../../model'
import { makePage } from '../render'
import { addLink, loadLinks, isActive, P2P_HOST, type ShareLink } from '../links'
import { encodeLink, shortLink, shareKeys, passwordBytes, newIds, hexOf, aesKey, b64u, F_LIVE, F_PDF, F_SPLIT } from './format'
import { buildLite, LINK_BUDGET, type LiteResult } from './lite'
import { putServed, getServed, delServed, listServed, queueRevoke, pendingRevokes, confirmedRevokes } from './served'
import { hostIdOf } from '../../../rdv/src/room'
import { startSharing, flushRevokes, setVaultHalves } from './service'
import { storeHalves } from './host'
import { RDV } from './config'
import { cleanForShare } from '../collect'

export interface FullDoc { v: 2; title: string; html: string; expires: number | null; pdf: boolean; updated: number }

/** Secret d'hôte du coffre (le même sur tous mes appareils, par la synchro). */
export async function hostSecret(): Promise<{ secret: string; hostId: string }> {
  let rec = await db.get<{ secret: string }>('meta', 'partage-hote')
  if (!rec?.secret) { rec = { secret: b64u(random(32)) }; await db.put('meta', rec, 'partage-hote') }
  return { secret: rec.secret, hostId: await hostIdOf(rec.secret) }
}

export async function sealFull(notes: Note[], title: string, expires: number | null, pdf: boolean, full: CryptoKey): Promise<Uint8Array> {
  const html = await makePage(notes, { title })
  const doc: FullDoc = { v: 2, title, html, expires, pdf, updated: Math.max(0, ...notes.map((n) => n.updated)) }
  return envelope.seal(full, utf8.encode(JSON.stringify(doc)))
}

/** stop : abandon demandé (trop long) ; vérifié avant d'enregistrer quoi que ce soit */
export interface CreateOpts { title: string; expires: number | null; live: boolean; pdf: boolean; password?: string; base: string; stop?: { cancelled: boolean } }
export interface Created { link: ShareLink; url: string; short: string; lite: LiteResult; chars: number }

export async function createP2PLink(notes: Note[], o: CreateOpts): Promise<Created> {
  const { secret, hostId } = await hostSecret()
  const { share, key } = newIds()
  const salt = o.password ? random(16) : undefined
  // clé coupée en deux : la moitié `key` va dans le lien, `half` au point de rendez-vous (révocable)
  const half = random(32)
  const keys = await shareKeys(key, o.password && salt ? await passwordBytes(o.password, salt) : undefined, half)
  const clean = notes.map(cleanForShare)
  // place pour la version allégée : le budget du lien, moins l'adresse et l'en-tête
  const head = encodeLink(o.base, { flags: 0, host: new Uint8Array(16), share, key, salt }).length
  const maxBytes = Math.floor((LINK_BUDGET - head) * 3 / 4)
  const lite = await buildLite(clean, { title: o.title, expires: o.expires, pdf: o.pdf, maxBytes, seal: (p) => envelope.seal(keys.lite, p) })
  const liteSealed = await envelope.seal(keys.lite, lite.bytes)
  const parts = { flags: (o.pdf ? F_PDF : 0) | (o.live ? F_LIVE : 0) | F_SPLIT, host: fromHex(hostId), share, key, salt, lite: liteSealed }
  const url = encodeLink(o.base, parts)
  const short = shortLink(o.base, parts)
  const shareHex = hexOf(share)
  const sig = await signature(notes, o.title, o.expires, o.pdf)
  const sealed = await sealFull(clean, o.title, o.expires, o.pdf, keys.full)
  if (o.stop?.cancelled) throw new Error('Création abandonnée')
  // sans sa moitié rangée au point de rendez-vous, le lien ne s'ouvrirait pas : on ne le donne qu'une fois rangée
  const halfB = b64u(half)
  const stored = await storeHalves(RDV, hostId, secret, [{ share: shareHex, k: halfB, until: o.expires }])
  if (!stored.includes(shareHex)) throw new Error('Le point de rendez-vous a refusé ce lien. Réessaie.')
  if (o.stop?.cancelled) throw new Error('Création abandonnée')
  await putServed({ share: shareHex, host: hostId, secret, auth: keys.auth, sealed, expires: o.expires, v: versionOf(notes), sig, live: o.live, half: halfB })
  const link = await addLink({
    title: o.title, notes: notes.length, host: P2P_HOST, url, expires: o.expires,
    p2p: { host: hostId, secret, share: shareHex, full: toB64(keys.fullRaw), auth: toB64(keys.auth), live: o.live, pdf: o.pdf, password: !!o.password, noteIds: notes.map((n) => n.id), short, chars: url.length, half: halfB },
  })
  void startSharing()
  return { link, url, short, lite, chars: url.length }
}

/** version servie : la dernière modification parmi les notes du lien */
const versionOf = (notes: Note[]) => Math.max(0, ...notes.map((n) => n.updated))

/**
 * Empreinte de ce qu'on scelle : notes (identifiant, date, titre), titre du lien, échéance, PDF.
 * Comparée à l'égalité (pas « plus récent que ») : une modification venue d'un appareil à l'horloge en retard,
 * une note mise à la corbeille ou une modification faite pendant le scellement sont toutes vues.
 */
async function signature(notes: Note[], title: string, expires: number | null, pdf: boolean): Promise<string> {
  const raw = JSON.stringify([title, expires, pdf, notes.map((n) => [n.id, n.updated, n.title])])
  return hexOf(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(raw))))
}

/**
 * Entretien (coffre ouvert) : remet les partages servis d'accord avec ma liste de liens (synchronisée).
 * - lien révoqué / expiré / inconnu de ma liste (ici ou sur un autre appareil) : plus servi ;
 * - « toujours à jour » : version complète refaite si une note a changé (ou si cet appareil ne l'a pas encore) ;
 *   plus aucune note (toutes à la corbeille) : plus servi ;
 * - « version figée » : servie seulement par l'appareil qui l'a créée.
 */
export async function maintainServed(getNote: (id: string) => Note | undefined): Promise<void> {
  const links = (await loadLinks()).list.filter((l) => l.p2p)
  const byShare = new Map(links.map((l) => [l.p2p!.share, l]))
  for (const r of await listServed()) {
    const l = byShare.get(r.share)
    if (!l || !isActive(l)) await delServed(r.share)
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
  for (const l of links) {
    if (!isActive(l) || !l.p2p!.live) continue
    const p = l.p2p!
    const notes = p.noteIds.map(getNote).filter((n): n is Note => !!n && !n.trashed)
    if (!notes.length) { await delServed(p.share); continue }
    // empreinte et version prises AVANT de sceller : une modification faite pendant le scellement relancera
    const sig = await signature(notes, l.title, l.expires, p.pdf)
    const cur = await getServed(p.share)
    if (cur?.sig === sig) continue
    const v = versionOf(notes)
    const sealed = await sealFull(notes.map(cleanForShare), l.title, l.expires, p.pdf, await aesKey(fromB64(p.full)))
    // révoqué pendant le scellement : on n'écrit pas (sinon le lien serait de nouveau servi)
    const now = (await loadLinks()).list.find((x) => x.id === l.id)
    if (!now || !isActive(now)) continue
    await putServed({ share: p.share, host: p.host, secret: p.secret, auth: fromB64(p.auth), sealed, expires: l.expires, v, sig, live: true, half: p.half })
  }
  void flushRevokes()
  await startSharing()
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

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))
