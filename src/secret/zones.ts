/** Zones floutées d'une image : des mots de sa classe, « flou-x-y-l-h » en millièmes (un ancien Trame les garde tels quels). */
export interface Zone { x: number; y: number; w: number; h: number }
const WORD = /^flou-(\d{1,4})-(\d{1,4})-(\d{1,4})-(\d{1,4})$/
export const MAX_ZONES = 40

export function zonesOf(cls: unknown): Zone[] {
  if (typeof cls !== 'string' || !cls.includes('flou-')) return []
  const out: Zone[] = []
  for (const w of cls.split(/\s+/)) {
    if (!w.startsWith('flou-')) continue
    const m = WORD.exec(w), z = m && { x: +m[1], y: +m[2], w: +m[3], h: +m[4] }
    // un mot abîmé : on ne sait plus où était la zone, toute l'image est cachée
    out.push(z && z.w && z.h && z.x < 1000 && z.y < 1000 ? z : { x: 0, y: 0, w: 1000, h: 1000 })
  }
  return out
}
export function withZones(cls: unknown, zones: Zone[]): string | null {
  const rest = String(cls ?? '').split(/\s+/).filter((w) => w && !w.startsWith('flou-'))
  return [...rest, ...zones.slice(0, MAX_ZONES).map((z) => `flou-${z.x}-${z.y}-${z.w}-${z.h}`)].join(' ') || null
}
