/**
 * Le dernier rangement par projet se défait pendant 7 jours, même après avoir fermé Trame.
 * Gardé dans la base de CET appareil (clé `sync:…` : jamais synchronisée, ni dans la sauvegarde), chiffré comme le reste.
 */
import * as db from '../store/db'

export const UNDO_KEY = 'sync:projets-annuler', UNDO_DAYS = 7
export interface Undone { id: string; from: string; to: string; /** titre d'avant et titre mis à sa place */ was?: string; now?: string }
export interface Undo { t: number; moves: Undone[] }
let last: Undo | null = null
const fresh = (u: Undo | null | undefined): u is Undo => !!u && Array.isArray(u.moves) && u.moves.length > 0 && Date.now() - u.t <= UNDO_DAYS * 864e5

/** ce qui peut encore être défait */
export const lastFiling = (): Undo | null => (fresh(last) ? last : null)
export async function loadUndo() { const u = await db.get<Undo>('meta', UNDO_KEY).catch(() => undefined); last = fresh(u) ? u : null }
export async function keepUndo(u: Undo | null) {
  last = u
  await (u ? db.put('meta', u, UNDO_KEY) : db.del('meta', [UNDO_KEY])).catch((e) => console.warn('Trame : annulation du rangement non gardée', e))
}
