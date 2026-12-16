/**
 * Un « stockage » = un endroit où ranger les fichiers du coffre (dossier, NAS en WebDAV, Google Drive…).
 * Il ne voit QUE des fichiers chiffrés aux noms opaques : il n'a besoin d'aucune confiance.
 */
export interface RemoteFile {
  name: string
  /** empreinte qui change quand le fichier change (date + taille, ETag…) */
  fp: string
}

export interface Storage {
  readonly kind: 'folder' | 'memory' | 'webdav' | 'drive'
  readonly label: string
  /** Tous les fichiers du coffre (coffre.json, n/…, v/…, a/…, m/…). */
  list(): Promise<RemoteFile[]>
  read(name: string): Promise<Uint8Array | null>
  /** Écriture complète ou rien (jamais un fichier à moitié écrit). Rend la nouvelle empreinte. */
  write(name: string, data: Uint8Array): Promise<string>
  remove(name: string): Promise<void>
  /**
   * Facultatif (Google Drive) : suivi des changements, pour ne pas relister tout le coffre quand rien
   * n'a bougé. `watchStart` avant le listage d'une synchro, `watchEnd` à la fin (les écritures faites
   * entre les deux sont les nôtres) ; ensuite `unchanged` dit, en une requête, si quelqu'un d'autre a
   * changé quelque chose depuis. Dans le doute, `unchanged` rend false (et la synchro complète se fait).
   */
  watchStart?(): Promise<void>
  watchEnd?(ok: boolean): Promise<void>
  unchanged?(): Promise<boolean>
}

/** Stockage en mémoire, pour les tests (simule un dossier partagé par plusieurs appareils). */
export class MemoryStorage implements Storage {
  readonly kind = 'memory'
  readonly label = 'mémoire'
  files = new Map<string, { data: Uint8Array; v: number }>()
  private n = 0
  async list() { return [...this.files].map(([name, f]) => ({ name, fp: String(f.v) })) }
  async read(name: string) { return this.files.get(name)?.data.slice() ?? null }
  async write(name: string, data: Uint8Array) { const v = ++this.n; this.files.set(name, { data: data.slice(), v }); return String(v) }
  async remove(name: string) { this.files.delete(name) }
}
