/**
 * Migration des notes déjà présentes dans Trame : les gros fichiers encore intégrés dans le texte
 * (surtout les fonds des dessins) partent dans le magasin de fichiers.
 *
 * Note par note, en UNE transaction (fichiers + note + ses versions) : tout ou rien. Une note qui
 * échoue reste exactement comme avant (toujours lisible) et sera retentée au prochain démarrage.
 * Rien n'est jamais supprimé : on remplace un texte par un texte équivalent + des fichiers.
 */
import * as db from './db'
import { docHasInline, externalizeDoc, type Sink } from './externalize'
import type { Note, Version } from '../model'

export const MIGRATION_KEY = 'mig:assets-v1'

export interface MigrationReport { notes: number; versions: number; files: number; failed: string[] }

export async function migrateInlineFiles(force = false): Promise<MigrationReport> {
  const rep: MigrationReport = { notes: 0, versions: 0, files: 0, failed: [] }
  if (!force && (await db.get('meta', MIGRATION_KEY))) return rep
  const notes = await db.getAll<Note>('notes')
  for (const n of notes) {
    try {
      const vs = await db.getAllByIndex<Version>('versions', 'byNote', n.id)
      const sink: Sink = new Map()
      const items: { store: db.StoreName; value: unknown }[] = []
      let nv = 0
      if (docHasInline(n.doc)) items.push({ store: 'notes', value: { ...n, doc: await externalizeDoc(n.doc, sink) } })
      for (const v of vs) {
        if (!docHasInline(v.doc)) continue
        items.push({ store: 'versions', value: { ...v, doc: await externalizeDoc(v.doc, sink) } })
        nv++
      }
      if (!items.length) continue
      // on relit la note juste avant d'écrire : si elle a changé entre-temps, on n'y touche pas
      const cur = await db.get<Note>('notes', n.id)
      if (!cur || cur.updated !== n.updated) { rep.failed.push(n.id); continue }
      await db.putMany([...[...sink.values()].map((a) => ({ store: 'assets' as const, value: a })), ...items])
      if (items[0].store === 'notes') rep.notes++
      rep.versions += nv
      rep.files += sink.size
    } catch (e) {
      console.warn('Trame : migration des fichiers impossible pour', n.id, e)
      rep.failed.push(n.id)
    }
    await new Promise((r) => setTimeout(r, 0))
  }
  if (!rep.failed.length) await db.put('meta', Date.now(), MIGRATION_KEY)
  return rep
}
