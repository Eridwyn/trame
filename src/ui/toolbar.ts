/**
 * Barre d'outils de l'éditeur + barres contextuelles (tableau, image/dessin).
 * Chaque bouton est décrit une fois : son action et quand il est « actif ».
 */
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { h, dialog, toast } from './dom'
import { pickFiles, insertFiles, importPdf } from '../editor/editor'
import { ctx } from '../editor/context'
import { insertNewDrawing, leaveDrawing } from '../editor/place-drawing'
import { ytId } from '../editor/views'
import { openTools } from '../tools/panel'
import { isModern, tableMenu } from '../editor/table/menus'
import { newTable, sizePicker } from '../editor/table/size'
import { alignCells, cellsAlign } from '../editor/table-align'
import { isOn, onModules, type ModuleId } from '../modules/modules'
import { openCommandes } from '../modules/ui'
import { toggleSecret } from '../secret/act'
import { inkBlurred } from '../secret/ink'
import { zonesOf } from '../secret/zones'
import { spotHere } from '../secret/view'
import { MARK } from '../secret/words'
import { letter, ctrlKey, headingKey } from './keys'
import { openShortcuts } from './shortcuts'
import { closeAI } from './lazy'
import { textMenu } from './textmenu'
import { dress, ic, refreshIcon } from '../icons/icon'
import type { IconName } from '../icons/drawings'
import { wireBar, type Part, type Zone } from './bar'
import { insertMenu, wireSlash, type Insert } from './insert'

export const HL_COLORS = ['#fde68a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#fed7aa']
export const FG_COLORS = ['#000000', '#ffffff', '#dc2626', '#ea580c', '#16a34a', '#2563eb', '#9333ea']
export const CELL_COLORS = ['#fef3c7', '#dcfce7', '#dbeafe', '#fce7f3', '#ffedd5', '#f3f4f6']

interface Btn {
  /** icône brodée, ou texte du bouton */ ic?: IconName; label?: string
  /** nom court : grille du téléphone, menu « / » */ name?: string
  /** où va le bouton quand la barre n'est pas complète (bar.ts) ; sans rien : avec « tout le reste » */ zone?: Zone[]
  /** autres mots qui le trouvent dans le menu « / » */ words?: string
  title: string; run: (e: Editor, by: HTMLElement) => unknown; active?: (e: Editor) => boolean; enabled?: (e: Editor) => boolean; cls?: string; /** module qui fournit ce bouton */ mod?: ModuleId; /** seulement pour un tableau à l'ancien (ou au nouvel) aspect */ only?: 'old' | 'new'
}
type Item = Btn | '|' | HTMLElement

const c = (e: Editor) => e.chain().focus()
/** « Effacer la mise en forme » : tout, sauf le flou, qui n'en est pas une (il a son bouton, et sa vérification) */
const clearStyle = (e: Editor) => c(e).command(({ tr, state }) => {
  for (const r of tr.selection.ranges) for (const t of Object.values(state.schema.marks)) if (t.name !== MARK) tr.removeMark(r.$from.pos, r.$to.pos, t)
  return true
}).run()

function blockSelect(editor: Editor) {
  const s = h('select', { class: 'tb-select', title: 'Style du paragraphe (Ctrl+Maj+1 … 4, Ctrl+Maj+0)' })
  s.setAttribute('aria-label', 'Style du paragraphe')
  const opts: [string, string][] = [['p', 'Texte'], ['h1', 'Titre 1'], ['h2', 'Titre 2'], ['h3', 'Titre 3'], ['h4', 'Titre 4'], ['code', 'Code']]
  for (const [v, t] of opts) s.append(h('option', { value: v, textContent: t }))
  s.onchange = () => {
    const v = s.value
    if (v === 'p') c(editor).setParagraph().run()
    else if (v === 'code') c(editor).toggleCodeBlock().run()
    else c(editor).toggleHeading({ level: +v[1] as 1 | 2 | 3 | 4 }).run()
  }
  const sync = () => {
    s.value = editor.isActive('codeBlock') ? 'code' : ([1, 2, 3, 4].map((l) => (editor.isActive('heading', { level: l }) ? 'h' + l : '')).find(Boolean) || 'p')
  }
  return { el: s, sync }
}

/** Nom français des couleurs proposées (lecteur d'écran, info-bulle) à la place du code hexadécimal. */
export const COLOR_NAMES: Record<string, string> = {
  '#fde68a': 'Jaune', '#bbf7d0': 'Vert', '#bfdbfe': 'Bleu', '#fbcfe8': 'Rose', '#fed7aa': 'Orange',
  '#000000': 'Noir', '#ffffff': 'Blanc',
  '#dc2626': 'Rouge', '#ea580c': 'Orange', '#16a34a': 'Vert', '#2563eb': 'Bleu', '#9333ea': 'Violet',
  '#fef3c7': 'Jaune pâle', '#dcfce7': 'Vert pâle', '#dbeafe': 'Bleu pâle', '#fce7f3': 'Rose pâle', '#ffedd5': 'Orange pâle', '#f3f4f6': 'Gris pâle',
}

/** Couleurs à soi d'une palette (cet appareil), la plus récente d'abord, 10 au plus. */
const MINE_KEY = (cls: string) => 'trame-mes-couleurs-' + cls
export function myColors(cls: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(MINE_KEY(cls)) || '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x)).slice(0, 10) : []
  } catch { return [] }
}
export function saveMyColors(cls: string, list: string[]) {
  try { localStorage.setItem(MINE_KEY(cls), JSON.stringify(list.slice(0, 10))) } catch { /* plein : pas gardée */ }
}

/**
 * Bouton + palette de couleurs. La palette est en `position:fixed`, placée sous le bouton à l'ouverture :
 * sur téléphone la rangée d'outils défile (overflow), une palette en `absolute` y serait coupée.
 * Souris : `mousedown` + preventDefault garde la sélection du texte ; clavier : `click` (Entrée, Espace).
 * Échap referme et rend le focus au bouton.
 */
export function palette(label: string, title: string, colors: string[], apply: (col: string | null) => void, cls: string, quick = false, noneLabel = 'Aucune') {
  const wrap = h('span', { class: 'tb-pal ' + cls + (quick ? ' quick' : '') })
  // « quick » : le bouton applique tout de suite la dernière couleur utilisée, ▾ ouvre la palette
  const KEY = 'trame-pal-' + cls
  let last = (quick && localStorage.getItem(KEY)) || colors[0]
  const now = quick ? h('button', { type: 'button', innerHTML: label }) : null
  const swatch = () => { const sw = now?.firstElementChild as HTMLElement | null; if (sw) { sw.style.setProperty('--pal-last', last); refreshIcon(sw) } }
  if (now) {
    const say = () => { const n = COLOR_NAMES[last.toLowerCase()] ?? last; now.title = `${title} (${n})`; now.setAttribute('aria-label', `${title} en ${n}`) }
    say(); swatch()
    now.onmousedown = (e) => e.preventDefault() // garde la sélection du texte
    now.onclick = () => apply(last)
    now.addEventListener('pal-last', say)
  }
  const main = h('button', { type: 'button', innerHTML: quick ? '▾' : label, title: quick ? `Autres couleurs (${title.toLowerCase()})` : title, class: quick ? 'pal-open' : '' })
  main.setAttribute('aria-label', quick ? `Choisir la couleur : ${title.toLowerCase()}` : title)
  main.setAttribute('aria-haspopup', 'true')
  main.setAttribute('aria-expanded', 'false')
  const pal = h('div', { class: 'pal' })
  pal.setAttribute('role', 'group')
  pal.setAttribute('aria-label', title)
  const isOpen = () => pal.classList.contains('open')
  const close = (focus = false) => {
    if (!isOpen()) return
    pal.classList.remove('open')
    main.setAttribute('aria-expanded', 'false')
    removeEventListener('resize', onMove); removeEventListener('scroll', onMove, true)
    if (focus) main.focus()
  }
  const place = () => {
    const r = main.getBoundingClientRect()
    const w = pal.offsetWidth, hh = pal.offsetHeight
    pal.style.left = Math.max(4, Math.min(r.left, innerWidth - w - 4)) + 'px'
    // sous le bouton, ou au-dessus s'il n'y a pas la place
    pal.style.top = (r.bottom + hh + 4 > innerHeight && r.top - hh - 4 > 0 ? r.top - hh - 4 : r.bottom + 4) + 'px'
  }
  // défilement de la page ou de la rangée, fenêtre redimensionnée : la palette suit son bouton
  const onMove = () => { if (isOpen()) place() }
  const open = () => {
    pal.classList.add('open')
    main.setAttribute('aria-expanded', 'true')
    place()
    addEventListener('resize', onMove); addEventListener('scroll', onMove, true)
  }
  main.onclick = () => { if (isOpen()) close(); else open() }
  main.onkeydown = (e) => { if (e.key === 'ArrowDown' && !isOpen()) { e.preventDefault(); open(); pal.querySelector('button')?.focus() } }
  const remember = (col: string | null) => {
    if (!quick || !col) return
    last = col
    localStorage.setItem(KEY, col)
    swatch(); now?.dispatchEvent(new Event('pal-last'))
  }
  const use = (col: string | null) => { apply(col); remember(col); close() }
  const pick = (b: HTMLElement, col: string | null) => {
    // souris : avant que le bouton ne prenne le focus (sélection gardée) ; clavier : au clic
    b.onmousedown = (e) => { e.preventDefault(); use(col) }
    b.onclick = (e) => { if (e.detail === 0) use(col) } // detail 0 : Entrée / Espace, pas un clic souris
  }
  const swatchBtn = (col: string, name: string) => {
    const b = h('button', { type: 'button', title: name, class: 'pal-sw' })
    b.setAttribute('aria-label', name)
    b.style.background = col
    pick(b, col)
    return b
  }
  for (const col of colors) pal.append(swatchBtn(col, COLOR_NAMES[col.toLowerCase()] ?? col))
  // « aucune couleur » : un vrai bouton avec son libellé (le ∅ seul ne se voyait pas)
  const noneTitle = noneLabel === 'Auto' ? 'Couleur automatique (celle du thème)' : 'Aucune couleur'
  const none = h('button', { type: 'button', class: 'pal-none', textContent: noneLabel, title: noneTitle })
  none.setAttribute('aria-label', noneTitle)
  pick(none, null)
  pal.append(none)
  const custom = h('input', { type: 'color', title: 'Autre couleur (gardée dans « Mes couleurs »)' })
  custom.setAttribute('aria-label', 'Autre couleur')
  if (quick) custom.value = /^#[0-9a-f]{6}$/i.test(last) ? last : '#000000'
  // couleurs à soi : une couleur choisie avec « Autre couleur » est gardée (cet appareil), retirable par ×
  const mine = h('div', { class: 'pal-mine' })
  const drawMine = () => {
    const list = myColors(cls)
    mine.hidden = !list.length
    mine.replaceChildren(h('span', { class: 'pal-mine-t', textContent: 'Mes couleurs' }), ...list.map((col) => {
      const b = swatchBtn(col, 'Ma couleur ' + col)
      const x = h('button', { type: 'button', class: 'pal-del', textContent: '×', title: 'Retirer cette couleur' })
      x.setAttribute('aria-label', 'Retirer ma couleur ' + col)
      x.onmousedown = (e) => { e.preventDefault(); e.stopPropagation() }
      x.onclick = (e) => { e.stopPropagation(); saveMyColors(cls, myColors(cls).filter((c2) => c2 !== col)); drawMine(); if (isOpen()) place() }
      b.addEventListener('keydown', (e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); x.click() } })
      return h('span', { class: 'pal-mi' }, b, x)
    }))
  }
  custom.onchange = () => { saveMyColors(cls, [custom.value, ...myColors(cls).filter((c2) => c2 !== custom.value)]); drawMine(); use(custom.value) }
  pal.append(custom, mine)
  drawMine()
  pal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return }
    const items = [...pal.querySelectorAll<HTMLElement>('button:not(.pal-del),input')]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (d && i >= 0) { e.preventDefault(); items[(i + d + items.length) % items.length].focus() }
  })
  main.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) { e.preventDefault(); e.stopPropagation(); close() } })
  // focus parti ailleurs (Tab au-delà de la palette) : on referme
  wrap.addEventListener('focusout', (e) => { if (!wrap.contains(e.relatedTarget as Node | null) && e.relatedTarget) close() })
  if (now) wrap.append(now)
  wrap.append(main, pal)
  document.addEventListener('mousedown', (e) => { if (!wrap.contains(e.target as Node)) close() })
  return wrap
}

/**
 * Couleur du texte ou surlignage. Sans sélection, le curseur dans un passage déjà coloré : tout ce passage change
 * (avant, rien ne bougeait à l'écran : seul le texte tapé ensuite prenait la couleur, d'où « le bouton ne marche pas »).
 * Dans un bloc de code, pas de couleur possible : on le dit au lieu de ne rien faire.
 */
export function markColor(editor: Editor, mark: 'textStyle' | 'highlight', col: string | null) {
  const { selection } = editor.state
  if (selection.$from.parent.type.spec.code) { toast('Pas de couleur dans un bloc de code'); return }
  let ch = c(editor)
  if (selection.empty) {
    const m = selection.$from.marks().find((x) => x.type.name === mark && (mark === 'highlight' || x.attrs.color))
    if (m) ch = ch.extendMarkRange(mark, mark === 'textStyle' ? { color: m.attrs.color } : {})
  }
  if (mark === 'textStyle') ch = col ? ch.setColor(col) : ch.unsetColor()
  else ch = col ? ch.setHighlight({ color: col }) : ch.unsetHighlight()
  ch.run()
}

async function askLink(editor: Editor) {
  const prev = editor.getAttributes('link').href || ''
  const url = await dialog({ title: 'Lien web', input: prev, placeholder: 'https://…', ok: 'Appliquer' })
  if (url === null) return
  if (!url.trim()) { c(editor).extendMarkRange('link').unsetLink().run(); return }
  const href = /^[a-z]+:/i.test(url) ? url.trim() : 'https://' + url.trim()
  if (editor.state.selection.empty && !editor.isActive('link')) c(editor).insertContent({ type: 'text', text: url.trim(), marks: [{ type: 'link', attrs: { href } }] }).run()
  else c(editor).extendMarkRange('link').setLink({ href }).run()
}

export async function askComment(editor: Editor) {
  const prev = editor.getAttributes('comment').text as string | undefined
  const t = await dialog({ title: prev ? 'Modifier le commentaire' : 'Commenter ce passage', input: prev ?? '', placeholder: 'Ton commentaire (vide = supprimer)', ok: prev ? 'Enregistrer' : 'Ajouter' })
  if (t === null) return
  const ch = c(editor).extendMarkRange('comment')
  if (!t.trim()) ch.unsetMark('comment').run()
  else ch.setMark('comment', { text: t.trim() }).run()
}

async function askVideo(editor: Editor) {
  const url = await dialog({ title: 'Vidéo YouTube', input: '', placeholder: 'https://www.youtube.com/watch?v=…', ok: 'Insérer' })
  if (!url) return
  if (!ytId(url)) { toast('Adresse YouTube non reconnue'); return }
  c(editor).insertContent({ type: 'youtube', attrs: { href: url.trim() } }).run()
}

function selectedMedia(editor: Editor) {
  const s = editor.state.selection
  if (s instanceof NodeSelection && ['image', 'drawing', 'video', 'youtube'].includes(s.node.type.name)) return s.node
  return null
}

/** Barre principale : mise en forme, listes, insertions, outils. */
function mainItems(editor: Editor, blocks: HTMLElement): Item[] {
  return [
    { ic: 'undo', name: 'Annuler', zone: ['quick', 'phone'], title: 'Annuler (Ctrl+Z)', run: (e) => c(e).undo().run(), enabled: (e) => e.can().undo() },
    { ic: 'redo', name: 'Rétablir', zone: ['quick'], title: 'Rétablir (Ctrl+Y)', run: (e) => c(e).redo().run(), enabled: (e) => e.can().redo() },
    '|',
    blocks,
    '|',
    { ic: 'bold', name: 'Gras', zone: ['light', 'phone'], title: 'Gras (Ctrl+B)', run: (e) => c(e).toggleBold().run(), active: (e) => e.isActive('bold') },
    { ic: 'italic', name: 'Italique', zone: ['light'], title: 'Italique (Ctrl+I)', run: (e) => c(e).toggleItalic().run(), active: (e) => e.isActive('italic') },
    { ic: 'under', name: 'Souligné', zone: ['light', 'phone'], title: 'Souligné (Ctrl+U)', run: (e) => c(e).toggleUnderline().run(), active: (e) => e.isActive('underline') },
    { ic: 'strike', name: 'Barré', zone: ['light'], title: 'Barré', run: (e) => c(e).toggleStrike().run(), active: (e) => e.isActive('strike') },
    { ic: 'code', name: 'Code', title: 'Code dans le texte (Ctrl+E)', run: (e) => c(e).toggleCode().run(), active: (e) => e.isActive('code') },
    { ic: 'sup', name: 'Exposant', title: 'Exposant', run: (e) => c(e).toggleSuperscript().run(), active: (e) => e.isActive('superscript') },
    { ic: 'sub', name: 'Indice', title: 'Indice', run: (e) => c(e).toggleSubscript().run(), active: (e) => e.isActive('subscript') },
    textMenu(editor),
    palette(ic('fg'), 'Couleur du texte', FG_COLORS, (col) => markColor(editor, 'textStyle', col), 'fgpal', true, 'Auto'),
    { ic: 'comment', name: 'Commenter', zone: ['light'], title: 'Commenter le passage sélectionné (annotation en marge)', run: (e) => askComment(e), active: (e) => e.isActive('comment'), enabled: (e) => !e.state.selection.empty || e.isActive('comment') },
    { ic: 'blur', name: 'Flouter', zone: ['light', 'phone'], title: 'Flouter une donnée confidentielle : mot de passe, code, numéro… (Ctrl+Maj+X)', run: (e) => toggleSecret(e), active: (e) => e.isActive('secret') || !!spotHere(e.state) },
    palette(ic('hl'), 'Surligner', HL_COLORS, (col) => markColor(editor, 'highlight', col), 'hlpal', true),
    { ic: 'clear', name: 'Effacer', title: 'Effacer la mise en forme', run: clearStyle },
    '|',
    { ic: 'left', name: 'À gauche', title: 'Aligner à gauche (Ctrl+Maj+L)', run: (e) => c(e).setTextAlign('left').run(), active: (e) => e.isActive({ textAlign: 'left' }) },
    { ic: 'center', name: 'Centrer', title: 'Centrer (Ctrl+Maj+E)', run: (e) => c(e).setTextAlign('center').run(), active: (e) => e.isActive({ textAlign: 'center' }) },
    { ic: 'right', name: 'À droite', title: 'Aligner à droite (Ctrl+Maj+R)', run: (e) => c(e).setTextAlign('right').run(), active: (e) => e.isActive({ textAlign: 'right' }) },
    { ic: 'justify', name: 'Justifier', title: 'Justifier (Ctrl+Maj+J)', run: (e) => c(e).setTextAlign('justify').run(), active: (e) => e.isActive({ textAlign: 'justify' }) },
    '|',
    { ic: 'ul', name: 'Liste à puces', words: 'points', zone: ['insert'], title: 'Liste à puces', run: (e) => c(e).toggleBulletList().run(), active: (e) => e.isActive('bulletList') },
    { ic: 'ol', name: 'Liste numérotée', words: 'chiffres', zone: ['insert'], title: 'Liste numérotée', run: (e) => c(e).toggleOrderedList().run(), active: (e) => e.isActive('orderedList') },
    { ic: 'task', name: 'Tâches', words: 'cases cocher todo liste', zone: ['insert', 'phone'], title: 'Liste de tâches', run: (e) => c(e).toggleTaskList().run(), active: (e) => e.isActive('taskList') },
    { ic: 'outdent', name: 'Reculer', title: 'Désindenter (Maj+Tab)', run: (e) => c(e).liftListItem(e.isActive('taskItem') ? 'taskItem' : 'listItem').run() },
    { ic: 'indent', name: 'Décaler', title: 'Indenter (Tab)', run: (e) => c(e).sinkListItem(e.isActive('taskItem') ? 'taskItem' : 'listItem').run() },
    '|',
    { ic: 'quote', name: 'Citation', zone: ['insert'], title: 'Citation', run: (e) => c(e).toggleBlockquote().run(), active: (e) => e.isActive('blockquote') },
    { ic: 'info', name: 'Encadré info', words: 'astuce bulle', zone: ['insert'], title: 'Encadré info', run: (e) => c(e).toggleCallout('info').run(), active: (e) => e.isActive('callout', { kind: 'info' }) },
    { ic: 'warn', name: 'Encadré attention', words: 'alerte bulle', zone: ['insert'], title: 'Encadré attention', run: (e) => c(e).toggleCallout('warn').run(), active: (e) => e.isActive('callout', { kind: 'warn' }) },
    { ic: 'ok', name: 'Encadré validé', words: 'bulle', zone: ['insert'], title: 'Encadré validé', run: (e) => c(e).toggleCallout('ok').run(), active: (e) => e.isActive('callout', { kind: 'ok' }) },
    { ic: 'fold', name: 'Bloc dépliant', words: 'replier', zone: ['insert'], title: 'Bloc dépliant : la première ligne reste visible, le reste se replie (sur la sélection : la met dedans)', run: (e) => c(e).toggleFoldBlock().run(), active: (e) => e.isActive('foldBlock') },
    { ic: 'hr', name: 'Séparateur', words: 'ligne trait', zone: ['insert', 'only-insert'], title: 'Séparateur', run: (e) => c(e).setHorizontalRule().run() },
    '|',
    { ic: 'table', name: 'Tableau', zone: ['insert', 'only-insert', 'phone'], title: 'Insérer un tableau : choisis sa taille', run: (e, b) => sizePicker(b, (rows, cols) => { leaveDrawing(e, true, true); newTable(e, rows, cols) }) },
    { ic: 'image', name: 'Image', words: 'photo capture', zone: ['insert', 'only-insert'], title: 'Insérer une image (ou colle / glisse une capture)', run: async (e) => { const f = await pickFiles('image/*'); if (f.length) insertFiles(e, f) } },
    { mod: 'dessin', ic: 'schema', name: 'Dessin, schéma', words: 'reseau', zone: ['insert', 'only-insert'], title: 'Dessin / schéma (Alt+D)', run: (e) => ctx.editDrawing(null, (src, plan) => insertNewDrawing(e, src, plan)) },
    { mod: 'video', ic: 'video', name: 'Vidéo', words: 'youtube', zone: ['insert', 'only-insert'], title: 'Vidéo YouTube', run: (e) => askVideo(e) },
    { mod: 'pdf', ic: 'pdf', name: 'PDF', words: 'document', zone: ['insert', 'only-insert'], title: 'Insérer un PDF : pages en images (annotables), texte, ou pièce jointe', run: async (e) => { const [f] = await pickFiles('application/pdf,.pdf', false); if (f) await importPdf(e, f) } },
    { mod: 'pdf', ic: 'attach', name: 'Joindre', words: 'fichier piece', zone: ['insert', 'only-insert'], title: 'Joindre un fichier PDF ou une vidéo (sans conversion)', run: async (e) => { const f = await pickFiles('application/pdf,video/*'); if (f.length) insertFiles(e, f, true) } },
    { ic: 'link', name: 'Lien web', words: 'adresse url', zone: ['light', 'insert'], title: 'Lien web (Ctrl+K)', run: (e) => askLink(e), active: (e) => e.isActive('link') },
    { ic: 'note', name: 'Lien vers une note', zone: ['insert', 'only-insert'], title: 'Lien vers une note (ou tape [[ )', run: (e) => c(e).insertContent('[[').run() },
    { ic: 'toc', name: 'Sommaire', words: 'titres plan', zone: ['insert', 'only-insert'], title: 'Sommaire dans la note : la liste numérotée des titres, cliquable et toujours à jour (aussi dans le PDF et les partages)', run: (e) => c(e).insertSommaire().run() },
    '|',
    { mod: 'reseau', ic: 'tools', name: 'Outils réseau', words: 'calcul ip vlsm', zone: ['insert', 'quick'], title: 'Outils réseau : calcul IP, VLSM, ports, OSI, masques, mémos (Alt+O)', run: (e) => openTools(e) },
    { mod: 'commandes', ic: 'cmd', name: 'Commandes', words: 'modeles config', zone: ['insert', 'quick'], title: 'Commandes à variables : tes modèles de commandes et de configs (Alt+M)', run: (e) => openCommandes(e) },
    { mod: 'ia', ic: 'ai', name: 'Assistant IA', zone: ['insert', 'quick'], title: 'Assistant IA : rédiger, résumer, schéma, tuto depuis les captures, questions à tes notes (Alt+I)', run: () => ctx.openAI() },
  ]
}

/** Outils du tableau où se trouve le curseur. */
function tableItems(editor: Editor): Item[] {
  return [
    h('span', { class: 'ctx-label', textContent: 'Tableau' }),
    { only: 'old', label: '↑＋', title: 'Ligne au-dessus', run: (e) => c(e).addRowBefore().run() },
    { label: '↓＋', title: 'Ligne en dessous', run: (e) => c(e).addRowAfter().run() },
    { only: 'old', label: '←＋', title: 'Colonne à gauche', run: (e) => c(e).addColumnBefore().run() },
    { label: '→＋', title: 'Colonne à droite', run: (e) => c(e).addColumnAfter().run() },
    { only: 'old', label: '−ligne', title: 'Supprimer la ligne', run: (e) => c(e).deleteRow().run(), cls: 'warn' },
    { only: 'old', label: '−col.', title: 'Supprimer la colonne', run: (e) => c(e).deleteColumn().run(), cls: 'warn' },
    '|',
    { label: '⊞ Fusionner', title: 'Fusionner les cellules sélectionnées (sélectionne-les en glissant)', run: (e) => c(e).mergeCells().run(), enabled: (e) => e.can().mergeCells() },
    { label: '⊟ Scinder', title: 'Scinder la cellule fusionnée', run: (e) => c(e).splitCell().run(), enabled: (e) => e.can().splitCell() },
    '|',
    { only: 'old', label: 'En-tête ligne', title: 'Première ligne en en-tête', run: (e) => c(e).toggleHeaderRow().run() },
    { only: 'old', label: 'En-tête col.', title: 'Première colonne en en-tête', run: (e) => c(e).toggleHeaderColumn().run() },
    palette(ic('paint'), 'Couleur de fond des cellules', CELL_COLORS, (col) => c(editor).setCellAttribute('background', col).run(), 'cellpal'),
    '|',
    { only: 'old', label: '⇔ Centrer', title: 'Centrer le tableau dans la page (sa largeur s’ajuste au contenu ; gardé dans le PDF)', run: (e) => c(e).updateAttributes('table', { align: e.getAttributes('table').align === 'center' ? null : 'center' }).run(), active: (e) => e.getAttributes('table').align === 'center' },
    '|',
    { ic: 'left', title: 'Contenu des cellules à gauche', run: (e) => alignCells(e, null), active: (e) => cellsAlign(e) === null },
    { ic: 'center', title: 'Contenu des cellules centré horizontalement', run: (e) => alignCells(e, 'center'), active: (e) => cellsAlign(e) === 'center' },
    { ic: 'right', title: 'Contenu des cellules à droite', run: (e) => alignCells(e, 'right'), active: (e) => cellsAlign(e) === 'right' },
    { only: 'old', ic: 'justify', title: 'Contenu des cellules justifié', run: (e) => alignCells(e, 'justify'), active: (e) => cellsAlign(e) === 'justify' },
    '|',
    { only: 'old', label: '⤒', title: 'Contenu des cellules en haut', run: (e) => c(e).setCellAttribute('valign', null).run(), active: (e) => e.isActive('tableCell', { valign: null }) || e.isActive('tableHeader', { valign: null }) },
    { only: 'old', label: '⇕', title: 'Contenu des cellules centré verticalement', run: (e) => c(e).setCellAttribute('valign', 'middle').run(), active: (e) => e.isActive('tableCell', { valign: 'middle' }) || e.isActive('tableHeader', { valign: 'middle' }) },
    { only: 'old', label: '⤓', title: 'Contenu des cellules en bas', run: (e) => c(e).setCellAttribute('valign', 'bottom').run(), active: (e) => e.isActive('tableCell', { valign: 'bottom' }) || e.isActive('tableHeader', { valign: 'bottom' }) },
    '|',
    { only: 'old', label: '🗑 Tableau', title: 'Supprimer tout le tableau', run: (e) => c(e).deleteTable().run(), cls: 'warn' },
    // au téléphone, le clavier n'a pas Maj+Entrée
    { label: '↵', title: 'Aller à la ligne dans la case (Maj+Entrée)', run: (e) => c(e).splitBlock().run(), cls: 'touch-only' },
    { ic: 'more', title: 'Tout ce que ce tableau sait faire', run: (e, b) => tableMenu(e, b) },
  ]
}

/** Outils de l'image, du dessin ou de la vidéo sélectionnés. */
function mediaItems(editor: Editor): Item[] {
  const setMedia = (attrs: Record<string, unknown>) => editor.chain().focus().command(({ tr, state }) => {
    const s = state.selection
    if (!(s instanceof NodeSelection)) return false
    tr.setNodeMarkup(s.from, undefined, { ...s.node.attrs, ...attrs })
    tr.setSelection(NodeSelection.create(tr.doc, s.from))
    return true
  }).run()
  return [
    h('span', { class: 'ctx-label', textContent: 'Image' }),
    { label: '25 %', title: 'Largeur 25 %', run: () => setMedia({ width: '25%', small: false }) },
    { label: '50 %', title: 'Largeur 50 %', run: () => setMedia({ width: '50%', small: false }) },
    { label: '75 %', title: 'Largeur 75 %', run: () => setMedia({ width: '75%', small: false }) },
    { label: '100 %', title: 'Pleine largeur', run: () => setMedia({ width: '100%', small: false }) },
    { label: 'Auto', title: 'Taille d’origine', run: () => setMedia({ width: null, small: false }) },
    '|',
    { ic: 'left', title: 'À gauche', run: () => setMedia({ align: null }), active: () => !selectedMedia(editor)?.attrs.align },
    { ic: 'center', title: 'Centrée', run: () => setMedia({ align: 'center' }), active: () => selectedMedia(editor)?.attrs.align === 'center' },
    { ic: 'right', title: 'À droite', run: () => setMedia({ align: 'right' }), active: () => selectedMedia(editor)?.attrs.align === 'right' },
    '|',
    { label: '▴ Replier', title: 'Replier l’image : une seule ligne dans la note (cliquer dessus pour la réafficher)', run: () => setMedia({ folded: !selectedMedia(editor)?.attrs.folded }), active: () => !!selectedMedia(editor)?.attrs.folded, enabled: () => ['image', 'drawing'].includes(selectedMedia(editor)?.type.name ?? '') },
    { ic: 'comment', label: ' Légende', title: 'Ajouter / modifier la légende', run: async () => { const n = selectedMedia(editor); if (!n) return; const t = await dialog({ title: 'Légende', input: n.attrs.caption || '', ok: 'OK' }); if (t !== null) setMedia({ caption: t.trim() || null }) } },
    { ic: 'blur', label: ' Flouter', title: 'Flouter une partie de l’image ou du dessin (Ctrl+Maj+X)', run: () => toggleSecret(editor), active: () => zonesOf(selectedMedia(editor)?.attrs.cls).length > 0 || inkBlurred(selectedMedia(editor)?.attrs.src), enabled: () => ['image', 'drawing'].includes(selectedMedia(editor)?.type.name ?? '') },
    { mod: 'dessin', ic: 'edit', label: ' Annoter', title: 'Dessiner sur l’image / modifier le dessin', run: () => { const n = selectedMedia(editor); if (!n || !['image', 'drawing'].includes(n.type.name)) return; const dom = editor.view.nodeDOM(editor.state.selection.from) as HTMLElement | null; dom?.querySelector('img')?.dispatchEvent(new MouseEvent('dblclick')) } },
  ]
}

/** Styles de paragraphe du menu « / », avant les insertions. */
function titleInserts(editor: Editor): Insert[] {
  return ([1, 2, 3] as const).map((level) => ({ ic: 'title' as const, name: 'Titre ' + level, words: 'h' + level, run: () => { c(editor).setHeading({ level }).run() } }))
}

export function buildToolbar(root: HTMLElement, editor: Editor) {
  const bs = blockSelect(editor)
  const mainBar = h('div', { class: 'tb-row' })
  const parts: Part[] = []
  const tableBar = h('div', { class: 'tb-row' })
  const mediaBar = h('div', { class: 'tb-row' })
  const hint = h('div', { class: 'tb-hint', innerHTML: '<span class="light-only"><kbd>/</kbd> pour insérer · sélectionne du texte pour le mettre en forme · </span><kbd>[[</kbd> lien vers une note · <span data-mod="dessin"><kbd>Alt+D</kbd> dessin · </span><span data-mod="commandes"><kbd>Alt+M</kbd> commandes · </span> <kbd>Ctrl+K</kbd> lien web · colle une capture avec <kbd>Ctrl+V</kbd> · clic dans un tableau pour ses outils' })
  hint.prepend(h('a', { href: '#', class: 'tb-allkeys', textContent: '⌨ Raccourcis (F1)', title: 'Tous les raccourcis clavier et la saisie rapide', onclick: (e: Event) => { e.preventDefault(); openShortcuts() } }), ' · ')
  const ctxRow = h('div', { class: 'tb-ctx' }, tableBar, mediaBar, hint)
  const syncs: (() => void)[] = [bs.sync]
  let off = false
  const inserts: Insert[] = titleInserts(editor)
  const fill = (bar: HTMLElement, items: Item[]) => {
    for (const it of items) {
      if (it === '|' || it instanceof HTMLElement) {
        const el = it === '|' ? h('span', { class: 'sep' }) : it
        bar.append(el)
        if (bar === mainBar) parts.push({ el, zone: it === '|' ? ['sep'] : it === bs.el || it.classList.contains('tb-aa') || it.classList.contains('fgpal') ? ['light'] : ['light', 'phone'] })
        continue
      }
      const b = h('button', { type: 'button', innerHTML: (it.ic ? ic(it.ic) : '') + (it.label ?? ''), title: it.title, class: it.cls ?? '' })
      if (it.name) b.dataset.name = it.name
      if (bar === mainBar) {
        parts.push({ el: b, zone: it.zone ?? [] })
        if (it.zone?.includes('insert')) inserts.push({ ic: it.ic!, name: it.name!, words: it.words ?? '', mod: it.mod, run: (by) => { void it.run(editor, by) } })
      }
      // le nom lu doit contenir le texte visible (x², 1.…) : sinon la commande vocale « clique x² » échoue
      const txt = b.textContent ?? '', vis = txt.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
      b.setAttribute('aria-label', txt.length > 1 && vis && !new RegExp(`(^|[^\\p{L}\\p{N}])${vis}($|[^\\p{L}\\p{N}])`, 'iu').test(it.title.replace(/\([^)]*\)/g, '')) ? `${it.title} ${txt}` : it.title)
      b.addEventListener('mousedown', (e) => e.preventDefault()) // garde la sélection dans la note
      b.addEventListener('click', () => { void it.run(editor, b) })
      if (it.mod) b.dataset.mod = it.mod
      bar.append(b)
      syncs.push(() => {
        if (it.active) b.classList.toggle('on', it.active(editor))
        if (it.enabled) b.disabled = off || !it.enabled(editor)
        if (it.only) b.hidden = (it.only === 'new') !== isModern(editor)
      })
    }
  }
  fill(mainBar, mainItems(editor, bs.el))
  fill(tableBar, tableItems(editor))
  fill(mediaBar, mediaItems(editor))
  root.append(mainBar, ctxRow)
  const bar = wireBar(root, editor, mainBar, ctxRow, parts, (by) => insertMenu(by, editor, inserts))
  wireSlash(editor, inserts)
  dress(root)

  // modules coupés : leurs boutons disparaissent, et un séparateur qui n'isole plus rien aussi
  const tidy = (bar: HTMLElement) => {
    let prevSep: HTMLElement | null = null, seen = false
    for (const el of bar.children as HTMLCollectionOf<HTMLElement>) {
      if (el.classList.contains('sep')) { el.hidden = !seen; if (seen) prevSep = el; seen = false }
      else if (!el.hidden) seen = true
    }
    if (!seen && prevSep) prevSep.hidden = true
  }
  const applyModules = () => {
    for (const b of root.querySelectorAll<HTMLElement>('[data-mod]')) b.hidden = !isOn(b.dataset.mod as ModuleId)
    for (const row of [mainBar, mediaBar]) tidy(row)
  }
  applyModules()
  onModules(applyModules)
  bar.onArrange(applyModules)

  const sync = () => {
    syncs.forEach((f) => f())
    tableBar.hidden = !editor.isActive('table')
    if (!tableBar.hidden) tidy(tableBar)
    const m = selectedMedia(editor)
    mediaBar.hidden = !m
    if (m) (mediaBar.firstChild as HTMLElement).textContent = { image: 'Image', drawing: 'Dessin', video: 'Vidéo', youtube: 'Vidéo' }[m.type.name] ?? ''
    hint.hidden = !tableBar.hidden || !mediaBar.hidden
    bar.place()
  }
  editor.on('transaction', sync)
  sync()

  // note non modifiable (onglet en lecture seule, stockage plein, corbeille…) : boutons désactivés, pas seulement grisés
  const offed = new Set<HTMLButtonElement | HTMLSelectElement>()
  const setOff = (v: boolean) => {
    if (v === off) return
    off = v
    if (v) {
      for (const el of root.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button, select')) if (!el.disabled) { el.disabled = true; offed.add(el) }
    } else {
      for (const el of offed) el.disabled = false
      offed.clear()
      sync()
    }
  }

  // raccourcis clavier en plus de ceux de Tiptap
  editor.view.dom.addEventListener('keydown', (e) => {
    if (ctrlKey(e, 'k')) { e.preventDefault(); void askLink(editor) }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && letter(e) === 'x' && editor.isEditable) { e.preventDefault(); void toggleSecret(editor) }
    // titres : Ctrl+Maj+1…4, Ctrl+Maj+0 (en plus de Ctrl+Alt+chiffre, souvent pris par AltGr sous Windows)
    const lv = headingKey(e)
    if (lv !== null && editor.isEditable) {
      e.preventDefault()
      if (lv === 0) c(editor).setParagraph().run()
      else c(editor).toggleHeading({ level: lv as 1 | 2 | 3 | 4 }).run()
    }
  })
  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !editor.isEditable || document.querySelector('.overlay')) return
    const l = letter(e) // la lettre, pas la place de la touche : Alt+M marche aussi en AZERTY
    if (l === 'o' && isOn('reseau')) { e.preventDefault(); openTools(editor) }
    if (l === 'i' && isOn('ia')) { e.preventDefault(); if (document.body.classList.contains('ai-open')) { closeAI(); editor.commands.focus() } else ctx.openAI() } // 2e fois : referme
    if (l === 'm' && isOn('commandes')) { e.preventDefault(); void openCommandes(editor) }
    if (l === 'd' && isOn('dessin')) { e.preventDefault(); ctx.editDrawing(null, (src, plan) => insertNewDrawing(editor, src, plan)) }
  })
  return { setOff }
}
