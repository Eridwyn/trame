/**
 * 0.3.10 : fenêtre « Apparence » (thèmes tout prêts en vignettes, « à partir de ta couleur », mes thèmes, réglages
 * du texte repliés) et écran « Régler zone par zone » : on clique la partie de Trame à régler, un panneau sobre
 * à droite la règle en direct. Les réglages eux-mêmes sont dans backdrop.ts (zones) et themes.ts (fond, accent).
 */
import { h, dialog, toast } from './dom'
import { BAR_MODES, saveBar, savedBar } from './bar'
import { dress, ic } from '../icons/icon'
import { ctx } from '../editor/context'
import { FONTS, TEXT_SIZES, saveFonts, savedFont, savedSize, fontStack } from './fonts'
import {
  ACCENTS, BG_COLORS, TEXT_WIDTHS, contrast, hexRgb, saveTextWidth, saveTheme, savedAccent, savedBg, savedTextWidth, type Bg,
} from './themes'
import {
  BACK_GRADIENTS, KIND_LABEL, PRESETS, TEXTURES, ZONES, backColors, deleteMyTheme, deriveLook, effective, lookFrom, myThemes,
  resetLook, sameLook, saveLook, saveMyTheme, saveZone, savedLook, setZoneImage, shrinkImage, useMyTheme, zoneImage, zoneName,
  zoneText, applyLook, savedLink, saveLink, type Look, type Strength, type Zone, type ZoneId,
} from './backdrop'

/** Couleurs de liens proposées (en plus de « Auto » et d'une couleur libre). */
const LINK_COLORS: [string, string][] = [['#2563eb', 'Bleu'], ['#0e7490', 'Bleu canard'], ['#16a34a', 'Vert'], ['#ea580c', 'Orange'], ['#db2777', 'Rose'], ['#9333ea', 'Violet']]
const dark = () => matchMedia('(prefers-color-scheme: dark)').matches
const effBg = (bg: string): Exclude<Bg, 'auto'> => (bg === 'auto' ? (dark() ? 'dark' : 'light') : bg as Exclude<Bg, 'auto'>)
const SIDE: Record<Exclude<Bg, 'auto'>, string> = { light: '#eef0f7', dark: '#171a25', sepia: '#ece5d6', black: '#050507' }
const TEXT: Record<'light' | 'dark', string> = { light: '#1d2033', dark: '#e4e6f0' }
const accentHex = (a: string) => ACCENTS.find(([id]) => id === a)?.[2] ?? (/^#[0-9a-f]{6}$/i.test(a) ? a : '#4343bf')

/** Petite image d'un thème : barre de gauche, barre du haut, note, avec ses couleurs. */
function miniature(bg: string, accent: string, look: Look): HTMLElement {
  const base = BG_COLORS[effBg(bg)]
  const zoneBg = (id: ZoneId, fallback: string) => {
    const z = effective(look, id)
    return z.kind === 'color' ? z.color : z.kind === 'gradient' ? `linear-gradient(${z.angle}deg, ${z.color}, ${z.color2})` : z.kind === 'image' && zoneImage(id) ? `url("${zoneImage(id)}") center/cover` : fallback
  }
  const ink = (id: ZoneId) => zoneText(effective(look, id)) ?? TEXT[base.base]
  const lines = (n: number, color: string, acc?: string) => Array.from({ length: n }, (_, i) => {
    const l = h('i'); l.style.background = i === n - 1 && acc ? acc : color; if (i === n - 1 && acc) l.style.opacity = '.9'
    l.style.width = [70, 90, 60, 80, 40][i % 5] + '%'
    return l
  })
  const side = h('span', { class: 'mn-s' }, ...lines(4, ink('side'), undefined)); side.style.background = zoneBg('side', SIDE[effBg(bg)])
  const top = h('span', { class: 'mn-t' }); top.style.background = zoneBg('top', base.panel)
  const note = h('span', { class: 'mn-n' }, h('b'), ...lines(4, ink('notes'), accentHex(accent))); note.style.background = zoneBg('notes', base.bg)
  ;(note.firstChild as HTMLElement).style.background = ink('notes')
  const pill = h('em'); pill.style.background = accentHex(accent)
  side.prepend(pill)
  const m = h('span', { class: 'mn' }, side, h('span', { class: 'mn-m' }, top, note))
  m.setAttribute('aria-hidden', 'true')
  return m
}

// ------------------------------------------------------------------ fenêtre Apparence
/** Contenu de la fenêtre Apparence (aussi dans « Apparence rapide » du tableau de bord). */
export function themePicker(): HTMLElement {
  const box = h('div', { class: 'theme-pick ap' })
  let strength: Strength = 'barres'
  const render = () => {
    const had = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).title : null
    box.replaceChildren()
    const bg = savedBg(), acc = savedAccent(), look = savedLook()

    // mode
    const mode = seg('Mode', [['light', 'Clair'], ['auto', 'Auto'], ['dark', 'Sombre']], bg, (v) => { saveTheme(v as Bg, acc); render() })

    // thèmes tout prêts
    const grid = h('div', { class: 'ap-grid', role: 'radiogroup' })
    grid.setAttribute('aria-label', 'Thèmes')
    for (const p of PRESETS) {
      const on = bg === p.bg && acc === p.accent && sameLook(look, lookFrom(p.zones))
      const card = h('button', { type: 'button', class: 'ap-th' + (on ? ' on' : ''), title: 'Thème ' + p.name })
      card.setAttribute('role', 'radio'); card.setAttribute('aria-checked', String(on))
      card.append(miniature(p.bg, p.accent, lookFrom(p.zones)), h('span', { class: 'ap-nm' }, h('b', { textContent: p.name }), h('small', { textContent: p.sub })))
      card.onclick = () => { resetLook(); saveLook(lookFrom(p.zones)); saveTheme(p.bg, p.accent); render() }
      grid.append(card)
    }

    // à partir de ta couleur
    const seed = /^#/.test(acc) ? acc : accentHex(acc)
    const pick = h('input', { type: 'color', class: 'ap-seed', value: seed, title: 'Ta couleur' })
    pick.setAttribute('aria-label', 'Ta couleur')
    const apply = (c: string) => {
      const d = (bg === 'auto' ? dark() : bg === 'dark' || bg === 'black')
      for (const [id] of ZONES) setZoneImage(id, null)
      saveLook(deriveLook(c, strength, d)); saveTheme(bg === 'sepia' ? 'light' : bg, c)
    }
    pick.oninput = () => apply(pick.value.toLowerCase())
    pick.onchange = () => render()
    const str = seg('Intensité', [['leger', 'Léger'], ['barres', 'Barres'], ['partout', 'Partout']], strength, (v) => { strength = v as Strength; apply(pick.value.toLowerCase()); render() })
    const own = h('div', { class: 'ap-own' }, pick, h('div', { class: 'ap-own-t' }, h('b', { textContent: 'Ta couleur ' }, h('span', { class: 'ap-hex', textContent: seed.toUpperCase() })),
      h('p', { class: 'tp-hint', textContent: 'Trame en tire toutes les teintes : barres, fonds, cartes. Le texte reste lisible.' })), str)

    // mes thèmes
    const mine = myThemes()
    const mineGrid = h('div', { class: 'ap-grid' })
    for (const t of mine) {
      const on = bg === t.bg && acc === t.accent && sameLook(look, t.look)
      const card = h('button', { type: 'button', class: 'ap-th' + (on ? ' on' : ''), title: 'Remettre « ' + t.name + ' »' })
      card.append(miniature(t.bg, t.accent, t.look), h('span', { class: 'ap-nm' }, h('b', { textContent: t.name }), h('small', { textContent: 'à moi' })))
      card.onclick = () => { useMyTheme(t); saveTheme((['auto', 'light', 'dark', 'sepia', 'black'].includes(t.bg) ? t.bg : 'auto') as Bg, t.accent); render() }
      const del = h('button', { type: 'button', class: 'ap-del', textContent: '✕', title: 'Supprimer « ' + t.name + ' »' })
      del.setAttribute('aria-label', 'Supprimer le thème « ' + t.name + ' »')
      del.onclick = async () => {
        if (!(await dialog({ title: 'Supprimer ce thème ?', body: `« ${t.name} » sera retiré de « Mes thèmes ». L’apparence actuelle ne change pas.`, ok: 'Supprimer', danger: true }))) return
        deleteMyTheme(t.name); render()
      }
      mineGrid.append(h('div', { class: 'ap-mine' }, card, del))
    }

    // fond des notes : textures en un clic (le reste : couleur, dégradé, image, dans « zone par zone »)
    const nz = look.zones.notes
    const texRow = h('div', { class: 'ap-tex', role: 'radiogroup' })
    texRow.setAttribute('aria-label', 'Fond des notes')
    const texBtn = (on: boolean, label: string, bgCss: string, run: () => void) => {
      const b = h('button', { type: 'button', class: 'ap-t' + (on ? ' on' : ''), title: 'Fond des notes : ' + label.toLowerCase() })
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(on))
      const chip = h('span'); chip.style.background = bgCss
      b.append(chip, h('span', { textContent: label }))
      b.onclick = run
      return b
    }
    texRow.append(texBtn(nz.kind === 'none', 'Uni', 'var(--bg)', () => { saveZone('notes', { kind: 'none' }); render() }))
    for (const [tid, label, css] of TEXTURES) texRow.append(texBtn(nz.kind === 'texture' && nz.texture === tid, label, `${css({ s: 0.5, k: 1.4 })}, var(--bg)`, () => { saveZone('notes', { kind: 'texture', texture: tid }); render() }))
    const otherBg = h('button', { type: 'button', class: 'btn small ap-link', textContent: 'Couleur, dégradé ou image…', title: 'Régler le fond des notes (et du tableau de bord) zone par zone' })
    otherBg.onclick = () => { box.closest('.overlay')?.querySelector<HTMLButtonElement>('.dlg-btns .btn')?.click(); openZoneEditor('notes') }
    const zonesBtn = h('button', { type: 'button', class: 'btn', textContent: 'Régler zone par zone…', title: 'Choisir le fond et le texte de chaque partie de Trame, en cliquant dessus' })
    zonesBtn.onclick = () => { box.closest('.overlay')?.querySelector<HTMLButtonElement>('.dlg-btns .btn')?.click(); openZoneEditor() }
    const save = h('button', { type: 'button', class: 'btn', textContent: 'Enregistrer comme thème…', title: 'Garder l’apparence actuelle sous un nom' })
    save.onclick = async () => { if (await saveAsTheme()) render() }
    const reset = h('button', { type: 'button', class: 'btn ap-link', textContent: 'Revenir au thème d’origine', title: 'Couleurs d’origine de Trame (police, taille et largeur du texte gardées)' })
    reset.onclick = async () => { if (await resetAll()) render() }

    // intensité et taille de la texture des notes (mis à jour sans redessiner la fenêtre, pour garder le curseur en main)
    const texTune = h('div', { class: 'ap-tune' })
    if (nz.kind === 'texture') {
      const tune = (label: string, title: string, min: number, max: number, value: number, key: 'force' | 'size') => {
        const r = h('input', { type: 'range', min: String(min), max: String(max), step: '5', value: String(value), title })
        r.setAttribute('aria-label', title)
        r.oninput = () => saveZone('notes', { [key]: Number(r.value) })
        return h('label', { class: 'ze-slider' }, h('span', { textContent: label }), r)
      }
      texTune.append(tune('Intensité', 'Intensité de la texture des notes', 30, 200, nz.force, 'force'), tune('Taille', 'Taille du motif des notes', 50, 200, nz.size, 'size'))
    }

    box.append(mode,
      h('div', { class: 'tp-label', textContent: 'Thèmes' }), grid,
      h('div', { class: 'tp-label', textContent: 'À partir de ta couleur' }), own,
      h('div', { class: 'tp-label', textContent: 'Fond des notes' }), texRow, texTune, otherBg,
      h('div', { class: 'tp-label', textContent: 'Mes thèmes' }),
      mine.length ? mineGrid : h('p', { class: 'tp-hint', textContent: 'Règle Trame à ton goût, puis « Enregistrer comme thème » pour le remettre en un clic.' }),
      h('div', { class: 'ap-actions' }, zonesBtn, save, reset),
      textOptions(render))
    if (had) [...box.querySelectorAll<HTMLElement>('[title]')].find((x) => x.title === had)?.focus()
  }
  render()
  return box
}

/** « Apparence rapide » du tableau de bord : le mode et les thèmes, en petit ; le reste dans la fenêtre. */
export function quickPicker(): HTMLElement {
  const box = h('div', { class: 'theme-pick ap ap-quick' })
  const render = () => {
    box.replaceChildren()
    const bg = savedBg(), acc = savedAccent(), look = savedLook()
    const row = h('div', { class: 'ap-qrow', role: 'radiogroup' })
    row.setAttribute('aria-label', 'Thèmes')
    for (const p of PRESETS) {
      const on = bg === p.bg && acc === p.accent && sameLook(look, lookFrom(p.zones))
      const card = h('button', { type: 'button', class: 'ap-th' + (on ? ' on' : ''), title: 'Thème ' + p.name })
      card.setAttribute('role', 'radio'); card.setAttribute('aria-checked', String(on))
      card.append(miniature(p.bg, p.accent, lookFrom(p.zones)), h('span', { class: 'ap-nm' }, h('b', { textContent: p.name })))
      card.onclick = () => { resetLook(); saveLook(lookFrom(p.zones)); saveTheme(p.bg, p.accent); render() }
      row.append(card)
    }
    const more = h('button', { type: 'button', class: 'btn small', textContent: 'Tous les réglages…', title: 'Ouvrir la fenêtre Apparence' })
    more.onclick = () => openThemes()
    box.append(h('div', { class: 'ap-qhead' }, seg('Mode', [['light', 'Clair'], ['auto', 'Auto'], ['dark', 'Sombre']], bg, (v) => { saveTheme(v as Bg, acc); render() }), more), row)
  }
  render()
  return box
}

/** Choix exclusif sobre (boutons accolés). */
function seg(label: string, opts: [string, string][], cur: string, run: (v: string) => void): HTMLElement {
  const s = h('div', { class: 'ap-seg', role: 'radiogroup' })
  s.setAttribute('aria-label', label)
  for (const [v, l] of opts) {
    const b = h('button', { type: 'button', class: v === cur ? 'on' : '', textContent: l, title: label + ' : ' + l })
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(v === cur))
    b.onclick = () => run(v)
    s.append(b)
  }
  return s
}

/** Réglages fins, repliés : couleur des boutons et liens, taille, police et largeur du texte des notes. */
function textOptions(render: () => void): HTMLElement {
  const bg = savedBg(), acc = savedAccent()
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
  // couleur des liens des notes (cet appareil) : « Auto » = celle des boutons
  const lk = savedLink()
  const linkRow = h('div', { class: 'tp-row tp-acc', role: 'radiogroup' })
  linkRow.setAttribute('aria-label', 'Couleur des liens')
  const autoL = h('button', { type: 'button', class: 'tp-bg tp-w tp-lauto' + (lk === 'auto' ? ' on' : ''), textContent: 'Auto', title: 'Liens de la couleur des boutons' })
  autoL.setAttribute('role', 'radio'); autoL.setAttribute('aria-checked', String(lk === 'auto'))
  autoL.onclick = () => { saveLink('auto'); render() }
  linkRow.append(autoL)
  for (const [hex, label] of LINK_COLORS) {
    const dot = h('button', { type: 'button', class: 'tp-dot' + (hex === lk ? ' on' : ''), title: 'Liens : ' + label.toLowerCase() })
    dot.style.background = hex
    dot.setAttribute('role', 'radio'); dot.setAttribute('aria-checked', String(hex === lk)); dot.setAttribute('aria-label', 'Liens ' + label.toLowerCase())
    dot.onclick = () => { saveLink(hex); render() }
    linkRow.append(dot)
  }
  const lCustom = h('input', { type: 'color', class: 'tp-custom', title: 'Autre couleur de liens…', value: lk === 'auto' ? '#2563eb' : lk })
  lCustom.setAttribute('aria-label', 'Autre couleur de liens')
  if (lk !== 'auto' && !LINK_COLORS.some(([x]) => x === lk)) lCustom.classList.add('on')
  lCustom.oninput = () => saveLink(lCustom.value)
  lCustom.onchange = () => render()
  linkRow.append(lCustom)
  const fs = savedSize(), ff = savedFont(), tw = savedTextWidth()
  const choice = <T extends string>(cls: string, label: string, items: [T, string][], cur: T, ico: (id: T) => HTMLElement, run: (id: T) => void, help?: (id: T) => string) => {
    const row = h('div', { class: 'tp-row ' + cls, role: 'radiogroup' })
    row.setAttribute('aria-label', label)
    for (const [id, l] of items) {
      const b = h('button', { type: 'button', class: 'tp-bg tp-w' + (id === cur ? ' on' : ''), title: help?.(id) ?? label + ' : ' + l.toLowerCase() })
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(id === cur))
      b.append(ico(id), h('span', { textContent: l }))
      b.onclick = () => { run(id); render() }
      row.append(b)
    }
    return row
  }
  const aa = (style: (e: HTMLElement) => void) => { const i = h('span', { class: 'tp-fsico', textContent: 'Aa' }); i.setAttribute('aria-hidden', 'true'); style(i); return i }
  const sizeRow = choice('tp-fs', 'Taille du texte des notes', TEXT_SIZES.map(([id, l]) => [id, l] as [string, string]), fs,
    (id) => aa((i) => { const s = TEXT_SIZES.find(([x]) => x === id)![2]; i.style.fontSize = Math.round(15 * s * s) + 'px' }), (id) => saveFonts(ff, id as never))
  const fontRow = choice('tp-ff', 'Police des notes', FONTS.map(([id, l]) => [id, l] as [string, string]), ff, (id) => aa((i) => { i.style.fontFamily = fontStack(id as never) }), (id) => saveFonts(id as never, fs))
  const twRow = choice('tp-tw', 'Largeur du texte des notes', TEXT_WIDTHS.map(([w, l]) => [w, l] as [string, string]), tw,
    (w) => { const i = h('span', { class: 'tp-wico tp-wico-' + w }); i.setAttribute('aria-hidden', 'true'); return i }, (w) => saveTextWidth(w as never), (w) => TEXT_WIDTHS.find(([x]) => x === w)![2])
  const d = h('details', { class: 'ap-fold' }, h('summary', { textContent: 'Texte des notes, couleur des boutons et des liens, barre' }),
    h('div', { class: 'tp-label', textContent: 'Couleur des boutons' }), accRow,
    h('div', { class: 'tp-label', textContent: 'Couleur des liens dans les notes' }), linkRow,
    h('p', { class: 'tp-hint', textContent: 'Liens web et liens vers une note. Sur un fond sombre ou clair, Trame éclaircit ou fonce un peu la couleur s’il le faut pour qu’elle reste lisible.' }),
    h('div', { class: 'tp-label', textContent: 'Taille du texte des notes' }), sizeRow,
    h('div', { class: 'tp-label', textContent: 'Police du texte des notes' }), fontRow,
    h('p', { class: 'tp-hint', textContent: 'Pour un seul passage : sélectionne-le, puis le bouton Aa de la barre. Ce réglage-ci vaut pour cet appareil.' }),
    h('div', { class: 'tp-label', textContent: 'Largeur du texte des notes' }), twRow,
    h('p', { class: 'tp-hint', textContent: 'Si le sommaire n’a plus la place à côté du texte, il passe dans le bouton 📑 Sommaire.' }))
  d.append(h('div', { class: 'tp-label', textContent: 'Barre d’écriture (sur ordinateur)' }),
    choice('tp-bar', 'Barre d’écriture', BAR_MODES.map(([id, l]) => [id, l] as [string, string]), savedBar(),
      (id) => { const i = h('span', { innerHTML: ic(id === 'complete' ? 'justify' : 'bold') }); i.setAttribute('aria-hidden', 'true'); dress(i); return i }, (id) => saveBar(id as never), (id) => BAR_MODES.find(([x]) => x === id)![2]),
    h('p', { class: 'tp-hint', textContent: 'Légère : elle apparaît quand tu sélectionnes du texte, et / dans la note insère le reste. Complète : tous les boutons en haut. Au téléphone, la barre est en bas.' }))
  if (openFold) d.open = true
  d.addEventListener('toggle', () => { openFold = d.open })
  return d
}
let openFold = false

async function saveAsTheme(): Promise<boolean> {
  const name = (await dialog({ title: 'Enregistrer comme thème', body: 'Le fond, la couleur des boutons et toutes les zones (avec leurs images) sont gardés sous ce nom, sur cet appareil.', input: '', placeholder: 'Nom du thème (ex. Bureau, Soir…)', ok: 'Enregistrer' }))?.trim().slice(0, 60)
  if (!name) return false
  if (myThemes().some((t) => t.name === name) && !(await dialog({ title: 'Remplacer ?', body: `Un thème « ${name} » existe déjà : le remplacer par l’apparence actuelle ?`, ok: 'Remplacer' }))) return false
  if (!saveMyTheme(name, savedBg(), savedAccent())) return false
  toast('Thème « ' + name + ' » enregistré')
  return true
}
async function resetAll(): Promise<boolean> {
  if (!(await dialog({ title: 'Revenir au thème d’origine ?', body: 'Couleurs d’origine de Trame, toutes les zones remises comme au départ, images retirées. La police, la taille et la largeur du texte ne changent pas. Tes thèmes enregistrés restent dans « Mes thèmes ».', ok: 'Revenir à l’origine' }))) return false
  resetLook(); saveTheme('auto', 'indigo')
  return true
}

/** Fenêtre « Apparence » (depuis la palette ou les réglages). */
export function openThemes() {
  if (document.querySelector('.dlg .theme-pick') || document.querySelector('.ze')) return
  void dialog({ title: '🎨 Apparence', body: themePicker(), ok: 'Fermer', cancel: false, wide: true })
}

// ------------------------------------------------------------------ zone par zone
const ZONE_SEL: Record<ZoneId, string> = { side: '.side', top: '.topbar, .toolbar', notes: '#scroll', home: '#scroll', cards: '.widget', dlg: '' }
const COLORS: [string, string][] = [
  ['Blanc', '#ffffff'], ['Coquille', '#f4f1ea'], ['Brume', '#e9eef3'], ['Sauge', '#e6efe9'], ['Sable', '#ebe3d3'],
  ['Ardoise', '#2a3442'], ['Forêt', '#1f2b25'], ['Graphite', '#272c34'], ['Prune', '#2d2633'],
]
const TEXTS: [string, string][] = [['Encre', '#1d2033'], ['Gris foncé', '#3f4354'], ['Bleu nuit', '#1e3a5f'], ['Sépia', '#4a3a28'], ['Blanc cassé', '#eef0f7'], ['Gris clair', '#c9ccd8']]

/** Zone sous un élément de la page (null : rien à régler là). */
export function zoneAt(el: Element | null): ZoneId | null {
  if (!el) return null
  if (el.closest('.widget')) return 'cards'
  if (el.closest('.side')) return 'side'
  if (el.closest('.topbar, .toolbar')) return 'top'
  if (el.closest('#scroll')) return document.body.classList.contains('at-home') ? 'home' : 'notes'
  return null
}

/** Pastille de couleur (ou de dégradé). */
const sw = (hex: string, label: string, on: boolean, run: () => void) => {
  const d = h('button', { type: 'button', class: 'ze-sw' + (on ? ' on' : ''), title: label })
  d.style.background = hex
  d.setAttribute('aria-label', label); d.setAttribute('aria-pressed', String(on))
  d.onclick = run
  return d
}
/** Couleur libre : suivie pendant le choix (`on`), écran refait à la fin (`end`). */
const own = (value: string, label: string, on: (v: string) => void, end: () => void) => {
  const i = h('input', { type: 'color', class: 'ze-own', value, title: label })
  i.setAttribute('aria-label', label)
  i.oninput = () => on(i.value.toLowerCase())
  i.onchange = () => end()
  return i
}
/** Curseur avec son nom devant. */
const slider = (label: string, title: string, min: number, max: number, value: number, on: (v: number) => void) => {
  const r = h('input', { type: 'range', min: String(min), max: String(max), step: '5', value: String(value), title })
  r.setAttribute('aria-label', title)
  r.oninput = () => on(Number(r.value))
  return h('label', { class: 'ze-slider' }, h('span', { textContent: label }), r)
}

/** Réglages propres au genre de fond choisi : couleurs, dégradé, texture, image. */
function backPart(panel: HTMLElement, zone: ZoneId, z: Zone, set: (p: Partial<Zone>) => void, render: () => void) {
  if (z.kind === 'color') {
    const row = h('div', { class: 'ze-row' })
    for (const [l, hex] of COLORS) row.append(sw(hex, l, hex === z.color, () => set({ color: hex })))
    row.append(own(z.color, 'Autre couleur…', (v) => saveZone(zone, { color: v }), render))
    panel.append(row)
  } else if (z.kind === 'gradient') {
    const row = h('div', { class: 'ze-row' })
    for (const [l, c1, c2, a] of BACK_GRADIENTS) row.append(sw(`linear-gradient(${a}deg, ${c1}, ${c2})`, 'Dégradé ' + l, z.color === c1 && z.color2 === c2, () => set({ color: c1, color2: c2, angle: a })))
    const angle = h('select', { class: 'ze-sel', title: 'Sens du dégradé' },
      ...[[180, '↓ Haut en bas'], [90, '→ Gauche à droite'], [135, '↘ Diagonale'], [45, '↗ Montante']].map(([v, l]) => h('option', { value: String(v), textContent: String(l), selected: z.angle === v })))
    angle.setAttribute('aria-label', 'Sens du dégradé')
    angle.onchange = () => set({ angle: Number(angle.value) })
    panel.append(row, h('div', { class: 'ze-row' }, own(z.color, 'Première couleur', (v) => saveZone(zone, { color: v }), render), own(z.color2, 'Seconde couleur', (v) => saveZone(zone, { color2: v }), render), angle))
  } else if (z.kind === 'texture') {
    const row = h('div', { class: 'ze-row ze-tex' })
    for (const [tid, l, css] of TEXTURES) {
      const b = h('button', { type: 'button', class: 'ze-t' + (z.texture === tid ? ' on' : ''), title: 'Texture : ' + l })
      const chip = h('span'); chip.style.background = `${css({ s: 0.5, k: 1.4 })}, var(--t-bg)`
      b.append(chip, h('span', { textContent: l }))
      b.onclick = () => set({ texture: tid })
      row.append(b)
    }
    panel.append(row,
      slider('Intensité', 'Intensité de la texture (moins : plus discrète)', 30, 200, z.force, (v) => saveZone(zone, { force: v })),
      slider('Taille', 'Taille du motif', 50, 200, z.size, (v) => saveZone(zone, { size: v })))
  } else if (z.kind === 'image') {
    const img = zoneImage(zone)
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true })
    const choose = h('button', { type: 'button', class: 'btn small', textContent: img ? 'Changer d’image…' : 'Choisir une image…', title: 'Choisir une image sur cet appareil' })
    choose.onclick = () => file.click()
    file.onchange = async () => {
      const f = file.files?.[0]
      if (!f) return
      try { if (setZoneImage(zone, await shrinkImage(f))) applyLook() } catch { toast('Image illisible : essaie un JPEG ou un PNG.') }
      render()
    }
    const row = h('div', { class: 'ze-row' }, choose, file)
    if (img) {
      const del = h('button', { type: 'button', class: 'btn small', textContent: 'Retirer', title: 'Retirer l’image' })
      del.onclick = () => { setZoneImage(zone, null); set({ kind: 'none' }) }
      row.append(del)
    }
    panel.append(row)
    if (img) panel.append(slider('Voile', 'Voile sur l’image (plus fort : texte plus lisible)', 0, 85, z.veil, (v) => saveZone(zone, { veil: v })))
    panel.append(h('p', { class: 'tp-hint', textContent: 'L’image reste sur cet appareil, réduite pour ne pas l’alourdir.' }))
  } else if (z.kind === 'same') {
    panel.append(h('p', { class: 'tp-hint', textContent: 'La barre du haut prend le fond et le texte de la barre de gauche.' }))
  }
}

/** Écran « Régler zone par zone » : un panneau à droite, on clique la partie de Trame à régler. */
export function openZoneEditor(start: ZoneId = 'side') {
  if (document.querySelector('.ze')) return
  let zone: ZoneId = start
  let hover: ZoneId | null = null
  let allow = false
  const panel = h('aside', { class: 'ze', role: 'dialog' })
  panel.setAttribute('aria-label', 'Régler zone par zone')
  const mark = () => {
    document.querySelectorAll('.ze-on, .ze-hl').forEach((e) => e.classList.remove('ze-on', 'ze-hl'))
    const all = (id: ZoneId | null) => (id && ZONE_SEL[id] ? [...document.querySelectorAll(ZONE_SEL[id])] : [])
    all(zone).forEach((e) => e.classList.add('ze-on'))
    if (hover && hover !== zone) all(hover).forEach((e) => e.classList.add('ze-hl'))
  }
  const goHome = () => { if (!document.body.classList.contains('at-home')) { allow = true; document.getElementById('homeBtn')?.click(); allow = false } }
  /** Notes réglées depuis le tableau de bord : on ouvre la dernière note, sinon on ne verrait rien changer. */
  const goNote = () => {
    if (!document.body.classList.contains('at-home')) return
    let last: string | null = null
    try { last = localStorage.getItem('trame-last') } catch { /* rien */ }
    allow = true
    try { if (last) ctx.openNote(last); else document.querySelector<HTMLElement>('.side .note-item')?.click() } finally { allow = false }
    if (document.body.classList.contains('at-home')) toast('Ouvre une note pour voir son fond : il ne se voit pas sur le tableau de bord.', 5000)
  }
  const pickZone = (id: ZoneId) => { zone = id; if (id === 'home' || id === 'cards') goHome(); else if (id === 'notes') goNote(); render(); mark() }

  const render = () => {
    const had = panel.contains(document.activeElement) ? (document.activeElement as HTMLElement).title : null
    panel.replaceChildren()
    const look = savedLook()
    const z = look.zones[zone]
    const kinds = ZONES.find(([x]) => x === zone)![2]
    const set = (p: Partial<Zone>) => { saveZone(zone, p); render() }
    const close = h('button', { type: 'button', class: 'ze-x', textContent: '✕', title: 'Fermer' })
    close.setAttribute('aria-label', 'Fermer le réglage zone par zone')
    close.onclick = () => done()
    const chips = h('div', { class: 'ze-zones', role: 'tablist' })
    chips.setAttribute('aria-label', 'Zone')
    for (const [id, label] of ZONES) {
      const b = h('button', { type: 'button', class: id === zone ? 'on' : '', textContent: label, title: 'Régler : ' + label.toLowerCase() })
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(id === zone))
      const zz = look.zones[id]
      if (zz.kind !== 'none' || zz.text !== 'auto' || zz.alpha < 100) b.classList.add('set')
      b.onclick = () => pickZone(id)
      chips.append(b)
    }
    panel.append(h('div', { class: 'ze-head' }, h('div', {}, h('small', { textContent: 'Zone' }), h('h3', { textContent: zoneName(zone) })), close),
      h('p', { class: 'tp-hint', textContent: 'Clique une partie de Trame pour la régler, ou choisis-la ici :' }), chips)

    // fond
    panel.append(h('div', { class: 'tp-label', textContent: 'Fond' }), seg('Fond', kinds.map((k) => [k, k === 'none' ? 'Thème' : k === 'image' ? 'Image' : KIND_LABEL[k]] as [string, string]), z.kind, (v) => set({ kind: v as Zone['kind'] })))
    backPart(panel, zone, z, set, render)
    if (zone === 'cards') panel.append(slider('Opacité', 'Opacité des cartes (moins : le fond du tableau de bord se voit à travers)', 30, 100, z.alpha, (v) => saveZone('cards', { alpha: v })))
    if (zone === 'dlg') panel.append(h('p', { class: 'tp-hint', textContent: 'Se voit dans les fenêtres (comme « Apparence ») et les menus.' }))

    // texte
    if (z.kind !== 'same') {
      const choose = z.text !== 'auto'
      panel.append(h('div', { class: 'tp-label', textContent: 'Texte' }), seg('Couleur du texte', [['auto', 'Automatique'], ['own', 'Choisir']], choose ? 'own' : 'auto',
        (v) => set({ text: v === 'auto' ? 'auto' : (zoneText(z) ?? '#1d2033') })))
      if (choose) {
        const row = h('div', { class: 'ze-row' })
        for (const [l, hex] of TEXTS) row.append(sw(hex, l, hex === z.text, () => set({ text: hex })))
        row.append(own(z.text, 'Autre couleur de texte…', (v) => saveZone(zone, { text: v }), render))
        panel.append(row)
      }
      const bgs = backColors(effective(look, zone)), text = zoneText(effective(look, zone))
      if (bgs.length && text) {
        const c = Math.min(...bgs.map((x) => contrast(hexRgb(text), hexRgb(x))))
        const word = c >= 7 ? 'très lisible' : c >= 4.5 ? 'lisible' : 'peu lisible : choisis « Automatique » ou une autre couleur'
        panel.append(h('p', { class: 'tp-hint' + (c < 4.5 ? ' ze-bad' : ''), textContent: `Contraste ${c.toFixed(1).replace('.', ',')}:1 · ${word}` }))
      }
    }

    const saveB = h('button', { type: 'button', class: 'btn', textContent: 'Enregistrer comme thème…', title: 'Garder l’apparence actuelle sous un nom' })
    saveB.onclick = () => void saveAsTheme()
    const resetB = h('button', { type: 'button', class: 'btn ap-link', textContent: 'Revenir au thème d’origine', title: 'Couleurs d’origine de Trame' })
    resetB.onclick = async () => { if (await resetAll()) render() }
    const doneB = h('button', { type: 'button', class: 'btn primary', textContent: 'Terminé', title: 'Terminé' })
    doneB.onclick = () => done()
    panel.append(h('div', { class: 'ze-foot' }, saveB, resetB, doneB))
    if (had) [...panel.querySelectorAll<HTMLElement>('[title]')].find((x) => x.title === had)?.focus()
  }

  // les clics dans Trame choisissent la zone au lieu d'agir
  const outside = (e: Event) => {
    const t = e.target as Element
    return !allow && t instanceof Element && !t.closest('.ze, .overlay, #toast')
  }
  const onClick = (e: Event) => {
    if (!outside(e)) return
    e.preventDefault(); e.stopPropagation()
    if (e.type === 'click') { const id = zoneAt(e.target as Element); if (id) pickZone(id) }
  }
  const onOver = (e: Event) => { const id = outside(e) ? zoneAt(e.target as Element) : null; if (id !== hover) { hover = id; mark() } }
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.overlay')) { e.preventDefault(); done() } }
  const evs = ['click', 'mousedown', 'pointerdown', 'dblclick', 'contextmenu', 'auxclick'] as const
  for (const ev of evs) document.addEventListener(ev, onClick, true)
  document.addEventListener('mouseover', onOver, true)
  document.addEventListener('keydown', onKey, true)
  const done = () => {
    for (const ev of evs) document.removeEventListener(ev, onClick, true)
    document.removeEventListener('mouseover', onOver, true)
    document.removeEventListener('keydown', onKey, true)
    hover = null; zone = 'dlg'; mark()
    document.body.classList.remove('ze-mode')
    panel.remove()
  }
  document.body.classList.add('ze-mode')
  document.body.append(panel)
  if (start === 'home' || start === 'cards') goHome(); else if (start === 'notes') goNote()
  render(); mark()
  panel.querySelector<HTMLElement>('.ze-zones .on')?.focus()
}
