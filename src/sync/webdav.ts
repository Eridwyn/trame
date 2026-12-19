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
/** Au-delà de ce nombre d'écritures dans un dossier, leurs empreintes sont relevées d'un seul PROPFIND Depth 1. */
const GROUPED = 8
/** notes et réglages : petits, relus pour vérifier l'empreinte relevée après une écriture (voir settle) */
const SMALL = /^[nm]\//
/**
 * `sum` : SHA-256 de ce qui a été écrit (notes et réglages), pour le comparer à la relecture sans en garder une
 * copie ; `etag` : ETag fort rendu par le serveur pour CE contenu (PUT ou MOVE), qui évite la relecture.
 */
interface Pending { tmp: string; size: number; sum?: string; etag?: string }
const digest = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', buf(b))).join(',')
/** ETag fort seulement (un ETag faible « W/ » peut rester le même pour un autre contenu) */
const strongEtag = (r: Response): string | undefined => {
  const e = r.headers.get('ETag')?.trim()
  return e && !/^W\//i.test(e) ? e : undefined
}
const PROPS = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getlastmodified/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>'

/** Adresse du NAS sous une forme stable (hôte en minuscules, port par défaut retiré, sans « / » final). */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url.trim())
    let path = u.pathname.replace(/\/+$/, '')
    try { path = decodeURIComponent(path) } catch { /* déjà décodé */ }
    return `${u.protocol}//${u.host.toLowerCase()}${path}`
  } catch { return url.trim().replace(/\/+$/, '') }
}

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
  async placeId() { return `webdav:${normalizeUrl(this.cfg.url)}|${this.cfg.user}` }
  missing: string[] = []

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

  /** null : le dossier n'existe pas (404) */
  private async propfind(dir: string): Promise<RemoteFile[] | null> {
    const r = await this.req('PROPFIND', dir, { headers: { Depth: '1', 'Content-Type': 'application/xml' }, body: PROPS })
    if (r.status === 404) return null
    if (r.status !== 207) throw new WebDavError(`Lecture du dossier impossible (${r.status})`, r.status)
    return parseMultistatus(await r.text(), new URL(this.url(dir)).pathname, dir)
  }

  async list(): Promise<RemoteFile[]> {
    const [root, ...subs] = await Promise.all(['', ...DIRS.map((d) => d + '/')].map((d) => this.propfind(d)))
    // un sous-dossier absent n'est pas « vide » : la synchro s'arrête si elle en attendait des fichiers
    this.missing = DIRS.filter((_, i) => !subs[i])
    if (this.missing.length) this.madeDirs = false // recréés à la prochaine écriture (« Recopier mon coffre ici »)
    return [...(root ?? []), ...subs.flatMap((s) => s ?? [])]
  }

  // ---------------------------------------------------------------- « rien n'a bougé ? » en 5 petites requêtes
  /**
   * Empreinte des 5 dossiers du coffre (racine, n/, v/, a/, m/) : ETag ou date de modification de
   * chaque DOSSIER (PROPFIND Depth 0, sans lister les fichiers). Sur un Synology (Apache mod_dav), la
   * date d'un dossier change quand un fichier y est ajouté, renommé ou supprimé — ce que fait chaque
   * écriture de Trame (fichier temporaire puis MOVE). Ce n'est pas garanti pour un fichier réécrit
   * sur place par un autre outil, ni à la seconde près : la synchro complète toutes les 10 minutes
   * reste le filet. null : le serveur ne donne rien d'exploitable (alors jamais de raccourci).
   */
  private async dirsFp(): Promise<string | null> {
    // les 5 requêtes partent ensemble (latence d'une seule)
    const parts = await Promise.all(['', ...DIRS.map((x) => x + '/')].map(async (d) => {
      const r = await this.req('PROPFIND', d, { headers: { Depth: '0', 'Content-Type': 'application/xml' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getlastmodified/></d:prop></d:propfind>' })
      return r.status === 207 ? collectionFp(await r.text()) : ''
    }))
    return parts.every(Boolean) ? parts.join('|') : null
  }
  /** empreinte des dossiers à la fin du dernier passage complet réussi (null : inconnue → passage complet) */
  private clean: string | null = null
  private watching: { before: string | null; wrote: boolean } | null = null

  /** rangé dans l'état de la synchro : au prochain lancement, « rien n'a bougé ? » sans tout relister */
  cleanPoint() { return this.clean }
  resumeFrom(point: string) { if (!this.watching) this.clean = point }

  async watchStart(): Promise<void> {
    this.clean = null
    this.pending.clear()
    this.watching = { before: await this.dirsFp().catch(() => null), wrote: false }
  }
  async watchEnd(ok: boolean): Promise<void> {
    const w = this.watching
    this.watching = null
    this.clean = null
    this.pending.clear()
    if (!w || !ok) return
    const after = await this.dirsFp().catch(() => null)
    // rien écrit par nous, et pourtant ça a bougé pendant la synchro : un autre appareil écrivait → pas de raccourci
    if (!after || (!w.wrote && after !== w.before)) return
    this.clean = after
  }
  async unchanged(): Promise<boolean> {
    if (!this.clean || this.watching) return false
    const now = await this.dirsFp().catch(() => null)
    return !!now && now === this.clean
  }

  async read(name: string): Promise<Uint8Array | null> {
    const r = await this.req('GET', name)
    if (r.status === 404) return null
    if (!r.ok) throw new WebDavError(`Lecture de ${name} impossible (${r.status})`, r.status)
    return new Uint8Array(await r.arrayBuffer())
  }

  /** écritures faites pendant la synchro, dont l'empreinte reste à relever (voir settle) */
  private pending = new Map<string, Pending>()
  private seq = 0
  /** relectures faites par settle (pour les essais et le diagnostic) */
  rereads = 0

  async write(name: string, data: Uint8Array): Promise<string> {
    if (this.watching) this.watching.wrote = true
    await this.ensureDirs()
    const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : ''
    const tmp = `${dir}.tmp-${Math.random().toString(36).slice(2)}`
    const p = await this.req('PUT', tmp, { body: data, headers: { 'Content-Type': 'application/octet-stream' } })
    if (!p.ok) throw new WebDavError(`Écriture de ${name} impossible (${p.status})`, p.status)
    const m = await this.req('MOVE', tmp, { headers: { Destination: this.url(name), Overwrite: 'T' } })
    if (!m.ok) { await this.req('DELETE', tmp).catch(() => {}); throw new WebDavError(`Écriture de ${name} impossible (${m.status})`, m.status) }
    if (this.watching) {
      // pendant une synchro : empreinte provisoire, la vraie est relevée par settle() (un PROPFIND par
      // dossier quand il y a beaucoup d'écritures, au lieu d'un par fichier)
      const t = `?w${++this.seq}:${name}`
      // notes et réglages : l'empreinte du contenu écrit est gardée pour être comparée (voir settle) ; l'ETag
      // rendu par le serveur pour le renommage (MOVE) évite de le relire. audit 0.3.8 quater (M2) : jamais celui
      // du PUT : un ETag « date à la seconde + taille » pourrait être celui d'une écriture d'ailleurs faite entre-temps
      const etag = strongEtag(m)
      this.pending.set(name, { tmp: t, size: data.length, ...(SMALL.test(name) ? { sum: await digest(data), ...(etag ? { etag } : {}) } : {}) })
      return t
    }
    return (await this.stat(name)) ?? `?${Date.now()}`
  }

  private async stat(name: string): Promise<string | null> {
    const st = await this.req('PROPFIND', name, { headers: { Depth: '0' } })
    const f = st.status === 207 ? parseMultistatus(await st.text(), '', '', true)[0] : undefined
    return f?.fp ?? null
  }

  /**
   * Vraies empreintes des fichiers écrits depuis le dernier appel (provisoire → vraie). Un fichier dont
   * la taille n'est pas celle écrite (réécrit entre-temps par un autre appareil) garde la provisoire :
   * il sera réexaminé au passage suivant.
   * audit 0.3.8 : la taille ne suffit pas pour une note ou un réglage (case cochée, mot de même longueur :
   * même taille, autre contenu). Il est relu APRÈS le relevé de son empreinte et comparé à ce qui a été écrit :
   * différent, il garde la provisoire (le passage suivant le compare et traite le vrai conflit). Relu après :
   * une écriture d'ailleurs faite entre les deux se voit dans le contenu ; faite après, elle change l'empreinte.
   * audit 0.3.8 bis (perfs M6) : pas de relecture quand l'empreinte relevée EST l'ETag fort que le serveur a
   * rendu pour notre renommage (MOVE) : une écriture d'ailleurs, faite entre-temps, l'aurait changé.
   * Sinon (ETag absent, faible, ou changé au renommage) : relu et comparé comme avant, par son SHA-256.
   */
  async settle(): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    const todo = [...this.pending]
    this.pending.clear()
    const same = async (name: string, p: Pending, fp: string) => {
      if (!p.sum) return true
      if (p.etag && fp === p.etag) return true
      this.rereads++
      const now = await this.read(name).catch(() => null)
      return !!now && now.length === p.size && (await digest(now)) === p.sum
    }
    const take = async (name: string, p: Pending, f: { fp: string; size?: number } | undefined) => {
      if (f && (f.size === undefined || f.size === p.size) && (await same(name, p, f.fp))) out.set(p.tmp, f.fp)
    }
    const byDir = new Map<string, [string, Pending][]>()
    for (const e of todo) { const d = e[0].includes('/') ? e[0].slice(0, e[0].lastIndexOf('/') + 1) : ''; byDir.set(d, [...(byDir.get(d) ?? []), e]) }
    await Promise.all([...byDir].map(async ([dir, items]) => {
      if (items.length >= GROUPED) {
        const files = new Map(((await this.propfind(dir)) ?? []).map((f) => [f.name, f]))
        // quatre relectures à la fois (seules les notes et réglages sont relus)
        for (let i = 0; i < items.length; i += 4) await Promise.all(items.slice(i, i + 4).map(([name, p]) => take(name, p, files.get(name))))
      } else {
        for (const [name, p] of items) {
          const r = await this.req('PROPFIND', name, { headers: { Depth: '0' } })
          const f = r.status === 207 ? parseMultistatus(await r.text(), '', '', true)[0] : undefined
          await take(name, p, f)
        }
      }
    }))
    return out
  }

  async remove(name: string): Promise<void> {
    if (this.watching) this.watching.wrote = true
    const r = await this.req('DELETE', name)
    if (!r.ok && r.status !== 404) throw new WebDavError(`Suppression de ${name} impossible (${r.status})`, r.status)
  }
}

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

/** ETag (sinon date de modification) du dossier décrit par une réponse PROPFIND Depth 0 ; '' si aucun. */
export function collectionFp(xml: string): string {
  const m = /<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/i.exec(xml)
  if (!m) return ''
  const tag = (name: string) => unxml(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'i').exec(m[1])?.[1].trim() ?? '')
  const etag = tag('getetag'), mod = tag('getlastmodified')
  return etag || mod ? `${etag}@${mod}` : ''
}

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
    const etag = tag(block, 'getetag'), len = tag(block, 'getcontentlength')
    const fp = etag || `${tag(block, 'getlastmodified')}:${len}`
    out.push(len && /^\d+$/.test(len) ? { name: prefix + fileName, fp, size: Number(len) } : { name: prefix + fileName, fp })
  }
  return out
}
