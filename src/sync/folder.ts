/**
 * Stockage « dossier » : un dossier du PC choisi par l'utilisateur (clé USB, dossier SynologyDrive,
 * OneDrive…), via l'accès aux fichiers du navigateur (Chrome, Edge).
 * Le dossier synchronisé par SynologyDrive fait ensuite le voyage jusqu'au NAS tout seul.
 */
import type { RemoteFile, Storage } from './storage'

type Dir = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemHandle>
  queryPermission(o: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState>
}

export const folderSupported = () => typeof (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'

export const SUBDIR = 'Trame-coffre'
const DIRS = ['n', 'v', 'a', 'm']

/** Fait choisir un dossier. S'il contient déjà un coffre ou s'il est vide, on l'utilise ; sinon on y crée « Trame-coffre ». */
export async function pickFolder(): Promise<FileSystemDirectoryHandle> {
  const picked = await (globalThis as unknown as { showDirectoryPicker(o: object): Promise<Dir> }).showDirectoryPicker({ id: 'trame-coffre', mode: 'readwrite' })
  const names: string[] = []
  for await (const h of picked.values()) names.push(h.name)
  if (names.includes('coffre.json') || names.length === 0) return picked
  return picked.getDirectoryHandle(SUBDIR, { create: true })
}

export async function permission(dir: FileSystemDirectoryHandle, ask: boolean): Promise<boolean> {
  const d = dir as Dir
  if ((await d.queryPermission({ mode: 'readwrite' })) === 'granted') return true
  return ask ? (await d.requestPermission({ mode: 'readwrite' })) === 'granted' : false
}

export class FolderStorage implements Storage {
  readonly kind = 'folder'
  constructor(readonly dir: FileSystemDirectoryHandle) {}
  get label() { return this.dir.name }
  /** le nom seul ne prouve rien : choisir le même dossier se vérifie aussi avec isSameEntry (ui/sync.ts) */
  async placeId() { return `dossier:${this.dir.name}` }
  missing: string[] = []

  private async sub(name: string, create: boolean): Promise<[FileSystemDirectoryHandle, string]> {
    const i = name.indexOf('/')
    if (i < 0) return [this.dir, name]
    return [await this.dir.getDirectoryHandle(name.slice(0, i), { create }), name.slice(i + 1)]
  }

  async list(): Promise<RemoteFile[]> {
    const out: RemoteFile[] = []
    const add = async (prefix: string, d: FileSystemDirectoryHandle) => {
      for await (const h of (d as Dir).values()) {
        if (h.kind !== 'file' || h.name.endsWith('.crswap') || h.name.startsWith('.')) continue
        const f = await (h as FileSystemFileHandle).getFile()
        out.push({ name: prefix + h.name, fp: `${f.lastModified}:${f.size}`, size: f.size })
      }
    }
    await add('', this.dir)
    const missing: string[] = []
    for (const s of DIRS) {
      let d: FileSystemDirectoryHandle
      try { d = await this.dir.getDirectoryHandle(s) } catch (e) {
        // absent (ou remplacé par un fichier) : noté, la synchro décide ; une autre erreur remonte
        const n = (e as DOMException)?.name
        if (n === 'NotFoundError' || n === 'TypeMismatchError') { missing.push(s); continue }
        throw e
      }
      await add(s + '/', d)
    }
    this.missing = missing
    return out
  }

  async read(name: string): Promise<Uint8Array | null> {
    try {
      const [d, n] = await this.sub(name, false)
      const f = await (await d.getFileHandle(n)).getFile()
      return new Uint8Array(await f.arrayBuffer())
    } catch (e) {
      if ((e as DOMException)?.name === 'NotFoundError') return null
      throw e
    }
  }

  async write(name: string, data: Uint8Array): Promise<string> {
    const [d, n] = await this.sub(name, true)
    const h = await d.getFileHandle(n, { create: true })
    // le navigateur écrit dans un fichier temporaire et ne remplace l'original qu'à close() : tout ou rien
    const w = await h.createWritable()
    await w.write(data as Uint8Array<ArrayBuffer>)
    await w.close()
    const f = await h.getFile()
    return `${f.lastModified}:${f.size}`
  }

  async remove(name: string): Promise<void> {
    const [d, n] = await this.sub(name, false).catch(() => [null, ''] as const)
    if (!d) return
    try { await d.removeEntry(n) } catch (e) { if ((e as DOMException)?.name !== 'NotFoundError') throw e }
  }
}
