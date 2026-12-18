/**
 * Lien de partage « pair à pair » (format 2) :
 *
 *   https://<trame>/app/lire.html#2.<base64url>
 *
 *   octet 0      2 (version)
 *   octet 1      options : 1 = mot de passe, 2 = PDF autorisé, 4 = toujours à jour, 8 = version allégée incluse,
 *                16 = clé coupée en deux
 *   16 octets    hôte (salon du point de rendez-vous : appareils de l'auteur)
 *   16 octets    partage
 *   32 octets    clé du lien (option 16 : une moitié seulement ; l'autre moitié, 32 octets sans aucun contenu,
 *                est gardée par le point de rendez-vous jusqu'à la révocation ou l'échéance du lien : sans elle,
 *                plus rien n'est lisible, pas même la version allégée)
 *   (16 octets   sel du mot de passe, si option 1)
 *   le reste     version allégée chiffrée (texte, schémas, vignettes), si option 8
 *
 * Tout est après le « # » : un navigateur ne l'envoie jamais à un serveur. La version allégée se lit même si
 * l'appareil de l'auteur est éteint ; la version complète (images au pixel près) arrive en direct de son appareil.
 */
import { buf, concat, random, utf8 } from '../../crypto/bytes'

export const F_PASSWORD = 1, F_PDF = 2, F_LIVE = 4, F_LITE = 8, F_SPLIT = 16
export interface LinkParts { flags: number; host: Uint8Array; share: Uint8Array; key: Uint8Array; salt?: Uint8Array; lite?: Uint8Array }

export const b64u = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0))
export const hexOf = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')

export function encodeLink(base: string, p: LinkParts): string {
  const flags = (p.flags & ~(F_PASSWORD | F_LITE)) | (p.salt ? F_PASSWORD : 0) | (p.lite?.length ? F_LITE : 0)
  const bin = concat(Uint8Array.of(2, flags), p.host, p.share, p.key, p.salt ?? new Uint8Array(0), p.lite ?? new Uint8Array(0))
  return `${base.replace(/[#?].*$/, '').replace(/\/[^/]*$/, '/')}lire.html#2.${b64u(bin)}`
}

export function decodeLink(hash: string): LinkParts | null {
  const m = /^#?2\.([A-Za-z0-9_-]+)$/.exec(hash.trim())
  if (!m) return null
  let b: Uint8Array
  try { b = fromB64u(m[1]) } catch { return null }
  if (b.length < 66 || b[0] !== 2) return null
  const flags = b[1]
  let at = 66
  const p: LinkParts = { flags, host: b.slice(2, 18), share: b.slice(18, 34), key: b.slice(34, 66) }
  if (flags & F_PASSWORD) { if (b.length < at + 16) return null; p.salt = b.slice(at, at + 16); at += 16 }
  if (flags & F_LITE) { if (b.length <= at) return null; p.lite = b.slice(at) }
  return p
}

/** Lien court (QR code, SMS) : sans la version allégée. Il ne s'ouvre que si l'appareil de l'auteur est allumé. */
export const shortLink = (base: string, p: LinkParts) => encodeLink(base, { ...p, lite: undefined })

/** Réglages Argon2id du mot de passe d'un lien (fixes : le lien ne les transporte pas). */
export const LINK_KDF = { m: 64 * 1024, t: 3, p: 1 }

export interface ShareKeys { lite: CryptoKey; full: CryptoKey; fullRaw: Uint8Array; auth: Uint8Array }

async function hkdf(raw: Uint8Array, info: string): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', buf(raw), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new ArrayBuffer(32), info: buf(utf8.encode(info)) }, base, 256))
}
export const aesKey = (raw: Uint8Array) => crypto.subtle.importKey('raw', buf(raw), 'AES-GCM', false, ['encrypt', 'decrypt'])

/** Clés d'un partage : la clé du lien (et le mot de passe s'il y en a un) donnent les clés de chaque partie. */
export async function shareKeys(linkKey: Uint8Array, passwordKey?: Uint8Array, half?: Uint8Array): Promise<ShareKeys> {
  // clé coupée en deux : la moitié du lien et celle du point de rendez-vous, mêlées
  const whole = half ? await hkdf(concat(linkKey, half), 'trame-lien-coupe') : linkKey
  const master = passwordKey ? await hkdf(concat(whole, passwordKey), 'trame-lien-mdp') : whole
  const liteRaw = await hkdf(master, 'trame-lien-allege')
  const fullRaw = await hkdf(master, 'trame-lien-complet')
  const auth = await hkdf(master, 'trame-lien-acces')
  return { lite: await aesKey(liteRaw), full: await aesKey(fullRaw), fullRaw, auth }
}

/** Argon2id du mot de passe (≈ 1 s) : rend 32 octets à mêler à la clé du lien. */
export async function passwordBytes(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const { argon2id } = await import('hash-wasm')
  return argon2id({ password: password.normalize('NFC'), salt, memorySize: LINK_KDF.m, iterations: LINK_KDF.t, parallelism: LINK_KDF.p, hashLength: 32, outputType: 'binary' })
}

export const newIds = () => ({ share: random(16), key: random(32) })

/** Réponse au défi de l'appareil de l'auteur : prouve que le lecteur a bien le lien (sans le révéler). */
export async function proof(auth: Uint8Array, nonce: Uint8Array, share: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', buf(auth), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, buf(concat(utf8.encode('trame-defi'), share, nonce))))
}
