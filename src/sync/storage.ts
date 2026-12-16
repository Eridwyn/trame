/**
 * Un « stockage » = un endroit où ranger les fichiers du coffre (dossier, NAS en WebDAV, Google Drive…).
 * Il ne voit QUE des fichiers chiffrés aux noms opaques : il n'a besoin d'aucune confiance.
 */
export interface RemoteFile {
  name: string
  /** empreinte qui change quand le fichier change (date + taille, ETag…) */
  fp: string
  /** taille en octets, quand le stockage la donne (WebDAV, Drive) */
  size?: number
  /** md5 du contenu, quand le stockage le donne (Drive) : prouve qu'un fichier est identique sans le lire */
  md5?: string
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
  /**
   * Facultatif : le point « rien d'autre n'a bougé depuis » (voir `unchanged`), à ranger dans l'état
   * de la synchro pour retrouver le passage éclair au prochain lancement ; `resumeFrom` le redonne.
   */
  cleanPoint?(): string | null
  resumeFrom?(point: string): void
  /**
   * Facultatif : identifiant de l'ENDROIT (dossier Drive, adresse du NAS + identifiant, chemin) :
   * revenir au même endroit garde la « base » de la synchro au lieu de tout relire.
   */
  placeId?(): Promise<string>
  /**
   * Sous-dossiers du coffre (n, v, a, m) ABSENTS au dernier `list()` (et non pas vides) : si la base
   * en attendait des fichiers, le stockage est incomplet (non monté, déplacé) → arrêt de sécurité.
   */
  missing?: string[]
  /** Transferts à mener en même temps (le stockage limite lui-même au besoin). Défaut : 6. */
  readonly parallel?: number
  /**
   * Facultatif (WebDAV) : pendant une synchro, `write` peut rendre une empreinte provisoire (« ? »…) ;
   * `settle` rend ensuite les vraies (provisoire → vraie), relevées d'un coup.
   */
  settle?(): Promise<Map<string, string>>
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
