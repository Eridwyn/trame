/**
 * Sauvegarde complète de Trame dans UN fichier (notes, dossiers, versions, fichiers joints).
 * Sert à déménager (autre navigateur, autre adresse, clé USB) et à se protéger.
 */
import * as db from './db'
import { bytesToDataUrl, dataUrlToBytes, type Asset } from './assets'
import { externalizeDoc, type Sink } from './externalize'
import type { Note, Version } from '../model'

export interface TrameBackup {
  format: 'trame-backup'
  version: 1
  saved: number
  folders: string[]
  notes: Note[]
  versions: Version[]
  assets: { id: string; type: string; created: number; data: string }[]
  meta: Record<string, unknown>
}

export const isTrameBackup = (x: unknown): x is TrameBackup => !!x && (x as TrameBackup).format === 'trame-backup'

export async function makeBackup(withVersions = true): Promise<TrameBackup> {
  const [notes, versions, assets, folders] = await Promise.all([
    db.getAll<Note>('notes'),
    withVersions ? db.getAll<Version>('versions') : Promise.resolve([]),
    db.getAll<Asset>('assets'),
    db.get<string[]>('meta', 'folders'),
  ])
  const meta: Record<string, unknown> = {}
  for (const k of ['ink:inkIcons', 'ink:inkLib', 'legacyImport']) { const v = await db.get('meta', k); if (v !== undefined) meta[k] = v }
  return {
    format: 'trame-backup', version: 1, saved: Date.now(), folders: folders ?? [], notes, versions,
    assets: assets.map((a) => ({ id: a.id, type: a.type, created: a.created, data: bytesToDataUrl(a.type, a.data) })),
    meta,
  }
}

/** Restaure : ajoute / remplace par identifiant, ne supprime rien de ce qui existe déjà. */
export async function restoreBackup(b: TrameBackup): Promise<{ notes: number }> {
  const items: { store: db.StoreName; value: unknown; key?: IDBValidKey }[] = []
  for (const a of b.assets) {
    const bytes = dataUrlToBytes(a.data)
    if (bytes) items.push({ store: 'assets', value: { id: a.id, type: a.type, size: bytes.data.byteLength, data: bytes.data, created: a.created } satisfies Asset })
  }
  // une sauvegarde ancienne peut contenir des fichiers intégrés dans le texte : on les range à part
  const sink: Sink = new Map()
  b = { ...b, notes: await Promise.all(b.notes.map(async (n) => ({ ...n, doc: await externalizeDoc(n.doc, sink) }))), versions: await Promise.all(b.versions.map(async (v) => ({ ...v, doc: await externalizeDoc(v.doc, sink) }))) }
  for (const a of sink.values()) items.push({ store: 'assets', value: a })
  const existing = new Map((await db.getAll<Note>('notes')).map((n) => [n.id, n]))
  for (const n of b.notes) {
    const cur = existing.get(n.id)
    if (cur && cur.updated >= n.updated) {
      // la version déjà présente est plus récente : on la garde, celle du fichier va dans l'historique
      items.push({ store: 'versions', value: { noteId: n.id, t: n.updated, title: n.title, doc: n.doc, why: 'Depuis une sauvegarde' } satisfies Version })
      continue
    }
    if (cur) items.push({ store: 'versions', value: { noteId: cur.id, t: Date.now(), title: cur.title, doc: cur.doc, why: 'Avant restauration de sauvegarde' } satisfies Version })
    items.push({ store: 'notes', value: n })
  }
  for (const v of b.versions) items.push({ store: 'versions', value: v })
  const folders = [...new Set([...((await db.get<string[]>('meta', 'folders')) ?? []), ...b.folders])]
  items.push({ store: 'meta', value: folders, key: 'folders' })
  for (const [k, v] of Object.entries(b.meta ?? {})) if (k.startsWith('ink:')) items.push({ store: 'meta', value: v, key: k })
  for (let i = 0; i < items.length; i += 200) await db.putMany(items.slice(i, i + 200))
  return { notes: b.notes.length }
}

export function download(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
