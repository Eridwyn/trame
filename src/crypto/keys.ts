/**
 * Clés du coffre.
 *
 *  - Une CLÉ MAÎTRE aléatoire (32 octets) chiffre tout. Elle ne quitte jamais la mémoire en clair.
 *  - Elle est rangée « enveloppée » (chiffrée) plusieurs fois :
 *      · par le MOT DE PASSE, étiré avec Argon2id (lent exprès : décourage les essais en masse) ;
 *      · par la CLÉ DE SECOURS (aléatoire, à imprimer) ;
 *      · par le PIN, seulement sur un appareil, et en plus par une clé propre à ce navigateur.
 *  - Changer de mot de passe = ré-envelopper la clé maître : rien n'est rechiffré.
 */
import { argon2id } from 'hash-wasm'
import { buf, fromB64, fromBase32, random, toB64, toBase32, utf8 } from './bytes'

export interface Kdf { alg: 'argon2id'; salt: string; m: number; t: number; p: number }
export interface Wrapped { iv: string; ct: string }

/**
 * Version du FORMAT du coffre que cette Trame sait lire. Une Trame plus récente qui change le format
 * (1.0 : en-tête en liste de clés, synchro par petites modifications…) passe ce numéro à 2 : les Trame
 * d'avant refusent alors poliment ce coffre (« mets Trame à jour ») au lieu de le lire de travers ou
 * de l'abîmer en le réécrivant à l'ancienne.
 */
export const VAULT_V = 1

/** Coffre (ou en-tête) écrit par une Trame plus récente : ni lu, ni réécrit, ni synchronisé. */
export class VaultTooNew extends Error {
  constructor(readonly v: unknown) {
    super('Ce coffre a été enregistré par une version plus récente de Trame : mets Trame à jour pour l’ouvrir. Rien n’a été modifié.')
    this.name = 'VaultTooNew'
  }
}

/** Vrai si l'en-tête vient d'un format que cette Trame ne connaît pas (absent = ancien en-tête = 1). */
export function tooNew(h: { v?: unknown }): boolean {
  return h.v !== undefined && !(Number.isInteger(h.v) && (h.v as number) >= 1 && (h.v as number) <= VAULT_V)
}

/** Lève VaultTooNew si l'en-tête vient d'une Trame plus récente. */
export function assertReadable(h: { v?: unknown }): void {
  if (tooNew(h)) throw new VaultTooNew(h.v)
}

export interface VaultHeader {
  format: 'trame-vault'
  /** format du coffre (voir VAULT_V) */
  v: number
  id: string
  created: number
  /** dernière modification (mot de passe, clé de secours) : la plus récente gagne entre appareils */
  changed?: number
  kdf: Kdf
  pw: Wrapped
  rec: Wrapped
  /**
   * « Changer toutes les clés » (0.3.10) : identifiant du coffre que celui-ci remplace. Un stockage qui
   * contient encore l'ancien est vidé puis rempli avec le nouveau ; un autre appareil resté sur l'ancien
   * est invité à rejoindre le nouveau (ses notes d'ici y sont ajoutées).
   */
  from?: string
  /**
   * Sceau de l'en-tête (HMAC, clé dérivée de la clé maître) : un en-tête posé dans le stockage par
   * quelqu'un qui n'a pas la clé maître est refusé (il rendrait le coffre impossible à ouvrir).
   */
  mac?: string
}

/** Bornes des réglages Argon2 lus dans un fichier : au-delà, refus (un `m` énorme ferait planter l'appli). */
export const KDF_MAX = { m: 1024 * 1024, t: 16, p: 8 }
/** Bornes plus basses pour un paquet REÇU (.trame) : réglages choisis par l'expéditeur, pas par nous
 *  (256 Mio et 8 passes : un téléphone tient encore ; Trame en crée avec 64 Mio et 3 passes). */
export const KDF_RECU = { m: 256 * 1024, t: 8, p: 4 }
export function kdfOk(k: Kdf, max: { m: number; t: number; p: number } = KDF_MAX): boolean {
  const n = (x: unknown, min: number, mx: number) => Number.isInteger(x) && (x as number) >= min && (x as number) <= mx
  return k?.alg === 'argon2id' && typeof k.salt === 'string' && n(k.m, 8, max.m) && n(k.t, 1, max.t) && n(k.p, 1, max.p)
}

/** Réglages Argon2id : 64 Mio, 3 passes (recommandation OWASP). Les tests les baissent. */
export const KDF_DEFAULT = { m: 64 * 1024, t: 3, p: 1 }

export async function passwordKey(password: string, kdf: Kdf, max: { m: number; t: number; p: number } = KDF_MAX): Promise<CryptoKey> {
  if (!kdfOk(kdf, max)) throw new Error('Réglages de chiffrement du coffre invalides')
  const raw = await argon2id({
    password: password.normalize('NFC'), salt: fromB64(kdf.salt),
    memorySize: kdf.m, iterations: kdf.t, parallelism: kdf.p, hashLength: 32, outputType: 'binary',
  })
  return aesKey(raw)
}

const aesKey = (raw: Uint8Array, usages: KeyUsage[] = ['encrypt', 'decrypt']) =>
  crypto.subtle.importKey('raw', buf(raw), 'AES-GCM', false, usages)

async function hkdf(raw: Uint8Array, info: string, salt = new Uint8Array(32)): Promise<ArrayBuffer> {
  const base = await crypto.subtle.importKey('raw', buf(raw), 'HKDF', false, ['deriveBits'])
  return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(utf8.encode(info)) }, base, 256)
}

export async function recoveryKey(code: Uint8Array, vaultId: string): Promise<CryptoKey> {
  return aesKey(new Uint8Array(await hkdf(code, 'trame recovery v1', utf8.encode(vaultId))))
}

/** Clé qui chiffre les données, dérivée de la clé maître. */
export async function dataKey(master: Uint8Array): Promise<CryptoKey> {
  return aesKey(await dataKeyRaw(master))
}

/**
 * La même clé de données, en octets : seulement pour chiffrer le journal de secours SANS attendre à la
 * fermeture de l'onglet (envelope.sealSync). Gardée en mémoire comme la clé maître, effacée au verrouillage.
 */
export async function dataKeyRaw(master: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await hkdf(master, 'trame data v1'))
}

/** Clé qui fabrique les noms de fichiers opaques du coffre (HMAC). */
export async function nameKey(master: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', await hkdf(master, 'trame names v1'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
}

/** JSON stable (clés triées) d'un en-tête, sans son sceau. */
function canonical(h: VaultHeader): string {
  const sort = (v: unknown): unknown => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])])) : v
  const { mac: _mac, ...rest } = h
  return JSON.stringify(sort(rest))
}
async function headerMacKey(master: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', await hkdf(master, 'trame header v1'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}
/** L'en-tête avec son sceau. */
export async function sealHeader(h: VaultHeader, master: Uint8Array): Promise<VaultHeader> {
  const sig = await crypto.subtle.sign('HMAC', await headerMacKey(master), buf(utf8.encode(canonical(h))))
  return { ...h, mac: toB64(new Uint8Array(sig)) }
}
/** Le sceau est-il celui de CE coffre ? (false s'il manque) */
export async function headerSealed(h: VaultHeader, master: Uint8Array): Promise<boolean> {
  if (!h.mac) return false
  try { return await crypto.subtle.verify('HMAC', await headerMacKey(master), buf(fromB64(h.mac)), buf(utf8.encode(canonical(h)))) } catch { return false }
}

export async function wrap(kek: CryptoKey, master: Uint8Array, aad: string): Promise<Wrapped> {
  const iv = random(12)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: buf(utf8.encode(aad)) }, kek, buf(master)))
  return { iv: toB64(iv), ct: toB64(ct) }
}

/** null si la clé est mauvaise (mauvais mot de passe, PIN…). */
export async function unwrap(kek: CryptoKey, w: Wrapped, aad: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf(fromB64(w.iv)), additionalData: buf(utf8.encode(aad)) }, kek, buf(fromB64(w.ct))))
  } catch { return null }
}

export const newSalt = () => toB64(random(16))

// ---------- clé de secours : 32 octets, écrits en 13 groupes de 4 caractères ----------
export const RECOVERY_BYTES = 32
export function formatRecovery(code: Uint8Array): string {
  return toBase32(code).match(/.{1,4}/g)!.join('-')
}
export const parseRecovery = (s: string) => fromBase32(s, RECOVERY_BYTES)
