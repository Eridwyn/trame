/**
 * Calcul de la preuve de travail, côté lecteur (SHA-256 en WebAssembly).
 * 0.3.9 : le calcul est partagé entre tous les cœurs de l'appareil (un Worker par cœur, chacun ses numéros),
 * au lieu d'un seul : sur téléphone, l'ouverture d'un lien pouvait attendre 15 à 20 s quand le tirage était mauvais.
 * Sans Worker (essais, vieux navigateur) : même calcul sur un seul cœur.
 */
import { POW_BITS } from './pow'
import { solveRange } from './pow-range'
export { solveRange }

const cores = () => Math.max(1, Math.min(8, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 1))

export async function solvePow(host: string, bits = POW_BITS, now = Date.now()): Promise<string> {
  const n = cores()
  if (n < 2 || typeof Worker === 'undefined') return (await solveRange(host, bits, now))!
  let workers: Worker[] = []
  try {
    workers = Array.from({ length: n }, () => new Worker(new URL('./pow.worker.ts', import.meta.url), { type: 'module' }))
  } catch {
    for (const w of workers) w.terminate()
    return (await solveRange(host, bits, now))!
  }
  try {
    return await new Promise<string>((res, rej) => {
      let failed = 0
      workers.forEach((w, i) => {
        w.onmessage = (e: MessageEvent<string | null>) => { if (typeof e.data === 'string') res(e.data) }
        w.onerror = (e) => {
          e.preventDefault()
          // un Worker qui ne démarre pas (politique de sécurité, mémoire) : les autres continuent ; tous en échec → un seul cœur
          if (++failed === workers.length) solveRange(host, bits, now).then((s) => res(s!), rej)
        }
        w.postMessage({ host, bits, now, start: i, step: workers.length })
      })
    })
  } finally {
    for (const w of workers) w.terminate()
  }
}
