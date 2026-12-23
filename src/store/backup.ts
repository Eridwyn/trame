/**
 * Sauvegarde complète de Trame dans UN fichier (notes, dossiers, versions, fichiers joints).
 * Sert à déménager (autre navigateur, autre adresse, clé USB) et à se protéger.
 */
import * as db from './db'
import { bytesToDataUrl, dataUrlToBytes, type Asset } from './assets'
import { externalizeDoc, type Sink } from './externalize'
import type { Note, Version } from '../model'
import { masterOf, type Vault } from './vault'
import { ZipWriter, readZip } from './zip'
import { readHeader, readVaultFiles, vaultFiles, type VaultContent } from './vault-files'
import { VersionSlots } from './versions'
import { LOG_KEY, mergeLogs, type FolderLog } from './folder-log'
import { KEY as MOD_KEY, mergeModules, type ModuleState } from '../modules/modules'
import { KEY as TPL_KEY, mergeTemplates, type TemplateStore } from '../modules/commandes'
import { KEY as LINKS_KEY, mergeLinks, type LinkStore } from '../share/links'
import { KEY as GRAPH_KEY, mergeGraphPrefs, type GraphPrefs } from '../graph/prefs'

/** Réglages repris d'une sauvegarde : fusionnés avec ceux d'ici comme le fait la synchro. */
const MERGED_META: Record<string, (mine: never, theirs: never) => unknown> = {
  [LINKS_KEY]: (m: LinkStore | undefined, t: LinkStore) => mergeLinks(m, t),
  [MOD_KEY]: (m: ModuleState | undefined, t: ModuleState) => mergeModules(m, t),
  [TPL_KEY]: (m: TemplateStore | undefined, t: TemplateStore) => mergeTemplates(m, t),
  [LOG_KEY]: (m: FolderLog | undefined, t: FolderLog) => mergeLogs(m, t),
  [GRAPH_KEY]: (m: GraphPrefs | undefined, t: GraphPrefs) => mergeGraphPrefs(m, t),
  // audit 0.3.8 v4 (données I1) : icônes et schémas du dessin réunis par id (la sauvegarde ne remplace plus)
  [INK_ICONS]: (m: unknown, t: unknown) => mergeInkList(m, t),
  [INK_LIB]: (m: unknown, t: unknown) => mergeInkList(m, t),
}
import { safeIds } from '../share/package'
import { INK_ICONS, INK_LIB, mergeInkList } from '../drawing/ink-prefs'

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
  for (const k of new Set(['legacyImport', ...Object.keys(MERGED_META)])) { const v = await db.get('meta', k); if (v !== undefined) meta[k] = v }
  return {
    format: 'trame-backup', version: 1, saved: Date.now(), folders: folders ?? [], notes, versions,
    assets: assets.map((a) => ({ id: a.id, type: a.type, created: a.created, data: bytesToDataUrl(a.type, a.data) })),
    meta,
  }
}

/** Restaure : ajoute / remplace par identifiant, ne supprime rien de ce qui existe déjà. */
export async function restoreBackup(b: TrameBackup): Promise<{ notes: number }> {
  const assets: Asset[] = []
  for (const a of b.assets) {
    const bytes = dataUrlToBytes(a.data)
    if (bytes) assets.push({ id: a.id, type: a.type, size: bytes.data.byteLength, data: bytes.data, created: a.created })
  }
  return restoreParts({ notes: b.notes, versions: b.versions, assets, folders: b.folders, meta: b.meta ?? {} })
}

export interface Parts { notes: Note[]; versions: Version[]; assets: Asset[]; folders: string[]; meta: Record<string, unknown> }

/**
 * Fusionne un contenu venu d'ailleurs (sauvegarde .json ou .zip) :
 * la plus récente de deux notes gagne, l'autre va dans l'historique. Rien n'est supprimé.
 */
export async function restoreParts(b: Parts): Promise<{ notes: number }> {
  // identifiants de notes reçus : seulement [\w-]{1,64} (ils finissent dans des attributs HTML, le module de dessin…)
  const sur = safeIds(b.notes, b.versions)
  b = { ...b, notes: sur.notes, versions: sur.versions }
  const items: { store: db.StoreName; value: unknown; key?: IDBValidKey }[] = []
  for (const a of b.assets) items.push({ store: 'assets', value: a })
  // une sauvegarde ancienne peut contenir des fichiers intégrés dans le texte : on les range à part
  const sink: Sink = new Map()
  b = { ...b, notes: await Promise.all(b.notes.map(async (n) => ({ ...n, doc: await externalizeDoc(n.doc, sink) }))), versions: await Promise.all(b.versions.map(async (v) => ({ ...v, doc: await externalizeDoc(v.doc, sink) }))) }
  for (const a of sink.values()) items.push({ store: 'assets', value: a })
  const existing = new Map((await db.getAll<Note>('notes')).map((n) => [n.id, n]))
  // une version déjà présente n'est jamais écrasée : celle du fichier prend une heure libre
  const slots = new VersionSlots(await db.getAll<Version>('versions'))
  const now = Date.now()
  for (const v of b.versions) {
    if (slots.same(v)) continue // déjà là, identique
    slots.add(v)
    items.push({ store: 'versions', value: { ...v, t: slots.take(v.noteId, v.t) } satisfies Version })
  }
  for (const n of b.notes) {
    const cur = existing.get(n.id)
    if (cur && cur.updated >= n.updated) {
      // la version déjà présente est plus récente : on la garde, celle du fichier va dans l'historique
      const differs = cur.updated !== n.updated || cur.title !== n.title || JSON.stringify(cur.doc) !== JSON.stringify(n.doc)
      if (differs && !slots.same({ noteId: n.id, title: n.title, doc: n.doc })) items.push({ store: 'versions', value: { noteId: n.id, t: slots.take(n.id, n.updated), saved: now, title: n.title, doc: n.doc, why: 'Depuis une sauvegarde' } satisfies Version })
      continue
    }
    if (cur) items.push({ store: 'versions', value: { noteId: cur.id, t: slots.take(cur.id, now), title: cur.title, doc: cur.doc, why: 'Avant restauration de sauvegarde' } satisfies Version })
    items.push({ store: 'notes', value: n })
  }
  const folders = [...new Set([...((await db.get<string[]>('meta', 'folders')) ?? []), ...b.folders])]
  items.push({ store: 'meta', value: folders, key: 'folders' })
  for (const [k, v] of Object.entries(b.meta ?? {})) {
    if (MERGED_META[k] && v) items.push({ store: 'meta', value: MERGED_META[k]((await db.get('meta', k)) as never, v as never), key: k })
    else if (k.startsWith('ink:') && (await db.get('meta', k).catch(() => null)) === undefined) items.push({ store: 'meta', value: v, key: k })
  }
  for (let i = 0; i < items.length; i += 200) await db.putMany(items.slice(i, i + 200))
  return { notes: b.notes.length }
}

// ---------------------------------------------------------------- sauvegarde .zip chiffrée
/** Taille des morceaux envoyés à l'écriture : assez gros pour aller vite, assez petits pour la mémoire. */
const CHUNK = 4 * 1048576

/**
 * Sauvegarde complète = le coffre tel quel (chiffré) dans un .zip. Rien n'est déchiffré. Écrite morceau par
 * morceau (0.3.13) : avant, tout le coffre était copié plusieurs fois en mémoire avant même la fenêtre
 * « Enregistrer sous ». Rend le nombre d'octets écrits ; `signal` annule (AbortError).
 */
export async function writeBackup(v: Vault, write: (b: Uint8Array<ArrayBuffer>) => Promise<void>, opts: { progress?: (done: number, total: number, bytes: number) => void; signal?: AbortSignal } = {}): Promise<number> {
  if (!v.header) throw new Error('Pas de coffre')
  const zip = new ZipWriter()
  let buf = new Uint8Array(CHUNK), used = 0, bytes = 0
  const flush = async () => {
    if (!used) return
    opts.signal?.throwIfAborted()
    await write(buf.subarray(0, used))
    bytes += used
    buf = new Uint8Array(CHUNK); used = 0 // un tampon neuf : celui d'avant peut encore être lu par qui écrit
  }
  const push = async (parts: Uint8Array[]) => {
    for (const p of parts) for (let at = 0; at < p.length;) {
      const n = Math.min(p.length - at, CHUNK - used)
      buf.set(p.subarray(at, at + n), used)
      used += n; at += n
      if (used === CHUNK) await flush()
    }
  }
  const master = v.masterCopy()
  try {
    for await (const f of vaultFiles(v.header, master, (d, t) => opts.progress?.(d, t, bytes + used))) {
      opts.signal?.throwIfAborted()
      await push(zip.add(f))
    }
    await push(zip.end())
    await flush()
    return bytes
  } finally { master.fill(0) }
}

/** La même, d'un bloc : pour les navigateurs sans « Enregistrer sous » (le navigateur la range sur le disque s'il le faut). */
export async function makeZipBackup(v: Vault, opts: Parameters<typeof writeBackup>[2] = {}): Promise<Blob> {
  const parts: Blob[] = []
  await writeBackup(v, async (b) => { parts.push(new Blob([b])) }, opts)
  return new Blob(parts, { type: 'application/zip' })
}

/** Lit une sauvegarde .zip. `secret` (mot de passe ou clé de secours) n'est utile que si elle vient d'un AUTRE coffre. */
export async function readZipBackup(file: ArrayBuffer, v: Vault, secret?: string): Promise<VaultContent | 'need-secret' | 'bad-secret'> {
  const files = readZip(file)
  const h = readHeader(files)
  if (!h) throw new Error('Ce .zip n’est pas une sauvegarde Trame')
  let master: Uint8Array | null
  if (v.header && h.id === v.header.id && v.unlocked) master = v.masterCopy()
  else if (secret === undefined) return 'need-secret'
  else master = await masterOf(h, secret)
  if (!master) return 'bad-secret'
  try { return await readVaultFiles(files, h, master) } finally { master.fill(0) }
}

export async function restoreVaultContent(c: VaultContent) {
  return restoreParts({ notes: c.notes, versions: c.versions, assets: c.assets, folders: (c.meta.folders as string[]) ?? [], meta: c.meta })
}

export function downloadBlob(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export function download(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
