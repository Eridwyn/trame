/**
 * Partage par lien : la page partagée est chiffrée avec une clé tirée au hasard, déposée sur TON
 * stockage (Google Drive…), et le lien contient la clé APRÈS le « # ». Un navigateur n'envoie jamais
 * cette partie à un serveur : ni Google ni l'hébergeur de Trame ne peuvent lire le partage.
 *
 *   https://<trame en ligne>/lire.html#1.<source>.<clé>
 *   source = d<identifiant Drive>   ou   u<adresse en base64url> (tout fichier public, ex. NAS)
 */
import * as envelope from '../crypto/envelope'
import { buf, fromUtf8, random, utf8 } from '../crypto/bytes'

const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0))
const aes = (raw: Uint8Array) => crypto.subtle.importKey('raw', buf(raw), 'AES-GCM', false, ['encrypt', 'decrypt'])

export type Source = { kind: 'drive'; id: string } | { kind: 'url'; url: string }

/**
 * Chiffre la page : rend le fichier à déposer et la clé (qui n'ira que dans le lien).
 * La date d'expiration est DANS le contenu chiffré : la page de lecture refuse un partage expiré
 * même si le fichier n'a pas encore été purgé du stockage.
 */
export async function sealPage(html: string, expires: number | null = null, pdf = true, reuse?: string): Promise<{ data: Uint8Array; key: string }> {
  // reuse : clé d'un lien existant (« toujours à jour » : même lien, contenu refait)
  const raw = reuse ? fromB64u(reuse) : random(32)
  // « PDF autorisé » est dans le contenu chiffré : retoucher le lien ne le change pas
  const data = await envelope.seal(await aes(raw), utf8.encode(JSON.stringify({ v: 1, expires, pdf, html })))
  const key = b64u(raw)
  raw.fill(0)
  return { data, key }
}

export async function openPage(data: Uint8Array, key: string): Promise<{ html: string; expires: number | null; pdf: boolean }> {
  const p = JSON.parse(fromUtf8(await envelope.open(await aes(fromB64u(key)), data))) as { v: 1; expires: number | null; pdf?: boolean; html: string }
  // liens d'avant 0.3.9 : pas de réglage, l'impression du navigateur restait possible
  return { html: p.html, expires: p.expires ?? null, pdf: p.pdf !== false }
}

export function makeLink(base: string, src: Source, key: string): string {
  const s = src.kind === 'drive' ? 'd' + src.id : 'u' + b64u(utf8.encode(src.url))
  return `${base.replace(/[#?].*$/, '').replace(/\/[^/]*$/, '/')}lire.html#1.${s}.${key}`
}

export function parseLink(hash: string): { src: Source; key: string } | null {
  const m = /^#?1\.([du])([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(hash.trim())
  if (!m) return null
  if (m[1] === 'd') return { src: { kind: 'drive', id: m[2] }, key: m[3] }
  try {
    const url = fromUtf8(fromB64u(m[2]))
    if (!/^https?:\/\//i.test(url)) return null
    return { src: { kind: 'url', url }, key: m[3] }
  } catch { return null }
}

/** Un stockage capable de publier un fichier en lecture pour « toute personne ayant le lien » (Google Drive…). */
export interface LinkHost {
  id: string
  name: string
  ready(): boolean
  /** Appelé juste après le clic de l'utilisateur (connexion qui ouvre une fenêtre, par exemple). */
  prepare?(): Promise<void>
  upload(data: Uint8Array, name: string): Promise<Source>
  /** Remplace le contenu d'un fichier déjà publié (même lien) : liens « toujours à jour ». */
  update?(src: Source, data: Uint8Array): Promise<void>
  /** Supprime le fichier publié (sans erreur s'il n'existe déjà plus). */
  remove(src: Source): Promise<void>
}
export const linkHosts: LinkHost[] = []

/** Adresse publique de Trame en ligne (là où se trouve lire.html), fixée à la construction. */
export const publicBase = (): string | null => (import.meta.env.VITE_PUBLIC_URL as string | undefined) || null
