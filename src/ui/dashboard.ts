/**
 * Tableau de bord : la page d'accueil de Trame (clic sur « Trame » en haut à gauche pour y revenir).
 * Une grille de widgets prête à l'emploi ; « ✎ Modifier » pour glisser, agrandir, masquer, ajouter des widgets
 * ou créer d'autres tableaux (« Cours », « Boulot »…). Disposition gardée sur cet appareil.
 */
import type { App } from './app'
import type { JSONContent } from '@tiptap/core'
import { h, toast, dialog, fmtDate } from './dom'
import { isOn, type ModuleId } from '../modules/modules'
import { attachPalette, available } from './palette'
import { parseIp, calcNet, i2ip, maskOf } from '../tools/reseau'
import { LockedError } from '../store/db'
import { loadTemplates, visible as visibleTemplates, loadFavs, saveFavs } from '../modules/commandes'
import { docText } from '../editor/text'
import { calendarWidget, allTasks, sortTasks, addTask, TODO_TITLE } from '../calendar/ui'
import { dueLabel } from '../calendar/dates'
import { quickPicker } from './apparence'
import { storageInfo, fmtBytes } from '../store/persist'
import { isDesktop } from '../platform/desktop'
import { isPhone } from './phone'
import { countByProject, inbox, nameOf, projects } from '../projets/projets'
import { FOLDER } from '../projets/offer'
import { version } from '../../package.json'

export type WType = 'projets' | 'recherche' | 'raccourcis' | 'reprendre' | 'epinglees' | 'taches' | 'calendrier' | 'jour' | 'ip' | 'commandes' | 'etat' | 'graphe' | 'reglages'
export interface Widget { id: string; type: WType; w: number; h: number }
export interface Board { id: string; name: string; widgets: Widget[] }
export interface DashState { boards: Board[]; cur: string; start: 'home' | 'last'; /** version de la disposition (2 : calendrier ajouté une fois) */ v?: number }

interface WDef { name: string; icon: string; desc: string; mod?: ModuleId; w: number; h: number }
export const WIDGETS: Record<WType, WDef> = {
  projets: { name: 'Projets', icon: '📁', desc: 'Tes projets, et ce qui attend d’être rangé', w: 2, h: 1 },
  recherche: { name: 'Recherche', icon: '⌕', desc: 'Chercher une note, ou / pour une commande', w: 2, h: 1 },
  raccourcis: { name: 'Raccourcis', icon: '⚡', desc: 'Nouvelle note, capture, dessin, outils…', w: 2, h: 1 },
  reprendre: { name: 'Reprendre', icon: '🕘', desc: 'Les dernières notes modifiées', w: 2, h: 2 },
  epinglees: { name: 'Épinglées', icon: '📌', desc: 'Tes notes épinglées', w: 1, h: 2 },
  taches: { name: 'À faire', icon: '☑️', desc: 'Les cases pas encore cochées, toutes notes confondues, avec leurs échéances ; saisie rapide', w: 1, h: 2 },
  calendrier: { name: 'Calendrier', icon: '📆', desc: 'Le mois avec tes échéances ; clic sur un jour pour ajouter une tâche', mod: 'agenda', w: 2, h: 2 },
  jour: { name: 'Note du jour', icon: '📅', desc: 'Une note par jour, dans le dossier Journal', w: 1, h: 1 },
  ip: { name: 'Calcul IP', icon: '🧮', desc: 'Réseau, masque, plage, diffusion', mod: 'reseau', w: 1, h: 1 },
  commandes: { name: 'Commandes', icon: '🧩', desc: 'Tes commandes à variables favorites', mod: 'commandes', w: 1, h: 1 },
  etat: { name: 'État', icon: '🩺', desc: 'Enregistrement, synchronisation, place', w: 1, h: 1 },
  graphe: { name: 'Graphe', icon: '🕸', desc: 'Les liens autour de ta dernière note', mod: 'graphe', w: 2, h: 2 },
  reglages: { name: 'Réglages et outils', icon: '⚙', desc: 'Synchro, coffre, modules, thème, import, sauvegarde', w: 2, h: 2 },
}

const KEY = 'trame-dash'
const wid = () => Math.random().toString(36).slice(2, 9)
const W = (type: WType, w = WIDGETS[type].w, hh = WIDGETS[type].h): Widget => ({ id: wid(), type, w, h: hh })
export function defaultBoard(): Board {
  return { id: 'accueil', name: 'Accueil', widgets: [W('recherche'), W('raccourcis'), W('reprendre'), W('epinglees'), W('taches'), W('calendrier'), W('jour'), W('ip'), W('commandes'), W('etat'), W('graphe'), W('reglages')] }
}

/** Lit la disposition enregistrée ; ce qui est abîmé ou inconnu est ignoré (jamais d'écran blanc). */
export function loadDash(raw = localStorage.getItem(KEY)): DashState {
  try {
    const s = JSON.parse(raw || 'null') as Partial<DashState> | null
    const boards = (Array.isArray(s?.boards) ? s!.boards : []).filter((b) => b && typeof b.id === 'string' && Array.isArray(b.widgets)).map((b) => ({
      id: b.id, name: String(b.name || 'Tableau').slice(0, 40),
      widgets: b.widgets.filter((w) => w && typeof w.type === 'string' && Object.hasOwn(WIDGETS, w.type)).map((w) => ({ id: String(w.id || wid()), type: w.type, w: clamp(w.w, 1, 4), h: clamp(w.h, 1, 3) })),
    }))
    if (!boards.length) boards.push(defaultBoard())
    const cur = boards.some((b) => b.id === s?.cur) ? s!.cur! : boards[0].id
    // disposition d'avant la 0.3.0 : le calendrier est ajouté une fois au premier tableau, après « À faire »
    if (s && (s.v ?? 1) < 2 && !boards.some((b) => b.widgets.some((w) => w.type === 'calendrier'))) {
      const ws = boards[0].widgets
      const i = ws.findIndex((w) => w.type === 'taches')
      ws.splice(i < 0 ? ws.length : i + 1, 0, W('calendrier'))
    }
    return { boards, cur, start: s?.start === 'last' ? 'last' : 'home', v: 2 }
  } catch { return { boards: [defaultBoard()], cur: 'accueil', start: 'home', v: 2 } }
}
const clamp = (v: unknown, a: number, b: number) => Math.min(b, Math.max(a, Math.round(Number(v)) || a))

/** Tâches non cochées d'un document : texte et chemin (indices) de chaque case. */
const tasksMemo = new WeakMap<JSONContent, { text: string; path: number[] }[]>()
/** Vrai si la note contient au moins une case à cocher (faite ou non). */
function hasTask(n: JSONContent | undefined): boolean {
  return !!n && (n.type === 'taskItem' || !!n.content?.some(hasTask))
}

export function openTasks(doc: JSONContent | undefined): { text: string; path: number[] }[] {
  if (doc) { const m = tasksMemo.get(doc); if (m) return m }
  const out: { text: string; path: number[] }[] = []
  const walk = (n: JSONContent, path: number[]) => {
    if (n.type === 'taskItem' && !n.attrs?.checked) {
      // le texte de la case seulement (pas celui des sous-tâches)
      const own = (n.content ?? []).filter((c) => c.type !== 'taskList').map((c) => docText(c)).join(' ').replace(/\s+/g, ' ').trim()
      if (own) out.push({ text: own, path })
    }
    n.content?.forEach((c, i) => walk(c, [...path, i]))
  }
  if (doc) { walk(doc, []); tasksMemo.set(doc, out) }
  return out
}

/** Coche une tâche (copie du document, l'original n'est pas touché) ; null si la case n'est plus là. */
export function checkTask(doc: JSONContent, path: number[], text: string): JSONContent | null {
  const copy = structuredClone(doc)
  let n: JSONContent | undefined = copy
  for (const i of path) n = n?.content?.[i]
  if (!n || n.type !== 'taskItem' || n.attrs?.checked) return null
  const own = (n.content ?? []).filter((c) => c.type !== 'taskList').map((c) => docText(c)).join(' ').replace(/\s+/g, ' ').trim()
  if (own !== text) return null // la note a changé entre-temps
  n.attrs = { ...n.attrs, checked: true }
  return copy
}

/** Titre de la note du jour : « 2026-12-17 · jeudi 17 décembre ». */
export function dayTitle(d = new Date()) {
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return `${iso} · ${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}`
}
export const JOURNAL = 'Journal'

// ------------------------------------------------------------------ le tableau
export class Dashboard {
  readonly el = h('div', { class: 'home', id: 'home' })
  private state = loadDash()
  private editing = false
  private cleanups: (() => void)[] = []
  private dragId: string | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private app: App) { this.el.hidden = true; this.el.setAttribute('role', 'region'); this.el.setAttribute('aria-label', 'Tableau de bord') }

  get startOnHome() { return this.state.start === 'home' }
  /** le premier projet : ses projets se montrent sur l'accueil (retirable comme les autres) */
  addProjects() {
    const b = this.state.boards[0]
    if (!b || this.state.boards.some((x) => x.widgets.some((w) => w.type === 'projets'))) return
    b.widgets.splice(b.widgets[0]?.type === 'recherche' ? 1 : 0, 0, W('projets')); this.save()
  }
  private save() { try { localStorage.setItem(KEY, JSON.stringify(this.state)) } catch { /* plein */ } }
  private board() { return this.state.boards.find((b) => b.id === this.state.cur) ?? this.state.boards[0] }

  /** Redessine bientôt (les notes ont changé) ; rien si le tableau n'est pas affiché ou en cours de modification. */
  refreshSoon() {
    if (this.el.hidden || this.editing) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = null; if (!this.el.hidden && !this.editing && !this.el.contains(document.activeElement)) this.render() }, 400)
  }

  /** Synchro : seul le widget « État » change, sur place (le reste, dont le mini-graphe, ne bouge pas). */
  refreshState() {
    if (this.el.hidden || this.editing) return
    for (const body of this.el.querySelectorAll<HTMLElement>('.w-etat .w-body')) {
      body.replaceChildren()
      try { stateWidget(this.app, body) } catch (e) { console.warn('Trame : widget état', e) }
    }
  }

  /** Caché, le tableau est vidé (rien ne reste dans la page, ni ses identifiants). */
  hide() { this.el.hidden = true; this.clean(); this.el.replaceChildren() }
  private clean() { this.cleanups.splice(0).forEach((f) => f()) }

  /** Fait défiler jusqu'aux réglages (bouton ⚙ de la barre latérale). Faux s'il n'y a pas ce widget. */
  focusSettings(): boolean {
    const w = this.el.querySelector<HTMLElement>('.w-reglages')
    if (!w) return false
    w.scrollIntoView({ block: 'center' })
    w.classList.add('flash'); setTimeout(() => w.classList.remove('flash'), 1200)
    w.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    return true
  }

  /** une page à la place du tableau (projet, tri) */
  page: ((el: HTMLElement) => void) | null = null
  render() {
    this.clean()
    this.el.hidden = false
    if (this.page) { this.page(this.el); return }
    const b = this.board()
    const head = h('div', { class: 'home-head' })
    const tabs = h('div', { class: 'home-tabs', role: 'tablist' })
    tabs.setAttribute('aria-label', 'Tableaux')
    // onglets complets (motif ARIA) : un seul arrêt de Tab, flèches / Début / Fin d'un onglet à l'autre,
    // chaque onglet relié à son panneau (la grille des widgets)
    const tabId = (id: string) => 'home-tab-' + id.replace(/[^\w-]/g, '_')
    const pick = (id: string) => {
      this.state.cur = id; this.save(); this.render()
      this.el.querySelector<HTMLElement>('#' + CSS.escape(tabId(id)))?.focus()
    }
    for (const x of this.state.boards) {
      const sel = x.id === b.id
      const t = h('button', { type: 'button', class: 'home-tab' + (sel ? ' on' : ''), textContent: x.name, id: tabId(x.id) })
      t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', String(sel))
      t.setAttribute('aria-controls', 'home-panel')
      t.tabIndex = sel ? 0 : -1
      t.onclick = () => { if (!sel) pick(x.id) }
      if (this.editing && sel) t.ondblclick = () => void this.renameBoard()
      tabs.append(t)
    }
    tabs.addEventListener('keydown', (e) => {
      const list = this.state.boards
      const i = list.findIndex((x) => x.id === b.id)
      const j = e.key === 'ArrowRight' ? (i + 1) % list.length : e.key === 'ArrowLeft' ? (i - 1 + list.length) % list.length : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : -1
      if (j < 0 || j === i) return
      e.preventDefault()
      pick(list[j].id)
    })
    const tabsRow = h('div', { class: 'home-tabrow' }, tabs)
    if (this.editing) {
      const add = h('button', { type: 'button', class: 'home-tab add', textContent: '＋ Tableau', title: 'Nouveau tableau (vide ou copie de celui-ci)' })
      add.onclick = () => void this.addBoard()
      tabsRow.append(add)
    }
    const greet = h('div', { class: 'home-greet' }, h('h1', { textContent: greeting() }), h('p', { class: 'muted', textContent: new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) }))
    const tools = h('div', { class: 'home-tools' })
    if (this.editing) {
      const ren = h('button', { type: 'button', class: 'btn small', textContent: '✎ Renommer' }); ren.onclick = () => void this.renameBoard()
      const del = h('button', { type: 'button', class: 'btn small', textContent: '🗑 Supprimer ce tableau', disabled: this.state.boards.length < 2 }); del.onclick = () => void this.deleteBoard()
      const reset = h('button', { type: 'button', class: 'btn small', textContent: '↺ Disposition d’origine' }); reset.onclick = () => void this.resetBoard()
      const start = h('select', { class: 'btn small' })
      start.setAttribute('aria-label', 'À l’ouverture de Trame')
      start.append(h('option', { value: 'home', textContent: 'À l’ouverture : ce tableau de bord' }), h('option', { value: 'last', textContent: 'À l’ouverture : ma dernière note' }))
      start.value = this.state.start
      start.onchange = () => { this.state.start = start.value === 'last' ? 'last' : 'home'; this.save() }
      const doneB = h('button', { type: 'button', class: 'btn small primary', textContent: '✓ Terminer' }); doneB.onclick = () => { this.editing = false; this.render() }
      tools.append(ren, del, reset, start, doneB)
    } else {
      const edit = h('button', { type: 'button', class: 'btn small', textContent: '✎ Modifier', title: 'Glisser, agrandir, masquer ou ajouter des widgets' })
      edit.onclick = () => { this.editing = true; this.render() }
      tools.append(edit)
    }
    head.append(greet, tools)
    const grid = h('div', { class: 'home-grid' + (this.editing ? ' editing' : ''), id: 'home-panel' })
    const showTabs = this.state.boards.length > 1 || this.editing
    if (showTabs) { grid.setAttribute('role', 'tabpanel'); grid.setAttribute('aria-labelledby', tabId(b.id)) }
    let settings = false
    for (const w of b.widgets) {
      const def = WIDGETS[w.type]
      if (def.mod && !isOn(def.mod)) continue
      // un seul bloc « Réglages et outils » (ses boutons ont des identifiants)
      if (w.type === 'reglages') { if (settings) continue; settings = true }
      grid.append(this.widget(w, b))
    }
    if (this.editing) grid.append(this.adder(b))
    else if (!b.widgets.length) grid.append(h('p', { class: 'muted home-emptyb', textContent: 'Ce tableau est vide : « ✎ Modifier » pour y ajouter des widgets.' }))
    this.el.replaceChildren(head, showTabs ? tabsRow : '', grid)
  }

  private widget(w: Widget, b: Board): HTMLElement {
    const def = WIDGETS[w.type]
    const body = h('div', { class: 'w-body' })
    const box = h('section', { class: `widget w-${w.type} ww${w.w} wh${w.h}` }, h('h2', { class: 'w-title' }, h('span', { textContent: def.icon }), ' ' + def.name), body)
    box.setAttribute('aria-label', def.name)
    box.dataset.wid = w.id
    if (this.editing) {
      box.draggable = true
      box.classList.add('edit')
      const bar = h('div', { class: 'w-edit' })
      const btn = (t: string, title: string, f: () => void, dis = false) => { const x = h('button', { type: 'button', textContent: t, title, disabled: dis }); x.setAttribute('aria-label', `${title} : ${def.name}`); x.onclick = (e) => { e.stopPropagation(); f() }; return x }
      const i = b.widgets.indexOf(w)
      bar.append(
        btn('◀', 'Avancer', () => this.move(b, i, -1), i === 0),
        btn('▶', 'Reculer', () => this.move(b, i, 1), i === b.widgets.length - 1),
        btn('↔−', 'Moins large', () => this.size(w, -1, 0, 'Moins large'), w.w <= 1),
        btn('↔+', 'Plus large', () => this.size(w, 1, 0, 'Plus large'), w.w >= 4),
        btn('↕−', 'Moins haut', () => this.size(w, 0, -1, 'Moins haut'), w.h <= 1),
        btn('↕+', 'Plus haut', () => this.size(w, 0, 1, 'Plus haut'), w.h >= 3),
        btn('✕', 'Masquer', () => {
          const k = b.widgets.indexOf(w)
          b.widgets.splice(k, 1); this.save(); this.render()
          // le focus passe au widget suivant (ou à « Ajouter un widget »)
          const next = b.widgets[k] ?? b.widgets[k - 1]
          ;(next ? this.el.querySelector<HTMLElement>(`[data-wid="${CSS.escape(next.id)}"] .w-edit button[title="Masquer"]`) : this.el.querySelector<HTMLElement>('.w-add button'))?.focus()
        }),
      )
      box.insertBefore(bar, body)
      box.addEventListener('dragstart', (e) => { this.dragId = w.id; box.classList.add('dragging'); e.dataTransfer!.effectAllowed = 'move'; try { e.dataTransfer!.setData('text/plain', def.name) } catch { /* rien */ } })
      box.addEventListener('dragend', () => { this.dragId = null; box.classList.remove('dragging'); this.el.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')) })
      box.addEventListener('dragover', (e) => { if (!this.dragId || this.dragId === w.id) return; e.preventDefault(); this.el.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')); box.classList.add('drop-before') })
      box.addEventListener('drop', (e) => {
        e.preventDefault()
        const from = b.widgets.findIndex((x) => x.id === this.dragId)
        if (from < 0) return
        const [m] = b.widgets.splice(from, 1)
        b.widgets.splice(b.widgets.indexOf(w), 0, m)
        this.save(); this.render()
      })
      body.append(h('p', { class: 'muted small', textContent: def.desc }))
      return box
    }
    try { this.fill(w.type, body, box) } catch (e) { body.append(h('p', { class: 'muted small', textContent: 'Ce widget n’a pas pu s’afficher.' })); console.warn('Trame : widget', w.type, e) }
    return box
  }

  private move(b: Board, i: number, d: number) {
    const j = i + d
    if (j < 0 || j >= b.widgets.length) return
    ;[b.widgets[i], b.widgets[j]] = [b.widgets[j], b.widgets[i]]
    this.save(); this.render()
    this.el.querySelectorAll<HTMLElement>('.widget')[j]?.querySelector<HTMLElement>(`button[title="${d < 0 ? 'Avancer' : 'Reculer'}"]:not(:disabled)`)?.focus()
  }
  private size(w: Widget, dw: number, dh: number, title: string) {
    w.w = clamp(w.w + dw, 1, 4); w.h = clamp(w.h + dh, 1, 3); this.save(); this.render()
    const bar = this.el.querySelector<HTMLElement>(`[data-wid="${CSS.escape(w.id)}"] .w-edit`)
    ;(bar?.querySelector<HTMLElement>(`button[title="${title}"]:not(:disabled)`) ?? bar?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus()
  }

  private adder(b: Board): HTMLElement {
    const box = h('section', { class: 'widget w-add ww2 wh1' }, h('h2', { class: 'w-title', textContent: '＋ Ajouter un widget' }))
    const list = h('div', { class: 'w-add-list' })
    for (const [type, def] of Object.entries(WIDGETS) as [WType, WDef][]) {
      if (def.mod && !isOn(def.mod)) continue
      const there = b.widgets.some((x) => x.type === type)
      if (there && type === 'reglages') continue // un seul exemplaire
      const btn = h('button', { type: 'button', class: 'btn small' + (there ? '' : ' primary'), textContent: `${def.icon} ${def.name}`, title: def.desc + (there ? ' (déjà sur ce tableau : en ajouter un autre)' : '') })
      btn.onclick = () => { b.widgets.push(W(type)); this.save(); this.render() }
      list.append(btn)
    }
    box.append(list)
    return box
  }

  private async addBoard() {
    const name = (await dialog({ title: 'Nouveau tableau', input: '', placeholder: 'Nom : Cours, Boulot, Labo…', ok: 'Créer' }))?.trim()
    if (!name) return
    const copy = await dialog({ title: `« ${name} »`, body: 'Partir de la disposition d’origine, ou d’un tableau vide ?', ok: 'Disposition d’origine', cancel: 'Tableau vide' })
    const nb: Board = { id: wid(), name: name.slice(0, 40), widgets: copy ? defaultBoard().widgets : [] }
    this.state.boards.push(nb); this.state.cur = nb.id; this.save(); this.render()
  }
  private async renameBoard() {
    const b = this.board()
    const name = (await dialog({ title: 'Renommer le tableau', input: b.name, ok: 'Renommer' }))?.trim()
    if (name) { b.name = name.slice(0, 40); this.save(); this.render() }
  }
  private async deleteBoard() {
    const b = this.board()
    if (this.state.boards.length < 2) return
    if (!(await dialog({ title: `Supprimer le tableau « ${b.name} » ?`, body: 'Seule sa disposition est supprimée : tes notes ne bougent pas.', ok: 'Supprimer', danger: true }))) return
    this.state.boards = this.state.boards.filter((x) => x !== b); this.state.cur = this.state.boards[0].id; this.save(); this.render()
  }
  private async resetBoard() {
    if (!(await dialog({ title: 'Disposition d’origine ?', body: 'Les widgets de ce tableau reprennent leur place et leur taille de départ.', ok: 'Rétablir' }))) return
    this.board().widgets = defaultBoard().widgets; this.save(); this.render()
  }

  // ---------------------------------------------------------------- contenu des widgets
  private fill(type: WType, body: HTMLElement, box: HTMLElement) {
    const app = this.app
    const noteRow = (id: string, title: string, sub: string, icon = '📝') => {
      const r = h('button', { type: 'button', class: 'w-note' }, h('span', { class: 'w-ic', textContent: icon }), h('span', { class: 'w-t', textContent: title || 'Sans titre' }), h('span', { class: 'w-s', textContent: sub }))
      r.onclick = () => app.open(id)
      return r
    }
    const empty = (t: string) => h('p', { class: 'muted small w-empty', textContent: t })
    switch (type) {
      case 'projets': {
        const n = inbox(app).length, g = h('div', { class: 'pj-cards' })
        const counts = countByProject(app)
        for (const p of projects()) { const b = h('button', { type: 'button', class: 'pj-row', innerHTML: FOLDER }, h('span', { class: 'pj-t', textContent: nameOf(p.f) }), h('small', { textContent: `${counts.get(p.f) ?? 0} notes${p.links.length ? ' · lié à ' + p.links.map(nameOf).join(', ') : ''}` })); b.onclick = () => app.showProject(p.f); g.append(b) }
        const t = h('button', { type: 'button', class: 'btn small' + (n ? ' primary' : ''), textContent: n ? `📥 ${n} note${n > 1 ? 's' : ''} à ranger` : 'Trier mes notes' })
        t.onclick = () => app.showSort(n ? 'ranger' : 'anciennes')
        body.append(g, t)
        break
      }
      case 'recherche': {
        const input = h('input', { type: 'search', class: 'w-in', placeholder: 'Chercher une note… ou / pour une commande', autocomplete: 'off' })
        input.setAttribute('aria-label', 'Chercher une note ou lancer une commande')
        const list = h('div', { class: 'pal-list w-pal' })
        // rien n'est proposé tant qu'on n'a rien tapé (le widget « Reprendre » montre déjà les récentes)
        const p = attachPalette(app, input, list, { notes: true, limit: 6, recent: false })
        body.append(input, list, h('p', { class: 'muted small keys-only', textContent: 'Ctrl+P depuis n’importe où (Ctrl+K aussi, hors du texte d’une note).' }))
        this.cleanups.push(p.destroy)
        break
      }
      case 'raccourcis': {
        const acts: [string, string, () => void, ModuleId?][] = [
          ['＋', 'Nouvelle note', () => app.newNote()],
          ['📅', 'Note du jour', () => app.dailyNote()],
          ['📋', 'Depuis un modèle', () => app.run('modele'), 'modeles'],
          ['✏️', 'Dessin', () => app.run('dessin'), 'dessin'],
          ['📥', 'Capturer', () => app.run('capturer'), 'web'],
          ['🧮', 'Calcul IP', () => app.run('calcul-ip'), 'reseau'],
          ['🧩', 'Commandes', () => app.run('commandes'), 'commandes'],
          ['🕸', 'Graphe', () => app.run('graphe'), 'graphe'],
          ['🗂', 'Explorateur', () => app.run('explorateur')],
          ['✨', 'Assistant IA', () => app.run('ia'), 'ia'],
          ['⇪', 'Importer', () => app.run('importer')],
        ]
        const g = h('div', { class: 'w-acts' })
        for (const [ic, label, f, mod] of acts) {
          if (mod && !isOn(mod)) continue
          if (app.readOnly && /Nouvelle|jour|modèle|Dessin|Capturer|Importer/.test(label)) continue
          if (label === 'Explorateur' && isPhone()) continue
          const b = h('button', { type: 'button', class: 'w-act' }, h('span', { textContent: ic }), h('small', { textContent: label }))
          b.onclick = f
          g.append(b)
        }
        body.append(g)
        break
      }
      case 'reprendre': {
        const list = app.sorted(app.store.active).sort((a, b) => b.updated - a.updated).slice(0, 12)
        if (!list.length) body.append(empty('Aucune note pour l’instant.'))
        for (const n of list) body.append(noteRow(n.id, n.title, `${n.folder} · ${fmtDate(n.updated)}`, n.pinned ? '📌' : '📝'))
        break
      }
      case 'epinglees': {
        const list = app.store.active.filter((n) => n.pinned).sort((a, b) => b.updated - a.updated)
        if (!list.length) body.append(empty('Épingle une note avec 📌 (en haut de la note) pour la retrouver ici.'))
        for (const n of list) body.append(noteRow(n.id, n.title, n.folder, '📌'))
        break
      }
      case 'taches': tasksWidget(app, body, box, () => this.render()); break
      case 'calendrier': this.cleanups.push(calendarWidget(app, body)); break
      case 'jour': {
        const title = dayTitle()
        const today = app.store.active.find((n) => n.title === title)
        const open = h('button', { type: 'button', class: 'btn primary small', textContent: today ? '📅 Ouvrir la note du jour' : '📅 Commencer la note du jour', disabled: app.readOnly && !today })
        open.onclick = () => app.dailyNote()
        body.append(h('p', { class: 'w-day', textContent: title.split(' · ')[1] }), open)
        const past = app.store.active.filter((n) => n.folder === JOURNAL && /^\d{4}-\d\d-\d\d · /.test(n.title) && n.title !== title).sort((a, b) => b.title.localeCompare(a.title)).slice(0, 4)
        for (const n of past) body.append(noteRow(n.id, n.title.split(' · ')[1] ?? n.title, fmtDate(n.updated), '🗓'))
        break
      }
      case 'ip': {
        const input = h('input', { class: 'w-in', placeholder: '192.168.1.10/24', autocomplete: 'off', spellcheck: false, value: lastIp })
        input.setAttribute('aria-label', 'Adresse IP avec masque')
        const out = h('div', { class: 'w-ipout' })
        out.setAttribute('aria-live', 'polite')
        const calc = () => {
          lastIp = input.value // en mémoire seulement : un adressage client ne reste pas en clair sur le disque
          out.replaceChildren()
          if (!input.value.trim()) { out.append(empty('Adresse/masque : 10.0.0.5/8, ou 172.16.3.1 255.255.240.0')); return }
          const p = parseIp(input.value)
          if ('err' in p) { out.append(h('p', { class: 'muted small', textContent: p.err })); return }
          const r = calcNet(p.ipN, p.p)
          const rows: [string, string][] = [['Réseau', `${i2ip(r.net)}/${p.p}`], ['Masque', i2ip(maskOf(p.p))], ['Plage', r.hosts > 0 ? `${i2ip(r.first)} → ${i2ip(r.last)}` : '—'], ['Diffusion', i2ip(r.bc)], ['Hôtes', r.hosts.toLocaleString('fr-FR')]]
          out.append(h('dl', {}, ...rows.flatMap(([k, v]) => [h('dt', { textContent: k }), h('dd', { textContent: v })])))
        }
        input.oninput = calc
        calc()
        const more = h('button', { type: 'button', class: 'btn small', textContent: 'VLSM, ports… ›' })
        more.onclick = () => app.run('calcul-ip')
        body.append(input, out, more)
        break
      }
      case 'commandes': {
        const favs = loadFavs()
        void loadTemplates().then((s) => {
          const list = visibleTemplates(s).sort((a, b) => Number(favs.has(b.id)) - Number(favs.has(a.id)))
          if (!list.length) body.append(empty('Aucune commande : crée tes modèles avec 🧩 (Alt+M dans une note).'))
          for (const t of list.slice(0, 12)) {
            const star = h('button', { type: 'button', class: 'w-star' + (favs.has(t.id) ? ' on' : ''), textContent: favs.has(t.id) ? '★' : '☆', title: favs.has(t.id) ? 'Retirer des favorites' : 'Mettre en favorite (en haut de la liste)' })
            star.setAttribute('aria-label', `${star.title} : ${t.name}`)
            star.dataset.id = t.id
            star.onclick = () => { if (favs.has(t.id)) favs.delete(t.id); else favs.add(t.id); saveFavs(favs); this.render(); this.el.querySelector<HTMLElement>(`.w-star[data-id="${CSS.escape(t.id)}"]`)?.focus() }
            const go = h('button', { type: 'button', class: 'w-note' }, h('span', { class: 'w-t', textContent: t.name || 'Sans nom' }))
            go.onclick = () => app.run('commandes', t.id)
            body.append(h('div', { class: 'w-cmd' }, star, go))
          }
        })
          // verrouillé pendant la lecture : le tableau de bord se redessine au déverrouillage
          .catch((e) => { if (!(e instanceof LockedError)) throw e })
        break
      }
      case 'etat': stateWidget(app, body); break
      case 'graphe': {
        const host = h('div', { class: 'w-graph' })
        const big = h('button', { type: 'button', class: 'btn small w-graph-big', textContent: '⤢ Plein écran', title: 'Graphe complet (Alt+G)' })
        big.onclick = () => app.run('graphe')
        body.append(host, big)
        // le graphe est chargé à la demande (il n'alourdit pas le démarrage)
        void import('../graph/page').then((m) => requestAnimationFrame(() => { if (host.isConnected) this.cleanups.push(m.miniGraph(app, host)) }))
          .catch((e) => { body.prepend(h('p', { class: 'muted small', textContent: 'Graphe indisponible.' })); console.warn('Trame : mini-graphe', e) })
        break
      }
      case 'reglages': {
        body.append(settingsBlock(app))
        break
      }
    }
  }
}

/** Tâches non faites de toutes les notes, cochables sur place, échéances d'abord ; saisie rapide en haut. */
function tasksWidget(app: App, body: HTMLElement, box: HTMLElement, rerender: () => void) {
  if (!app.readOnly) {
    const input = h('input', { class: 'w-in', placeholder: 'Nouvelle tâche… (Entrée)', autocomplete: 'off' })
    input.setAttribute('aria-label', 'Nouvelle tâche')
    const date = h('input', { type: 'date', class: 'w-in w-due', title: 'Échéance (facultatif)' }) as HTMLInputElement
    date.setAttribute('aria-label', 'Échéance de la nouvelle tâche')
    const add = async () => {
      if (!input.value.trim()) { if (date.value) { toast('Écris d’abord la tâche'); input.focus() } return }
      if (await addTask(app, input.value, date.value || null)) { toast(`Tâche ajoutée dans « ${TODO_TITLE} »`); if (!app.atHome) rerender(); document.querySelector<HTMLElement>('#home .w-taches .w-in')?.focus() }
    }
    input.onkeydown = date.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } }
    body.append(h('div', { class: 'w-addtask' }, input, date))
  }
  const list = sortTasks(allTasks(app))
  // à échéance égale (ou sans), les notes les plus récemment modifiées d'abord
  const upd = new Map(app.store.active.map((n) => [n.id, n.updated]))
  list.sort((a, b) => (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0) || (upd.get(b.noteId) ?? 0) - (upd.get(a.noteId) ?? 0))
  const total = list.length
  const rows: HTMLElement[] = []
  for (const t of list.slice(0, 40)) {
    const cb = h('input', { type: 'checkbox', disabled: app.readOnly })
    cb.setAttribute('aria-label', `Cocher : ${t.text}`)
    cb.onchange = () => {
      const note = app.store.get(t.noteId)
      const doc = note && checkTask(note.doc, t.path, t.raw)
      if (!doc) { cb.checked = false; toast('La note a changé : ouvre-la pour cocher'); return }
      app.store.update(t.noteId, { doc })
      // la ligne reste (barrée) jusqu'au prochain affichage : pas de liste qui saute sous le doigt
      cb.disabled = true
      row.classList.add('done')
      toast('Tâche cochée', 6000, { label: 'Annuler', run: () => { if (uncheck(app, t.noteId, t.path, t.raw)) { cb.checked = false; cb.disabled = false; row.classList.remove('done') } } })
    }
    const go = h('button', { type: 'button', class: 'w-task-t', textContent: t.text, title: `Ouvrir « ${t.noteTitle} »` })
    go.onclick = () => app.open(t.noteId)
    const sub = h('small', { class: 'muted', textContent: t.noteTitle })
    if (t.due) { const d = dueLabel(t.due); sub.prepend(h('span', { class: 'w-due-l' + (d.late ? ' late' : ''), textContent: '📅 ' + d.label }), ' · ') }
    const row = h('div', { class: 'w-task' }, cb, h('div', {}, go, sub))
    rows.push(row)
  }
  // audit 0.3.8 : « toutes les cases sont cochées » seulement s'il y a des cases ; coffre sans tâche : on explique comment en créer
  if (!total) body.append(emptyMsg(app.store.active.some((n) => hasTask(n.doc))
    ? 'Rien à faire : toutes les cases sont cochées. « [] » en début de ligne crée une case, « 📅 2026-12-20 » lui donne une échéance.'
    : 'Aucune tâche pour l’instant. Écris-en une ci-dessus, ou tape « [] » en début de ligne dans une note (« 📅 2026-12-20 » lui donne une échéance).'))
  else { body.append(...rows); if (total > rows.length) body.append(emptyMsg(`… et ${total - rows.length} autres`)) }
  box.querySelector('.w-title')?.append(total ? h('span', { class: 'w-badge', textContent: String(total) }) : '')
}

/** « Annuler » après avoir coché depuis le tableau de bord : seulement si c'est bien la même case, toujours cochée. */
export function uncheckTask(doc: JSONContent, path: number[], text: string): JSONContent | null {
  const back = structuredClone(doc)
  let x: JSONContent | undefined = back
  for (const i of path) x = x?.content?.[i]
  if (!x || x.type !== 'taskItem' || !x.attrs?.checked) return null
  const own = (x.content ?? []).filter((c) => c.type !== 'taskList').map((c) => docText(c)).join(' ').replace(/\s+/g, ' ').trim()
  if (own !== text) return null
  x.attrs = { ...x.attrs, checked: false }
  return back
}
function uncheck(app: App, id: string, path: number[], text: string): boolean {
  const cur = app.store.get(id)
  // note ouverte entre-temps : l'éditeur a la main (sinon il réécrirait la version cochée)
  const back = cur && app.current?.id !== id ? uncheckTask(cur.doc, path, text) : null
  if (!back) { toast('Impossible d’annuler ici : ouvre la note pour décocher'); return false }
  app.store.update(id, { doc: back })
  return true
}

/** Dernière adresse du widget « Calcul IP » : en mémoire seulement, oubliée au verrouillage. */
let lastIp = ''

/** Enregistrement, synchro, place, version. */
function stateWidget(app: App, body: HTMLElement) {
  const st = app.store.state
  const dl = h('dl', { class: 'w-state' })
  const row = (k: string, v: string, cls = '') => dl.append(h('dt', { textContent: k }), h('dd', { class: cls, textContent: v }))
  row('Enregistré', st.kind === 'error' ? '⚠ en échec' : st.kind === 'saving' ? 'en cours…' : '✓ à jour', st.kind === 'error' ? 'bad' : 'ok')
  const sync = app.sync.summary()
  row('Synchro', sync.text, sync.warn ? 'bad' : '')
  const nN = app.store.active.length, nF = app.allFolders().length
  row('Notes', `${nN} · ${nF} dossier${nF > 1 ? 's' : ''}`)
  const last = Number(localStorage.getItem('trame-last-export') || 0)
  row('Sauvegarde', last ? fmtDate(last) : 'jamais (💾)')
  const place = h('dd', { textContent: '…' })
  if (!isDesktop()) { dl.append(h('dt', { textContent: 'Place' }), place); void storageInfo().then((i) => { place.textContent = i.usage != null && i.quota ? `${fmtBytes(i.usage)} sur ${fmtBytes(i.quota)}` : 'inconnue' }) }
  row('Version', version + (isDesktop() ? ' (bureau)' : ''))
  body.append(dl)
}

const emptyMsg = (t: string) => h('p', { class: 'muted small w-empty', textContent: t })

/**
 * Bloc « Réglages et outils » : sur le tableau de bord, ou dans une fenêtre (`onPick` la ferme avant d'agir).
 * Un seul exemplaire à la fois dans la page (le tableau de bord caché est vidé) : les identifiants restent uniques.
 */
export function settingsBlock(app: App, onPick?: () => void): HTMLElement {
  const g = h('div', { class: 'w-settings' })
  const item = (id: string, ic: string, label: string, title: string, f: () => void) => {
    const b = h('button', { type: 'button', class: 'w-set', title, id }, h('span', { textContent: ic }), h('small', { textContent: label }))
    b.onclick = () => { onPick?.(); f() }
    g.append(b)
  }
  item('syncBtn2', '☁', 'Synchronisation', 'Où ton coffre est rangé : Drive, NAS, dossier…', () => app.run('synchro'))
  item('vaultBtn', '🛡', 'Coffre et sécurité', 'Mot de passe, PIN, empreinte, clé de secours, verrouillage automatique', () => app.run('coffre'))
  item('modulesBtn', '🧩', 'Modules', 'Choisir les outils affichés (profils)', () => app.run('modules'))
  item('themeBtn', '🎨', 'Apparence', 'Couleurs, taille et police du texte', () => app.run('theme'))
  item('importBtn', '⇪', 'Importer', 'Restaurer une sauvegarde Trame (.zip ou .json), importer des notes', () => app.run('importer'))
  item('exportBtn', '💾', 'Sauvegarder', 'Télécharger une sauvegarde complète et chiffrée de Trame (.zip)', () => app.run('sauvegarder'))
  if (!isDesktop()) item('desktopBtn', '🖥', 'Version bureau', 'Télécharger Trame pour Windows', () => app.run('version-bureau'))
  item('helpBtn2', '❔', 'Aide', 'Comment faire : 60 fiches, et un guide pas à pas', () => app.run('aide'))
  item('keysBtn', '⌨', 'Raccourcis', 'Tous les raccourcis clavier (F1)', () => app.run('raccourcis'))
  item('aboutBtn', 'ℹ', 'À propos', 'Version, licence, code source', () => app.run('a-propos'))
  const wrap = h('div', {}, g)
  if (!onPick) wrap.append(h('details', { class: 'w-theme' }, h('summary', { textContent: '🎨 Apparence rapide' }), quickPicker()))
  return wrap
}

/** Les commandes de la palette qui ne sont pas sur un widget restent trouvables : liste pour l'aide. */
export const commandsHelp = (app: App) => available(app).map((c) => `/${c.name}`).join(' ')

function greeting() {
  const hr = new Date().getHours()
  return hr < 5 ? 'Bonne nuit' : hr < 12 ? 'Bonjour' : hr < 18 ? 'Bon après-midi' : 'Bonsoir'
}
