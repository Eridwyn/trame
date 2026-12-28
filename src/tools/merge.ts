/** Ce qui se fusionne élément par élément à la synchro (ports ajoutés, mémos). */
export interface Dated { id: string; updated: number; deleted?: boolean }

/** Deux listes réunies par `id` : la modification la plus récente l'emporte, suppressions comprises. */
export function mergeById<T extends Dated>(mine: T[], theirs: T[]): T[] {
  const m = new Map<string, T>()
  for (const p of [...mine, ...theirs]) {
    const o = m.get(p.id)
    // même heure des deux côtés : choix identique sur chaque appareil, sinon ils se renverraient la liste sans fin
    if (!o || p.updated > o.updated || (p.updated === o.updated && JSON.stringify(p) > JSON.stringify(o))) m.set(p.id, p)
  }
  return [...m.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}
