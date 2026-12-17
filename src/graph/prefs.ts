/**
 * Réglages du graphe (filtres, groupes de couleurs, affichage, forces, vues enregistrées) : rangés dans le coffre
 * (meta « graphe » : chiffrés et synchronisés entre appareils), plus en clair dans le localStorage.
 * Les anciens réglages du localStorage (Trame 0.2.19 à 0.2.20) sont repris une fois, puis effacés.
 *
 * Module léger (sans le dessin du graphe) : la synchro et la sauvegarde l'importent pour la fusion.
 */
import * as db from '../store/db'
import type { Filters } from './data'
import { DEFAULT_FILTERS, DEFAULT_LOOK, type Look } from './look'

export type Settings = Filters & Look & { local: boolean }
export interface SavedView { name: string; s: Settings }
/** Ce qui est rangé. `t` : date du dernier changement (le plus récent gagne entre appareils). */
export interface GraphPrefs { s: Settings; views: SavedView[]; panel: boolean; t?: number }

export const KEY = 'graphe'
/** Ancienne place (en clair, propre à un navigateur) : reprise puis effacée. */
export const OLD_KEY = 'trame-graph'
export const DEFAULTS: Settings = { ...DEFAULT_FILTERS, ...DEFAULT_LOOK, local: false, depth: 2 }

/** Réglages lus (d'où qu'ils viennent), remis d'aplomb : une valeur abîmée ne casse jamais le graphe. */
export function cleanPrefs(raw: Partial<GraphPrefs> | null | undefined): GraphPrefs {
  const s = { ...DEFAULTS, ...(raw?.s ?? {}) }
  s.groups = Array.isArray(s.groups) ? s.groups.filter((g) => g && typeof g.value === 'string' && /^#[0-9a-f]{6}$/i.test(g.color)) : []
  s.folders = Array.isArray(s.folders) ? s.folders.filter((x) => typeof x === 'string') : []
  s.tags = Array.isArray(s.tags) ? s.tags.filter((x) => typeof x === 'string') : []
  const views = Array.isArray(raw?.views) ? raw!.views.filter((v) => v && typeof v.name === 'string').map((v) => ({ name: v.name, s: { ...DEFAULTS, ...v.s } })) : []
  return { s, views, panel: !!raw?.panel, t: typeof raw?.t === 'number' ? raw.t : 0 }
}

/** Synchro et sauvegarde : le choix le plus récent gagne (comme les modules). */
export function mergeGraphPrefs(mine: GraphPrefs | undefined, theirs: GraphPrefs): GraphPrefs {
  return !mine || (theirs.t ?? 0) > (mine.t ?? 0) ? theirs : mine
}

let cache: GraphPrefs = cleanPrefs(null)
let writable = true
let timer: ReturnType<typeof setTimeout> | null = null

/** Onglet en lecture seule (un autre onglet écrit) : on lit, on n'écrit rien. */
export function setGraphPrefsWritable(w: boolean) { writable = w }

/** Relit les réglages du coffre (au démarrage, après une synchro). Reprend l'ancien localStorage une fois. */
export async function loadGraphPrefsFromVault(): Promise<void> {
  const stored = await db.get<GraphPrefs>('meta', KEY).catch((e) => { console.warn('Trame : réglages du graphe illisibles', e); return undefined })
  let old: string | null = null
  try { old = localStorage.getItem(OLD_KEY) } catch { /* pas de localStorage */ }
  if (stored) {
    cache = cleanPrefs(stored)
    if (old !== null && writable) try { localStorage.removeItem(OLD_KEY) } catch { /* rien */ }
    return
  }
  if (old === null) { cache = cleanPrefs(null); return }
  // migration : l'ancien réglage en clair passe dans le coffre, puis disparaît du localStorage
  let parsed: Partial<GraphPrefs> | null = null
  try { parsed = JSON.parse(old) } catch { /* abîmé : réglages par défaut */ }
  cache = cleanPrefs(parsed)
  cache.s.search = '' // le texte tapé dans le filtre n'est jamais gardé
  if (!writable) return
  cache.t = Date.now()
  await db.put('meta', cache, KEY)
  try { localStorage.removeItem(OLD_KEY) } catch { /* rien */ }
}

/** Copie des réglages actuels (à modifier puis à rendre par saveGraphPrefs). */
export function loadGraphPrefs(): GraphPrefs { return structuredClone(cache) }

/**
 * Garde les réglages (en mémoire tout de suite, dans le coffre un peu après : un curseur qu'on fait glisser
 * n'écrit qu'une fois). Le texte tapé dans le filtre n'est pas gardé ; une vue enregistrée garde le sien.
 */
export function saveGraphPrefs(p: GraphPrefs) {
  cache = { ...structuredClone(p), s: { ...structuredClone(p.s), search: '' }, t: Date.now() }
  if (!writable) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { timer = null; void db.put('meta', cache, KEY).catch((e) => console.warn('Trame : réglages du graphe non enregistrés', e)) }, 400)
}

/** Écrit tout de suite ce qui attend (fermeture du graphe). */
export async function flushGraphPrefs() {
  if (!timer) return
  clearTimeout(timer); timer = null
  if (writable) await db.put('meta', cache, KEY).catch((e) => console.warn('Trame : réglages du graphe non enregistrés', e))
}
