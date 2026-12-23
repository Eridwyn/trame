/**
 * Notes supprimées définitivement sur CET appareil. La synchro s'en sert pour ne pas prendre leur départ (et
 * celui de leur historique) pour un accident. Clé `sync:…` : jamais envoyée, oubliée en changeant de coffre.
 */
import * as db from './db'

const PURGE_KEY = 'sync:purges'
/** les plus anciennes sont oubliées : au pire, la synchro redemande confirmation */
const KEEP = 1000

export async function readPurges(): Promise<string[]> {
  return (await db.get<string[]>('meta', PURGE_KEY).catch(() => undefined)) ?? []
}

/** À appeler AVANT d'effacer la note. */
export async function addPurge(noteId: string): Promise<void> {
  const list = (await readPurges()).filter((x) => x !== noteId)
  await db.put('meta', [...list, noteId].slice(-KEEP), PURGE_KEY)
}
