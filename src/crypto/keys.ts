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

export interface VaultHeader {
  format: 'trame-vault'
  v: 1
  id: string
  created: number
  /** dernière modification (mot de passe, clé de secours) : la plus récente gagne entre appareils */
  changed?: number
  kdf: Kdf
  pw: Wrapped
  rec: Wrapped
}

/** Réglages Argon2id : 64 Mio, 3 passes (recommandation OWASP). Les tests les baissent. */
export const KDF_DEFAULT = { m: 64 * 1024, t: 3, p: 1 }

export async function passwordKey(password: string, kdf: Kdf): Promise<CryptoKey> {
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
  return aesKey(new Uint8Array(await hkdf(master, 'trame data v1')))
}

/** Clé qui fabrique les noms de fichiers opaques du coffre (HMAC). */
export async function nameKey(master: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', await hkdf(master, 'trame names v1'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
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
