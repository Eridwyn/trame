/** 0.3.9 : une part du calcul de la preuve de travail (voir pow-solve.ts), un Worker par cœur. */
import { solveRange } from './pow-range'

type In = { host: string; bits: number; now: number; start: number; step: number }
const scope = self as unknown as { onmessage: ((e: MessageEvent<In>) => void) | null; postMessage(m: unknown): void }

scope.onmessage = (e) => {
  const { host, bits, now, start, step } = e.data
  void solveRange(host, bits, now, start, step).then((s) => scope.postMessage(s))
}
