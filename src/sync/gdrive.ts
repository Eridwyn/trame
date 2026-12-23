/**
 * Stockage Google Drive, avec l'accès le plus réduit possible (« drive.file ») : Trame ne voit QUE
 * les fichiers qu'elle a créés elle-même, jamais le reste de ton Drive.
 *
 * Le coffre est rangé dans un dossier « Trame-coffre » à la racine du Drive. Comme ailleurs, chaque
 * fichier est chiffré et a un nom sans signification. Remplacer un fichier est atomique chez Google ;
 * une suppression envoie le fichier à la CORBEILLE du Drive (récupérable 30 jours).
 */
import type { RemoteFile, Storage } from './storage'
import { buf, concat, utf8 } from '../crypto/bytes'

const API = 'https://www.googleapis.com/drive/v3/files'
const CHANGES = 'https://www.googleapis.com/drive/v3/changes'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
export const DRIVE_FOLDER = 'Trame-coffre'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

/** Fournit un jeton d'accès Google (voir google-auth.ts). */
export interface TokenProvider {
  token(): Promise<string>
  /** le jeton a été refusé (expiré, révoqué) */
  invalidate(): void
}

export class DriveError extends Error {
  constructor(msg: string, readonly status = 0) { super(msg); this.name = 'DriveError' }
}

// « n/abc » ↔ « n_abc » (pas de « / » dans les noms côté Drive)
const toDrive = (name: string) => name.replace(/^([nvam])\//, '$1_')
const fromDrive = (name: string) => name.replace(/^([nvam])_/, '$1/')

/**
 * Nombre de requêtes menées en même temps, adaptatif : il monte doucement (+1 après une série de
 * réponses sans refus) jusqu'à `max`, et il est divisé par deux dès que Google freine (429, 403 rateLimit).
 */
export class Gate {
  active = 0
  private ok = 0
  private queue: (() => void)[] = []
  constructor(public cur: number, readonly max: number, readonly min = 2) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    while (this.active >= this.cur) await new Promise<void>((r) => this.queue.push(r))
    this.active++
    try { return await fn() } finally {
      this.active--
      if (++this.ok >= 2 * this.cur && this.cur < this.max) { this.cur++; this.ok = 0; this.queue.shift()?.() }
      this.queue.shift()?.()
    }
  }
  slowDown() { this.cur = Math.max(this.min, Math.floor(this.cur / 2)); this.ok = 0 }
}

interface DFile { id: string; name: string; md5Checksum?: string; modifiedTime?: string; size?: string; parents?: string[]; trashed?: boolean }
interface DChange { fileId: string; removed?: boolean; file?: DFile }
interface DChanges { changes: DChange[]; nextPageToken?: string; newStartPageToken?: string }

export class DriveStorage implements Storage {
  readonly kind = 'drive'
  readonly label = 'Google Drive'
  private folderId: string | null = null
  private ids = new Map<string, string>()
  /** synchro en cours : point de départ des changements, et ce que NOUS avons écrit depuis (id → md5, ou corbeille) */
  private watch: { token: string; own: Map<string, string> } | null = null
  /** point à partir duquel rien d'autre que nos écritures n'a changé (null : on ne sait pas) */
  private clean: string | null = null
  /** point repris de l'état rangé (au lancement) : valable seulement pour ce dossier-là */
  private resumed: { token: string; folder: string } | null = null
  /** lectures : jusqu'à 12 à la fois ; écritures : 6 (Google limite davantage les écritures) */
  readonly parallel = 12
  readonly reads = new Gate(8, 12)
  readonly writes = new Gate(6, 6)

  constructor(private auth: TokenProvider, private doFetch: typeof fetch = (...a) => fetch(...a), private wait = (ms: number) => new Promise((r) => setTimeout(r, ms))) {}

  private async api(url: string, init: RequestInit = {}, attempt = 0): Promise<Response> {
    const token = await this.auth.token()
    let r: Response
    try {
      r = await this.doFetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } })
    } catch { throw new DriveError('Google Drive injoignable (connexion internet ?)') }
    if (r.status === 401 && attempt === 0) { this.auth.invalidate(); return this.api(url, init, 1) }
    if ((r.status === 429 || r.status >= 500 || (r.status === 403 && /rateLimit/i.test(await r.clone().text()))) && attempt < 4) {
      if (r.status === 429 || r.status === 403) { this.reads.slowDown(); this.writes.slowDown() }
      await this.wait(500 * 2 ** attempt)
      return this.api(url, init, attempt + 1)
    }
    if (r.status === 401) throw new DriveError('Accès à Google Drive refusé : reconnecte-toi', 401)
    return r
  }

  private async json<T>(url: string, init?: RequestInit): Promise<T> {
    const r = await this.api(url, init)
    if (!r.ok) throw new DriveError(`Google Drive : erreur ${r.status} ${(await r.text()).slice(0, 200)}`, r.status)
    return r.json() as Promise<T>
  }

  /** Trouve (ou crée) le dossier du coffre. */
  async folder(): Promise<string> {
    if (this.folderId) return this.folderId
    const q = `name='${DRIVE_FOLDER}' and mimeType='${FOLDER_MIME}' and trashed=false and 'root' in parents`
    const found = await this.json<{ files: DFile[] }>(`${API}?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime)&orderBy=createdTime`)
    if (found.files.length) this.folderId = found.files[0].id
    else this.folderId = (await this.json<DFile>(`${API}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: DRIVE_FOLDER, mimeType: FOLDER_MIME, parents: ['root'] }) })).id
    return this.folderId
  }

  async check() { await this.folder() }
  async placeId() { return `drive:${await this.folder()}` }

  async list(): Promise<RemoteFile[]> {
    const parent = await this.folder()
    const q = `'${parent}' in parents and trashed=false`
    const all: DFile[] = []
    let page = ''
    do {
      const r = await this.json<{ files: DFile[]; nextPageToken?: string }>(`${API}?q=${encodeURIComponent(q)}&pageSize=1000&fields=nextPageToken,files(id,name,md5Checksum,modifiedTime,size)${page ? '&pageToken=' + encodeURIComponent(page) : ''}`)
      all.push(...r.files)
      page = r.nextPageToken ?? ''
    } while (page)
    // deux fichiers du même nom (deux appareils qui créent en même temps) : on garde le plus récent
    all.sort((a, b) => String(a.modifiedTime).localeCompare(String(b.modifiedTime)))
    const byName = new Map<string, DFile>()
    for (const f of all) byName.set(f.name, f)
    this.ids.clear()
    return [...byName.values()].map((f) => {
      const name = fromDrive(f.name)
      this.ids.set(name, f.id)
      const size = f.size !== undefined && /^\d+$/.test(f.size) ? Number(f.size) : undefined
      return { name, fp: f.md5Checksum ? `${f.md5Checksum}:${f.size}` : String(f.modifiedTime), ...(f.md5Checksum ? { md5: f.md5Checksum } : {}), ...(size !== undefined ? { size } : {}) }
    })
  }

  private async idOf(name: string): Promise<string | undefined> {
    if (!this.ids.has(name)) await this.list()
    return this.ids.get(name)
  }

  async read(name: string): Promise<Uint8Array | null> {
    const id = await this.idOf(name)
    if (!id) return null
    return this.reads.run(async () => {
      const r = await this.api(`${API}/${id}?alt=media`)
      if (r.status === 404) { this.ids.delete(name); return null }
      if (!r.ok) throw new DriveError(`Lecture de ${name} impossible (${r.status})`, r.status)
      return new Uint8Array(await r.arrayBuffer())
    })
  }

  write(name: string, data: Uint8Array): Promise<string> { return this.writes.run(() => this.put(name, data)) }

  private async put(name: string, data: Uint8Array): Promise<string> {
    const parent = await this.folder()
    const id = this.ids.get(name)
    let f: DFile | null = null
    if (id) {
      // remplacement du contenu : atomique côté Google
      const r = await this.api(`${UPLOAD}/${id}?uploadType=media&fields=id,md5Checksum,size,trashed`, { method: 'PATCH', headers: { 'Content-Type': 'application/octet-stream' }, body: buf(data) })
      if (r.ok) f = (await r.json()) as DFile
      else if (r.status !== 404) throw new DriveError(`Google Drive : erreur ${r.status} ${(await r.text()).slice(0, 200)}`, r.status)
      // 0.3.13 : mis à la corbeille (ou effacé) par un autre appareil depuis le listage. Google accepte l'écriture
      // dans la corbeille, où personne ne la lirait : la modification d'ici serait perdue. On recrée le fichier.
      if (!f || f.trashed) { f = null; this.ids.delete(name) }
    }
    if (!f) {
      const boundary = 'trame' + Math.random().toString(36).slice(2)
      const body = concat(
        utf8.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: toDrive(name), parents: [parent] })}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
        data,
        utf8.encode(`\r\n--${boundary}--`),
      )
      f = await this.json<DFile>(`${UPLOAD}?uploadType=multipart&fields=id,md5Checksum,size,trashed`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: buf(body) })
      if (f.trashed) { this.folderId = null; throw new DriveError(`Le dossier « ${DRIVE_FOLDER} » est à la corbeille de ton Google Drive : remets-le à sa place, puis synchronise`) }
      this.ids.set(name, f.id)
    }
    this.watch?.own.set(f.id, String(f.md5Checksum))
    return `${f.md5Checksum}:${f.size}`
  }

  remove(name: string): Promise<void> { return this.writes.run(() => this.trash(name)) }

  private async trash(name: string): Promise<void> {
    const id = await this.idOf(name)
    if (!id) return
    // corbeille du Drive plutôt que suppression définitive : récupérable 30 jours
    const r = await this.api(`${API}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) })
    if (!r.ok && r.status !== 404) throw new DriveError(`Suppression de ${name} impossible (${r.status})`, r.status)
    this.watch?.own.set(id, 'trash')
    this.ids.delete(name)
  }

  // ---------- suivi des changements (API « changes » : ne voit que les fichiers de Trame)

  async watchStart(): Promise<void> {
    this.clean = null
    try {
      const r = await this.json<{ startPageToken: string }>(`${CHANGES}/startPageToken?fields=startPageToken`)
      this.watch = { token: r.startPageToken, own: new Map() }
    } catch { this.watch = null } // pas de suivi : la prochaine synchro sera complète, c'est tout
  }

  /** Les changements depuis `token` : tous les nôtres ? Rend le nouveau point, ou null si autre chose a bougé. */
  private async onlyOurs(token: string, own: Map<string, string>, maxPages: number): Promise<string | null> {
    const folder = this.folderId
    // ids connus (après un listage) ; au lancement on ne les connaît pas : toute suppression compte
    const known = this.ids.size ? new Set(this.ids.values()) : null
    for (let page = token, n = 0; n < maxPages; n++) {
      const r = await this.json<DChanges>(`${CHANGES}?pageToken=${encodeURIComponent(page)}&pageSize=1000&spaces=drive&includeRemoved=true&fields=nextPageToken,newStartPageToken,changes(fileId,removed,file(id,parents,md5Checksum,trashed))`)
      for (const c of r.changes) {
        const mine = own.get(c.fileId)
        if (mine === 'trash' && (c.removed || c.file?.trashed)) continue
        if (mine !== undefined && mine !== 'trash' && c.file && !c.file.trashed && c.file.md5Checksum === mine) continue
        // un fichier hors du coffre (un partage par lien, par exemple) ne nous concerne pas
        const inVault = c.file?.parents ? c.file.parents.includes(folder ?? '') : true
        if (!inVault && !c.removed) continue
        if (c.removed && known && !known.has(c.fileId) && c.fileId !== folder) continue
        return null
      }
      if (r.newStartPageToken) return r.newStartPageToken
      if (!r.nextPageToken) return null
      page = r.nextPageToken
    }
    return null
  }

  async watchEnd(ok: boolean): Promise<void> {
    const w = this.watch
    this.watch = null
    this.clean = null
    if (!w || !ok) return
    try { this.clean = await this.onlyOurs(w.token, w.own, 20) } catch { this.clean = null }
  }

  /** rangé dans l'état de la synchro : au prochain lancement, une requête suffit si rien n'a bougé */
  cleanPoint() { return this.clean && this.folderId ? JSON.stringify({ token: this.clean, folder: this.folderId }) : null }
  resumeFrom(point: string) {
    try { const p = JSON.parse(point); if (typeof p?.token === 'string' && typeof p?.folder === 'string') this.resumed = p } catch { /* illisible : passage complet */ }
  }

  async unchanged(): Promise<boolean> {
    if (!this.clean && this.resumed && !this.watch) {
      // repris de l'état : seulement si c'est bien le même dossier du coffre
      const r = this.resumed
      this.resumed = null
      try { if ((await this.folder()) === r.folder) this.clean = r.token } catch { return false }
    }
    if (!this.clean || this.watch) return false
    try {
      const next = await this.onlyOurs(this.clean, new Map(), 1)
      if (!next) { this.clean = null; return false }
      this.clean = next
      return true
    } catch { return false }
  }
}
