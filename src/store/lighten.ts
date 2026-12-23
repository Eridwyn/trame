/**
 * Libérer de la place (stockage plein) : alléger l'historique, et repérer les notes les plus lourdes.
 *
 * Prudence, comme pour le ménage des fichiers joints (cleanup.ts) :
 *  - les versions de sauvetage (conflits, journal de secours, avant restauration, sauvegarde…) sont TOUJOURS
 *    gardées : c'est souvent la seule copie d'un texte venu d'un autre appareil ;
 *  - la version la plus récente de chaque note est toujours gardée (au moins une) ;
 *  - un fichier joint n'est supprimé que si plus rien ne l'utilise : notes, versions restantes, réglages,
 *    et ce qui est en mémoire sans être encore écrit (vérifié de nouveau juste avant d'effacer).
 * La place gagnée est calculée AVANT : la personne la voit et valide.
 *
 * Seulement sur CET appareil : les versions retirées sont notées « retirées ici » (trimmed.ts). La synchro ne
 * propage pas leur suppression : le stockage synchronisé (Drive, NAS, dossier) garde tout l'historique, et
 * une version retirée s'y relit quand on l'ouvre. Une version PAS ENCORE ENVOYÉE au stockage synchronisé (hors
 * ligne, NAS injoignable, jeton Google expiré) n'existe qu'ici : elle n'est jamais retirée (`sent`, audit 0.3.4).
 */
import * as db from './db'
import { usedAssets } from './cleanup'
import { isRescue, savedAt } from './versions'
import { addTrimmed, trimEntry, type TrimmedVersion } from './trimmed'
import type { Note, Version } from '../model'

const REF = /asset:([0-9a-f]{40})/g
const refsOf = (x: unknown): Set<string> => new Set([...JSON.stringify(x ?? null).matchAll(REF)].map((m) => m[1]))

/** Taille rangée d'un enregistrement brut (chiffré : l'enveloppe ; en clair : à peu près son JSON). */
export function rawSize(rec: unknown): number {
  if (db.isSealed(rec)) return rec[db.ENC].length
  const r = rec as { data?: ArrayBuffer; size?: number } | null
  if (r?.data instanceof ArrayBuffer) return r.data.byteLength
  if (typeof r?.size === 'number') return r.size
  try { return JSON.stringify(rec)?.length ?? 0 } catch { return 0 }
}

/**
 * Versions à retirer pour ne garder que les `keep` dernières de chaque note (pure, testée).
 * Les versions de sauvetage ne comptent pas et sont toutes gardées ; la plus récente reste toujours.
 */
export function versionsToTrim(list: Version[], keep: number): Version[] {
  const byNote = new Map<string, Version[]>()
  for (const v of list) { const l = byNote.get(v.noteId); if (l) l.push(v); else byNote.set(v.noteId, [v]) }
  const out: Version[] = []
  const n = Math.max(1, Math.floor(keep))
  for (const vs of byNote.values()) {
    const regular = vs.filter((v) => !isRescue(v)).sort((a, b) => savedAt(b) - savedAt(a) || b.t - a.t)
    out.push(...regular.slice(n))
  }
  return out
}

export interface LightenPlan {
  keep: number
  /** clés [noteId, t] des versions à retirer */
  drop: [string, number][]
  /** ce qu'on garde des versions retirées (date, titre, fichiers joints), pour les relire ailleurs */
  marks: (TrimmedVersion & { noteId: string })[]
  versions: number
  /** versions de sauvetage gardées (affiché pour rassurer) */
  rescued: number
  /** versions qui auraient été retirées mais attendent d'être synchronisées : gardées (non comptées dans la place) */
  waiting: number
  versionBytes: number
  /** fichiers joints que plus rien n'utiliserait */
  assets: string[]
  assetBytes: number
}
export const planBytes = (p: LightenPlan) => p.versionBytes + p.assetBytes

/**
 * Calcule ce que l'allègement retirerait (rien n'est effacé ici). `memory` : notes et versions pas encore écrites.
 * `sent` (une synchro est réglée) : la version est-elle déjà dans le stockage synchronisé ? Sinon elle est gardée.
 */
export async function planLighten(keep: number, memory: unknown[] = [], sent?: (key: [string, number], rec: unknown) => Promise<boolean>): Promise<LightenPlan> {
  // 0.3.13 : l'historique est lu par petits paquets ; on n'en garde que de quoi choisir (dates, titre, fichiers), pas les textes
  const all: { v: Version; refs: string[]; size: number; key: [string, number] }[] = []
  await db.scanRaw('versions', async (key, rec) => {
    try {
      const v = await db.openRecord<Version>('versions', rec)
      all.push({ v: { ...v, doc: { type: 'doc' } }, refs: [...refsOf(v.doc)], size: rawSize(rec), key: key as [string, number] })
    } catch (e) {
      if (e instanceof db.LockedError) throw e
      console.warn('Trame : version illisible, gardée', e) // jamais effacée faute de pouvoir la lire
    }
  })
  const dropSet = new Set(versionsToTrim(all.map((x) => x.v), keep))
  let waiting = 0
  if (sent) {
    for (const x of all) {
      if (!dropSet.has(x.v)) continue
      let ok = false
      try { ok = await sent(x.key, await db.rawGet('versions', x.key)) } catch (e) { console.warn('Trame : version non vérifiée dans le stockage synchronisé, gardée', e) }
      if (!ok) { dropSet.delete(x.v); waiting++ }
    }
  }
  const dropped = all.filter((x) => dropSet.has(x.v))
  // fichiers joints que seules les versions retirées utilisent
  const candidates = new Set(dropped.flatMap((x) => x.refs))
  const plan: LightenPlan = {
    keep, drop: dropped.map((x) => x.key), marks: dropped.map((x) => trimEntry(x.v, x.refs)), versions: dropped.length, rescued: all.filter((x) => isRescue(x.v)).length, waiting,
    versionBytes: dropped.reduce((n, x) => n + x.size, 0), assets: [], assetBytes: 0,
  }
  if (candidates.size) {
    const still = await usedElsewhere(all.filter((x) => !dropSet.has(x.v)).flatMap((x) => x.refs), memory)
    for (const id of candidates) {
      if (still.has(id)) continue
      const rec = await db.rawGet('assets', id).catch(() => undefined)
      if (rec === undefined) continue
      plan.assets.push(id)
      plan.assetBytes += rawSize(rec)
    }
  }
  return plan
}

/** Fichiers joints utilisés par les notes, les réglages, les versions gardées (leurs fichiers) et ce qui est en mémoire. */
async function usedElsewhere(versions: string[], memory: unknown[]): Promise<Set<string>> {
  const used = new Set<string>(versions)
  await db.scan<Note>('notes', (n) => { for (const r of refsOf(n)) used.add(r) })
  await db.scan('meta', (v, k) => { if (!db.CLEAR_META.has(String(k))) for (const r of refsOf(v)) used.add(r) })
  for (const m of memory) for (const r of refsOf(m)) used.add(r)
  return used
}

/** Le magasin de notes (ou ce qui en tient lieu) : en lecture seule, rien n'est effacé. */
export interface Writable { readOnly: boolean }
/** audit 0.3.8 : un onglet en lecture seule n'écrit rien dans la base, pas même pour libérer de la place. */
function assertWritable(w?: Writable) {
  if (w?.readOnly) throw new Error('Lecture seule : Trame est ouverte dans un autre onglet')
}

/**
 * Applique un plan : note les versions comme « retirées ici » (la synchro n'y touchera pas ailleurs), les
 * retire, puis retire les fichiers joints que plus rien n'utilise ici (revérifié). `store` en lecture seule : refusé.
 */
export async function applyLighten(plan: LightenPlan, memory: unknown[] = [], store?: Writable): Promise<{ versions: number; assets: number }> {
  assertWritable(store)
  await addTrimmed(plan.marks)
  for (let i = 0; i < plan.drop.length; i += 500) await db.del('versions', plan.drop.slice(i, i + 500))
  const assets = await freeAssets(plan.assets, memory, store)
  return { versions: plan.drop.length, assets }
}

/** Supprime ces fichiers joints s'ils ne sont plus utilisés NULLE PART (revérifié maintenant). */
export async function freeAssets(ids: Iterable<string>, memory: unknown[] = [], store?: Writable): Promise<number> {
  assertWritable(store)
  const want = [...new Set(ids)]
  if (!want.length) return 0
  const used = await usedAssets(memory)
  const gone = want.filter((id) => !used.has(id))
  await db.del('assets', gone)
  return gone.length
}

export interface HeavyNote { id: string; title: string; folder: string; trashed: boolean; bytes: number; files: number }

/**
 * Les notes qui prennent le plus de place : leur texte et leurs fichiers joints (images, PDF…), lus un par un
 * (jamais tous en mémoire). Un fichier partagé par deux notes compte pour les deux.
 */
export async function heaviestNotes(notes: Note[], limit = 10): Promise<HeavyNote[]> {
  const sizes = new Map<string, number>()
  const out: HeavyNote[] = []
  for (const n of notes) {
    let bytes = JSON.stringify(n.doc ?? null).length
    const refs = refsOf(n.doc)
    for (const id of refs) {
      let s = sizes.get(id)
      if (s === undefined) { s = rawSize(await db.rawGet('assets', id).catch(() => undefined)); sizes.set(id, s) }
      bytes += s
    }
    out.push({ id: n.id, title: n.title || 'Sans titre', folder: n.folder, trashed: !!n.trashed, bytes, files: refs.size })
  }
  return out.sort((a, b) => b.bytes - a.bytes).slice(0, limit)
}

/** Fichiers joints d'un document (pour les libérer après une suppression définitive). */
export const assetsOf = (doc: unknown): string[] => [...refsOf(doc)]
