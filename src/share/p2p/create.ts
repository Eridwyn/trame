/**
 * Création d'un lien pair à pair. L'entretien des partages servis (versions « toujours à jour », partages
 * révoqués ou expirés) est dans maintain.ts (audit 0.3.8 : chargé sans la version allégée ni la fenêtre du lien).
 */
import * as envelope from '../../crypto/envelope'
import { random, toB64 } from '../../crypto/bytes'
import type { Note } from '../../model'
import { addLink, P2P_HOST, type ShareLink } from '../links'
import { encodeLink, shortLink, shareKeys, passwordBytes, newIds, hexOf, b64u, F_LIVE, F_PDF, F_SPLIT } from './format'
import { buildLite, LINK_BUDGET, type LiteResult } from './lite'
import { putServed } from './served'
import { startSharing } from './service'
import { storeHalves } from './host'
import { RDV } from './config'
import { shareNets } from '../net'
import type { Keep } from '../../drawing/net/fiche'
import { cleanForShare } from '../collect'
import { hostSecret, sealFull, signature, versionOf } from './maintain'
export { hostSecret, sealFull, maintainServed, revokeServed, type FullDoc } from './maintain'

/**
 * stop : abandon demandé (trop long) ; vérifié avant d'enregistrer quoi que ce soit. committed : passé à true
 * quand la moitié de clé part au point de rendez-vous ; à partir de là on ne lâche plus (audit 0.3.8 : sinon
 * un lien pouvait être enregistré, ou une moitié de clé rester sans lien, alors que l'écran disait « réessaie »).
 */
export interface CreateOpts { title: string; expires: number | null; live: boolean; pdf: boolean; password?: string; base: string; /** ce qui part avec les schémas */ net?: Keep; stop?: { cancelled: boolean; committed?: boolean } }
export interface Created { link: ShareLink; url: string; short: string; lite: LiteResult; chars: number }

export async function createP2PLink(notes: Note[], o: CreateOpts): Promise<Created> {
  const { secret, hostId } = await hostSecret()
  const { share, key } = newIds()
  const salt = o.password ? random(16) : undefined
  // clé coupée en deux : la moitié `key` va dans le lien, `half` au point de rendez-vous (révocable)
  const half = random(32)
  const keys = await shareKeys(key, o.password && salt ? await passwordBytes(o.password, salt) : undefined, half)
  const clean = await shareNets(notes.map(cleanForShare), o.net)
  // place pour la version allégée : le budget du lien, moins l'adresse et l'en-tête
  const head = encodeLink(o.base, { flags: 0, host: new Uint8Array(16), share, key, salt }).length
  const maxBytes = Math.floor((LINK_BUDGET - head) * 3 / 4)
  // audit 0.3.8 ter : une création abandonnée (90 s) s'arrête vraiment, au lieu de finir codages et scellé pour rien
  const check = () => { if (o.stop?.cancelled) throw new Error('Création abandonnée') }
  const lite = await buildLite(clean, { title: o.title, expires: o.expires, pdf: o.pdf, maxBytes, seal: (p) => envelope.seal(keys.lite, p), check })
  check()
  const liteSealed = await envelope.seal(keys.lite, lite.bytes)
  const parts = { flags: (o.pdf ? F_PDF : 0) | (o.live ? F_LIVE : 0) | F_SPLIT, host: fromHex(hostId), share, key, salt, lite: liteSealed }
  const url = encodeLink(o.base, parts)
  const short = shortLink(o.base, parts)
  const shareHex = hexOf(share)
  const sig = await signature(notes, o.title, o.expires, o.pdf)
  check()
  const sealed = await sealFull(clean, o.title, o.expires, o.pdf, keys.full, JSON.stringify(o.net ?? ''))
  check()
  if (o.stop) o.stop.committed = true
  // sans sa moitié rangée au point de rendez-vous, le lien ne s'ouvrirait pas : on ne le donne qu'une fois rangée
  // (au plus 15 s) ; ensuite on va jusqu'au bout, même si l'attente a dépassé le délai de la fenêtre
  const halfB = b64u(half)
  const stored = await storeHalves(RDV, hostId, secret, [{ share: shareHex, k: halfB, until: o.expires }])
  if (!stored.includes(shareHex)) throw new Error('Le point de rendez-vous a refusé ce lien. Réessaie.')
  await putServed({ share: shareHex, host: hostId, secret, auth: keys.auth, sealed, expires: o.expires, v: versionOf(notes), sig, live: o.live, half: halfB })
  const link = await addLink({
    title: o.title, notes: notes.length, host: P2P_HOST, url, expires: o.expires,
    p2p: { host: hostId, secret, share: shareHex, full: toB64(keys.fullRaw), auth: toB64(keys.auth), live: o.live, pdf: o.pdf, password: !!o.password, noteIds: notes.map((n) => n.id), ...(o.net ? { net: o.net } : {}), short, chars: url.length, half: halfB },
  })
  void startSharing()
  return { link, url, short, lite, chars: url.length }
}

const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))
