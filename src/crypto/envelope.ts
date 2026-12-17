/**
 * Enveloppe chiffrée : tout ce que Trame écrit (dans le navigateur, dans un dossier, dans le .zip)
 * passe par ici.
 *
 *   ┌────┬────┬──────┬───────┬──────────────┬──────────────────────────────┐
 *   │ 'T'│ 'R'│ vers.│ drap. │ IV (12 oct.) │ AES-256-GCM(contenu compressé)│
 *   └────┴────┴──────┴───────┴──────────────┴──────────────────────────────┘
 *
 * - Les 4 premiers octets sont authentifiés (données associées) : impossible de changer un drapeau.
 * - GCM détecte toute modification ou corruption : un fichier abîmé est REFUSÉ, jamais lu de travers.
 * - Compression « deflate » du navigateur, seulement si elle fait gagner de la place
 *   (une photo JPEG est déjà compressée).
 */
import { gcm } from '@noble/ciphers/aes.js'
import { buf, concat, random } from './bytes'

const MAGIC0 = 0x54, MAGIC1 = 0x52, VERSION = 1
const F_DEFLATE = 1

export class CorruptError extends Error {
  constructor(msg = 'Données illisibles : fichier abîmé, modifié, ou mauvaise clé') { super(msg); this.name = 'CorruptError' }
}

/** Taille décompressée maximale d'un contenu : au-delà, refus (une « bombe » deflate de quelques Ko ferait planter l'onglet). */
export const INFLATE_MAX = 200 * 1024 * 1024

async function pipe(data: Uint8Array, t: CompressionStream | DecompressionStream, max = Infinity): Promise<Uint8Array> {
  const s = new Blob([buf(data)]).stream().pipeThrough(t as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
  if (max === Infinity) return new Uint8Array(await new Response(s).arrayBuffer())
  // lu morceau par morceau : on s'arrête dès que la taille dépasse le plafond
  const r = s.getReader()
  const parts: Uint8Array[] = []
  let n = 0
  for (;;) {
    const { done, value } = await r.read()
    if (done) break
    n += value.length
    if (n > max) { await r.cancel().catch(() => {}); throw new CorruptError('Contenu trop gros une fois décompressé') }
    parts.push(value)
  }
  return concat(...parts)
}
export const deflate = (d: Uint8Array) => pipe(d, new CompressionStream('deflate-raw'))
export const inflate = (d: Uint8Array, max = INFLATE_MAX) => pipe(d, new DecompressionStream('deflate-raw'), max)

export async function seal(key: CryptoKey, plain: Uint8Array, compress = true): Promise<Uint8Array> {
  let flags = 0
  let body = plain
  if (compress && plain.length > 128) {
    const z = await deflate(plain)
    if (z.length < plain.length * 0.95) { body = z; flags |= F_DEFLATE }
  }
  const head = new Uint8Array([MAGIC0, MAGIC1, VERSION, flags])
  const iv = random(12)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: buf(head) }, key, buf(body)))
  return concat(head, iv, ct)
}

/**
 * Même enveloppe, chiffrée SANS attendre (AES-256-GCM en JavaScript, sans compression) : pour la fermeture de
 * l'onglet, où le navigateur n'attend pas la fin d'une opération asynchrone. Relue par open() comme les autres.
 */
export function sealSync(rawKey: Uint8Array, plain: Uint8Array): Uint8Array {
  const head = new Uint8Array([MAGIC0, MAGIC1, VERSION, 0])
  const iv = random(12)
  return concat(head, iv, gcm(rawKey, iv, head).encrypt(plain))
}

export const isEnvelope = (b: Uint8Array): boolean => b.length >= 32 && b[0] === MAGIC0 && b[1] === MAGIC1

export async function open(key: CryptoKey, env: Uint8Array): Promise<Uint8Array> {
  if (!isEnvelope(env) || env[2] !== VERSION) throw new CorruptError('Format inconnu (fichier abîmé ou trop récent)')
  const head = env.subarray(0, 4), iv = env.subarray(4, 16), ct = env.subarray(16)
  let body: Uint8Array
  try {
    body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: buf(head) }, key, buf(ct)))
  } catch { throw new CorruptError() }
  return env[3] & F_DEFLATE ? inflate(body) : body
}
