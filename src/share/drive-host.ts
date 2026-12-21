/**
 * Google Drive comme hébergeur des liens de partage : le partage (déjà chiffré) est déposé dans un
 * dossier « Trame-partages » de TON Drive, lisible par « toute personne ayant le lien » Drive.
 * Le lien Trame contient en plus la clé, après le « # » : Google ne peut pas lire le partage.
 * Accès limité aux fichiers créés par Trame (drive.file), comme la synchro.
 */
import { GoogleAuth, NeedsLogin, builtInClientId } from '../sync/google-auth'
import type { TokenProvider } from '../sync/gdrive'
import * as db from '../store/db'
import { buf, concat, utf8 } from '../crypto/bytes'
import type { LinkHost, Source } from './link'

const API = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id'
export const SHARE_FOLDER = 'Trame-partages'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

export class DriveLinkHost implements LinkHost {
  readonly id = 'drive'
  readonly name = 'ton Google Drive'
  private auth: (TokenProvider & { clientId?: string; warm?(): Promise<void>; login?(p: ''): Promise<void> }) | null
  private folderId: string | null = null
  private savedId = ''
  private doFetch: typeof fetch
  private clientId: () => string

  constructor(opts: { fetch?: typeof fetch; clientId?: () => string; auth?: TokenProvider } = {}) {
    this.doFetch = opts.fetch ?? ((...a) => fetch(...a))
    this.auth = opts.auth ?? null
    this.clientId = opts.clientId ?? (() => builtInClientId() || this.savedId || (typeof localStorage !== 'undefined' ? localStorage.getItem('trame-gclient') || '' : ''))
    // identifiant déjà réglé pour la synchro Drive
    if (!opts.clientId) void db.get<{ clientId: string }>('meta', 'sync:gdrive').then((c) => { if (c?.clientId) this.savedId = c.clientId }).catch(() => {})
  }

  ready() { return !!this.auth || !!this.clientId() }

  private getAuth() {
    const cid = this.clientId()
    if (!this.auth || (this.auth instanceof GoogleAuth && this.auth.clientId !== cid)) this.auth = new GoogleAuth(cid)
    return this.auth
  }

  /** À appeler juste après un clic : ouvre la fenêtre Google si la connexion est à refaire. */
  async prepare() {
    const a = this.getAuth()
    await a.warm?.().catch(() => {})
    try { await a.token() } catch (e) { if (e instanceof NeedsLogin && a.login) await a.login(''); else throw e }
  }

  private async api(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.getAuth().token()
    let r: Response
    try { r = await this.doFetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } }) } catch { throw new Error('Google Drive injoignable (connexion internet ?)') }
    if (r.status === 401) { this.getAuth().invalidate(); throw new NeedsLogin() }
    return r
  }

  private async folder(): Promise<string> {
    if (this.folderId) return this.folderId
    const q = `name='${SHARE_FOLDER}' and mimeType='${FOLDER_MIME}' and trashed=false`
    const r = await this.api(`${API}?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`)
    if (!r.ok) throw new Error(`Google Drive : erreur ${r.status}`)
    const found = ((await r.json()) as { files: { id: string }[] }).files[0]
    if (found) return (this.folderId = found.id)
    const c = await this.api(`${API}?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: SHARE_FOLDER, mimeType: FOLDER_MIME }) })
    if (!c.ok) throw new Error(`Google Drive : création du dossier impossible (${c.status})`)
    return (this.folderId = ((await c.json()) as { id: string }).id)
  }

  async upload(data: Uint8Array, name: string): Promise<Source> {
    const parent = await this.folder()
    const b = 'trame' + Math.random().toString(36).slice(2)
    const body = concat(
      utf8.encode(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: 'application/octet-stream' })}\r\n--${b}\r\nContent-Type: application/octet-stream\r\n\r\n`),
      data, utf8.encode(`\r\n--${b}--`))
    const r = await this.api(UPLOAD, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body: buf(body) })
    if (!r.ok) throw new Error(`Google Drive : dépôt impossible (${r.status})`)
    const { id } = (await r.json()) as { id: string }
    const p = await this.api(`${API}/${encodeURIComponent(id)}/permissions?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'anyone', allowFileDiscovery: false }) })
    if (!p.ok) {
      await this.api(`${API}/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {})
      throw new Error(`Google Drive : impossible de rendre le fichier lisible par lien (${p.status}). Un compte Google d’entreprise ou d’école peut l’interdire.`)
    }
    return { kind: 'drive', id }
  }

  async update(src: Source, data: Uint8Array): Promise<void> {
    if (src.kind !== 'drive') return
    const r = await this.api(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(src.id)}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/octet-stream' }, body: buf(data) })
    if (r.status === 404) throw new Error('Google Drive : le fichier du partage n’existe plus')
    if (!r.ok) throw new Error(`Google Drive : mise à jour impossible (${r.status})`)
  }

  async remove(src: Source): Promise<void> {
    if (src.kind !== 'drive') return
    const r = await this.api(`${API}/${encodeURIComponent(src.id)}`, { method: 'DELETE' })
    if (!r.ok && r.status !== 404) throw new Error(`Google Drive : suppression impossible (${r.status})`)
  }
}
