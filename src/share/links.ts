/**
 * Mes liens de partage : la liste est rangée dans le coffre (meta « partages », chiffrée, synchronisée).
 * Chaque lien a une durée ; une fois expiré (ou révoqué), le fichier est supprimé de mon stockage.
 */
import * as db from '../store/db'
import { uid } from '../model'
import type { Keep } from '../drawing/net/fiche'
import type { LinkHost, Source } from './link'

export interface ShareLink {
  id: string
  title: string
  notes: number
  host: string
  /** fichier déposé (lien Drive / stockage) ; absent pour un lien pair à pair */
  src?: Source
  /** lien pair à pair (servi en direct par mes appareils) */
  p2p?: P2PInfo
  /** lien déposé sur un stockage (Drive) : de quoi le refaire quand les notes changent */
  file?: FileLinkInfo
  url: string
  created: number
  /** null = sans limite */
  expires: number | null
  /** date de retrait (révoqué à la main ou purgé à l'expiration) */
  removed?: number
  /** retiré de la liste à la main (lien déjà révoqué ou expiré) : gardé caché pour que la synchro ne le ramène pas */
  hidden?: number
  updated: number
}
export interface LinkStore { list: ShareLink[] }

/** Lien pair à pair : tout ce qu'il faut à un de mes appareils pour le servir (rangé dans le coffre, chiffré). */
export interface P2PInfo {
  host: string
  secret: string
  share: string
  /** clé de la version complète (base64) : pour la refaire quand les notes changent */
  full: string
  auth: string
  live: boolean
  pdf: boolean
  password: boolean
  noteIds: string[]
  /** ce qui part avec les schémas (absent : réglage d'origine) */
  net?: Keep
  /** lien court (sans version allégée) : QR code, SMS */
  short: string
  /** longueur du lien complet */
  chars: number
  /** moitié de clé gardée par le point de rendez-vous (base64url) ; absente : lien d'essai sans clé coupée */
  half?: string
}
/** Lien déposé (Drive) « toujours à jour » : clé du lien (base64url), notes, options, empreinte du dernier dépôt. */
export interface FileLinkInfo {
  key: string
  live: boolean
  pdf: boolean
  noteIds: string[]
  net?: Keep
  /** empreinte de ce qui a été déposé en dernier (notes, dates, titre…) */
  sig?: string
  /** date du dernier redépôt réussi */
  at?: number
  /** dernier redépôt raté : pourquoi (affiché dans « Mes liens de partage ») */
  err?: string
}
export const P2P_HOST = 'p2p'

export const KEY = 'partages'
export const DURATIONS: [string, number | null][] = [['24 heures', 864e5], ['7 jours', 7 * 864e5], ['30 jours', 30 * 864e5], ['Sans limite', null]]
export const DEFAULT_DURATION = 1 // 7 jours
const KEEP_REMOVED = 30 * 864e5 // les liens retirés restent visibles 30 jours dans la liste, puis disparaissent

export async function loadLinks(): Promise<LinkStore> {
  return (await db.get<LinkStore>('meta', KEY)) ?? { list: [] }
}
async function save(s: LinkStore) { await db.put('meta', s, KEY) }

export async function addLink(l: Omit<ShareLink, 'id' | 'updated' | 'created'> & { created?: number }): Promise<ShareLink> {
  const s = await loadLinks()
  const now = Date.now()
  const link: ShareLink = { ...l, id: uid(), created: l.created ?? now, updated: now }
  await save({ list: [...s.list, link] })
  return link
}

export const isActive = (l: ShareLink, now = Date.now()) => !l.removed && (l.expires === null || l.expires > now)

/** Révoque un lien : le fichier est supprimé du stockage, le lien ne s'ouvre plus. */
/** Rend false si la révocation d'un lien direct n'a pas encore pu être annoncée (hors ligne) : elle le sera plus tard. */
export async function revoke(id: string, hosts: LinkHost[]): Promise<boolean> {
  const s = await loadLinks()
  const l = s.list.find((x) => x.id === id)
  if (!l || l.removed) return true
  if (l.p2p) {
    // d'abord marqué révoqué (l'entretien ne le resservira plus), puis retiré ici et annoncé à mes autres appareils
    await mark(id, Date.now())
    const { revokeServed } = await import('./p2p/maintain')
    return revokeServed(l.p2p, l.expires)
  }
  const host = hosts.find((h) => h.id === l.host)
  if (!host?.ready()) throw new Error(`Connecte d’abord ${host?.name ?? 'le stockage'} pour pouvoir retirer le fichier`)
  if (l.src) await host.remove(l.src)
  await mark(id, Date.now())
  return true
}

/** Retire de la liste un lien déjà révoqué ou expiré (un lien encore actif se révoque d'abord). */
export async function forget(id: string): Promise<void> {
  const s = await loadLinks()
  const l = s.list.find((x) => x.id === id)
  if (!l || isActive(l)) return
  const now = Date.now()
  await save({ list: s.list.map((x) => (x.id === id ? { ...x, removed: x.removed ?? now, hidden: now, updated: now } : x)) })
}

/** Note l'empreinte du dernier dépôt d'un lien « toujours à jour » (rien si le lien a été retiré entre-temps). */
export async function setFileSig(id: string, sig: string): Promise<void> {
  const s = await loadLinks()
  const l = s.list.find((x) => x.id === id)
  if (!l?.file || !isActive(l)) return
  const now = Date.now()
  await save({ list: s.list.map((x) => (x.id === id ? { ...x, file: { ...x.file!, sig, at: now, err: undefined }, updated: now } : x)) })
}

/** Note l'échec d'un redépôt (ou l'efface avec null) : la liste des liens le montre. */
export async function setFileErr(id: string, err: string | null): Promise<void> {
  const s = await loadLinks()
  const l = s.list.find((x) => x.id === id)
  if (!l?.file || (l.file.err ?? null) === err) return
  await save({ list: s.list.map((x) => (x.id === id ? { ...x, file: { ...x.file!, err: err ?? undefined }, updated: Date.now() } : x)) })
}

async function mark(id: string, removed: number) {
  const s = await loadLinks()
  await save({ list: s.list.map((x) => (x.id === id ? { ...x, removed, updated: Date.now() } : x)) })
}

/**
 * Purge : supprime du stockage les fichiers des liens expirés, et oublie les vieux liens retirés.
 * Un stockage non connecté est réessayé à la purge suivante.
 */
export async function purgeExpired(hosts: LinkHost[], now = Date.now()): Promise<{ purged: number; waiting: number }> {
  const s = await loadLinks()
  let purged = 0, waiting = 0
  for (const l of s.list) {
    if (l.removed || l.expires === null || l.expires > now) continue
    if (l.p2p) {
      const { delServed } = await import('./p2p/served')
      await delServed(l.p2p.share).catch(() => undefined)
      await mark(l.id, now); purged++
      continue
    }
    if (!l.src) continue
    const host = hosts.find((h) => h.id === l.host)
    if (!host?.ready()) { waiting++; continue }
    try { await host.remove(l.src!); await mark(l.id, now); purged++ } catch { waiting++ }
  }
  const after = await loadLinks()
  const kept = after.list.filter((l) => !l.removed || now - l.removed < KEEP_REMOVED)
  if (kept.length !== after.list.length) await save({ list: kept })
  return { purged, waiting }
}

/** Un lien retiré ou caché d'un côté l'est dans la liste réunie `s`, quoi qu'ait changé l'autre côté. */
export function withRemoved(s: LinkStore, ...sides: (LinkStore | undefined)[]): LinkStore {
  const all = sides.flatMap((x) => x?.list ?? [])
  return { list: s.list.map((l) => {
    const twins = all.filter((x) => x.id === l.id)
    const at = twins.flatMap((x) => x.removed ?? []), hid = twins.flatMap((x) => x.hidden ?? [])
    return { ...l, ...(at.length ? { removed: Math.min(...at) } : {}), ...(hid.length ? { hidden: Math.min(...hid) } : {}) }
  }) }
}

/** Synchro : fusion lien par lien ; un lien retiré d'un côté est retiré partout. */
export function mergeLinks(mine: LinkStore | undefined, theirs: LinkStore): LinkStore {
  const m = new Map<string, ShareLink>()
  for (const l of [...(mine?.list ?? []), ...(theirs?.list ?? [])]) {
    const o = m.get(l.id)
    if (!o) { m.set(l.id, l); continue }
    const removed = o.removed && l.removed ? Math.min(o.removed, l.removed) : o.removed ?? l.removed
    const newer = l.updated > o.updated ? l : o
    const hidden = o.hidden ?? l.hidden
    m.set(l.id, removed ? { ...newer, removed, ...(hidden ? { hidden } : {}) } : newer)
  }
  return { list: [...m.values()] }
}
