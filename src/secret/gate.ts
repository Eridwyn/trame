/**
 * « Redemander avant de montrer » : l'option qui exige le mot de passe, le PIN ou l'empreinte avant d'afficher, de
 * copier ou de déflouter une donnée. Le choix vit dans le coffre (chiffré, synchronisé) : il vaut sur tous les
 * appareils. Ce n'est pas un second chiffrement : une fois le coffre ouvert, ses données sont en mémoire.
 */
import * as db from '../store/db'

export const KEY = 'flou'
export interface BlurPrefs { ask: boolean; t: number }
/** Synchro et sauvegarde : le choix le plus récent gagne. */
export const mergeBlur = (mine: BlurPrefs | undefined, theirs: BlurPrefs): BlurPrefs => (!mine || (theirs.t ?? 0) > (mine.t ?? 0) ? theirs : mine)

/** une vérification réussie vaut deux minutes : de quoi recopier plusieurs codes à la suite */
export const OPEN_MS = 120_000
let prefs: BlurPrefs = { ask: false, t: 0 }
let until = 0
let pending: Promise<boolean> | null = null
let asker: () => Promise<boolean> = async () => false

export const askFirst = () => prefs.ask
/** rien à demander : option coupée, ou vérification toute fraîche */
export const isOpen = () => !prefs.ask || Date.now() < until
export const shut = () => { until = 0 }
/** `f` : l'écran qui vérifie que c'est bien la personne (ui/lock.ts) */
export function setAsker(f: () => Promise<boolean>) { asker = f }

/** laisse passer, après vérification si l'option est active */
export async function allow(): Promise<boolean> {
  if (isOpen()) return true
  pending ??= asker().then((ok) => { if (ok) until = Date.now() + OPEN_MS; return ok }).finally(() => { pending = null })
  return pending
}

export async function loadBlurPrefs() {
  // réglage illisible : dans le doute, on demande
  const s = await db.get<BlurPrefs>('meta', KEY).catch(() => ({ ask: true, t: 0 }))
  prefs = s && typeof s.ask === 'boolean' ? s : { ask: false, t: 0 }
}
export async function saveBlurPrefs(ask: boolean) {
  const next = { ask, t: Date.now() }
  await db.put('meta', next, KEY)
  prefs = next
  shut()
}
