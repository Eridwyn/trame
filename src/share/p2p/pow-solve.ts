/** Calcul de la preuve de travail, côté lecteur (SHA-256 en WebAssembly : ≈ 1 à 3 s pour 20 bits). */
import { createSHA256 } from 'hash-wasm'
import { POW_BITS, powInput, zeroBits } from './pow'

export async function solvePow(host: string, bits = POW_BITS, now = Date.now()): Promise<string> {
  const sha = await createSHA256()
  const enc = new TextEncoder()
  for (let nonce = 0; ; nonce++) {
    sha.init()
    sha.update(enc.encode(powInput(host, now, nonce)))
    if (zeroBits(sha.digest('binary')) >= bits) return `${now}.${nonce}`
    // rend la main de temps en temps (l'affichage « Connexion… » reste fluide)
    if ((nonce & 0x3fff) === 0x3fff) await new Promise((r) => setTimeout(r, 0))
  }
}
