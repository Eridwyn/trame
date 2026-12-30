/** Une icône en dessin simple (SVG), sans broderie : pages d'aide du site, où rien n'est dessiné par l'appli. */
import { DRAWINGS, type Drawing, type IconName } from './drawings'

const NAMES: Partial<Record<IconName, string>> = {
  edit: 'crayon', schema: 'dessin', more: 'trois points', menu: 'liste', cloud: 'nuage', share: 'partager', ai: 'assistant', inbox: 'capturer', paint: 'palette', hl: 'surligneur',
  tools: 'outils réseau', cmd: 'commandes', toc: 'sommaire', comment: 'commenter', blur: 'flouter', info: 'info', warn: 'attention', ok: 'validé', table: 'tableau', pdf: 'PDF', task: 'case à cocher',
  files: 'explorateur', image: 'image', find: 'chercher', versions: 'versions', note: 'lien vers une note', pin: 'épingler', lock: 'verrouiller', fold: 'bloc dépliant', fg: 'couleur du texte',
  fonts: 'taille et police', back: 'précédent', plus: 'plus', link: 'lien',
}
export function flatIcon(n: IconName): string {
  const d: Drawing = DRAWINGS[n], ink = (k?: string) => (k === 'ink' ? 'currentColor' : k === 'gris' ? '#8f98b8' : k === 'last' || !k ? d.c : k)
  const parts = d.p.map((p) => (p.f ? `<path d="${p.f}" fill="${ink(p.k)}"/>` : `<path d="${p.c}" fill="none" stroke="${ink(p.k)}" stroke-width="${p.w ?? 5}" stroke-linecap="round" stroke-linejoin="round"/>`)).join('')
  return `<svg viewBox="0 0 64 64" role="img" aria-label="${NAMES[n] ?? ''}">${d.r ? `<g transform="rotate(${d.r} 32 32)">${parts}</g>` : parts}</svg>`
}
