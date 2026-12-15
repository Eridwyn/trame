/**
 * Stockage WebDAV : le NAS Synology (paquet « WebDAV Server »), Nextcloud, ou tout serveur WebDAV.
 *
 * Deux chemins :
 *  - « relais » : la page passe par le petit serveur local de Trame (/__trame/dav), qui transmet au
 *    NAS. Aucun réglage sur le NAS. C'est le cas de l'aperçu lancé avec Lancer-Trame.cmd.
 *  - « direct » : la page parle au NAS elle-même. Il faut alors que le NAS autorise l'adresse de
 *    Trame (en-têtes CORS) ; utile plus tard pour l'appli installée sans serveur local.
 *
 * Écriture tout ou rien : on écrit dans un fichier temporaire puis on le RENOMME (MOVE) à sa place.
 */
import type { RemoteFile, Storage } from './storage'
import { buf } from '../crypto/bytes'

export interface WebDavConfig {
  url: string
  user: string
  pass: string
  via: 'relais' | 'direct'
  /** NAS avec certificat auto-signé (seulement via le relais) */
  insecure?: boolean
}

const DIRS = ['n', 'v', 'a', 'm']

export class WebDavError extends Error {
  constructor(msg: string, readonly status = 0) { super(msg); this.name = 'WebDavError' }
}

/** Le relais du serveur local est-il là ? */
export async function relayAvailable(): Promise<boolean> {
  try {
    const r = await fetch('/__trame/ping', { cache: 'no-store' })
    return r.ok && (await r.json()).relais === 1
  } catch { return false }
}

export class WebDavStorage implements Storage {
  readonly kind = 'webdav'
  private base: string
  private madeDirs = false

  constructor(readonly cfg: WebDavConfig, private doFetch: typeof fetch = (...a) => fetch(...a)) {
    this.base = cfg.url.replace(/\/*$/, '/')
  }
  get label() { try { const u = new URL(this.base); return u.host + u.pathname.replace(/\/$/, '') } catch { return this.base } }

  private url(name = '') { return this.base + name.split('/').map(encodeURIComponent).join('/') }

  private async req(method: string, name: string, init: { headers?: Record<string, string>; body?: Uint8Array | string } = {}): Promise<Response> {
    const target = this.url(name)
    const headers: Record<string, string> = { Authorization: 'Basic ' + btoa(unescape(encodeURIComponent(`${this.cfg.user}:${this.cfg.pass}`))), ...init.headers }
    const body = init.body instanceof Uint8Array ? buf(init.body) : init.body
    let r: Response
    try {
      if (this.cfg.via === 'relais') {
        Object.assign(headers, { 'X-Trame': '1', 'X-Trame-Target': target }, this.cfg.insecure ? { 'X-Trame-Insecure': '1' } : {})
        r = await this.doFetch('/__trame/dav', { method, headers, body, cache: 'no-store' })
      } else r = await this.doFetch(target, { method, headers, body, cache: 'no-store', credentials: 'omit' })
    } catch (e) {
      throw new WebDavError(this.cfg.via === 'direct'
        ? (location.protocol === 'https:' && /^http:/i.test(target) ? 'Adresse du NAS en http:// : une page en https ne peut pas l’appeler. Mets l’adresse HTTPS du relais Trame du NAS.'
          : 'NAS injoignable, ou il refuse les appels de Trame (CORS). Sur téléphone ou en ligne : vérifie que le relais Trame tourne sur le NAS et autorise cette adresse (TRAME_ORIGINS).')
        : 'Le serveur local de Trame ne répond pas : relance Lancer-Trame.cmd. (' + (e instanceof Error ? e.message : e) + ')')
    }
    if (r.status === 401) throw new WebDavError('Identifiant ou mot de passe du NAS refusé', 401)
    if (r.status === 502) {
      const t = await r.text().catch(() => 'NAS injoignable')
      throw new WebDavError(/self[- ]signed|certificate|CERT_/i.test(t)
        ? 'NAS injoignable : son certificat est « auto-signé ». Coche la case pour l’accepter (normal avec une adresse IP locale).'
        : /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|ne répond pas/i.test(t) ? `NAS injoignable (${t.replace(/^NAS injoignable : /, '')}). Vérifie l’adresse, le port (5006 en HTTPS) et que le paquet WebDAV Server est lancé.` : t, 502)
    }
    return r
  }

  /** Vérifie l'accès et crée le dossier (et ses sous-dossiers) si besoin. */
  async check(): Promise<void> {
    const r = await this.req('PROPFIND', '', { headers: { Depth: '0' } })
    if (r.status === 404) {
      const m = await this.req('MKCOL', '')
      if (!m.ok) throw new WebDavError(`Impossible de créer le dossier sur le NAS (${m.status}). Vérifie le chemin (il doit commencer par un dossier partagé, ex. /home/Trame).`, m.status)
    } else if (!r.ok && r.status !== 207) throw new WebDavError(`Réponse inattendue du NAS (${r.status})`, r.status)
    await this.ensureDirs()
  }

  private async ensureDirs() {
    if (this.madeDirs) return
    for (const d of DIRS) {
      const r = await this.req('MKCOL', d + '/')
      if (!r.ok && r.status !== 405 && r.status !== 301) throw new WebDavError(`Création de « ${d} » impossible (${r.status})`, r.status)
    }
    this.madeDirs = true
  }

  private async propfind(dir: string): Promise<RemoteFile[]> {
    const r = await this.req('PROPFIND', dir, { headers: { Depth: '1', 'Content-Type': 'application/xml' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getlastmodified/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>' })
    if (r.status === 404) return []
    if (r.status !== 207) throw new WebDavError(`Lecture du dossier impossible (${r.status})`, r.status)
    return parseMultistatus(await r.text(), new URL(this.url(dir)).pathname, dir)
  }

  async list(): Promise<RemoteFile[]> {
    const out = await this.propfind('')
    for (const d of DIRS) out.push(...(await this.propfind(d + '/')))
    return out
  }

  async read(name: string): Promise<Uint8Array | null> {
    const r = await this.req('GET', name)
    if (r.status === 404) return null
    if (!r.ok) throw new WebDavError(`Lecture de ${name} impossible (${r.status})`, r.status)
    return new Uint8Array(await r.arrayBuffer())
  }

  async write(name: string, data: Uint8Array): Promise<string> {
    await this.ensureDirs()
    const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : ''
    const tmp = `${dir}.tmp-${Math.random().toString(36).slice(2)}`
    const p = await this.req('PUT', tmp, { body: data, headers: { 'Content-Type': 'application/octet-stream' } })
    if (!p.ok) throw new WebDavError(`Écriture de ${name} impossible (${p.status})`, p.status)
    const m = await this.req('MOVE', tmp, { headers: { Destination: this.url(name), Overwrite: 'T' } })
    if (!m.ok) { await this.req('DELETE', tmp).catch(() => {}); throw new WebDavError(`Écriture de ${name} impossible (${m.status})`, m.status) }
    const st = await this.req('PROPFIND', name, { headers: { Depth: '0' } })
    const f = st.status === 207 ? parseMultistatus(await st.text(), '', '', true)[0] : undefined
    return f?.fp ?? `?${Date.now()}`
  }

  async remove(name: string): Promise<void> {
    const r = await this.req('DELETE', name)
    if (!r.ok && r.status !== 404) throw new WebDavError(`Suppression de ${name} impossible (${r.status})`, r.status)
  }
}

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

/**
 * Lit une réponse PROPFIND (XML « multistatus ») sans DOMParser, quel que soit le préfixe d'espace de
 * noms (D:, d:, lp1:…). Ne garde que les fichiers DIRECTEMENT dans le dossier demandé.
 */
export function parseMultistatus(xml: string, dirPath: string, prefix: string, single = false): RemoteFile[] {
  const out: RemoteFile[] = []
  const tag = (block: string, name: string) => {
    const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'i').exec(block)
    return m ? unxml(m[1].trim()) : ''
  }
  for (const m of xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)) {
    const block = m[1]
    if (/<(?:[\w-]+:)?collection\b/i.test(block)) continue
    let href = tag(block, 'href')
    try { href = decodeURIComponent(new URL(href, 'http://x').pathname) } catch { /* déjà un chemin */ }
    const fileName = href.replace(/\/$/, '').split('/').pop() || ''
    if (!single) {
      const parent = decodeURIComponent(dirPath).replace(/\/*$/, '/')
      if (href.slice(0, href.length - fileName.length) !== parent) continue
    }
    if (!fileName || fileName.startsWith('.')) continue
    const etag = tag(block, 'getetag')
    const fp = etag || `${tag(block, 'getlastmodified')}:${tag(block, 'getcontentlength')}`
    out.push({ name: prefix + fileName, fp })
  }
  return out
}
