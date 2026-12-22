/**
 * 0.3.10 : personnalisation par ZONE (notes, tableau de bord, barre de gauche, barre du haut, cartes du tableau de
 * bord, fenêtres et menus) : couleur unie, dégradé, texture ou image à soi (avec un voile pour garder le texte
 * lisible), et couleur du texte. Plus « Mes thèmes » : un mélange enregistré sous un nom, remis en un clic.
 *
 * Réglage propre à chaque appareil (localStorage), comme le thème. Rien n'est écrit dans les notes : le texte déjà
 * coloré à la main garde sa couleur, le PDF et les partages gardent leur fond blanc.
 * Zone laissée sur « Thème » : rien ne change, les couleurs d'origine du thème s'appliquent.
 */
import { h, toast } from './dom'
import { contrast, hexRgb } from './themes'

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
}
export interface Look { zones: Record<ZoneId, Zone> }

export const ZONE_DEFAULT: Zone = { kind: 'none', color: '#fdf6e3', color2: '#e0ecff', angle: 135, texture: 'grille', text: 'auto', veil: 35, alpha: 100 }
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
const KIND_LABEL: Record<BackKind, string> = { none: 'Thème', same: 'Comme à gauche', color: 'Couleur', gradient: 'Dégradé', texture: 'Texture', image: 'Mon image' }
const zoneName = (id: ZoneId) => ZONES.find(([x]) => x === id)![1]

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
const ink = (a: number) => `color-mix(in srgb, var(--text) ${a}%, transparent)`
/** Textures : dessinées en CSS avec la couleur du texte (elles suivent le thème clair ou sombre). */
export const TEXTURES: [id: string, label: string, css: () => string][] = [
  ['grille', 'Quadrillage', () => `linear-gradient(${ink(7)} 1px, transparent 1px) 0 0/22px 22px, linear-gradient(90deg, ${ink(7)} 1px, transparent 1px) 0 0/22px 22px`],
  ['points', 'Points', () => `radial-gradient(${ink(14)} 1.1px, transparent 1.4px) 0 0/18px 18px`],
  ['cahier', 'Lignes de cahier', () => `linear-gradient(${ink(9)} 1px, transparent 1px) 0 0/100% 28px`],
  ['diagonales', 'Diagonales', () => `repeating-linear-gradient(45deg, ${ink(5)} 0 1px, transparent 1px 12px)`],
  ['papier', 'Papier', () => `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .5 0 0 0 0 .45 0 0 0 0 .35 0 0 0 .09 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>')}")`],
  ['plan', 'Plan (blueprint)', () => `linear-gradient(${ink(11)} 1px, transparent 1px) 0 0/88px 88px, linear-gradient(90deg, ${ink(11)} 1px, transparent 1px) 0 0/88px 88px, linear-gradient(${ink(5)} 1px, transparent 1px) 0 0/22px 22px, linear-gradient(90deg, ${ink(5)} 1px, transparent 1px) 0 0/22px 22px`],
]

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

/** Valeur CSS `background` de la zone (null : celle du thème). `img` : l'image à soi ; `base` : couleur du thème dessous. */
export function backgroundCss(z: Zone, img: string | null = null, base = 'var(--bg)'): string | null {
  if (z.kind === 'color') return z.color
  if (z.kind === 'gradient') return `linear-gradient(${z.angle}deg, ${z.color}, ${z.color2}) fixed`
  if (z.kind === 'texture') return `${TEXTURES.find(([t]) => t === z.texture)![2]()}, ${base}`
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
async function shrinkImage(f: File): Promise<string> {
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

// ------------------------------------------------------------------ fenêtre
let picked: ZoneId = 'notes'

/** Partie « Personnaliser par zone » de la fenêtre Apparence. */
export function backdropPicker(): HTMLElement {
  const box = h('div', { class: 'bd-pick' })
  const render = () => {
    const had = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).title : null
    box.replaceChildren()
    const look = savedLook()
    const id = picked
    const z = look.zones[id]
    const kinds = ZONES.find(([x]) => x === id)![2]
    const set = (p: Partial<Zone>) => { saveZone(id, p); render() }
    const radio = (on: boolean, title: string, label: string, swatch: string | null, run: () => void) => {
      const btn = h('button', { type: 'button', class: 'tp-bg tp-w' + (on ? ' on' : ''), title })
      btn.setAttribute('role', 'radio'); btn.setAttribute('aria-checked', String(on))
      const chip = h('span', { class: 'tp-chip bd-chip' })
      if (swatch) chip.style.background = swatch
      btn.append(chip, h('span', { textContent: label }))
      btn.onclick = run
      return btn
    }
    const dot = (hex: string, label: string, on: boolean, run: () => void) => {
      const d = h('button', { type: 'button', class: 'tp-dot bd-dot' + (on ? ' on' : ''), title: label })
      d.style.background = hex
      d.setAttribute('role', 'radio'); d.setAttribute('aria-checked', String(on)); d.setAttribute('aria-label', label)
      d.onclick = run
      return d
    }
    const pickColor = (value: string, label: string, on: (v: string) => void) => {
      const i = h('input', { type: 'color', class: 'tp-custom', title: label, value })
      i.setAttribute('aria-label', label)
      i.oninput = () => on(i.value.toLowerCase())
      i.onchange = () => render()
      return i
    }

    // zone à régler
    const zrow = h('div', { class: 'tp-row bd-zones', role: 'tablist' })
    zrow.setAttribute('aria-label', 'Zone à personnaliser')
    for (const [zid, label] of ZONES) {
      const zz = look.zones[zid]
      const b = h('button', { type: 'button', class: 'btn small' + (zid === id ? ' on' : ''), textContent: label, title: 'Personnaliser : ' + label.toLowerCase() })
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(zid === id))
      if (zz.kind !== 'none' || zz.text !== 'auto' || zz.alpha < 100) b.append(h('span', { class: 'bd-set', textContent: '•', title: 'Personnalisée' }))
      b.onclick = () => { picked = zid; render() }
      zrow.append(b)
    }
    box.append(h('div', { class: 'tp-label', textContent: 'Personnaliser par zone' }), zrow)

    // type de fond
    const krow = h('div', { class: 'tp-row', role: 'radiogroup' })
    krow.setAttribute('aria-label', 'Fond : ' + zoneName(id).toLowerCase())
    const img = zoneImage(id)
    const swatchOf = (k: BackKind): string | null => k === 'none' ? (id === 'side' ? 'var(--t-side)' : id === 'notes' || id === 'home' ? 'var(--bg)' : 'var(--t-panel)')
      : k === 'same' ? backgroundCss(effective(look, 'side'), zoneImage('side'), 'var(--t-side)')?.replace(/ fixed/g, '') ?? 'var(--t-side)'
        : k === 'color' ? z.color : k === 'gradient' ? `linear-gradient(${z.angle}deg, ${z.color}, ${z.color2})`
          : k === 'texture' ? `${TEXTURES.find(([t]) => t === z.texture)![2]()}, var(--bg)` : img ? `url("${img}") center/cover` : null
    for (const k of kinds) krow.append(radio(z.kind === k, `${zoneName(id)} : ${KIND_LABEL[k].toLowerCase()}`, KIND_LABEL[k], swatchOf(k), () => set({ kind: k })))
    box.append(krow)

    if (z.kind === 'color') {
      const row = h('div', { class: 'tp-row tp-acc', role: 'radiogroup' })
      row.setAttribute('aria-label', 'Couleur du fond')
      for (const [label, hex] of BACK_COLORS) row.append(dot(hex, label, hex === z.color, () => set({ color: hex })))
      row.append(pickColor(z.color, 'Autre couleur de fond…', (v) => saveZone(id, { color: v })))
      box.append(row)
    } else if (z.kind === 'gradient') {
      const row = h('div', { class: 'tp-row', role: 'radiogroup' })
      row.setAttribute('aria-label', 'Dégradés tout prêts')
      for (const [label, c1, c2, a] of BACK_GRADIENTS) row.append(radio(z.color === c1 && z.color2 === c2 && z.angle === a, 'Dégradé ' + label, label, `linear-gradient(${a}deg, ${c1}, ${c2})`, () => set({ color: c1, color2: c2, angle: a })))
      const angle = h('select', { title: 'Sens du dégradé' },
        ...[[180, '↓ De haut en bas'], [90, '→ De gauche à droite'], [135, '↘ En diagonale'], [45, '↗ Diagonale montante']].map(([v, l]) => h('option', { value: String(v), textContent: String(l), selected: z.angle === v })))
      angle.setAttribute('aria-label', 'Sens du dégradé')
      angle.onchange = () => set({ angle: Number(angle.value) })
      box.append(row, h('div', { class: 'tp-row bd-own' }, h('span', { class: 'tp-hint', textContent: 'Tes couleurs :' }),
        pickColor(z.color, 'Première couleur du dégradé', (v) => saveZone(id, { color: v })),
        pickColor(z.color2, 'Seconde couleur du dégradé', (v) => saveZone(id, { color2: v })), angle))
    } else if (z.kind === 'texture') {
      const row = h('div', { class: 'tp-row', role: 'radiogroup' })
      row.setAttribute('aria-label', 'Texture du fond')
      for (const [tid, label, css] of TEXTURES) row.append(radio(z.texture === tid, 'Texture : ' + label, label, `${css()}, var(--bg)`, () => set({ texture: tid })))
      box.append(row, h('p', { class: 'tp-hint', textContent: 'Les textures prennent la couleur du thème : elles marchent en clair comme en sombre.' }))
    } else if (z.kind === 'image') {
      const file = h('input', { type: 'file', accept: 'image/*', hidden: true })
      const choose = h('button', { type: 'button', class: 'btn small', textContent: img ? '🖼 Changer d’image…' : '🖼 Choisir une image…', title: 'Choisir une image sur cet appareil' })
      choose.onclick = () => file.click()
      file.onchange = async () => {
        const f = file.files?.[0]
        if (!f) return
        try { if (setZoneImage(id, await shrinkImage(f))) applyLook() } catch { toast('Image illisible : essaie un JPEG ou un PNG.') }
        render()
      }
      const row = h('div', { class: 'tp-row bd-own' }, choose, file)
      if (img) {
        const del = h('button', { type: 'button', class: 'btn small', textContent: 'Retirer l’image', title: 'Retirer l’image' })
        del.onclick = () => { setZoneImage(id, null); set({ kind: 'none' }) }
        const veil = h('input', { type: 'range', min: '0', max: '85', step: '5', value: String(z.veil), title: 'Voile sur l’image' })
        veil.setAttribute('aria-label', 'Voile sur l’image (plus il est fort, plus le texte se lit bien)')
        veil.oninput = () => saveZone(id, { veil: Number(veil.value) })
        row.append(del, h('label', { class: 'bd-veil' }, h('span', { class: 'tp-hint', textContent: 'Voile' }), veil))
      }
      box.append(row, h('p', { class: 'tp-hint', textContent: img ? 'L’image reste sur cet appareil, réduite pour ne pas l’alourdir. Le voile, de la couleur du thème, aide à lire le texte par-dessus.' : 'Une photo ou une image à toi, gardée sur cet appareil seulement.' }))
    }

    if (id === 'cards') {
      const a = h('input', { type: 'range', min: '30', max: '100', step: '5', value: String(z.alpha), title: 'Opacité des cartes' })
      a.setAttribute('aria-label', 'Opacité des cartes')
      a.oninput = () => saveZone('cards', { alpha: Number(a.value) })
      a.onchange = () => render()
      box.append(h('label', { class: 'bd-veil' }, h('span', { class: 'tp-hint', textContent: 'Opacité des cartes du tableau de bord (moins : le fond se voit à travers)' }), a))
    }

    // couleur du texte de la zone
    if (z.kind !== 'same') {
      const textRow = h('div', { class: 'tp-row tp-acc', role: 'radiogroup' })
      textRow.setAttribute('aria-label', 'Couleur du texte')
      const auto = h('button', { type: 'button', class: 'btn small' + (z.text === 'auto' ? ' on' : ''), textContent: 'Automatique', title: 'Couleur du thème, ou la plus lisible sur le fond choisi' })
      auto.setAttribute('role', 'radio'); auto.setAttribute('aria-checked', String(z.text === 'auto'))
      auto.onclick = () => set({ text: 'auto' })
      textRow.append(auto)
      for (const [label, hex] of [['Encre', '#1d2033'], ['Gris foncé', '#3f4354'], ['Bleu nuit', '#1e3a5f'], ['Sépia', '#4a3a28'], ['Blanc cassé', '#eef0f7'], ['Gris clair', '#c9ccd8']] as const) {
        textRow.append(dot(hex, label, hex === z.text, () => set({ text: hex })))
      }
      textRow.append(pickColor(z.text === 'auto' ? '#1d2033' : z.text, 'Autre couleur de texte…', (v) => saveZone(id, { text: v })))
      box.append(h('div', { class: 'tp-label', textContent: 'Couleur du texte : ' + zoneName(id).toLowerCase() }), textRow)
      const worst = worstContrast(z)
      const bad = worst !== null && worst < 4.5
      box.append(h('p', { class: bad ? 'tp-hint warn-text' : 'tp-hint',
        textContent: bad ? `⚠ Texte peu lisible sur ce fond (contraste ${worst.toFixed(1)}:1, il faut au moins 4,5:1) : choisis « Automatique » ou une autre couleur.`
          : id === 'notes' ? 'Le texte déjà coloré dans tes notes garde sa couleur. Le PDF et les partages restent sur fond blanc.'
            : 'Chaque réglage s’applique tout de suite. Maintiens « 👁 Voir derrière » pour regarder l’appli sans la fenêtre.' }))
    }
    if (had) [...box.querySelectorAll<HTMLElement>('[title]')].find((x) => x.title === had)?.focus()
  }
  render()
  return box
}
