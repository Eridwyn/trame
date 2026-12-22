/**
 * Opération à ne pas couper (« Changer toutes les clés ») : tant qu'elle tourne, fermer Trame.exe est
 * refusé (avec un message) et le navigateur demande confirmation avant de fermer l'onglet.
 */
let current: string | null = null
export const critical = () => current
export function setCritical(msg: string | null) { current = msg }
