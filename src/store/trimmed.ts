/**
 * Versions « retirées ici seulement » : « Alléger l'historique » libère la place de CET appareil sans toucher
 * au stockage synchronisé (Drive, NAS, dossier), qui garde tout l'historique.
 *
 * La liste est propre à l'appareil (clé `sync:…` : jamais envoyée, oubliée en rejoignant un autre coffre).
 * La synchro s'en sert pour ne PAS propager ces suppressions ailleurs et ne PAS retélécharger ces versions,
 * ni effacer du stockage les fichiers joints qu'elles utilisent. Ouvrir une de ces versions la relit
 * dans le stockage synchronisé.
 */
import * as db from './db'
import { savedAt } from './versions'
import type { Version } from '../model'

export const TRIM_KEY = 'sync:trimmed'
/** `a` : fichiers joints utilisés par la version (gardés dans le stockage synchronisé). */
export interface TrimmedVersion { t: number; saved: number; title: string; why: string; a?: string[] }
export type Trimmed = Record<string, TrimmedVersion[]>

const REF = /asset:([0-9a-f]{40})/g
export const refsOf = (x: unknown): string[] => [...new Set([...JSON.stringify(x ?? null).matchAll(REF)].map((m) => m[1]))]

export async function readTrimmed(): Promise<Trimmed> {
  return (await db.get<Trimmed>('meta', TRIM_KEY).catch(() => undefined)) ?? {}
}

/** Ce qu'on garde d'une version retirée (sans son texte). */
export function trimEntry(v: Version): TrimmedVersion & { noteId: string } {
  const a = refsOf(v.doc)
  return { noteId: v.noteId, t: v.t, saved: savedAt(v), title: v.title, why: v.why, ...(a.length ? { a } : {}) }
}

/** Note ces versions comme retirées d'ici (avant de les effacer de la base). */
export async function addTrimmed(vs: (TrimmedVersion & { noteId: string })[]): Promise<void> {
  if (!vs.length) return
  const all = await readTrimmed()
  for (const { noteId, ...v } of vs) {
    const list = (all[noteId] ??= [])
    if (!list.some((x) => x.t === v.t)) list.push(v)
  }
  await db.put('meta', all, TRIM_KEY)
}

/** Les versions de cette note retirées d'ici (les plus récentes d'abord). */
export async function trimmedOf(noteId: string): Promise<TrimmedVersion[]> {
  return [...((await readTrimmed())[noteId] ?? [])].sort((a, b) => b.t - a.t)
}

/**
 * Note supprimée définitivement : ses versions retirées ne sont plus protégées, la synchro les efface
 * aussi du stockage (comme le reste de la note).
 */
export async function forgetTrimmed(noteId: string): Promise<void> {
  const all = await readTrimmed()
  if (!all[noteId]) return
  delete all[noteId]
  await db.put('meta', all, TRIM_KEY)
}
