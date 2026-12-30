/**
 * Ce qu'on reconnaît d'un dessin flouté sans ouvrir l'outil. Son image enregistrée ne montre déjà plus rien, mais ses
 * données modifiables, rangées à côté dans le même fichier, gardent tout : elles ne sortent jamais telles quelles.
 */
const isSvg = (s: unknown): s is string => typeof s === 'string' && /^data:image\/svg\+xml/i.test(s)
/** « "fl": » hors de tout texte (dans un texte, le guillemet serait précédé d'un antislash) */
const FLAG = /(?<!\\|%5C)("|%22)fl\1\s*(?::|%3A)/i
export function inkBlurred(src: unknown): src is string {
  if (!isSvg(src)) return false
  const i = src.indexOf(',')
  if (!/;base64/i.test(src.slice(0, i))) return FLAG.test(src)
  try { return FLAG.test(new TextDecoder().decode(Uint8Array.from(atob(src.slice(i + 1)), (c) => c.charCodeAt(0)))) } catch { return true }
}
