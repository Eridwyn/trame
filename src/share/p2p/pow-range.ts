// Cœur du calcul de la preuve de travail, partagé par pow-solve.ts et pow.worker.ts.
import { createSHA256 } from 'hash-wasm'
import { powInput, zeroBits } from './pow'

/** Cherche, parmi start, start + step, start + 2·step…, un numéro qui donne assez de bits à zéro. */
export async function solveRange(host: string, bits: number, now: number, start = 0, step = 1, stop?: () => boolean): Promise<string | null> {
  const sha = await createSHA256()
  const enc = new TextEncoder()
  for (let nonce = start, i = 1; ; nonce += step, i++) {
    sha.init()
    sha.update(enc.encode(powInput(host, now, nonce)))
    if (zeroBits(sha.digest('binary')) >= bits) return `${now}.${nonce}`
    // rend la main de temps en temps (l'affichage « Connexion… » reste fluide, l'arrêt est entendu)
    if ((i & 0x3fff) === 0) {
      await new Promise((r) => setTimeout(r, 0))
      if (stop?.()) return null
    }
  }
}
