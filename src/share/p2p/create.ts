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
import { encodeLink, shortLink, shareKeys, passwordBytes, newIds, hexOf, aesKey, b64u, F_LIVE, F_PDF } from './format'
import { buildLite, LINK_BUDGET, type LiteResult } from './lite'
import { putServed, getServed, delServed, listServed } from './served'
import { hostIdOf } from '../../../rdv/src/room'
import { startSharing } from './service'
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

export interface CreateOpts { title: string; expires: number | null; live: boolean; pdf: boolean; password?: string; base: string }
export interface Created { link: ShareLink; url: string; short: string; lite: LiteResult; chars: number }

export async function createP2PLink(notes: Note[], o: CreateOpts): Promise<Created> {
  const { secret, hostId } = await hostSecret()
  const { share, key } = newIds()
  const salt = o.password ? random(16) : undefined
  const keys = await shareKeys(key, o.password && salt ? await passwordBytes(o.password, salt) : undefined)
  const clean = notes.map(cleanForShare)
  // place pour la version allégée : le budget du lien, moins l'adresse et l'en-tête
  const head = encodeLink(o.base, { flags: 0, host: new Uint8Array(16), share, key, salt }).length
  const maxBytes = Math.floor((LINK_BUDGET - head) * 3 / 4)
  const lite = await buildLite(clean, { title: o.title, expires: o.expires, maxBytes, seal: (p) => envelope.seal(keys.lite, p) })
  const liteSealed = await envelope.seal(keys.lite, lite.bytes)
  const parts = { flags: (o.pdf ? F_PDF : 0) | (o.live ? F_LIVE : 0), host: fromHex(hostId), share, key, salt, lite: liteSealed }
  const url = encodeLink(o.base, parts)
  const short = shortLink(o.base, parts)
  const shareHex = hexOf(share)
  const sealed = await sealFull(clean, o.title, o.expires, o.pdf, keys.full)
  await putServed({ share: shareHex, host: hostId, secret, auth: keys.auth, sealed, expires: o.expires, updated: Date.now(), live: o.live, title: o.title })
  const link = await addLink({
    title: o.title, notes: notes.length, host: P2P_HOST, url, expires: o.expires,
    p2p: { host: hostId, secret, share: shareHex, full: toB64(keys.fullRaw), auth: toB64(keys.auth), live: o.live, pdf: o.pdf, password: !!o.password, noteIds: notes.map((n) => n.id), short, chars: url.length },
  })
  void startSharing()
  return { link, url, short, lite, chars: url.length }
}

/**
 * Entretien (coffre ouvert) : remet les partages servis d'accord avec ma liste de liens (synchronisée).
 * - lien révoqué / expiré (ici ou sur un autre appareil) : plus servi ;
 * - « toujours à jour » : version complète refaite si une note a changé (ou si cet appareil ne l'a pas encore) ;
 * - « version figée » : servie seulement par l'appareil qui l'a créée.
 */
export async function maintainServed(getNote: (id: string) => Note | undefined): Promise<void> {
  const links = (await loadLinks()).list.filter((l) => l.p2p)
  const byShare = new Map(links.map((l) => [l.p2p!.share, l]))
  for (const r of await listServed()) {
    const l = byShare.get(r.share)
    if (l && !isActive(l)) await delServed(r.share)
  }
  for (const l of links) {
    if (!isActive(l) || !l.p2p!.live) continue
    const p = l.p2p!
    const notes = p.noteIds.map(getNote).filter((n): n is Note => !!n && !n.trashed)
    if (!notes.length) continue
    const latest = Math.max(...notes.map((n) => n.updated))
    const cur = await getServed(p.share)
    if (cur && cur.updated >= latest) continue
    const sealed = await sealFull(notes.map(cleanForShare), l.title, l.expires, p.pdf, await aesKey(fromB64(p.full)))
    await putServed({ share: p.share, host: p.host, secret: p.secret, auth: fromB64(p.auth), sealed, expires: l.expires, updated: Date.now(), live: true, title: l.title })
  }
  await startSharing()
}

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))
