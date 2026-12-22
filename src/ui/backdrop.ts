/**
 * 0.3.10 : personnalisation par ZONE (notes, tableau de bord, barre de gauche, barre du haut, cartes du tableau de
 * bord, fenêtres et menus) : couleur unie, dégradé, texture ou image à soi (avec un voile pour garder le texte
 * lisible), et couleur du texte. Plus « Mes thèmes » : un mélange enregistré sous un nom, remis en un clic.
 *
 * Réglage propre à chaque appareil (localStorage), comme le thème. Rien n'est écrit dans les notes : le texte déjà
 * coloré à la main garde sa couleur, le PDF et les partages gardent leur fond blanc.
 * Zone laissée sur « Thème » : rien ne change, les couleurs d'origine du thème s'appliquent.
 */
import { toast } from './dom'
import { contrast, hexRgb, rgbHex } from './themes'
import { TEXTURES } from './textures'

export type BackKind = 'none' | 'color' | 'gradient' | 'texture' | 'image' | 'same'
export type ZoneId = 'notes' | 'home' | 'side' | 'top' | 'cards' | 'dlg'
export interface Zone {
  kind: BackKind
  /** couleur unie, ou première couleur du dégradé */
  color: string
  /** seconde couleur du dégradé */
  color2: string
  /** sens du dégradé, en degrés */
  angle: number
  texture: string
  /** couleur du texte : 'auto' (thème, ou lisible sur le fond choisi), ou #rrggbb */
  text: string
  /** image : voile de la couleur du thème par-dessus, en % (0 à 85) */
  veil: number
  /** cartes : opacité en % (30 à 100) */
  alpha: number
  /** texture : intensité en % (30 à 200) */
  force: number
  /** texture : taille du motif en % (50 à 200) */
  size: number
}
export interface Look { zones: Record<ZoneId, Zone> }

export const ZONE_DEFAULT: Zone = { kind: 'none', color: '#fdf6e3', color2: '#e0ecff', angle: 135, texture: 'grille', text: 'auto', veil: 35, alpha: 100, force: 100, size: 100 }
/** Ancien nom (un seul fond, celui des notes). */
export const BACK_DEFAULT = ZONE_DEFAULT
/** Zones, dans l'ordre de la fenêtre, avec les types de fond permis. */
export const ZONES: [ZoneId, string, BackKind[]][] = [
  ['notes', 'Notes', ['none', 'color', 'gradient', 'texture', 'image']],
  ['home', 'Tableau de bord', ['none', 'color', 'gradient', 'texture', 'image']],
  ['side', 'Barre de gauche', ['none', 'color', 'gradient', 'texture', 'image']],
  ['top', 'Barre du haut', ['none', 'same', 'color', 'gradient', 'texture']],
  ['cards', 'Cartes', ['none', 'color']],
  ['dlg', 'Fenêtres et menus', ['none', 'color']],
]
export const KIND_LABEL: Record<BackKind, string> = { none: 'Thème', same: 'Comme à gauche', color: 'Couleur', gradient: 'Dégradé', texture: 'Texture', image: 'Mon image' }
export const zoneName = (id: ZoneId) => ZONES.find(([x]) => x === id)![1]

/** Couleurs unies toutes prêtes. */
export const BACK_COLORS: [string, string][] = [
  ['Crème', '#fdf6e3'], ['Menthe', '#e8f5ec'], ['Ciel', '#e6f0fb'], ['Lavande', '#efeafb'], ['Pêche', '#fde9df'],
  ['Gris perle', '#eceef2'], ['Ardoise', '#1f2733'], ['Nuit bleue', '#0f1b2d'], ['Forêt', '#142219'], ['Sapin', '#1d6b3a'],
]
/** Dégradés tout prêts : [nom, couleur 1, couleur 2, angle]. */
export const BACK_GRADIENTS: [string, string, string, number][] = [
  ['Aube', '#fdf6e3', '#fde2e4', 135], ['Lagon', '#e0f7f4', '#e0ecff', 135], ['Prairie', '#f1f8e9', '#e3f2fd', 160],
  ['Lavande', '#f3e8ff', '#e0ecff', 135], ['Crépuscule', '#1e1b3a', '#0f2a3d', 160], ['Abysse', '#0b1320', '#16263d', 180],
]
export { TEXTURES }

const KEY = 'trame-look', OLD_KEY = 'trame-fond', MINE = 'trame-mes-themes'
const IMG = (z: ZoneId) => `trame-look-img-${z}`
const HEX = /^#[0-9a-f]{6}$/i
const ZONE_IDS = ZONES.map(([z]) => z)
const cap = (id: string) => id[0].toUpperCase() + id.slice(1)
const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }

function cleanZone(v: Partial<Zone> | undefined, allowed: BackKind[]): Zone {
  const z = { ...ZONE_DEFAULT }
  if (!v || typeof v !== 'object') return z
  if (allowed.includes(v.kind as BackKind)) z.kind = v.kind as BackKind
  if (typeof v.color === 'string' && HEX.test(v.color)) z.color = v.color.toLowerCase()
  if (typeof v.color2 === 'string' && HEX.test(v.color2)) z.color2 = v.color2.toLowerCase()
  if (Number.isFinite(v.angle)) z.angle = Math.round(Math.min(360, Math.max(0, v.angle as number)))
  if (TEXTURES.some(([t]) => t === v.texture)) z.texture = v.texture as string
  if (v.text === 'auto' || (typeof v.text === 'string' && HEX.test(v.text))) z.text = v.text
  if (Number.isFinite(v.veil)) z.veil = Math.round(Math.min(85, Math.max(0, v.veil as number)))
  if (Number.isFinite(v.alpha)) z.alpha = Math.round(Math.min(100, Math.max(30, v.alpha as number)))
  if (Number.isFinite(v.force)) z.force = Math.round(Math.min(200, Math.max(30, v.force as number)))
  if (Number.isFinite(v.size)) z.size = Math.round(Math.min(200, Math.max(50, v.size as number)))
  return z
}
/** Réglage relu et nettoyé (valeurs inconnues → par défaut). */
export function cleanLook(v: unknown): Look {
  const zones = {} as Record<ZoneId, Zone>
  const src = (v && typeof v === 'object' ? (v as { zones?: Record<string, Partial<Zone>> }).zones : undefined) ?? {}
  for (const [id, , kinds] of ZONES) zones[id] = cleanZone(src && typeof src === 'object' ? src[id] : undefined, kinds)
  return { zones }
}

/** Réglage enregistré. Avant : un seul « fond des notes » (trame-fond), qui colorait aussi le tableau de bord. */
export function savedLook(): Look {
  const raw = read(KEY)
  if (raw) { try { return cleanLook(JSON.parse(raw)) } catch { /* illisible : par défaut */ } }
  const old = read(OLD_KEY)
  if (old) {
    try {
      const z = JSON.parse(old) as Partial<Zone>
      // même apparence qu'avant : ce fond s'appliquait aussi au tableau de bord
      return cleanLook({ zones: { notes: z, home: z } })
    } catch { /* illisible */ }
  }
  return cleanLook(null)
}
export const zoneImage = (z: ZoneId): string | null => { const v = read(IMG(z)); return v && v.startsWith('data:image/') ? v : null }

/** La zone telle qu'elle s'affiche (« Comme à gauche » : celle de la barre de gauche ; image absente : thème). */
export function effective(look: Look, id: ZoneId): Zone {
  const z = look.zones[id]
  if (z.kind === 'same') return effective(look, 'side')
  if (z.kind === 'image' && !zoneImage(id)) return { ...z, kind: 'none' }
  return z
}
const imageZone = (look: Look, id: ZoneId): ZoneId => (look.zones[id].kind === 'same' ? 'side' : id)

/** Couleurs de fond « vues » par le texte ; vide = celles du thème (déjà lisibles). */
export function backColors(z: Zone): string[] {
  return z.kind === 'color' ? [z.color] : z.kind === 'gradient' ? [z.color, z.color2] : []
}
/** Texte lisible sur ces fonds : presque noir ou presque blanc, celui qui contraste le mieux. */
export function autoText(bgs: string[]): string {
  const dark = '#1d2033', light = '#eef0f7'
  const worst = (c: string) => Math.min(...bgs.map((x) => contrast(hexRgb(c), hexRgb(x))))
  return worst(dark) >= worst(light) ? dark : light
}
/** Contraste le plus faible du texte choisi sur le fond (null : rien à vérifier). */
export function worstContrast(z: Zone): number | null {
  const bgs = backColors(z)
  if (!bgs.length || z.text === 'auto') return null
  return Math.min(...bgs.map((x) => contrast(hexRgb(z.text), hexRgb(x))))
}
/** Couleur du texte de la zone (null : celle du thème). */
export function zoneText(z: Zone): string | null {
  if (z.text !== 'auto') return z.text
  const bgs = backColors(z)
  return bgs.length ? autoText(bgs) : null
}

/** Calques de la texture de la zone, à son intensité et sa taille (motif clair sur fond sombre, et l'inverse). */
export function textureCss(z: Zone): string {
  const t = TEXTURES.find(([id]) => id === z.texture) ?? TEXTURES[0]
  const dark = z.text !== 'auto' ? autoText([z.text]) === '#1d2033' : undefined
  return t[2]({ dark, k: z.force / 100, s: z.size / 100 })
}

/** Valeur CSS `background` de la zone (null : celle du thème). `img` : l'image à soi ; `base` : couleur du thème dessous. */
export function backgroundCss(z: Zone, img: string | null = null, base = 'var(--bg)'): string | null {
  if (z.kind === 'color') return z.color
  if (z.kind === 'gradient') return `linear-gradient(${z.angle}deg, ${z.color}, ${z.color2}) fixed`
  if (z.kind === 'texture') return `${textureCss(z)}, ${base}`
  if (z.kind === 'image' && img) {
    const veil = `color-mix(in srgb, ${base} ${z.veil}%, transparent)`
    return `linear-gradient(${veil}, ${veil}) fixed, url("${img}") center/cover no-repeat fixed, ${base}`
  }
  return null
}

/** Couleur du thème sous chaque zone (celle d'origine, gardée dans --t-* : voir styles.css). */
const BASE: Record<ZoneId, string> = { notes: 'var(--bg)', home: 'var(--bg)', side: 'var(--t-side)', top: 'var(--t-panel)', cards: 'var(--t-panel)', dlg: 'var(--t-panel)' }

/**
 * Applique : --z-<zone>-bg / --z-<zone>-text sur <html>, data-look-<zone> quand la zone a son fond,
 * data-z-<zone>="light|dark" quand elle a sa couleur de texte (le reste suit : gris atténués, bordures).
 */
export function applyLook(look: Look = savedLook()) {
  const root = document.documentElement
  for (const id of ZONE_IDS) {
    const z = effective(look, id)
    const bg = backgroundCss(z, z.kind === 'image' ? zoneImage(imageZone(look, id)) : null, BASE[id])
    if (bg) { root.style.setProperty(`--z-${id}-bg`, bg); root.dataset[`look${cap(id)}`] = z.kind } else { root.style.removeProperty(`--z-${id}-bg`); delete root.dataset[`look${cap(id)}`] }
    const text = zoneText(z)
    if (text) { root.style.setProperty(`--z-${id}-text`, text); root.dataset[`z${cap(id)}`] = autoText([text]) === '#1d2033' ? 'light' : 'dark' } else { root.style.removeProperty(`--z-${id}-text`); delete root.dataset[`z${cap(id)}`] }
  }
  const alpha = look.zones.cards.alpha
  if (alpha < 100) { root.style.setProperty('--z-cards-alpha', alpha + '%'); root.dataset.lookAlpha = '1' } else { root.style.removeProperty('--z-cards-alpha'); delete root.dataset.lookAlpha }
  applyLink()
}
/** Ancien nom. */
export const applyBackdrop = () => applyLook()

export function saveLook(look: Look) {
  try { localStorage.setItem(KEY, JSON.stringify(look)); localStorage.removeItem(OLD_KEY) } catch { /* plein : appliqué pour cette fois */ }
  applyLook(look)
}
export function saveZone(id: ZoneId, p: Partial<Zone>) {
  const look = savedLook()
  look.zones[id] = cleanZone({ ...look.zones[id], ...p }, ZONES.find(([x]) => x === id)![2])
  saveLook(look)
}

/** Réduit l'image choisie (1920 px au plus, JPEG) pour qu'elle tienne dans le stockage de l'appareil. */
export async function shrinkImage(f: File): Promise<string> {
  const bmp = await createImageBitmap(f)
  const k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k))
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  for (const q of [0.82, 0.7, 0.55]) {
    const url = c.toDataURL('image/jpeg', q)
    if (url.length < 1_200_000) return url
  }
  return c.toDataURL('image/jpeg', 0.45)
}
export function setZoneImage(id: ZoneId, url: string | null): boolean {
  try { if (url) localStorage.setItem(IMG(id), url); else localStorage.removeItem(IMG(id)); return true } catch {
    toast('Image trop lourde pour la place qui reste sur cet appareil : choisis-en une plus petite, ou retire l’image d’une autre zone.', 7000)
    return false
  }
}

// ------------------------------------------------------------------ « Mes thèmes »
/** Un mélange enregistré : thème, accent, zones et leurs images. */
export interface MyTheme { name: string; at: number; bg: string; accent: string; look: Look; images: Partial<Record<ZoneId, string>> }
export function myThemes(): MyTheme[] {
  try {
    const v = JSON.parse(read(MINE) ?? '[]')
    if (!Array.isArray(v)) return []
    return v.filter((t) => t && typeof t.name === 'string' && t.name.trim()).map((t) => ({
      name: String(t.name).slice(0, 60), at: Number(t.at) || 0, bg: String(t.bg ?? 'auto'), accent: String(t.accent ?? 'indigo'),
      look: cleanLook(t.look), images: t.images && typeof t.images === 'object' ? t.images : {},
    }))
  } catch { return [] }
}
function storeThemes(list: MyTheme[]): boolean {
  try { localStorage.setItem(MINE, JSON.stringify(list)); return true } catch {
    toast('Plus assez de place sur cet appareil pour ce thème (ses images sont lourdes) : supprime un thème enregistré ou une image.', 7000)
    return false
  }
}
/** Enregistre le mélange actuel sous ce nom (remplace un thème du même nom). */
export function saveMyTheme(name: string, bg: string, accent: string): boolean {
  const look = savedLook()
  const images: Partial<Record<ZoneId, string>> = {}
  for (const id of ZONE_IDS) { const i = zoneImage(id); if (i && look.zones[id].kind === 'image') images[id] = i }
  const list = myThemes().filter((t) => t.name !== name)
  list.push({ name, at: Date.now(), bg, accent, look, images })
  return storeThemes(list)
}
export function deleteMyTheme(name: string) { storeThemes(myThemes().filter((t) => t.name !== name)) }
/** Remet les zones d'un thème enregistré (le thème et l'accent : l'appelant, voir themes.ts). */
export function useMyTheme(t: MyTheme) {
  for (const id of ZONE_IDS) setZoneImage(id, t.images[id] ?? null)
  saveLook(t.look)
}
/** Toutes les zones sur « Thème », images retirées. */
export function resetLook() {
  for (const id of ZONE_IDS) setZoneImage(id, null)
  saveLook(cleanLook(null))
}

// ------------------------------------------------------------------ thèmes tout prêts
type ZoneSet = Partial<Record<ZoneId, Partial<Zone>>>
/** Un thème complet : fond de base (clair, sombre…), accent, et les zones assorties (le reste : thème). */
export interface Preset { id: string; name: string; sub: string; bg: 'light' | 'dark' | 'sepia' | 'black'; accent: string; zones: ZoneSet }
const col = (color: string): Partial<Zone> => ({ kind: 'color', color })
export const PRESETS: Preset[] = [
  { id: 'papier', name: 'Papier', sub: 'd’origine', bg: 'light', accent: 'indigo', zones: {} },
  { id: 'sable', name: 'Sable', sub: 'chaud', bg: 'sepia', accent: '#9a6324', zones: { side: col('#ebe3d3'), top: col('#f6f1e7'), notes: col('#fbf8f1'), home: col('#f8f3ea'), cards: col('#fffdf8') } },
  { id: 'foret', name: 'Forêt', sub: 'barres sombres', bg: 'light', accent: '#3f7d5c', zones: { side: col('#1f2b25'), top: col('#24312a'), notes: col('#f3f5f2'), home: col('#eef2ee') } },
  { id: 'brume', name: 'Brume', sub: 'bleu-gris', bg: 'light', accent: '#3a6ea5', zones: { side: col('#e2e8ef'), top: col('#f3f6f9'), notes: col('#fafbfc'), home: col('#f1f4f8') } },
  { id: 'ardoise', name: 'Ardoise', sub: 'contrasté', bg: 'light', accent: '#c2703d', zones: { side: col('#272c34'), top: col('#2c323b'), notes: col('#f5f6f8'), home: col('#eef0f3') } },
  { id: 'nuit', name: 'Nuit', sub: 'tout sombre', bg: 'dark', accent: 'indigo', zones: {} },
]
export const lookFrom = (zones: ZoneSet): Look => cleanLook({ zones })

/** Mélange de deux couleurs #rrggbb (t = part de b). */
export function mixHex(a: string, b: string, t: number): string {
  const x = hexRgb(a), y = hexRgb(b)
  return rgbHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as [number, number, number])
}
/** Couleur « sourde » de même teinte : saturation limitée, luminosité voulue (0 à 1). */
export function toneOf(hex: string, light: number, maxSat = 0.3): string {
  const [r, g, b] = hexRgb(hex).map((v) => v / 255)
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  let hue = 0
  if (d) hue = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  hue *= 60
  const l0 = (mx + mn) / 2
  const sat = Math.min(maxSat, d ? d / (1 - Math.abs(2 * l0 - 1)) : 0)
  const c = (1 - Math.abs(2 * light - 1)) * sat, x = c * (1 - Math.abs(((hue / 60) % 2) - 1)), m = light - c / 2
  const [rr, gg, bb] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x]
  return rgbHex([(rr + m) * 255, (gg + m) * 255, (bb + m) * 255])
}
export type Strength = 'leger' | 'barres' | 'partout'
/** « À partir de ta couleur » : toutes les zones tirées d'une couleur, en teintes douces (le texte suit, lisible). */
export function deriveLook(seed: string, strength: Strength, darkBase: boolean): Look {
  if (darkBase) {
    // en sombre, les fenêtres prennent toujours la teinte (sinon bleu nuit du thème à côté de barres brunes)
    const z: ZoneSet = { side: col(toneOf(seed, 0.13, 0.28)), top: col(toneOf(seed, 0.15, 0.25)), dlg: col(toneOf(seed, 0.15, 0.2)) }
    if (strength !== 'leger') Object.assign(z, { notes: col(toneOf(seed, 0.09, 0.2)), home: col(toneOf(seed, 0.1, 0.2)), cards: col(toneOf(seed, 0.14, 0.2)) })
    return lookFrom(z)
  }
  if (strength === 'leger') return lookFrom({ side: col(toneOf(seed, 0.92, 0.3)), top: col(toneOf(seed, 0.965, 0.3)) })
  if (strength === 'barres') return lookFrom({ side: col(toneOf(seed, 0.16, 0.25)), top: col(toneOf(seed, 0.19, 0.22)), notes: col(toneOf(seed, 0.96, 0.15)), home: col(toneOf(seed, 0.94, 0.15)) })
  return lookFrom({ side: col(toneOf(seed, 0.88, 0.32)), top: col(toneOf(seed, 0.93, 0.3)), notes: col(toneOf(seed, 0.965, 0.25)), home: col(toneOf(seed, 0.94, 0.28)), cards: col(toneOf(seed, 0.985, 0.25)), dlg: col(toneOf(seed, 0.975, 0.25)) })
}
/** Même apparence ? (pour cocher le thème tout prêt qui correspond au réglage actuel) */
export const sameLook = (a: Look, b: Look) => JSON.stringify(a) === JSON.stringify(b)

// ------------------------------------------------------------------ couleur des liens (0.3.10)
const LINK = 'trame-lien'
/** Couleur des liens des notes : 'auto' (celle des boutons) ou #rrggbb, sur cet appareil. */
export function savedLink(): string {
  const v = read(LINK)
  return v && HEX.test(v) ? v.toLowerCase() : 'auto'
}
/** La couleur, rapprochée du noir ou du blanc juste assez pour se lire (4,5:1) sur ce fond. */
export function readableOn(hex: string, bg: string): string {
  const to = contrast(hexRgb('#000000'), hexRgb(bg)) > contrast(hexRgb('#ffffff'), hexRgb(bg)) ? '#000000' : '#ffffff'
  for (let t = 0; t <= 1.0001; t += 0.05) { const c = mixHex(hex, to, Math.min(1, t)); if (contrast(hexRgb(c), hexRgb(bg)) >= 4.5) return c }
  return to
}
/** --z-link (fond clair) et --z-link-dark (fond sombre) sur <html> ; rien en « auto ». */
export function applyLink(v = savedLink()) {
  const root = document.documentElement
  if (v === 'auto') { root.style.removeProperty('--z-link'); root.style.removeProperty('--z-link-dark'); delete root.dataset.lookLink; return }
  root.style.setProperty('--z-link', readableOn(v, '#f6f7fb'))
  root.style.setProperty('--z-link-dark', readableOn(v, '#1c1e2b'))
  root.dataset.lookLink = '1'
}
export function saveLink(v: string) {
  try { if (v === 'auto') localStorage.removeItem(LINK); else localStorage.setItem(LINK, v.toLowerCase()) } catch { /* plein : pour cette fois */ }
  applyLink(v)
}
