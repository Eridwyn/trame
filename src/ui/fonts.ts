/**
 * Polices et tailles du texte des notes.
 * - Réglage général (propre à chaque appareil, comme le thème) : police et taille de tout le texte des notes.
 * - Dans la note (menu « Aa » de la barre) : taille ou police d'un passage, enregistrée dans la note.
 * Seulement des polices déjà présentes sur l'ordinateur ou le téléphone : rien n'est téléchargé.
 */

/** Polices proposées : identifiant (enregistré), nom affiché, familles CSS (la première présente sur l'appareil gagne). */
export const FONTS: [id: string, label: string, stack: string][] = [
  ['base', 'Par défaut', '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif'],
  ['livre', 'Livre', 'Georgia, Cambria, "Times New Roman", serif'],
  ['lisible', 'Très lisible', 'Verdana, Tahoma, "DejaVu Sans", sans-serif'],
  ['manuscrite', 'Manuscrite', '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive'],
  ['fixe', 'Chasse fixe', 'Consolas, "Cascadia Mono", Menlo, "DejaVu Sans Mono", monospace'],
]
export const FONT_IDS = new Set(FONTS.map(([id]) => id))
export const fontStack = (id: string) => FONTS.find(([f]) => f === id)?.[2] ?? FONTS[0][2]

/** Tailles générales : facteur appliqué à tout le texte des notes (titres compris). */
export const TEXT_SIZES: [id: string, label: string, scale: number][] = [
  ['petite', 'Petite', 0.9],
  ['normale', 'Normale', 1],
  ['grande', 'Grande', 1.12],
  ['tres-grande', 'Très grande', 1.25],
]

/** Tailles d'un passage, relatives au texte autour (elles suivent donc le réglage général). */
export const SPAN_SIZES: [label: string, size: string | null][] = [
  ['Petit', '0.85em'],
  ['Normal', null],
  ['Grand', '1.25em'],
  ['Très grand', '1.6em'],
  ['Énorme', '2.2em'],
]

const FONT_KEY = 'trame-font', SIZE_KEY = 'trame-fsize'
const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
export const savedFont = () => { const v = read(FONT_KEY); return v && FONT_IDS.has(v) ? v : 'base' }
export const savedSize = () => { const v = read(SIZE_KEY); return TEXT_SIZES.some(([s]) => s === v) ? v! : 'normale' }

/** Applique le réglage général (variables CSS sur <html> ; rien quand c'est le réglage d'origine). */
export function applyFonts(font = savedFont(), size = savedSize()) {
  const root = document.documentElement.style
  if (font === 'base') root.removeProperty('--note-font')
  else root.setProperty('--note-font', fontStack(font))
  const scale = TEXT_SIZES.find(([s]) => s === size)?.[2] ?? 1
  if (scale === 1) root.removeProperty('--note-scale')
  else root.setProperty('--note-scale', String(scale))
}
export function saveFonts(font: string, size: string) {
  try { localStorage.setItem(FONT_KEY, font); localStorage.setItem(SIZE_KEY, size) } catch { /* plein : appliqué pour cette fois */ }
  applyFonts(font, size)
}

