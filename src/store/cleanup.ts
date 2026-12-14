/**
 * Ménage des fichiers joints orphelins (images, PDF… que plus aucune note ni version n'utilise).
 * Prudence : un fichier n'est supprimé que s'il n'est utilisé NULLE PART (notes, corbeille, versions,
 * réglages du dessin) ET qu'il a plus de 7 jours (une note pas encore enregistrée peut l'utiliser).
 */
import * as db from './db'
import type { Asset } from './assets'

const REF = /asset:([0-9a-f]{40})/g
export const GRACE_DAYS = 7

export async function usedAssets(extra: unknown[] = []): Promise<Set<string>> {
  const used = new Set<string>()
  const scan = (x: unknown) => { for (const m of JSON.stringify(x).matchAll(REF)) used.add(m[1]) }
  for (const s of ['notes', 'versions'] as db.StoreName[]) for (const r of await db.getAll(s)) scan(r)
  for (const e of await db.entries('meta')) if (!db.CLEAR_META.has(String(e.key))) scan(e.value)
  extra.forEach(scan)
  return used
}

export async function findOrphans(graceDays = GRACE_DAYS, extra: unknown[] = []): Promise<Asset[]> {
  const used = await usedAssets(extra)
  const limit = Date.now() - graceDays * 864e5
  return (await db.getAll<Asset>('assets')).filter((a) => !used.has(a.id) && a.created < limit)
}

/** Supprime les orphelins. `extra` : notes en mémoire pas encore écrites (par sécurité). */
export async function cleanOrphans(graceDays = GRACE_DAYS, extra: unknown[] = []): Promise<{ removed: number; bytes: number }> {
  const o = await findOrphans(graceDays, extra)
  await db.del('assets', o.map((a) => a.id))
  await db.put('meta', Date.now(), 'cleanup:last')
  return { removed: o.length, bytes: o.reduce((n, a) => n + a.size, 0) }
}
