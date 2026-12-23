/**
 * Thèmes de couleur : un fond (clair, sombre, papier, nuit noire, ou celui du système) et une couleur d'accent
 * (boutons, liens, sélection). Réglage propre à chaque appareil (localStorage), comme avant.
 * L'accent par défaut (indigo) garde exactement les couleurs d'origine : rien n'est forcé tant qu'on n'a rien choisi.
 */
import { applyFonts } from './fonts'
import { applyLook } from './backdrop'

export type Bg = 'auto' | 'light' | 'dark' | 'sepia' | 'black'
export const BGS: [Bg, string][] = [
  ['auto', 'Comme le système'],
  ['light', 'Clair'],
  ['dark', 'Sombre'],
  ['sepia', 'Papier'],
  ['black', 'Nuit noire'],
]
/** Couleurs d'accent toutes prêtes (la première = celle d'origine). */
export const ACCENTS: [id: string, label: string, hex: string][] = [
  ['indigo', 'Indigo', '#4343bf'],
  ['violet', 'Violet', '#7c3aed'],
  ['bleu', 'Bleu', '#2563eb'],
  ['canard', 'Bleu canard', '#0e7490'],
  ['vert', 'Vert', '#15803d'],
  ['orange', 'Orange', '#c2410c'],
  ['rose', 'Rose', '#be185d'],
  ['rouge', 'Rouge', '#b91c1c'],
  ['ardoise', 'Ardoise', '#475569'],
]
const BG_KEY = 'trame-theme', ACC_KEY = 'trame-accent'

/** Largeur du texte des notes (éditeur et titre) : propre à chaque appareil, comme le thème. */
export type TextWidth = 'confort' | 'large' | 'plein'
export const TEXT_WIDTHS: [TextWidth, string, string][] = [
  ['confort', 'Confort', 'Lignes courtes, faciles à lire (900 px)'],
  ['large', 'Large', 'Plus de texte par ligne (1 240 px)'],
  ['plein', 'Pleine largeur', 'Toute la largeur de la fenêtre'],
]
const TW_KEY = 'trame-textw'
export const savedTextWidth = (): TextWidth => {
  let v: string | null = null
  try { v = localStorage.getItem(TW_KEY) } catch { /* stockage illisible : valeur par défaut */ }
  return TEXT_WIDTHS.some(([w]) => w === v) ? v as TextWidth : 'confort'
}
/** Applique la largeur (attribut data-textw de <html> ; rien pour « confort », la largeur d'origine). */
export function applyTextWidth(w: TextWidth = savedTextWidth()) {
  const root = document.documentElement
  if (w === 'confort') delete root.dataset.textw
  else root.dataset.textw = w
}
export function saveTextWidth(w: TextWidth) {
  try { localStorage.setItem(TW_KEY, w) } catch { /* plein : appliquée pour cette fois */ }
  applyTextWidth(w)
}

const dark = () => matchMedia('(prefers-color-scheme: dark)').matches
export const savedBg = (): Bg => { const v = localStorage.getItem(BG_KEY); return BGS.some(([b]) => b === v) ? v as Bg : 'auto' }
export const savedAccent = (): string => { const v = localStorage.getItem(ACC_KEY) ?? 'indigo'; return ACCENTS.some(([a]) => a === v) || /^#[0-9a-f]{6}$/i.test(v) ? v : 'indigo' }

// ------------------------------------------------------------------ couleurs
type RGB = [number, number, number]
export const hexRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB
export const rgbHex = (c: RGB) => '#' + c.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('')
const lin = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
export const lum = (c: RGB) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
export const contrast = (a: RGB, b: RGB) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as RGB
/** Rapproche `c` de `to` (blanc ou noir) jusqu'au contraste voulu contre `bg`. */
function until(c: RGB, to: RGB, bg: RGB | RGB[], want: number): RGB {
  const all = Array.isArray(bg[0]) ? bg as RGB[] : [bg as RGB]
  for (let t = 0; t <= 1; t += 0.04) { const x = mix(c, to, t); if (all.every((b) => contrast(x, b) >= want)) return x }
  return to
}
const WHITE: RGB = [255, 255, 255], BLACK: RGB = [0, 0, 0]

/**
 * Variables CSS d'un accent sur un fond donné : texte et liens lisibles (4,5:1) sur le fond, les panneaux
 * (fenêtres), le fond pâle de l'accent et les autres surfaces passées (`more` : survol, bandeaux) ;
 * boutons pleins lisibles en blanc.
 */
export function accentVars(hex: string, darkBase: boolean, bg: string, panel: string, more: string[] = []): Record<string, string> {
  const c = hexRgb(hex), B = hexRgb(bg), P = hexRgb(panel)
  const soft = mix(P, c, darkBase ? 0.22 : 0.11)
  const on = [B, P, soft, ...more.map(hexRgb)]
  const accent = darkBase ? until(c, WHITE, on, 4.5) : until(c, BLACK, on, 4.5)
  const fill = until(c, BLACK, WHITE, 4.5) // texte blanc dessus
  return {
    '--accent': rgbHex(accent),
    '--link': rgbHex(accent),
    '--accent-fill': rgbHex(fill),
    '--accent-soft': rgbHex(soft),
    '--sel': rgbHex(mix(P, c, darkBase ? 0.42 : 0.26)),
  }
}

/** Fonds : base claire ou sombre (les règles [data-theme="dark"] existantes s'appliquent), puis teinte du fond. */
/** `more` : survol (fond des boutons), bandeaux « attention » et « info » (mêmes valeurs que styles.css). */
export const BG_COLORS: Record<Exclude<Bg, 'auto'>, { base: 'light' | 'dark'; bg: string; panel: string; more: string[]; meta: string }> = {
  light: { base: 'light', bg: '#f6f7fb', panel: '#ffffff', more: ['#e3e6f2', '#fff4e0', '#e7f0ff'], meta: '#4343bf' },
  dark: { base: 'dark', bg: '#14161f', panel: '#1b1e2a', more: ['#242838', '#3a2e17', '#1b2a44'], meta: '#14161f' },
  sepia: { base: 'light', bg: '#f4efe4', panel: '#fbf8f1', more: ['#e5dcc9', '#fff4e0', '#e9efe9'], meta: '#efe7d6' },
  black: { base: 'dark', bg: '#000000', panel: '#0b0b0f', more: ['#15151c', '#3a2e17', '#1b2a44'], meta: '#000000' },
}

const VARS = ['--accent', '--link', '--accent-fill', '--accent-soft', '--sel']
const listeners = new Set<() => void>()
export const onTheme = (f: () => void) => { listeners.add(f); return () => listeners.delete(f) }

/** Applique le thème enregistré (ou celui passé, pour l'aperçu). */
export function applyTheme(bg: Bg = savedBg(), accent: string = savedAccent()) {
  const root = document.documentElement
  const eff = bg === 'auto' ? (dark() ? 'dark' : 'light') : bg
  const t = BG_COLORS[eff]
  root.dataset.theme = t.base
  if (eff === 'sepia' || eff === 'black') root.dataset.bg = eff
  else delete root.dataset.bg
  const hex = ACCENTS.find(([a]) => a === accent)?.[2] ?? (/^#[0-9a-f]{6}$/i.test(accent) ? accent : null)
  for (const v of VARS) root.style.removeProperty(v)
  // accent d'origine sur fond d'origine : les couleurs dessinées à la main dans la feuille de style
  if (hex && !(accent === 'indigo' && (eff === 'light' || eff === 'dark'))) {
    for (const [k, v] of Object.entries(accentVars(hex, t.base === 'dark', t.bg, t.panel, t.more))) root.style.setProperty(k, v)
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', accent === 'indigo' || t.base === 'dark' || eff === 'sepia' ? t.meta : hex ?? t.meta)
  listeners.forEach((f) => f())
}

export function saveTheme(bg: Bg, accent: string) {
  localStorage.setItem(BG_KEY, bg)
  localStorage.setItem(ACC_KEY, accent)
  applyTheme(bg, accent)
}

/** réglages d'apparence rangés dans localStorage (thème, police, largeur, zones et leurs images) */
const WATCHED = /^trame-(theme|accent|textw|font|fsize|look|lien)/
let watching = false
/** Au démarrage : applique, puis suit le système quand le fond est « Comme le système ». */
export function startThemes() {
  applyTheme()
  applyTextWidth()
  applyFonts()
  applyLook()
  if (watching) return
  watching = true
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (savedBg() === 'auto') applyTheme() })
  // changé dans une autre fenêtre de Trame : pareil ici
  addEventListener('storage', (e) => { if (e.key && WATCHED.test(e.key)) { applyTheme(); applyTextWidth(); applyFonts(); applyLook() } })
}

/** Bascule rapide clair ↔ sombre (garde l'accent). */
export function toggleDark() {
  const isDark = document.documentElement.dataset.theme === 'dark'
  saveTheme(isDark ? 'light' : 'dark', savedAccent())
}
