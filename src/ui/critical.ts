/**
 * Opération à ne pas couper (« Changer toutes les clés ») : tant qu'elle tourne, fermer Trame.exe est
 * refusé (avec un message) et le navigateur demande confirmation avant de fermer l'onglet.
 */
let current: string | null = null
export const critical = () => current
export function setCritical(msg: string | null) { current = msg }

/**
 * Travail long que la personne a lancé et qui peut finir sans elle (import d'un dossier) : le verrouillage
 * automatique attend la fin. Fermer Trame ou verrouiller soi-même reste possible.
 */
let jobs = 0
export const working = () => jobs > 0 || !!current
export async function whileWorking<T>(f: () => Promise<T>): Promise<T> {
  jobs++
  try { return await f() } finally { jobs-- }
}
