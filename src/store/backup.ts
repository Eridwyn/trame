/**
 * Sauvegarde complète de Trame dans UN fichier (notes, dossiers, versions, fichiers joints).
 * Sert à déménager (autre navigateur, autre adresse, clé USB) et à se protéger.
 */
import * as db from './db'
import { bytesToDataUrl, dataUrlToBytes, type Asset } from './assets'
import { externalizeDoc, type Sink } from './externalize'
import type { Note, Version } from '../model'
import { masterOf, type Vault } from './vault'
import { ZipReader, ZipWriter, type ZipItem } from './zip'
import { HEADER_FILE, fileName, openFile, readHeader, vaultFiles, vaultKeys, type VaultKeys } from './vault-files'
import { VersionSlots } from './versions'
import { LOG_KEY, mergeLogs, type FolderLog } from './folder-log'
import { KEY as MOD_KEY, mergeModules, type ModuleState } from '../modules/modules'
import { KEY as TPL_KEY, mergeTemplates, type TemplateStore } from '../modules/commandes'
import { KEY as MEMOS_KEY, mergeMemos, type MemoStore } from '../tools/memos'
import { KEY as PORTS_KEY, mergePorts, type PortStore } from '../tools/ports'
import { KEY as LINKS_KEY, mergeLinks, type LinkStore } from '../share/links'
import { KEY as BLUR_KEY, mergeBlur, type BlurPrefs } from '../secret/gate'
import { KEY as PROJ_KEY, mergeProjects } from '../projets/store'
import { KEY as GRAPH_KEY, mergeGraphPrefs, type GraphPrefs } from '../graph/prefs'

/** Réglages repris d'une sauvegarde : fusionnés avec ceux d'ici comme le fait la synchro. */
const MERGED_META: Record<string, (mine: never, theirs: never) => unknown> = {
  [LINKS_KEY]: (m: LinkStore | undefined, t: LinkStore) => mergeLinks(m, t),
  [MOD_KEY]: (m: ModuleState | undefined, t: ModuleState) => mergeModules(m, t),
  [TPL_KEY]: (m: TemplateStore | undefined, t: TemplateStore) => mergeTemplates(m, t),
  [PORTS_KEY]: (m: PortStore | undefined, t: PortStore) => mergePorts(m, t),
  [MEMOS_KEY]: (m: MemoStore | undefined, t: MemoStore) => mergeMemos(m, t),
  [LOG_KEY]: (m: FolderLog | undefined, t: FolderLog) => mergeLogs(m, t),
  [BLUR_KEY]: (m: BlurPrefs | undefined, t: BlurPrefs) => mergeBlur(m, t),
  [GRAPH_KEY]: (m: GraphPrefs | undefined, t: GraphPrefs) => mergeGraphPrefs(m, t),
  [PROJ_KEY]: (m: unknown, t: unknown) => mergeProjects(m, t),
  // audit 0.3.8 v4 (données I1) : icônes et schémas du dessin réunis par id (la sauvegarde ne remplace plus)
  [INK_ICONS]: (m: unknown, t: unknown) => mergeInkList(m, t),
  [INK_LIB]: (m: unknown, t: unknown) => mergeInkList(m, t),
}
import { SafeIds } from '../share/package'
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
 * Fusionne un contenu venu d'ailleurs (sauvegarde .json ou .zip), par paquets, dans l'ordre : fichiers joints,
 * versions, notes, réglages. La plus récente de deux notes gagne, l'autre va dans l'historique. Rien n'est
 * supprimé, et recommencer (après une coupure) n'ajoute rien en double.
 */
class Merger {
  private ids = new SafeIds()
  private now = Date.now()
  private constructor(private slots: VersionSlots) {}

  static async start(): Promise<Merger> {
    const slots = new VersionSlots()
    await db.scan<Version>('versions', (v) => slots.seen(v), true)
    return new Merger(slots)
  }

  /** Une sauvegarde ancienne peut contenir des fichiers intégrés dans le texte : on les range à part, avant le texte. */
  private async outside<T extends { doc: Note['doc'] }>(list: T[]): Promise<{ list: T[]; assets: Item[] }> {
    const sink: Sink = new Map()
    const out = await Promise.all(list.map(async (x) => ({ ...x, doc: await externalizeDoc(x.doc, sink) })))
    return { list: out, assets: [...sink.values()].map((value) => ({ store: 'assets', value })) }
  }

  /** Un fichier joint : écrit seulement s'il n'est pas déjà là (adressé par son contenu) et lisible. */
  async asset(a: Asset) { if (!(await hasAsset(a.id))) await db.put('assets', a) }

  async versions(list: Version[]) {
    const { list: vs, assets: items } = await this.outside(this.ids.versions(list))
    for (const v of vs) {
      if (this.slots.same(v)) continue // déjà là, identique
      this.slots.add(v)
      // une version déjà présente n'est jamais écrasée : celle du fichier prend une heure libre
      items.push({ store: 'versions', value: { ...v, t: this.slots.take(v.noteId, v.t) } satisfies Version })
    }
    await db.putMany(items)
  }

  async notes(list: Note[]) {
    const { list: ns, assets: items } = await this.outside(this.ids.notes(list))
    for (const n of ns) {
      // illisible ici : celle du fichier la remplace
      const cur = await db.unlessDamaged(db.get<Note>('notes', n.id))
      if (cur && cur.updated >= n.updated) {
        // la version déjà présente est plus récente : on la garde, celle du fichier va dans l'historique
        const differs = cur.updated !== n.updated || cur.title !== n.title || JSON.stringify(cur.doc) !== JSON.stringify(n.doc)
        const old = { noteId: n.id, title: n.title, doc: n.doc }
        if (differs && !this.slots.same(old)) {
          this.slots.add(old)
          items.push({ store: 'versions', value: { ...old, t: this.slots.take(n.id, n.updated), saved: this.now, why: 'Depuis une sauvegarde' } satisfies Version })
        }
        continue
      }
      if (cur) items.push({ store: 'versions', value: { noteId: cur.id, t: this.slots.take(cur.id, this.now), title: cur.title, doc: cur.doc, why: 'Avant restauration de sauvegarde' } satisfies Version })
      items.push({ store: 'notes', value: n })
    }
    await db.putMany(items)
  }

  async meta(meta: Record<string, unknown>, folders: string[]) {
    const items: Item[] = [{ store: 'meta', value: [...new Set([...((await db.unlessDamaged(db.get<string[]>('meta', 'folders'))) ?? []), ...folders])], key: 'folders' }]
    for (const [k, v] of Object.entries(meta)) {
      if (MERGED_META[k] && v) items.push({ store: 'meta', value: MERGED_META[k]((await db.unlessDamaged(db.get('meta', k))) as never, v as never), key: k })
      else if (k.startsWith('ink:') && (await db.get('meta', k).catch(() => null)) === undefined) items.push({ store: 'meta', value: v, key: k })
    }
    await db.putMany(items)
  }
}
type Item = { store: db.StoreName; value: unknown; key?: IDBValidKey }
const hasAsset = async (id: string) => (await db.get<Asset>('assets', id).catch(() => undefined)) !== undefined

export async function restoreParts(b: Parts): Promise<{ notes: number }> {
  const m = await Merger.start()
  for (const a of b.assets) await m.asset(a)
  for (let i = 0; i < b.versions.length; i += BATCH) await m.versions(b.versions.slice(i, i + BATCH))
  for (let i = 0; i < b.notes.length; i += BATCH) await m.notes(b.notes.slice(i, i + BATCH))
  await m.meta(b.meta ?? {}, b.folders)
  return { notes: b.notes.length }
}
/** Notes et versions fusionnées à la fois. */
const BATCH = 100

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

export interface RestoreOpts { progress?: (done: number, total: number, bytes: number) => void; signal?: AbortSignal }
export interface ZipBackup {
  /** combien il y en a dans la sauvegarde */
  notes: number
  assets: number
  /** rend le nombre de notes lues et les fichiers refusés (abîmés, modifiés) ; `signal` arrête (AbortError) */
  restore(opts?: RestoreOpts): Promise<{ notes: number; rejected: string[] }>
}

/**
 * Ouvre une sauvegarde .zip sans la charger (0.3.13 : avant, tout le fichier passait plusieurs fois par la
 * mémoire). `secret` (mot de passe ou clé de secours) n'est utile que si elle vient d'un AUTRE coffre.
 */
export async function openZipBackup(file: Blob, v: Vault, secret?: string): Promise<ZipBackup | 'need-secret' | 'bad-secret'> {
  const zip = await ZipReader.open(file)
  const head = await zip.get(HEADER_FILE)
  const h = head && readHeader([{ name: HEADER_FILE, data: head }])
  if (!h) throw new Error('Ce .zip n’est pas une sauvegarde Trame')
  let master: Uint8Array | null
  if (v.header && h.id === v.header.id && v.unlocked) master = v.masterCopy()
  else if (secret === undefined) return 'need-secret'
  else master = await masterOf(h, secret)
  if (!master) return 'bad-secret'
  let keys: VaultKeys
  try { keys = await vaultKeys(master) } finally { master.fill(0) }
  const of = (d: string) => zip.items.filter((f) => f.name.startsWith(d + '/'))
  return { notes: of('n').length, assets: of('a').length, restore: (opts) => restoreZip(zip, keys, of, opts) }
}

async function restoreZip(zip: ZipReader, keys: VaultKeys, of: (dir: string) => ZipItem[], { progress, signal }: RestoreOpts = {}): Promise<{ notes: number; rejected: string[] }> {
  const rejected: string[] = []
  const total = zip.items.reduce((n, f) => n + f.size, 0)
  let done = 0
  const step = (n: number) => { done += n; progress?.(done, total, done); signal?.throwIfAborted() }
  /** les fichiers d'une famille, vérifiés et déchiffrés, par paquets de `size` (et 4 Mo au plus) */
  const each = async (items: ZipItem[], size: number, use: (list: unknown[], names: string[]) => Promise<void>) => {
    let list: unknown[] = [], names: string[] = [], bytes = 0
    const flush = async () => { if (list.length) await use(list, names); list = []; names = []; const n = bytes; bytes = 0; step(n) }
    for await (const { item, data } of zip.read(items)) {
      const r = data && (await openFile(keys, item.name, data).catch(() => null))
      bytes += item.size
      if (r) { list.push(r.v); names.push(r.k) } else rejected.push(item.name)
      if (list.length >= size || bytes >= CHUNK) await flush()
    }
    await flush()
  }

  // fichiers joints d'abord : une note restaurée a toujours ses images. Ceux déjà ici ne sont même pas relus.
  const here = new Map<string, string>()
  for (const k of await db.rawKeys('assets')) here.set(await fileName(keys.names, 'assets', String(k)), String(k))
  const todo: ZipItem[] = []
  for (const f of of('a')) {
    const id = here.get(f.name)
    if (id !== undefined && (await hasAsset(id))) step(f.size)
    else todo.push(f)
  }
  await each(todo, 1, async ([a]) => { await db.put('assets', a) })
  const m = await Merger.start()
  await each(of('v'), BATCH, (list) => m.versions(list as Version[]))
  let notes = 0
  await each(of('n'), BATCH, async (list) => { await m.notes(list as Note[]); notes += list.length })
  const meta: Record<string, unknown> = {}
  await each(of('m'), BATCH, async (list, names) => { names.forEach((k, i) => { meta[k] = list[i] }) })
  await m.meta(meta, (meta.folders as string[]) ?? [])
  return { notes, rejected }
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
