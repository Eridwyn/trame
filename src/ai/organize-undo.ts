/**
 * Annulation du dernier rangement par l'IA, gardée 7 jours dans la base de CET appareil (audit 0.3.8 bis, M1).
 *  - clé `sync:…` : propre à l'appareil, comme les autres réglages locaux (jamais synchronisée, ni dans la
 *    sauvegarde .zip, oubliée en rejoignant un autre coffre). Un autre appareil ne défait pas un rangement fait ici ;
 *  - module léger, lu au démarrage sans charger le rangement : la commande « Annuler le dernier rangement »
 *    reste proposée après un rechargement, tant qu'elle est valable.
 */
import * as db from '../store/db'

export const UNDO_KEY = 'sync:ia-rangement-annuler'
/** jusqu'en 0.3.8 : synchronisée (une copie venue d'un autre appareil ne doit plus servir) */
export const OLD_UNDO_KEY = 'ia-rangement-annuler'
export const UNDO_DAYS = 7

export interface SavedMove { id: string; from: string; to: string }
export interface SavedUndo { moves: SavedMove[]; newFolders: string[]; stamps: Record<string, number>; t: number }

/** heure du rangement gardé ici (null : rien à défaire) */
let savedAt: number | null = null

const valid = (u: SavedUndo | undefined): u is SavedUndo =>
  !!u && Array.isArray(u.moves) && typeof u.t === 'number' && Date.now() - u.t <= UNDO_DAYS * 864e5

/** Y a-t-il un rangement à défaire (sans rien lire : selon la dernière lecture ou écriture) ? */
export const undoAvailable = () => savedAt !== null && Date.now() - savedAt <= UNDO_DAYS * 864e5

export async function readUndo(): Promise<SavedUndo | null> {
  const u = await db.get<SavedUndo>('meta', UNDO_KEY).catch(() => undefined)
  if (!valid(u)) { savedAt = null; return null }
  savedAt = u.t
  return u
}

export async function writeUndo(u: SavedUndo | null): Promise<void> {
  savedAt = u ? u.t : null
  await (u ? db.put('meta', { ...u, moves: u.moves.map(({ id, from, to }) => ({ id, from, to })) }, UNDO_KEY) : db.del('meta', [UNDO_KEY])).catch(() => undefined)
}

/**
 * Au démarrage (coffre ouvert) : lit l'annulation gardée ici. `writable` : retire aussi l'ancienne clé
 * synchronisée (son effacement part aux autres appareils, qui n'en garderont pas de copie).
 */
export async function peekUndo(writable: boolean): Promise<boolean> {
  await readUndo()
  if (writable && (await db.get('meta', OLD_UNDO_KEY).catch(() => undefined)) !== undefined) await db.del('meta', [OLD_UNDO_KEY]).catch(() => undefined)
  return undoAvailable()
}
