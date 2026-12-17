/**
 * Dates du calendrier : échéance d'une tâche, grille d'un mois, conversions jour ⇄ « AAAA-MM-JJ ».
 *
 * Une case à cocher porte une échéance quand son texte contient « 📅 2026-12-20 » (même écriture que
 * l'extension Tasks d'Obsidian), ou « 📅 20/12/2026 » (ou /26), ou « 📅 20/12 » sans année.
 *
 * Sans année, la règle est fixe et ne dépend que du mois en cours (audit 0.3.0, M1) :
 *   - c'est l'année civile en cours : « 📅 20/06 » encore ouvert en décembre est EN RETARD (il ne devient pas
 *     « juin prochain ») ;
 *   - seul pont, autour du jour de l'an : une date de janvier-février lue en novembre-décembre est de l'année
 *     suivante (« 📅 05/01 » écrit le 10 décembre), une date de novembre-décembre lue en janvier-février est de
 *     l'année précédente (« 📅 20/12 » relu le 10 janvier : en retard, pas dans onze mois) ;
 *   - « 📅 29/02 » une année sans 29 février : l'année bissextile la plus proche (l'échéance ne disparaît pas).
 * Une échéance ne change donc d'année qu'au passage du 1er mars (ou du 1er novembre pour janvier-février) :
 * pour une échéance lointaine, écrire l'année. Les tâches ajoutées par Trame portent toujours la date complète.
 * Une année à 3 chiffres (« /202 ») n'est pas une échéance.
 */
const pad = (n: number) => String(n).padStart(2, '0')

/** « 2026-12-17 » (date locale, pas UTC). */
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** « 2026-12-17 » → Date locale à minuit ; null si invalide. */
export function parseDay(s: string): Date | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null
}
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

const DUE_RE = /📅\s*(?:(\d{4})-(\d\d)-(\d\d)(?!\d)|(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![/\d]))/u

const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0

/** Année d'une échéance écrite sans année (règle en tête du fichier). */
export function yearOf(day: number, month: number, today = new Date()): number {
  const y = today.getFullYear(), now = today.getMonth() + 1
  let year = y
  if (month <= 2 && now >= 11) year = y + 1
  else if (month >= 11 && now <= 2) year = y - 1
  if (month === 2 && day === 29 && !leap(year)) {
    // l'année bissextile la plus proche (à égalité, la suivante)
    let a = year, b = year
    while (!leap(b)) b++
    while (!leap(a)) a--
    year = b - year <= year - a ? b : a
  }
  return year
}

/** Échéance d'un texte de tâche ; `text` = le texte sans la marque. */
export function dueOf(text: string, today = new Date()): { due: string; text: string } | null {
  const m = DUE_RE.exec(text)
  if (!m) return null
  let d: Date | null
  if (m[1]) d = parseDay(`${m[1]}-${m[2]}-${m[3]}`)
  else {
    const day = Number(m[4]), month = Number(m[5])
    const year = m[6] ? Number(m[6].length === 2 ? '20' + m[6] : m[6]) : yearOf(day, month, today)
    d = parseDay(`${year}-${pad(month)}-${pad(day)}`)
  }
  if (!d) return null
  return { due: isoDay(d), text: text.replace(m[0], '').replace(/\s{2,}/g, ' ').trim() }
}

/** Marque d'échéance à ajouter au texte d'une tâche. */
export const dueMark = (day: string) => `📅 ${day}`

/** Les 6 semaines (42 jours, lundi en premier) qui montrent le mois de `month`. */
export function monthGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const shift = (first.getDay() + 6) % 7 // lundi = 0
  const start = addDays(first, -shift)
  return Array.from({ length: 42 }, (_, i) => addDays(start, i))
}

/** « mardi 20 décembre » */
export const longDay = (d: Date) => d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })

/** Écart en jours (b − a), entre deux dates locales. */
export const daysBetween = (a: Date, b: Date) => Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime() - new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()) / 86400000)

/** « aujourd'hui », « demain », « en retard de 3 j », « dans 5 j », sinon la date courte. */
export function dueLabel(day: string, today = new Date()): { label: string; late: boolean } {
  const d = parseDay(day)
  if (!d) return { label: day, late: false }
  const n = daysBetween(today, d)
  if (n === 0) return { label: 'aujourd’hui', late: false }
  if (n === 1) return { label: 'demain', late: false }
  if (n < 0) return { label: `en retard (${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })})`, late: true }
  if (n < 7) return { label: d.toLocaleDateString('fr-FR', { weekday: 'long' }), late: false }
  return { label: d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }), late: false }
}
