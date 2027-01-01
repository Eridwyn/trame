/**
 * Fusion d'une note modifiée sur deux appareils, partie par partie.
 *
 * Une note est vue en huit parties : le titre, le texte, le dossier, la corbeille, l'épingle, les deux réglages
 * d'un modèle (dossier d'arrivée, titre des notes créées), et le reste (provenance…). La base de la synchro garde l'empreinte de chaque partie telle
 * qu'elle était à la dernière synchro réussie. Comparée aux deux côtés :
 *  - une partie changée d'un seul côté est reprise de ce côté (ex. : déplacée sur le PC, texte tapé sur le
 *    téléphone → la note garde les deux) ;
 *  - une partie changée des deux côtés : la règle habituelle (la plus récente gagne). Pour le titre et le
 *    texte, la version perdante part dans l'historique (jamais perdue).
 * Jusqu'à la 0.3.21, titre et texte formaient une seule partie : un titre changé sur le PC remplaçait le texte
 * tapé entre-temps sur le téléphone. Ces anciennes empreintes (cinq parties) restent comprises, voir `known`.
 */
import type { Note } from '../model'

const PARTS = 8
const OLD_PARTS = 5
const TITLE = 0, DOC = 1

/** JSON aux clés triées (deux appareils peuvent ranger les clés d'un objet dans un ordre différent). */
export function stable(x: unknown): string {
  if (x === undefined) return 'null'
  if (x === null || typeof x !== 'object') return JSON.stringify(x)
  if (Array.isArray(x)) return '[' + x.map(stable).join(',') + ']'
  const o = x as Record<string, unknown>
  return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}'
}

/** Empreinte courte (cyrb53) : seulement pour comparer, rien de secret. */
export function hash(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/** Champs de chaque partie (`rest` : tout le reste, sauf l'identifiant et les heures). */
const TPL = ['tplFolder', 'tplTitle'] as const
const FIXED = new Set<string>(['id', 'title', 'doc', 'folder', 'trashed', 'pinned', 'updated', 'moved', ...TPL])
const restOf = (n: Note) => Object.fromEntries(Object.entries(n).filter(([k]) => !FIXED.has(k)))
/** Le reste tel qu'il était compté avant la 0.3.22 (réglages d'un modèle compris). */
const oldRest = (n: Note) => ({ ...restOf(n), tplFolder: n.tplFolder, tplTitle: n.tplTitle })
function parts(n: Note): string[] {
  return [stable(n.title), stable(n.doc), stable(n.folder), stable(n.trashed ?? null), stable(!!n.pinned), stable(n.tplFolder), stable(n.tplTitle), stable(restOf(n))]
}

/**
 * Empreinte des parties d'une note, rangée dans la base de la synchro. Mémorisée par objet : une même note
 * (jamais modifiée sur place par la synchro) n'est pas resérialisée deux fois (une grosse note : 0,1 s).
 */
const prints = new WeakMap<Note, string>()
export function fingerprint(n: Note): string {
  let f = prints.get(n)
  if (f === undefined) { f = parts(n).map(hash).join('.'); prints.set(n, f) }
  return f
}

/** Empreinte du titre et du texte seulement : reconnaître un texte envoyé d'ici (engine.ts, Base.s). */
export const textPrint = (n: Pick<Note, 'title' | 'doc'>): string => `${hash(stable(n.title))}.${hash(stable(n.doc))}`
/** La même, tirée d'une empreinte complète d'aujourd'hui. */
export const textPart = (c: string | undefined): string | undefined => (isCurrentPrint(c) ? c.split('.').slice(0, 2).join('.') : undefined)

/** Une empreinte au format d'aujourd'hui (sinon : à recalculer dès que la note de la base est sous la main). */
export const isCurrentPrint = (c: string | undefined): c is string => !!c && c.split('.').length === PARTS

/**
 * La base, partie par partie. Ancienne empreinte (titre et texte ensemble, réglages d'un modèle avec le reste) : le
 * côté qui n'y a pas touché donne chaque partie ; si aucun, on ne sait pas ('' : changées des deux côtés).
 */
function known(base: string, mine: Note, theirs: Note, pm: string[], pt: string[]): string[] | null {
  const b = base.split('.')
  if (b.length === PARTS) return b
  if (b.length !== OLD_PARTS) return null
  const split = (was: string, of: (n: Note) => unknown, from: number, to: number) => {
    const same = [mine, theirs].findIndex((n) => hash(stable(of(n))) === was)
    return same < 0 ? Array<string>(to - from).fill('') : (same ? pt : pm).slice(from, to)
  }
  return [...split(b[0], (n) => [n.title, n.doc], 0, 2), ...b.slice(1, 4), ...split(b[4], oldRest, 5, PARTS)]
}

/** Recopie dans `to` la partie `i` de `from`. */
function take(to: Note, from: Note, i: number) {
  const t = to as unknown as Record<string, unknown>
  if (i === TITLE) t.title = from.title
  else if (i === DOC) t.doc = from.doc
  else if (i === 2) t.folder = from.folder
  else if (i === 3) { if (from.trashed === undefined) delete t.trashed; else t.trashed = from.trashed }
  else if (i === 4) t.pinned = from.pinned
  else if (i === 5 || i === 6) { const k = TPL[i - 5]; if (from[k] === undefined) delete t[k]; else t[k] = from[k] }
  else {
    for (const k of Object.keys(t)) if (!FIXED.has(k)) delete t[k]
    Object.assign(t, restOf(from))
  }
}

export interface Merged {
  /** le résultat : `mine` ou `theirs` tels quels si tout vient d'un côté, sinon une nouvelle note */
  note: Note
  /** la version dont le titre ou le texte perd (modifié des deux côtés), à verser dans l'historique ; null : rien de perdu */
  lost: Note | null
}

/**
 * `base` : empreinte (fingerprint) de la note à la dernière synchro ; `theirsWins` : qui gagne un titre
 * ou un texte changé des deux côtés (le plus récent, même règle sur chaque appareil) ; `metaTheirsWins` : de même pour
 * le dossier, la corbeille, l'épingle (heure du dernier rangement comprise).
 */
export function mergeNotes(mine: Note, theirs: Note, base: string, theirsWins: boolean, metaTheirsWins = theirsWins): Merged {
  const pm = fingerprint(mine).split('.'), pt = fingerprint(theirs).split('.')
  const b = known(base, mine, theirs, pm, pt)
  if (!b) return { note: theirsWins ? theirs : mine, lost: theirsWins ? mine : theirs }
  const fromTheirs: number[] = [], fromMine: number[] = []
  let lost: Note | null = null
  for (let i = 0; i < PARTS; i++) {
    if (pm[i] === pt[i]) continue
    if (pm[i] === b[i]) fromTheirs.push(i) // changée seulement là-bas
    else if (pt[i] === b[i]) fromMine.push(i) // changée seulement ici
    else {
      // changée des deux côtés : la plus récente gagne
      const text = i === TITLE || i === DOC
      const w = text ? theirsWins : metaTheirsWins
      ;(w ? fromTheirs : fromMine).push(i)
      if (text) lost = theirsWins ? mine : theirs
    }
  }
  if (!fromTheirs.length) return { note: mine, lost }
  if (!fromMine.length) return { note: theirs, lost }
  const note: Note = structuredClone(mine)
  for (const i of fromTheirs) take(note, theirs, i)
  note.updated = Math.max(mine.updated, theirs.updated)
  if (mine.moved !== undefined || theirs.moved !== undefined) note.moved = Math.max(mine.moved ?? 0, theirs.moved ?? 0)
  return { note, lost }
}
