/**
 * Historique des versions : heures libres (deux versions d'une note ne partagent jamais la même clé
 * [noteId, t], sinon l'une écrase l'autre) et éclaircissement automatique.
 */
import * as db from './db'
import type { Version } from '../model'

const DAY = 864e5

/** Version créée pour SAUVER un contenu (conflit, restauration, sauvegarde, journal…). */
export function isRescue(v: Version): boolean {
  return /^(Conflit|Copie en conflit|Avant restauration|Avant la synchro|Depuis une sauvegarde|Modifiée sur un autre appareil|Journal de secours)/.test(v.why ?? '')
}

/** Date d'enregistrement d'une version (`t` peut être l'heure, ancienne, de la note sauvée). */
export const savedAt = (v: Version): number => v.saved ?? v.t

/**
 * Empreinte courte du titre et du texte d'une version (106 bits et la longueur). 0.3.13 : garder les textes
 * eux-mêmes mettait tout l'historique du coffre en mémoire pendant une restauration.
 */
function contentOf(v: Pick<Version, 'title' | 'doc'>): string {
  const s = v.title + '\u0000' + JSON.stringify(v.doc)
  return `${hash53(s, 0)}.${hash53(s, 0x9e3779b9)}.${s.length}`
}
/** cyrb53 (domaine public) : rapide, pas cryptographique ; il ne sert qu'à reconnaître un texte déjà là. */
function hash53(s: string, seed: number): number {
  let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return 4294967296 * (2097151 & b) + (a >>> 0)
}

/** Heures déjà prises, note par note (base + ce qu'on s'apprête à écrire). */
export class VersionSlots {
  private taken = new Map<string, Set<number>>()
  private contents = new Map<string, Set<string>>()
  constructor(existing: Version[] = []) { for (const v of existing) this.seen(v) }
  /** Une version déjà rangée : son heure est prise, son contenu connu. */
  seen(v: Version) { this.at(this.taken, v.noteId).add(v.t); this.add(v) }
  private at<T>(m: Map<string, Set<T>>, noteId: string): Set<T> {
    let x = m.get(noteId)
    if (!x) m.set(noteId, (x = new Set()))
    return x
  }
  /** Cette note a déjà une version au même titre et au même texte (restaurer deux fois n'ajoute rien). */
  same(v: Pick<Version, 'noteId' | 'title' | 'doc'>): boolean { return this.at(this.contents, v.noteId).has(contentOf(v)) }
  /** La première heure libre à partir de `t` pour cette note, réservée aussitôt. */
  take(noteId: string, t: number): number {
    const m = this.at(this.taken, noteId)
    while (m.has(t)) t++
    m.add(t)
    return t
  }
  /** Retient le contenu d'une version qu'on s'apprête à écrire. */
  add(v: Pick<Version, 'noteId' | 'title' | 'doc'>) { this.at(this.contents, v.noteId).add(contentOf(v)) }
}

/** Une heure de version libre pour cette note (lue dans la base). */
export async function freeT(noteId: string, t: number, extra: number[] = []): Promise<number> {
  const s = new VersionSlots(await db.getAllByIndex<Version>('versions', 'byNote', noteId))
  for (const x of extra) s.take(noteId, x)
  return s.take(noteId, t)
}

/**
 * Éclaircissement de l'historique d'UNE note. L'âge se compte depuis l'enregistrement de la version
 * (`saved`, sinon `t`) :
 *  - moins de 24 h : tout est gardé ;
 *  - de 24 h à 1 mois (30 jours) : une version par jour (la plus récente du jour) ;
 *  - de 1 à 3 mois (90 jours) : une version par semaine (la plus récente de la semaine) ;
 *  - au-delà de 3 mois : supprimées ;
 *  - versions de sauvetage (isRescue : conflit, journal, sauvegarde…) : toutes gardées 30 jours, puis
 *    même règle que les autres ;
 *  - la version la plus récente de la note est TOUJOURS gardée, quel que soit son âge.
 * Aucune limite en nombre : la règle ci-dessus suffit à borner l'historique.
 */
export function versionsToDrop(list: Version[], now = Date.now()): Version[] {
  if (!list.length) return []
  const newer = (a: Version, b: Version) => savedAt(a) > savedAt(b) || (savedAt(a) === savedAt(b) && a.t > b.t)
  const keep = new Set<Version>([list.reduce((a, b) => (newer(b, a) ? b : a))])
  const days = new Map<string, Version>(), weeks = new Map<string, Version>()
  const bucket = (m: Map<string, Version>, k: string, v: Version) => { const o = m.get(k); if (!o || newer(v, o)) m.set(k, v) }
  for (const v of list) {
    const at = savedAt(v), age = now - at
    if (age < DAY || (isRescue(v) && age < 30 * DAY)) keep.add(v)
    else if (age < 30 * DAY) bucket(days, new Date(at).toDateString(), v)
    else if (age < 90 * DAY) bucket(weeks, weekOf(at), v)
  }
  days.forEach((v) => keep.add(v))
  weeks.forEach((v) => keep.add(v))
  return list.filter((v) => !keep.has(v))
}

/** Semaine (du lundi) d'une date, en heure locale. */
function weekOf(t: number): string {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.toDateString()
}
