/**
 * Réglages du module de dessin (« Mes icônes », « Ma bibliothèque »…), rangés dans le magasin « meta »
 * sous « ink:… ». audit 0.3.8 v4 (données I1) : le dessin ne touche plus la base lui-même, il passe par
 * l'appli (bridge.ts), qui chiffre, marque la modification pour la synchro et refuse en lecture seule.
 */
import * as db from '../store/db'

export const INK_ICONS = 'ink:inkIcons'
export const INK_LIB = 'ink:inkLib'
/**
 * Copies de secours des dessins pas encore « Terminés » (audit 0.3.8 v5, données C1) : rangées chiffrées, propres à
 * l'appareil (jamais synchronisées, voir isLocalOnly), et jamais lues ni écrites par le cadre du dessin lui-même.
 */
export const INK_DRAFT = 'ink:brouillon'
/** Listes fusionnées élément par élément (par `id`) à la synchro et à la restauration. */
export const INK_LISTS = new Set([INK_ICONS, INK_LIB])

/** Clé demandée par le dessin (sans le préfixe « ink: ») : courte, sans caractère étrange. */
export const inkKey = (k: unknown): string | null => (typeof k === 'string' && /^[\w.:-]{1,64}$/.test(k) ? 'ink:' + k : null)

type Item = { id: string } & Record<string, unknown>
const isItem = (x: unknown): x is Item => !!x && typeof x === 'object' && typeof (x as Item).id === 'string'

/**
 * Deux listes d'icônes (ou de schémas) réunies par `id` : celles d'ici d'abord (elles gagnent à `id` égal),
 * puis celles d'ailleurs qui manquent ici. Une valeur qui n'est pas une liste ne fait rien perdre à l'autre.
 */
export function mergeInkList(mine: unknown, theirs: unknown): unknown {
  if (!Array.isArray(theirs)) return mine ?? theirs
  if (!Array.isArray(mine)) return theirs
  const seen = new Set(mine.filter(isItem).map((x) => x.id))
  const out = [...mine]
  for (const x of theirs) if (isItem(x) && !seen.has(x.id)) { seen.add(x.id); out.push(x) }
  return out
}

/**
 * Enregistrements « meta » restés en clair alors que le coffre est ouvert (réglages du dessin écrits par
 * Trame ≤ 0.3.8, qui ouvrait la base lui-même) : chiffrés sur place, sans rien changer à leur valeur.
 * Sans effet quand tout est déjà chiffré (on peut l'appeler à chaque ouverture). Rend le nombre scellé.
 */
export async function sealLooseMeta(): Promise<number> {
  if (!db.hasKey()) return 0
  const todo: { key: IDBValidKey; rec: unknown }[] = []
  for (const e of await db.rawEntries('meta')) {
    if (db.isSealed(e.rec) || db.CLEAR_META.has(String(e.key))) continue
    todo.push({ key: e.key, rec: await db.sealRecord('meta', e.rec, e.key) })
  }
  await db.putRaw('meta', todo)
  return todo.length
}
