/**
 * Thèmes de couleur : un fond (clair, sombre, papier, nuit noire, ou celui du système) et une couleur d'accent
 * (boutons, liens, sélection). Réglage propre à chaque appareil (localStorage), comme avant.
 * L'accent par défaut (indigo) garde exactement les couleurs d'origine : rien n'est forcé tant qu'on n'a rien choisi.
 */
import { h, dialog, toast } from './dom'
import { FONTS, TEXT_SIZES, applyFonts, saveFonts, savedFont, savedSize, fontStack } from './fonts'
import { applyLook, backdropPicker, deleteMyTheme, myThemes, resetLook, saveMyTheme, useMyTheme } from './backdrop'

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
}

/** Bascule rapide clair ↔ sombre (garde l'accent). */
export function toggleDark() {
  const isDark = document.documentElement.dataset.theme === 'dark'
  saveTheme(isDark ? 'light' : 'dark', savedAccent())
}

// ------------------------------------------------------------------ choix
/** Le choix du thème, sur place : un clic = aperçu immédiat, « Fermer » garde. */
export function themePicker(): HTMLElement {
  const box = h('div', { class: 'theme-pick' })
  const render = () => {
    // le focus reste sur la pastille cliquée (même titre) après le nouveau rendu
    const had = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).title : null
    box.replaceChildren()
    const bg = savedBg(), acc = savedAccent()
    const bgRow = h('div', { class: 'tp-row', role: 'radiogroup' })
    bgRow.setAttribute('aria-label', 'Fond')
    for (const [b, label] of BGS) {
      const eff = b === 'auto' ? (dark() ? 'dark' : 'light') : b
      const sw = h('button', { type: 'button', class: 'tp-bg' + (b === bg ? ' on' : ''), title: label })
      sw.setAttribute('role', 'radio'); sw.setAttribute('aria-checked', String(b === bg))
      const c = BG_COLORS[eff]
      const chip = h('span', { class: 'tp-chip' + (b === 'auto' ? ' auto' : '') })
      chip.style.background = c.bg
      sw.append(chip, h('span', { textContent: label }))
      sw.onclick = () => { saveTheme(b, acc); render() }
      bgRow.append(sw)
    }
    const accRow = h('div', { class: 'tp-row tp-acc', role: 'radiogroup' })
    accRow.setAttribute('aria-label', 'Couleur d’accent')
    for (const [a, label, hex] of ACCENTS) {
      const dot = h('button', { type: 'button', class: 'tp-dot' + (a === acc ? ' on' : ''), title: label })
      dot.style.background = hex
      dot.setAttribute('role', 'radio'); dot.setAttribute('aria-checked', String(a === acc)); dot.setAttribute('aria-label', label)
      dot.onclick = () => { saveTheme(bg, a); render() }
      accRow.append(dot)
    }
    const custom = h('input', { type: 'color', class: 'tp-custom', title: 'Autre couleur…', value: /^#/.test(acc) ? acc : '#4343bf' })
    custom.setAttribute('aria-label', 'Autre couleur d’accent')
    if (/^#/.test(acc)) custom.classList.add('on')
    custom.oninput = () => saveTheme(bg, custom.value.toLowerCase())
    custom.onchange = () => render()
    accRow.append(custom)
    const tw = savedTextWidth()
    const twRow = h('div', { class: 'tp-row tp-tw', role: 'radiogroup' })
    twRow.setAttribute('aria-label', 'Largeur du texte des notes')
    for (const [w, label, help] of TEXT_WIDTHS) {
      const b = h('button', { type: 'button', class: 'tp-bg tp-w' + (w === tw ? ' on' : ''), title: help })
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(w === tw))
      const ico = h('span', { class: 'tp-wico tp-wico-' + w }); ico.setAttribute('aria-hidden', 'true')
      b.append(ico, h('span', { textContent: label }))
      b.onclick = () => { saveTextWidth(w); render() }
      twRow.append(b)
    }
    // taille et police de tout le texte des notes (sur cet appareil)
    const fs = savedSize(), ff = savedFont()
    const sizeRow = h('div', { class: 'tp-row tp-fs', role: 'radiogroup' })
    sizeRow.setAttribute('aria-label', 'Taille du texte des notes')
    for (const [id, label, scale] of TEXT_SIZES) {
      const b = h('button', { type: 'button', class: 'tp-bg tp-w' + (id === fs ? ' on' : ''), title: 'Texte des notes : ' + label.toLowerCase() })
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(id === fs))
      const ico = h('span', { class: 'tp-fsico', textContent: 'Aa' }); ico.setAttribute('aria-hidden', 'true')
      ico.style.fontSize = Math.round(15 * scale * scale) + 'px'
      b.append(ico, h('span', { textContent: label }))
      b.onclick = () => { saveFonts(ff, id); render() }
      sizeRow.append(b)
    }
    const fontRow = h('div', { class: 'tp-row tp-ff', role: 'radiogroup' })
    fontRow.setAttribute('aria-label', 'Police du texte des notes')
    for (const [id, label] of FONTS) {
      const b = h('button', { type: 'button', class: 'tp-bg tp-w' + (id === ff ? ' on' : ''), title: 'Police des notes : ' + label })
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(id === ff))
      const ico = h('span', { class: 'tp-fsico', textContent: 'Aa' }); ico.setAttribute('aria-hidden', 'true')
      ico.style.fontFamily = fontStack(id)
      b.append(ico, h('span', { textContent: label }))
      b.onclick = () => { saveFonts(id, fs); render() }
      fontRow.append(b)
    }
    box.append(h('div', { class: 'tp-label', textContent: 'Thème' }), bgRow, h('div', { class: 'tp-label', textContent: 'Couleur des boutons et des liens' }), accRow,
      h('div', { class: 'tp-label', textContent: 'Taille du texte des notes' }), sizeRow,
      h('div', { class: 'tp-label', textContent: 'Police du texte des notes' }), fontRow,
      h('p', { class: 'tp-hint', textContent: 'Pour un seul passage : sélectionne-le, puis le bouton Aa de la barre. Ce réglage-ci vaut pour cet appareil.' }),
      h('div', { class: 'tp-label', textContent: 'Largeur du texte des notes' }), twRow,
      h('p', { class: 'tp-hint', textContent: 'Si le sommaire n’a plus la place à côté du texte, il passe dans le bouton 📑 Sommaire.' }),
      backdropPicker(), myThemesPicker(render))
    if (had) [...box.querySelectorAll<HTMLElement>('[title]')].find((x) => x.title === had)?.focus()
  }
  render()
  return box
}

/** « Mes thèmes » : enregistrer le mélange actuel sous un nom, le remettre en un clic, revenir au thème d'origine. */
function myThemesPicker(rerender: () => void): HTMLElement {
  const box = h('div', { class: 'bd-pick mt-pick' })
  const list = myThemes()
  const row = h('div', { class: 'mt-row' })
  for (const t of list) {
    const use = h('button', { type: 'button', textContent: t.name, title: 'Remettre le thème « ' + t.name + ' »' })
    use.onclick = () => { useMyTheme(t); saveTheme(BGS.some(([b]) => b === t.bg) ? t.bg as Bg : 'auto', t.accent); rerender(); toast('Thème « ' + t.name + ' » remis') }
    const del = h('button', { type: 'button', class: 'mt-del', textContent: '✕', title: 'Supprimer le thème « ' + t.name + ' »' })
    del.setAttribute('aria-label', 'Supprimer le thème « ' + t.name + ' »')
    del.onclick = async () => {
      if (!(await dialog({ title: 'Supprimer ce thème ?', body: `« ${t.name} » sera retiré de « Mes thèmes ». L’apparence actuelle ne change pas.`, ok: 'Supprimer', danger: true }))) return
      deleteMyTheme(t.name); rerender()
    }
    row.append(h('span', { class: 'mt-item' }, use, del))
  }
  const save = h('button', { type: 'button', class: 'btn small', textContent: '💾 Enregistrer ce mélange…', title: 'Enregistrer l’apparence actuelle sous un nom' })
  save.onclick = async () => {
    const name = (await dialog({ title: 'Enregistrer ce thème', body: 'Le fond, la couleur des boutons et toutes les zones (avec leurs images) sont gardés sous ce nom, sur cet appareil.', input: '', placeholder: 'Nom du thème (ex. Bureau, Soir…)', ok: 'Enregistrer' }))?.trim().slice(0, 60)
    if (!name) return
    if (myThemes().some((t) => t.name === name) && !(await dialog({ title: 'Remplacer ?', body: `Un thème « ${name} » existe déjà : le remplacer par l’apparence actuelle ?`, ok: 'Remplacer' }))) return
    if (saveMyTheme(name, savedBg(), savedAccent())) { toast('Thème « ' + name + ' » enregistré'); rerender() }
  }
  const reset = h('button', { type: 'button', class: 'btn small', textContent: '↺ Revenir au thème d’origine', title: 'Thème « Comme le système », couleur d’origine, toutes les zones sur « Thème » (police, taille et largeur du texte gardées)' })
  reset.onclick = async () => {
    if (!(await dialog({ title: 'Revenir au thème d’origine ?', body: 'Couleurs d’origine de Trame, toutes les zones remises sur « Thème », images retirées. La police, la taille et la largeur du texte ne changent pas. Tes thèmes enregistrés restent dans « Mes thèmes ».', ok: 'Revenir à l’origine' }))) return
    resetLook(); saveTheme('auto', 'indigo'); rerender()
  }
  box.append(h('div', { class: 'tp-label', textContent: 'Mes thèmes' }),
    list.length ? row : h('p', { class: 'tp-hint', textContent: 'Aucun pour l’instant : règle les couleurs à ton goût, puis enregistre le mélange pour le remettre en un clic.' }),
    h('div', { class: 'tp-row' }, save, reset))
  return box
}

/** Fenêtre « Thème » (depuis la palette ou les réglages). */
export function openThemes() {
  // une seule fenêtre « Thème » (le sélecteur replié du tableau de bord, lui, ne compte pas)
  if (document.querySelector('.dlg .theme-pick')) return
  const body = themePicker()
  void dialog({ title: '🎨 Apparence : couleurs et texte', body, ok: 'Fermer', cancel: false })
  // aperçu en direct : voile plus léger, et « 👁 Voir derrière » (maintenu) efface la fenêtre
  const ov = body.closest('.overlay')
  if (!ov) return
  ov.classList.add('ov-see')
  const peek = h('button', { type: 'button', class: 'btn small', textContent: '👁 Voir derrière', title: 'Maintiens pour voir l’appli sans la fenêtre' })
  const on = (e: Event) => { e.preventDefault(); ov.classList.add('ov-peek') }
  const off = () => ov.classList.remove('ov-peek')
  peek.addEventListener('pointerdown', on)
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) peek.addEventListener(ev, off)
  peek.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') on(e) })
  peek.addEventListener('keyup', off)
  peek.addEventListener('click', (e) => e.preventDefault())
  body.prepend(h('div', { class: 'tp-row bd-peek' }, peek))
}
