/**
 * Fichiers lourds (images, vidéos, PDF joints) stockés À PART du texte des notes.
 * Dans le document, un fichier est référencé par « asset:<empreinte> » : le même fichier collé
 * dix fois (ou présent dans trente versions) n'est stocké qu'une fois.
 */
import * as db from './db'

export interface Asset {
  id: string
  type: string
  size: number
  data: ArrayBuffer
  created: number
}

export const ASSET_PREFIX = 'asset:'

/** Types servis tels quels en blob: (affichables sans risque) ; tout le reste part en application/octet-stream. */
const SHOWN_TYPE = /^(?:image\/(?:png|jpeg|gif|webp|bmp|avif|svg\+xml)|video\/(?:mp4|webm|ogg|quicktime)|audio\/[\w.+-]+|application\/pdf|text\/plain)(?:;|$)/i
/** Type d'un fichier reçu, ramené à la liste sûre (un paquet peut annoncer text/html pour un « .pdf »). */
export const safeType = (type: string | null | undefined): string => (type && SHOWN_TYPE.test(type) ? type : 'application/octet-stream')

/** Type imposé par l'extension d'une pièce jointe : pdf, image, vidéo, texte ; sinon application/octet-stream. */
export function typeForName(name: string): string {
  const ext = /\.([a-z0-9]{1,6})$/i.exec(name)?.[1].toLowerCase() ?? ''
  const t: Record<string, string> = {
    pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    mp4: 'video/mp4', webm: 'video/webm', txt: 'text/plain;charset=utf-8',
  }
  return t[ext] ?? 'application/octet-stream'
}
export const isAssetRef = (s: string | null | undefined): s is string => !!s && s.startsWith(ASSET_PREFIX)

async function sha256(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40)
}

export function dataUrlToBytes(dataUrl: string): { type: string; data: ArrayBuffer } | null {
  const m = /^data:([^;,]*)(;[^,]*)?,(.*)$/s.exec(dataUrl)
  if (!m) return null
  const type = m[1] || 'application/octet-stream'
  const isB64 = /;base64/i.test(m[2] || '')
  let bytes: Uint8Array
  if (isB64) {
    let bin: string
    try { bin = atob(m[3].replace(/\s+/g, '')) } catch { return null } // illisible : on le laisse tel quel
    bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  } else bytes = new TextEncoder().encode(decodeURIComponent(m[3]))
  return { type, data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }
}

export function bytesToDataUrl(type: string, data: ArrayBuffer): string {
  const b = new Uint8Array(data)
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return `data:${type};base64,${btoa(s)}`
}

/** Prépare un fichier pour le stockage sans l'écrire (pour l'inclure dans une transaction plus large). */
export async function prepare(type: string, data: ArrayBuffer): Promise<Asset> {
  return { id: await sha256(data), type, size: data.byteLength, data, created: Date.now() }
}

export async function save(a: Asset): Promise<string> {
  await db.put('assets', a)
  remember(a)
  return ASSET_PREFIX + a.id
}

export async function fromDataUrl(dataUrl: string): Promise<string | null> {
  const b = dataUrlToBytes(dataUrl)
  if (!b) return null
  return save(await prepare(b.type, b.data))
}

export async function fromFile(f: Blob): Promise<string> {
  return save(await prepare(f.type || 'application/octet-stream', await f.arrayBuffer()))
}

// ---------------------------------------------------------------- mémoire bornée
/**
 * Deux caches BORNÉS (en nombre et en octets) — sans eux, ouvrir 200 notes à image gardait 200 images
 * déchiffrées en mémoire, et autant d'URL blob: jamais rendues :
 *  - `recent` : les derniers fichiers enregistrés (l'image qu'on vient de coller s'affiche sans relecture) ;
 *  - `urls`   : les URL blob: affichables, du plus ancien au plus récent (LRU).
 * Une URL évincée n'est rendue (revokeObjectURL) que si plus rien ne l'affiche dans la page ; sinon elle
 * est « mise de côté » et revue à la prochaine éviction (une image encore affichée ne casse jamais).
 */
export const LIMITS = { recentCount: 4, recentBytes: 16e6, urlCount: 60, urlBytes: 64e6, revokeDelay: 10_000 }

interface UrlEntry { url: string; bytes: number }
const recent = new Map<string, Asset>()
let recentBytes = 0
const urls = new Map<string, UrlEntry>()
let urlBytes = 0
/** évincées mais encore affichées quelque part : rendues quand elles ne le sont plus */
const parked = new Map<string, UrlEntry>()
/** évincées, plus affichées : rendues après un court délai (une réponse de displayUrl peut être en route) */
const dying = new Map<string, UrlEntry & { timer: ReturnType<typeof setTimeout> }>()

function remember(a: Asset) {
  const old = recent.get(a.id)
  if (old) { recent.delete(a.id); recentBytes -= old.size }
  if (a.size > LIMITS.recentBytes) return
  recent.set(a.id, a); recentBytes += a.size
  while (recent.size > LIMITS.recentCount || recentBytes > LIMITS.recentBytes) {
    const [k, v] = recent.entries().next().value as [string, Asset]
    recent.delete(k); recentBytes -= v.size
  }
}

/** L'URL est-elle encore utilisée par un élément de la page (image, vidéo, lien) ? */
function shown(url: string): boolean {
  if (typeof document === 'undefined') return false
  try { return !!document.querySelector(`[src="${url}"],[href="${url}"],[poster="${url}"]`) } catch { return true }
}

function revokeLater(src: string, e: UrlEntry) {
  const timer = setTimeout(() => {
    dying.delete(src)
    if (shown(e.url)) parked.set(src, e)
    else URL.revokeObjectURL(e.url)
  }, LIMITS.revokeDelay)
  dying.set(src, { ...e, timer })
}

function evict() {
  // celles mises de côté et qui ne sont plus affichées : rendues maintenant
  for (const [src, e] of parked) if (!shown(e.url)) { parked.delete(src); URL.revokeObjectURL(e.url) }
  while (urls.size > LIMITS.urlCount || urlBytes > LIMITS.urlBytes) {
    const [src, e] = urls.entries().next().value as [string, UrlEntry]
    urls.delete(src); urlBytes -= e.bytes
    if (shown(e.url)) parked.set(src, e)
    else revokeLater(src, e)
  }
}

function keep(src: string, e: UrlEntry) {
  urls.set(src, e); urlBytes += e.bytes
  evict()
}

/** Pour les tests et le diagnostic. */
export const cacheStats = () => ({ urls: urls.size, urlBytes, parked: parked.size, dying: dying.size, recent: recent.size, recentBytes })
/** Pour les tests : vide les caches (et rend toutes les URL). */
export function resetCaches() {
  for (const e of [...urls.values(), ...parked.values()]) URL.revokeObjectURL(e.url)
  for (const e of dying.values()) { clearTimeout(e.timer); URL.revokeObjectURL(e.url) }
  urls.clear(); parked.clear(); dying.clear(); recent.clear(); urlBytes = 0; recentBytes = 0
}

// ---------------------------------------------------------------- fichier absent d'ici
/**
 * audit 0.3.8 bis (M2) : un fichier joint retiré de cet appareil (« Alléger l'historique ») reste dans le
 * stockage synchronisé. Quand une note affichée (ou exportée) en a de nouveau besoin, la synchro le relit
 * là-bas et le range ici. `true` : il est ici maintenant ; `false` : absent du stockage (pas redemandé avant
 * RETRY_MISSING) ; `null` : impossible de savoir pour l'instant (pas de synchro réglée, coffre verrouillé…).
 */
export type MissingFetcher = (id: string) => Promise<boolean | null>
let fetcher: MissingFetcher | null = null
const fetching = new Map<string, Promise<boolean>>()
/** absent du stockage : heure de la dernière demande (jamais une demande par affichage) */
const missed = new Map<string, number>()
export const RETRY_MISSING = 10 * 60_000
const ASSET_ID = /^[0-9a-f]{40}$/

export function setMissingFetcher(f: MissingFetcher | null) { fetcher = f; fetching.clear(); missed.clear() }

/** Une seule demande à la fois par fichier ; vrai s'il vient d'arriver ici. */
function fetchMissing(id: string): Promise<boolean> {
  const f = fetcher
  if (!f || !ASSET_ID.test(id)) return Promise.resolve(false)
  const t = missed.get(id)
  if (t !== undefined && Date.now() - t < RETRY_MISSING) return Promise.resolve(false)
  let p = fetching.get(id)
  if (!p) {
    p = f(id).catch((e) => { console.warn('Trame : fichier joint absent d’ici', e); return null }).then((ok) => {
      fetching.delete(id)
      if (ok === false) missed.set(id, Date.now())
      return ok === true
    })
    fetching.set(id, p)
  }
  return p
}

export async function load(ref: string): Promise<Asset | undefined> {
  const id = ref.slice(ASSET_PREFIX.length)
  const a = recent.get(id) ?? (await db.get<Asset>('assets', id))
  if (a || !(await fetchMissing(id))) return a
  return db.get<Asset>('assets', id)
}

/** URL affichable (blob:) pour une référence asset:…, ou la valeur telle quelle sinon. */
export async function displayUrl(src: string): Promise<string> {
  if (!isAssetRef(src)) return src
  const hit = urls.get(src)
  if (hit) { urls.delete(src); urls.set(src, hit); return hit.url } // la plus récemment utilisée
  const back = parked.get(src) ?? dying.get(src)
  if (back) {
    parked.delete(src)
    const d = dying.get(src)
    if (d) { clearTimeout(d.timer); dying.delete(src) }
    keep(src, { url: back.url, bytes: back.bytes })
    return back.url
  }
  const a = await load(src)
  if (!a) return ''
  const again = urls.get(src) // demandée deux fois en même temps : une seule URL
  if (again) return again.url
  const u = URL.createObjectURL(new Blob([a.data], { type: safeType(a.type) }))
  keep(src, { url: u, bytes: a.size })
  return u
}

/** Version autonome (data:) d'une référence, pour l'export, l'impression ou le dessin. */
export async function inlineUrl(src: string): Promise<string> {
  if (!isAssetRef(src)) return src
  const a = await load(src)
  return a ? bytesToDataUrl(a.type, a.data) : ''
}
