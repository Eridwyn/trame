/**
 * 0.3.10 : fond de la zone des notes (couleur unie, dégradé ou texture) et couleur du texte par défaut.
 * Réglage propre à chaque appareil (localStorage), comme le thème. Rien n'est écrit dans les notes : le texte
 * déjà coloré à la main garde sa couleur, le PDF et les partages gardent leur fond blanc.
 * Sans réglage (« Thème »), rien ne change : les couleurs d'origine du thème s'appliquent.
 */
import { h } from './dom'
import { contrast, hexRgb } from './themes'

export type BackKind = 'none' | 'color' | 'gradient' | 'texture'
export interface Backdrop {
  kind: BackKind
  /** couleur unie, ou première couleur du dégradé */
  color: string
  /** seconde couleur du dégradé */
  color2: string
  /** sens du dégradé, en degrés */
  angle: number
  texture: string
  /** couleur du texte par défaut : 'auto' (lisible sur le fond), ou #rrggbb */
  text: string
}
export const BACK_DEFAULT: Backdrop = { kind: 'none', color: '#fdf6e3', color2: '#e0ecff', angle: 135, texture: 'grille', text: 'auto' }

/** Couleurs unies toutes prêtes (douces : le texte reste lisible). */
export const BACK_COLORS: [string, string][] = [
  ['Crème', '#fdf6e3'], ['Menthe', '#e8f5ec'], ['Ciel', '#e6f0fb'], ['Lavande', '#efeafb'], ['Pêche', '#fde9df'],
  ['Gris perle', '#eceef2'], ['Ardoise', '#1f2733'], ['Nuit bleue', '#0f1b2d'], ['Forêt', '#142219'],
]
/** Dégradés tout prêts : [nom, couleur 1, couleur 2, angle]. */
export const BACK_GRADIENTS: [string, string, string, number][] = [
  ['Aube', '#fdf6e3', '#fde2e4', 135], ['Lagon', '#e0f7f4', '#e0ecff', 135], ['Prairie', '#f1f8e9', '#e3f2fd', 160],
  ['Lavande', '#f3e8ff', '#e0ecff', 135], ['Crépuscule', '#1e1b3a', '#0f2a3d', 160], ['Abysse', '#0b1320', '#16263d', 180],
]
const ink = (a: number) => `color-mix(in srgb, var(--text) ${a}%, transparent)`
/** Textures : dessinées en CSS avec la couleur du texte (elles suivent le thème clair ou sombre, et le fond). */
export const TEXTURES: [id: string, label: string, css: () => string][] = [
  ['grille', 'Quadrillage', () => `linear-gradient(${ink(7)} 1px, transparent 1px) 0 0/22px 22px, linear-gradient(90deg, ${ink(7)} 1px, transparent 1px) 0 0/22px 22px`],
  ['points', 'Points', () => `radial-gradient(${ink(14)} 1.1px, transparent 1.4px) 0 0/18px 18px`],
  ['cahier', 'Lignes de cahier', () => `linear-gradient(${ink(9)} 1px, transparent 1px) 0 0/100% 28px`],
  ['diagonales', 'Diagonales', () => `repeating-linear-gradient(45deg, ${ink(5)} 0 1px, transparent 1px 12px)`],
  ['papier', 'Papier', () => `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .5 0 0 0 0 .45 0 0 0 0 .35 0 0 0 .09 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>')}")`],
  ['plan', 'Plan (blueprint)', () => `linear-gradient(${ink(11)} 1px, transparent 1px) 0 0/88px 88px, linear-gradient(90deg, ${ink(11)} 1px, transparent 1px) 0 0/88px 88px, linear-gradient(${ink(5)} 1px, transparent 1px) 0 0/22px 22px, linear-gradient(90deg, ${ink(5)} 1px, transparent 1px) 0 0/22px 22px`],
]

const KEY = 'trame-fond'
const HEX = /^#[0-9a-f]{6}$/i
export function savedBackdrop(): Backdrop {
  let v: Partial<Backdrop> = {}
  try { v = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {} } catch { /* illisible : par défaut */ }
  const b = { ...BACK_DEFAULT }
  if (['none', 'color', 'gradient', 'texture'].includes(v.kind as string)) b.kind = v.kind as BackKind
  if (typeof v.color === 'string' && HEX.test(v.color)) b.color = v.color
  if (typeof v.color2 === 'string' && HEX.test(v.color2)) b.color2 = v.color2
  if (Number.isFinite(v.angle)) b.angle = Math.round(Math.min(360, Math.max(0, v.angle as number)))
  if (TEXTURES.some(([t]) => t === v.texture)) b.texture = v.texture as string
  if (v.text === 'auto' || (typeof v.text === 'string' && HEX.test(v.text))) b.text = v.text
  return b
}

/** Couleurs de fond « vues » par le texte (pour choisir ou vérifier la couleur du texte) ; vide = celles du thème. */
export function backColors(b: Backdrop): string[] {
  return b.kind === 'color' ? [b.color] : b.kind === 'gradient' ? [b.color, b.color2] : []
}
/** Texte lisible sur ces fonds : presque noir ou presque blanc, celui qui contraste le mieux. */
export function autoText(bgs: string[]): string {
  const dark = '#1d2033', light = '#eef0f7'
  const worst = (c: string) => Math.min(...bgs.map((x) => contrast(hexRgb(c), hexRgb(x))))
  return worst(dark) >= worst(light) ? dark : light
}
/** Contraste le plus faible du texte sur le fond (null : fond du thème, déjà réglé pour être lisible). */
export function worstContrast(b: Backdrop): number | null {
  const bgs = backColors(b)
  if (!bgs.length || b.text === 'auto') return null
  return Math.min(...bgs.map((x) => contrast(hexRgb(b.text), hexRgb(x))))
}

/** Valeur CSS `background` du fond choisi (null : celui du thème). */
export function backgroundCss(b: Backdrop): string | null {
  if (b.kind === 'color') return b.color
  if (b.kind === 'gradient') return `linear-gradient(${b.angle}deg, ${b.color}, ${b.color2}) fixed`
  if (b.kind === 'texture') return `${TEXTURES.find(([t]) => t === b.texture)![2]()}, var(--bg)`
  return null
}

/** Applique le réglage : variables --note-bg et --note-text sur <html> (rien quand c'est le réglage d'origine). */
export function applyBackdrop(b: Backdrop = savedBackdrop()) {
  const root = document.documentElement
  const bg = backgroundCss(b)
  if (bg) root.style.setProperty('--note-bg', bg); else root.style.removeProperty('--note-bg')
  if (bg) root.dataset.noteBg = b.kind; else delete root.dataset.noteBg
  const bgs = backColors(b)
  const text = b.text !== 'auto' ? b.text : bgs.length ? autoText(bgs) : null
  if (text) root.style.setProperty('--note-text', text); else root.style.removeProperty('--note-text')
  // sur un fond sombre choisi dans un thème clair (ou l'inverse), les couleurs « atténuées » suivent le texte
  if (text) root.dataset.noteInk = autoText([text]) === '#1d2033' ? 'dark' : 'light'
  else delete root.dataset.noteInk
}
export function saveBackdrop(b: Backdrop) {
  try { localStorage.setItem(KEY, JSON.stringify(b)) } catch { /* plein : appliqué pour cette fois */ }
  applyBackdrop(b)
}

/** Partie « Fond des notes » et « Couleur du texte » de la fenêtre Apparence. */
export function backdropPicker(): HTMLElement {
  const box = h('div', { class: 'bd-pick' })
  const render = () => {
    const had = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).title : null
    box.replaceChildren()
    const b = savedBackdrop()
    const set = (p: Partial<Backdrop>) => { saveBackdrop({ ...savedBackdrop(), ...p }); render() }
    const radio = (on: boolean, title: string, label: string, swatch: string | null, run: () => void, cls = '') => {
      const btn = h('button', { type: 'button', class: 'tp-bg tp-w ' + cls + (on ? ' on' : ''), title })
      btn.setAttribute('role', 'radio'); btn.setAttribute('aria-checked', String(on))
      const chip = h('span', { class: 'tp-chip bd-chip' })
      if (swatch) chip.style.background = swatch
      btn.append(chip, h('span', { textContent: label }))
      btn.onclick = run
      return btn
    }
    // type de fond
    const kinds = h('div', { class: 'tp-row', role: 'radiogroup' })
    kinds.setAttribute('aria-label', 'Type de fond des notes')
    const kindList: [BackKind, string, string | null][] = [
      ['none', 'Thème', 'var(--bg)'], ['color', 'Couleur', b.color],
      ['gradient', 'Dégradé', `linear-gradient(${b.angle}deg, ${b.color}, ${b.color2})`],
      ['texture', 'Texture', `${TEXTURES.find(([t]) => t === b.texture)![2]()}, var(--bg)`],
    ]
    for (const [k, label, sw] of kindList) kinds.append(radio(b.kind === k, 'Fond des notes : ' + label.toLowerCase(), label, sw, () => set({ kind: k })))
    box.append(h('div', { class: 'tp-label', textContent: 'Fond des notes' }), kinds)

    const pickColor = (value: string, label: string, on: (v: string) => void) => {
      const i = h('input', { type: 'color', class: 'tp-custom', title: label, value })
      i.setAttribute('aria-label', label)
      i.oninput = () => { on(i.value.toLowerCase()) }
      i.onchange = () => render()
      return i
    }
    if (b.kind === 'color') {
      const row = h('div', { class: 'tp-row tp-acc', role: 'radiogroup' })
      row.setAttribute('aria-label', 'Couleur du fond')
      for (const [label, hex] of BACK_COLORS) {
        const dot = h('button', { type: 'button', class: 'tp-dot bd-dot' + (hex === b.color ? ' on' : ''), title: label })
        dot.style.background = hex
        dot.setAttribute('role', 'radio'); dot.setAttribute('aria-checked', String(hex === b.color)); dot.setAttribute('aria-label', label)
        dot.onclick = () => set({ color: hex })
        row.append(dot)
      }
      row.append(pickColor(b.color, 'Autre couleur de fond…', (v) => saveBackdrop({ ...savedBackdrop(), color: v })))
      box.append(row)
    } else if (b.kind === 'gradient') {
      const row = h('div', { class: 'tp-row', role: 'radiogroup' })
      row.setAttribute('aria-label', 'Dégradés tout prêts')
      for (const [label, c1, c2, a] of BACK_GRADIENTS) {
        const on = b.color === c1 && b.color2 === c2 && b.angle === a
        row.append(radio(on, 'Dégradé ' + label, label, `linear-gradient(${a}deg, ${c1}, ${c2})`, () => set({ color: c1, color2: c2, angle: a })))
      }
      const angle = h('select', { title: 'Sens du dégradé' },
        ...[[180, '↓ De haut en bas'], [90, '→ De gauche à droite'], [135, '↘ En diagonale'], [45, '↗ Diagonale montante']].map(([v, l]) => h('option', { value: String(v), textContent: String(l), selected: b.angle === v })))
      angle.setAttribute('aria-label', 'Sens du dégradé')
      angle.onchange = () => set({ angle: Number(angle.value) })
      const own = h('div', { class: 'tp-row bd-own' },
        h('span', { class: 'tp-hint', textContent: 'Tes couleurs :' }),
        pickColor(b.color, 'Première couleur du dégradé', (v) => saveBackdrop({ ...savedBackdrop(), color: v })),
        pickColor(b.color2, 'Seconde couleur du dégradé', (v) => saveBackdrop({ ...savedBackdrop(), color2: v })),
        angle)
      box.append(row, own)
    } else if (b.kind === 'texture') {
      const row = h('div', { class: 'tp-row', role: 'radiogroup' })
      row.setAttribute('aria-label', 'Texture du fond')
      for (const [id, label, css] of TEXTURES) row.append(radio(b.texture === id, 'Texture : ' + label, label, `${css()}, var(--bg)`, () => set({ texture: id })))
      box.append(row, h('p', { class: 'tp-hint', textContent: 'Les textures prennent la couleur du thème : elles marchent en clair comme en sombre.' }))
    }

    // couleur du texte par défaut
    const textRow = h('div', { class: 'tp-row tp-acc', role: 'radiogroup' })
    textRow.setAttribute('aria-label', 'Couleur du texte des notes')
    const auto = h('button', { type: 'button', class: 'btn small' + (b.text === 'auto' ? ' on' : ''), textContent: 'Automatique', title: 'Couleur du thème, ou la plus lisible sur le fond choisi' })
    auto.setAttribute('role', 'radio'); auto.setAttribute('aria-checked', String(b.text === 'auto'))
    auto.onclick = () => set({ text: 'auto' })
    textRow.append(auto)
    for (const [label, hex] of [['Encre', '#1d2033'], ['Gris foncé', '#3f4354'], ['Bleu nuit', '#1e3a5f'], ['Sépia', '#4a3a28'], ['Blanc cassé', '#eef0f7'], ['Gris clair', '#c9ccd8']] as const) {
      const dot = h('button', { type: 'button', class: 'tp-dot bd-dot' + (hex === b.text ? ' on' : ''), title: label })
      dot.style.background = hex
      dot.setAttribute('role', 'radio'); dot.setAttribute('aria-checked', String(hex === b.text)); dot.setAttribute('aria-label', label)
      dot.onclick = () => set({ text: hex })
      textRow.append(dot)
    }
    textRow.append(pickColor(b.text === 'auto' ? '#1d2033' : b.text, 'Autre couleur de texte…', (v) => saveBackdrop({ ...savedBackdrop(), text: v })))
    box.append(h('div', { class: 'tp-label', textContent: 'Couleur du texte des notes' }), textRow)
    const worst = worstContrast(b)
    box.append(h('p', { class: worst !== null && worst < 4.5 ? 'tp-hint warn-text' : 'tp-hint',
      textContent: worst !== null && worst < 4.5
        ? `⚠ Texte peu lisible sur ce fond (contraste ${worst.toFixed(1)}:1, il faut au moins 4,5:1) : choisis « Automatique » ou une autre couleur.`
        : 'Le texte que tu as déjà coloré dans tes notes garde sa couleur. Réglage propre à cet appareil ; le PDF et les partages restent sur fond blanc.' }))
    if (had) [...box.querySelectorAll<HTMLElement>('[title]')].find((x) => x.title === had)?.focus()
  }
  render()
  return box
}
