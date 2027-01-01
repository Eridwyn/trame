/**
 * Chaque rangement par projet se défait pendant 7 jours, même après avoir fermé Trame : tous, pas seulement le dernier.
 * Gardés dans la base de CET appareil (clé `sync:…` : jamais synchronisée, ni dans la sauvegarde), chiffrés comme le reste.
 */
import * as db from '../store/db'

export const UNDO_KEY = 'sync:projets-annuler', UNDO_DAYS = 7
export interface Undone { id: string; from: string; to: string; /** titre d'avant et titre mis à sa place */ was?: string; now?: string }
export interface Undo { t: number; moves: Undone[] }
/** du plus ancien au plus récent */
let all: Undo[] = []
const fresh = (u: Undo | null | undefined): u is Undo => !!u && Array.isArray(u.moves) && u.moves.length > 0 && Date.now() - u.t <= UNDO_DAYS * 864e5

/** ce qui peut encore être défait, le plus récent d'abord */
export const filings = (): Undo[] => all.filter(fresh).reverse()
export const lastFiling = (): Undo | null => filings()[0] ?? null
export async function loadUndo() { const u = await db.get<Undo | Undo[]>('meta', UNDO_KEY).catch(() => undefined); all = (Array.isArray(u) ? u : [u]).filter(fresh) }
async function keep(L: Undo[]) {
  all = L.filter(fresh)
  await (all.length ? db.put('meta', all, UNDO_KEY) : db.del('meta', [UNDO_KEY])).catch((e) => console.warn('Trame : annulation du rangement non gardée', e))
}
export const keepUndo = (u: Undo) => keep([...all, u])
/** Ce rangement est défait. Une note rangée encore une fois ensuite y reste : défaire d'abord l'autre rangement la ramène ici. */
export function dropUndo(u: Undo, done: ReadonlySet<string>) {
  const i = all.indexOf(u), later = all.slice(i + 1)
  const moves = u.moves.filter((m) => !done.has(m.id) && later.some((x) => x.moves.some((y) => y.id === m.id)))
  return keep(all.flatMap((x) => (x !== u ? [x] : moves.length ? [{ t: u.t, moves }] : [])))
}
