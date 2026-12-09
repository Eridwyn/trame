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

const urls = new Map<string, string>()
const cache = new Map<string, Asset>()
function remember(a: Asset) { cache.set(a.id, a) }

export async function load(ref: string): Promise<Asset | undefined> {
  const id = ref.slice(ASSET_PREFIX.length)
  return cache.get(id) ?? (await db.get<Asset>('assets', id))
}

/** URL affichable (blob:) pour une référence asset:…, ou la valeur telle quelle sinon. */
export async function displayUrl(src: string): Promise<string> {
  if (!isAssetRef(src)) return src
  const hit = urls.get(src)
  if (hit) return hit
  const a = await load(src)
  if (!a) return ''
  const u = URL.createObjectURL(new Blob([a.data], { type: a.type }))
  urls.set(src, u)
  return u
}

/** Version autonome (data:) d'une référence, pour l'export, l'impression ou le dessin. */
export async function inlineUrl(src: string): Promise<string> {
  if (!isAssetRef(src)) return src
  const a = await load(src)
  return a ? bytesToDataUrl(a.type, a.data) : ''
}
