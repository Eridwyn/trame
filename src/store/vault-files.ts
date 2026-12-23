/**
 * Le coffre vu comme un ensemble de FICHIERS (pour le .zip de sauvegarde, et plus tard pour un
 * dossier, un NAS en WebDAV ou Google Drive) :
 *
 *   coffre.json      en-tête : réglages Argon2, clé maître enveloppée (par mot de passe / secours)
 *   n/<nom opaque>   une note
 *   v/<nom opaque>   une version de note
 *   a/<nom opaque>   un fichier joint (image, PDF…)
 *   m/<nom opaque>   un réglage (dossiers, bibliothèque du dessin…)
 *
 * Les noms sont des HMAC de l'identifiant : ils ne révèlent rien (ni titre, ni dossier).
 * Le contenu est EXACTEMENT l'enveloppe chiffrée déjà rangée dans le navigateur : exporter ne
 * déchiffre rien.
 */
import * as db from './db'
import * as K from '../crypto/keys'
import * as envelope from '../crypto/envelope'
import { decode } from '../crypto/codec'
import { buf, fromUtf8, hex, utf8 } from '../crypto/bytes'
import type { ZipEntry } from './zip'
import type { Asset } from './assets'
import type { Note, Version } from '../model'

export const HEADER_FILE = 'coffre.json'
const DIR: Record<db.StoreName, string> = { notes: 'n', versions: 'v', assets: 'a', meta: 'm' }
export const STORE: Record<string, db.StoreName> = { n: 'notes', v: 'versions', a: 'assets', m: 'meta' }
/** Réglages propres à un appareil : ne voyagent pas. */
/** ink:brouillon : copie de secours d'un dessin pas encore « Terminé » (audit 0.3.8 v5, données C1), reprise sur cet appareil seulement. */
/** rec:pending : nouvelle clé de secours pas encore montrée (« Changer toutes les clés » coupé), jamais envoyée. */
const LOCAL_ONLY_KEYS = new Set(['vault', 'pin', 'bio', 'enc:v1', 'ink:brouillon', 'rec:pending'])
export const isLocalOnly = (k: string) => LOCAL_ONLY_KEYS.has(k) || k.startsWith('sync:') || k.startsWith('cleanup:')

export const keyString = (k: IDBValidKey) => (Array.isArray(k) ? k.map(String).join('\u0000') : String(k))

export async function fileName(names: CryptoKey, store: db.StoreName, k: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', names, buf(utf8.encode(store + '\u0000' + k))))
  return `${DIR[store]}/${hex(mac.subarray(0, 16))}`
}

/** Tous les fichiers du coffre, tels qu'ils sont (chiffrés). */
export async function vaultFiles(header: K.VaultHeader, master: Uint8Array): Promise<ZipEntry[]> {
  const names = await K.nameKey(master)
  const out: ZipEntry[] = [{ name: HEADER_FILE, data: utf8.encode(JSON.stringify(header, null, 1)) }]
  for (const store of ['meta', 'notes', 'versions', 'assets'] as db.StoreName[]) {
    for (const { key, rec } of await db.rawEntries(store)) {
      if (store === 'meta' && isLocalOnly(String(key))) continue
      let sealed = rec
      if (!db.isSealed(sealed)) sealed = await db.sealRecord(store, rec, store === 'meta' ? key : undefined)
      if (!db.isSealed(sealed)) throw new db.LockedError()
      out.push({ name: await fileName(names, store, keyString(key)), data: sealed[db.ENC] })
    }
  }
  return out
}

export interface VaultContent {
  header: K.VaultHeader
  notes: Note[]
  versions: Version[]
  assets: Asset[]
  meta: Record<string, unknown>
  /** fichiers refusés (abîmés, modifiés, déplacés) : signalés, jamais lus de travers */
  rejected: string[]
}

/** En-tête d'un coffre en fichiers (null : pas un coffre Trame). Lève VaultTooNew s'il vient d'une Trame plus récente. */
export function readHeader(files: ZipEntry[]): K.VaultHeader | null {
  const f = files.find((x) => x.name === HEADER_FILE)
  if (!f) return null
  let h: K.VaultHeader
  try { h = JSON.parse(fromUtf8(f.data)) as K.VaultHeader } catch { return null }
  if (!h || h.format !== 'trame-vault') return null
  K.assertReadable(h)
  return h
}

/** Déchiffre les fichiers d'un coffre avec sa clé maître. */
export async function readVaultFiles(files: ZipEntry[], header: K.VaultHeader, master: Uint8Array): Promise<VaultContent> {
  const data = await K.dataKey(master), names = await K.nameKey(master)
  const c: VaultContent = { header, notes: [], versions: [], assets: [], meta: {}, rejected: [] }
  for (const f of files) {
    if (f.name === HEADER_FILE) continue
    const store = STORE[f.name.split('/')[0]]
    if (!store) continue
    try {
      const r = decode(await envelope.open(data, f.data))
      if (r.s !== store || (await fileName(names, store, r.k)) !== f.name) throw new envelope.CorruptError('déplacé')
      if (store === 'notes') c.notes.push(r.v as Note)
      else if (store === 'versions') c.versions.push(r.v as Version)
      else if (store === 'assets') c.assets.push(r.v as Asset)
      else c.meta[r.k] = r.v
    } catch { c.rejected.push(f.name) }
  }
  return c
}
