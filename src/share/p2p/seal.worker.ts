/**
 * audit 0.3.8 : Web Worker du scellé des versions complètes (voir seal-core.ts) : les dizaines de Mo de data: des
 * photos ne passent plus par le fil de la page. Les fichiers convertis restent ici d'un scellé à l'autre.
 */
import { SealCore, type SealRequest } from './seal-core'

type In = { id: number; forget: true } | { id: number; key: CryptoKey; req: SealRequest }
const scope = self as unknown as { onmessage: ((e: MessageEvent<In>) => void) | null; postMessage(m: unknown, t?: Transferable[]): void }
const core = new SealCore()

scope.onmessage = (e) => {
  const m = e.data
  if ('forget' in m) { core.forget(); return }
  core.run(m.key, m.req).then(
    (r) => ('sealed' in r ? scope.postMessage({ id: m.id, sealed: r.sealed }, [r.sealed.buffer]) : scope.postMessage({ id: m.id, missing: r.missing })),
    (err: unknown) => scope.postMessage({ id: m.id, error: String(err) }),
  )
}
