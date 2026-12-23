/**
 * Ménage des fichiers joints orphelins (images, PDF… que plus aucune note ni version n'utilise).
 * Prudence : un fichier n'est supprimé que s'il n'est utilisé NULLE PART (notes, corbeille, versions,
 * réglages du dessin) ET qu'il a plus de 7 jours (une note pas encore enregistrée peut l'utiliser).
 */
import * as db from './db'
import type { Asset } from './assets'
import type { Version } from '../model'

const REF = /asset:([0-9a-f]{40})/g
export const GRACE_DAYS = 7

/** `without` : versions à ne pas compter (clés `noteId\u0000t`). */
export async function usedAssets(extra: unknown[] = [], without?: Set<string>): Promise<Set<string>> {
  const used = new Set<string>()
  const scan = (x: unknown) => { for (const m of JSON.stringify(x).matchAll(REF)) used.add(m[1]) }
  // 0.3.13 : lues par petits paquets (tout l'historique en mémoire d'un coup pouvait faire planter l'appli). Si la
  // base change pendant la lecture, on relit : une note modifiée derrière nous peut utiliser un fichier de plus.
  for (let pass = 0; pass < 3; pass++) {
    const mark = db.changeMark('notes') + db.changeMark('versions')
    await db.scan('notes', scan)
    await db.scan<Version>('versions', (v) => { if (!without?.has(`${v.noteId}\u0000${v.t}`)) scan(v) })
    if (db.changeMark('notes') + db.changeMark('versions') === mark) break
  }
  await db.scan('meta', (v, k) => { if (!db.CLEAR_META.has(String(k))) scan(v) })
  extra.forEach(scan)
  return used
}

export type OrphanInfo = Pick<Asset, 'id' | 'size' | 'created'>

/**
 * Fichiers joints inutilisés et assez vieux. On ne lit que les CLÉS du magasin ; seuls les candidats
 * (non utilisés) sont ouverts, un par un, pour connaître leur date : jamais toutes les images en mémoire.
 */
export async function findOrphans(graceDays = GRACE_DAYS, extra: unknown[] = []): Promise<OrphanInfo[]> {
  const used = await usedAssets(extra)
  const limit = Date.now() - graceDays * 864e5
  const out: OrphanInfo[] = []
  for (const k of await db.rawKeys('assets')) {
    if (used.has(String(k))) continue
    const a = await db.get<Asset>('assets', k).catch(() => undefined)
    if (a && a.created < limit) out.push({ id: a.id, size: a.size, created: a.created })
  }
  return out
}

/** Supprime les orphelins. `extra` : notes en mémoire pas encore écrites (par sécurité). */
export async function cleanOrphans(graceDays = GRACE_DAYS, extra: unknown[] = [], store?: { readOnly: boolean }): Promise<{ removed: number; bytes: number }> {
  // audit 0.3.8 : l'onglet en lecture seule ne fait pas le ménage (il n'écrit rien dans la base)
  if (store?.readOnly) throw new db.ReadOnlyError()
  const o = await findOrphans(graceDays, extra)
  await db.del('assets', o.map((a) => a.id))
  await db.put('meta', Date.now(), 'cleanup:last')
  return { removed: o.length, bytes: o.reduce((n, a) => n + a.size, 0) }
}
