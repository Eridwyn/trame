/**
 * Graphe des liens en pleine page (Alt+G, ou depuis le tableau de bord), et le petit graphe du tableau de bord.
 * Tout marche sans rien régler ; les réglages (filtres, groupes de couleurs, affichage, forces, vues enregistrées)
 * sont dans un panneau replié. Réglages rangés dans le coffre (chiffrés, synchronisés : voir prefs.ts).
 */
import type { App } from '../ui/app'
import { h, toast, fold } from '../ui/dom'
import { buildGraph, filterGraph, factsOf, equipmentOfSvg, type GNode, type GroupKind } from './data'
import { loadGraphPrefs, saveGraphPrefs as savePrefs, flushGraphPrefs, type GraphPrefs, type Settings, type SavedView } from './prefs'
import { GraphView, DEFAULT_LOOK, PALETTE, type Look } from './view'
import * as assets from '../store/assets'
import { folderTree } from '../clip/folder'
import { isOn } from '../modules/modules'
import { isPhone } from '../ui/phone'
import { modal } from '../ui/dom'

export type { Settings, SavedView }
type Stored = GraphPrefs

// ------------------------------------------------------------------ équipements des schémas (lus une fois)
const eqCache = new Map<string, string[]>()
let eqLoading: Promise<void> | null = null
async function loadEquipment(srcs: string[]) {
  const todo = [...new Set(srcs)].filter((s) => !eqCache.has(s)).slice(0, 300)
  for (const src of todo) {
    let svg = ''
    try {
      if (src.startsWith(assets.ASSET_PREFIX)) { const a = await assets.load(src); if (a && /svg/.test(a.type)) svg = new TextDecoder().decode(a.data) }
      else if (src.startsWith('data:image/svg+xml')) {
        const i = src.indexOf(',')
        svg = src.slice(0, i).includes(';base64') ? new TextDecoder().decode(Uint8Array.from(atob(src.slice(i + 1)), (c) => c.charCodeAt(0))) : decodeURIComponent(src.slice(i + 1))
      }
    } catch { /* dessin illisible : sans équipement */ }
    eqCache.set(src, svg ? equipmentOfSvg(svg) : [])
  }
}

/**
 * Lance `f` une fois l'index de recherche complet (audit 0.3.8 v4, code-perfs I1) : au démarrage il se
 * remplit par lots ; graphOf l'appellerait sinon d'un coup (gel de 0,6 à 1,7 s). `alive` : la vue est-elle encore là ?
 */
function whenIndexed(app: App, alive: () => boolean, f: () => void): boolean {
  if (app.search.ready) { f(); return true }
  void app.search.whenReady().then(() => { if (alive()) f() })
  return false
}

/** Le graphe d'après les notes de l'appli et des réglages. */
function graphOf(app: App, s: Settings, center: string | null) {
  const notes = [...app.store.notes.values()]
  app.search.sync(notes)
  const g = buildGraph({ notes, text: (id) => app.search.text(id), equipment: (src) => eqCache.get(src) }, s)
  const tags = (id: string) => { const n = app.store.get(id); return n ? factsOf(n.doc, app.search.text(id)).tags : [] }
  return { g: filterGraph(g, { ...s, depth: s.local ? s.depth : 0 }, s.local ? center : null, tags), tags }
}

function needEquipment(app: App, s: Settings, then: () => void) {
  if (!s.equipment) return
  const srcs = app.store.active.flatMap((n) => factsOf(n.doc).drawings)
  if (srcs.every((x) => eqCache.has(x))) return
  eqLoading ??= loadEquipment(srcs).finally(() => { eqLoading = null })
  void eqLoading.then(then)
}

/** Ouvre la note d'un nœud (ou cherche le tag). */
function openNode(app: App, n: GNode, close: () => void) {
  if (n.kind === 'tag') { close(); app.searchFor(n.label); return }
  if (n.noteId && app.store.get(n.noteId)) { close(); app.open(n.noteId) }
}

// ------------------------------------------------------------------ pleine page
let page: { close: () => void } | null = null
export const graphOpen = () => !!page

export function openGraph(app: App, opts: { local?: boolean } = {}) {
  if (page) { page.close(); return }
  const prefs = loadGraphPrefs()
  const s = prefs.s
  if (opts.local !== undefined) s.local = opts.local && !!app.lastNoteId()
  const center = () => app.lastNoteId()

  const canvasHost = h('div', { class: 'gp-canvas' })
  const count = h('span', { class: 'gp-count' })
  const search = h('input', { type: 'search', class: 'gp-search', placeholder: 'Filtrer (titre)…', value: s.search, autocomplete: 'off' })
  search.setAttribute('aria-label', 'Filtrer le graphe par titre')
  const scope = h('div', { class: 'gp-seg', role: 'radiogroup' })
  scope.setAttribute('aria-label', 'Étendue')
  const allB = h('button', { type: 'button', textContent: 'Tout le carnet' })
  const locB = h('button', { type: 'button', textContent: 'Autour de la note' })
  scope.append(allB, locB)
  const viewSel = h('select', { class: 'gp-views', title: 'Vues enregistrées' })
  viewSel.setAttribute('aria-label', 'Vue enregistrée')
  const fitB = h('button', { type: 'button', class: 'iconbtn', textContent: '⤢', title: 'Recadrer (0, ou double-clic dans le vide)' })
  fitB.setAttribute('aria-label', 'Recadrer')
  const zIn = h('button', { type: 'button', class: 'iconbtn', textContent: '＋', title: 'Zoomer (+)' })
  const zOut = h('button', { type: 'button', class: 'iconbtn', textContent: '－', title: 'Dézoomer (−)' })
  zIn.setAttribute('aria-label', 'Zoomer'); zOut.setAttribute('aria-label', 'Dézoomer')
  const setB = h('button', { type: 'button', class: 'iconbtn', textContent: '⚙', title: 'Réglages du graphe' })
  setB.setAttribute('aria-label', 'Réglages du graphe')
  setB.setAttribute('aria-expanded', String(prefs.panel))
  const closeB = h('button', { type: 'button', class: 'iconbtn', textContent: '✕', title: 'Fermer (Échap)' })
  closeB.setAttribute('aria-label', 'Fermer le graphe')
  const panel = h('aside', { class: 'gp-panel' })
  panel.hidden = !prefs.panel
  const help = h('p', { class: 'gp-help', textContent: isPhone() ? 'Touche un point pour ouvrir la note.' : 'Clic : ouvrir · glisser : déplacer · molette : zoomer · survol : voisins · clavier : flèches de point en point, Entrée ouvre' })
  const box = h('div', { class: 'graph-page' },
    h('div', { class: 'gp-top' }, h('h2', { textContent: '🕸 Graphe des liens' }), scope, search, viewSel, count, h('span', { class: 'gp-sp' }), zOut, zIn, fitB, setB, closeB),
    h('div', { class: 'gp-body' }, h('div', { class: 'gp-main' }, canvasHost, help), panel))
  const ov = h('div', { class: 'overlay gp-ov' }, box)
  const release = modal(ov, box, () => close())
  const view = new GraphView(canvasHost)
  view.look = s
  const close = () => { view.destroy(); release(); page = null; void flushGraphPrefs() }
  page = { close }
  const mine = page
  closeB.onclick = close
  fitB.onclick = () => view.fit()
  zIn.onclick = () => view.zoom(1.3)
  zOut.onclick = () => view.zoom(1 / 1.3)
  setB.onclick = () => { panel.hidden = !panel.hidden; prefs.panel = !panel.hidden; setB.setAttribute('aria-expanded', String(prefs.panel)); savePrefs(prefs) }
  view.onOpen = (n) => openNode(app, n, close)
  view.onStyle = () => paintLegend(panel, view, s)

  let tagsFn: (id: string) => string[] = () => []
  const rebuild = (heat = true) => {
    savePrefs(prefs)
    // index pas encore prêt : whenIndexed rappellera rebuild à la fin, avec les réglages du moment (sinon gel)
    if (!app.search.ready) return
    const { g, tags } = graphOf(app, s, center())
    tagsFn = tags
    view.tagsOf = tags
    view.center = s.local ? center() : null
    view.look = s
    if (heat) view.set(g); else view.restyle()
    paintLegend(panel, view, s)
    count.textContent = `${g.nodes.length} · ${g.links.length} lien${g.links.length > 1 ? 's' : ''}`
    allB.classList.toggle('on', !s.local); locB.classList.toggle('on', s.local)
    allB.setAttribute('aria-checked', String(!s.local)); locB.setAttribute('aria-checked', String(s.local))
    allB.setAttribute('role', 'radio'); locB.setAttribute('role', 'radio')
    locB.disabled = !center()
    needEquipment(app, s, () => { if (page === mine) rebuild() })
  }
  void tagsFn
  allB.onclick = () => { s.local = false; rebuild() }
  locB.onclick = () => { s.local = true; rebuild() }
  let st: ReturnType<typeof setTimeout> | undefined
  search.oninput = () => { clearTimeout(st); st = setTimeout(() => { s.search = search.value; rebuild() }, 150) }

  const renderViews = () => {
    viewSel.replaceChildren(h('option', { value: '', textContent: prefs.views.length ? 'Vues…' : 'Aucune vue' }))
    prefs.views.forEach((v, i) => viewSel.append(h('option', { value: String(i), textContent: v.name })))
    viewSel.disabled = !prefs.views.length
  }
  viewSel.onchange = () => {
    const v = prefs.views[Number(viewSel.value)]
    viewSel.value = ''
    if (!v) return
    Object.assign(s, structuredClone(v.s))
    search.value = s.search
    renderPanel(); rebuild()
    toast(`Vue « ${v.name} »`)
  }
  renderViews()

  const renderPanel = (): void => fillPanel({ app, s, prefs, view, panel, search, rebuild, renderViews, renderPanel })
  renderPanel()
  if (!whenIndexed(app, () => page === mine, () => rebuild())) count.textContent = 'Graphe en préparation…'
  ;(s.local ? locB : allB).focus()
}


interface PanelCtx { app: App; s: Settings; prefs: Stored; view: GraphView; panel: HTMLElement; search: HTMLInputElement; rebuild: (heat?: boolean) => void; renderViews: () => void; renderPanel: () => void }

/** Légende de la couleur automatique : un point de couleur par dossier affiché. */
function paintLegend(panel: HTMLElement, view: GraphView, s: Settings) {
  const box = panel.querySelector<HTMLElement>('.gp-legend')
  if (!box) return
  const rows = s.autoColor ? view.legend() : []
  box.hidden = !rows.length
  // nom du dernier dossier, décalé selon sa profondeur (le chemin complet au survol)
  const depth = (f: string) => f.split(' / ').length
  const top = Math.min(...rows.map((r) => depth(r.folder)))
  box.replaceChildren(...rows.map((r) => {
    const dot = h('span', { class: 'gp-dot' })
    dot.style.background = r.color
    const row = h('div', { class: 'gp-leg', title: r.folder }, dot, h('span', { class: 'gp-leg-name', textContent: r.folder.split(' / ').pop()! }), h('span', { class: 'muted small', textContent: String(r.count) }))
    row.style.paddingLeft = Math.min(4, depth(r.folder) - top) * 12 + 'px'
    return row
  }))
}

/** Panneau des réglages du graphe (replié par défaut). */
function fillPanel({ app, s, prefs, view, panel, search, rebuild, renderViews, renderPanel }: PanelCtx) {
  panel.replaceChildren()
  const sec = (title: string, open: boolean, ...kids: (Node | null)[]) => {
    const d = h('details', { class: 'gp-sec', open }, h('summary', { textContent: title }), ...kids)
    return d
  }
  const check = (label: string, key: 'orphans' | 'showTags' | 'attachments' | 'equipment' | 'arrows' | 'clusters' | 'autoColor', title = '') => {
    const cb = h('input', { type: 'checkbox', checked: !!s[key] })
    cb.onchange = () => { s[key] = cb.checked; rebuild(key !== 'arrows' && key !== 'autoColor') }
    return h('label', { class: 'gp-check', title }, cb, ' ' + label)
  }
  const range = (label: string, key: 'nodeSize' | 'linkWidth' | 'repel' | 'linkForce' | 'linkDist' | 'gravity' | 'depth', min: number, max: number, step: number, heat: boolean) => {
    const r = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(s[key]) })
    r.setAttribute('aria-label', label)
    r.oninput = () => { s[key] = Number(r.value); if (key === 'depth') rebuild(); else if (heat) { view.look = s; view.heat(0.5); savePrefs(prefs) } else { view.look = s; view.restyle(); savePrefs(prefs) } }
    return h('label', { class: 'gp-range' }, h('span', { textContent: label }), r)
  }

  // Filtres
  const folders = h('div', { class: 'gp-folders' })
  const allF = app.allFolders()
  for (const r of folderTree(allF)) {
    const cb = h('input', { type: 'checkbox', checked: s.folders.includes(r.key) })
    cb.onchange = () => { s.folders = cb.checked ? [...s.folders, r.key] : s.folders.filter((x) => x !== r.key); rebuild() }
    const l = h('label', { class: 'gp-check', title: r.key }, cb, ' 📁 ' + r.label)
    l.style.paddingLeft = r.depth * 14 + 'px'
    folders.append(l)
  }
  if (!allF.length) folders.append(h('p', { class: 'muted small', textContent: 'Aucun dossier' }))
  const tags = h('input', { class: 'dlg-in small', placeholder: '#vlan, #cours', value: s.tags.join(', ') })
  tags.setAttribute('aria-label', 'Tags exigés')
  tags.onchange = () => { s.tags = tags.value.split(/[,\s]+/).map((t) => t.trim().replace(/^#/, '')).filter(Boolean); rebuild() }
  const locDepth = range('Profondeur (autour de la note)', 'depth', 1, 5, 1, true)
  panel.append(sec('Filtres', true,
    h('div', { class: 'gp-sub', textContent: 'Dossiers (aucun coché = tous)' }), folders,
    h('label', { class: 'gp-field' }, h('span', { textContent: 'Avec les tags' }), tags),
    check('Notes sans lien (orphelines)', 'orphans'),
    check('Tags en points', 'showTags', 'Chaque #tag devient un point relié à ses notes'),
    check('Pièces jointes', 'attachments'),
    isOn('dessin') ? check('Équipements des schémas', 'equipment', 'Chaque équipement de tes schémas réseau, relié à la note du schéma et aux notes qui citent son nom') : null,
    locDepth))

  // Groupes de couleurs
  const groups = h('div', { class: 'gp-groups' })
  const renderGroups = () => {
    groups.replaceChildren()
    s.groups.forEach((g, i) => {
      const kind = h('select', { class: 'dlg-in small' })
      for (const [v, t] of [['folder', 'Dossier'], ['tag', 'Tag'], ['title', 'Titre contient']] as [GroupKind, string][]) kind.append(h('option', { value: v, textContent: t }))
      kind.value = g.kind
      kind.setAttribute('aria-label', 'Type de règle')
      const val = h('input', { class: 'dlg-in small', value: g.value, placeholder: g.kind === 'tag' ? '#vlan' : g.kind === 'folder' ? 'Réseau' : 'mot' })
      val.setAttribute('aria-label', 'Valeur')
      if (g.kind === 'folder') { val.setAttribute('list', 'gp-folder-list') }
      const col = h('input', { type: 'color', class: 'gp-color', value: g.color })
      col.setAttribute('aria-label', 'Couleur du groupe')
      const del = h('button', { type: 'button', class: 'iconbtn', textContent: '×', title: 'Retirer ce groupe' })
      del.setAttribute('aria-label', 'Retirer ce groupe')
      kind.onchange = () => { g.kind = kind.value as GroupKind; renderGroups(); rebuild(false) }
      val.oninput = () => { g.value = val.value; rebuild(false) }
      col.oninput = () => { g.color = col.value; rebuild(false) }
      del.onclick = () => { s.groups.splice(i, 1); renderGroups(); rebuild(false) }
      groups.append(h('div', { class: 'gp-group' }, col, kind, val, del))
    })
  }
  renderGroups()
  const dl = h('datalist', { id: 'gp-folder-list' })
  for (const f of allF) dl.append(h('option', { value: f }))
  const addG = h('button', { type: 'button', class: 'btn small', textContent: '＋ Groupe' })
  addG.onclick = () => { s.groups.push({ kind: 'folder', value: '', color: PALETTE[s.groups.length % (PALETTE.length - 1)] }); renderGroups(); (groups.lastElementChild?.querySelector('input:not([type=color])') as HTMLElement | null)?.focus() }
  const legend = h('div', { class: 'gp-legend' })
  panel.append(sec('Groupes de couleurs', s.groups.length > 0 || s.autoColor, check('Couleur automatique par dossier', 'autoColor', 'Une couleur par dossier (sous-dossiers compris)'), legend, groups, dl, addG,
    h('p', { class: 'muted small', textContent: 'Le premier groupe qui correspond donne sa couleur.' })))
  paintLegend(panel, view, s)

  // Affichage
  const labels = h('select', { class: 'dlg-in small' })
  for (const [v, t] of [['zoom', 'En zoomant'], ['always', 'Toujours'], ['hover', 'Au survol'], ['never', 'Jamais']]) labels.append(h('option', { value: v, textContent: t }))
  labels.value = s.labels
  labels.onchange = () => { s.labels = labels.value as Look['labels']; view.look = s; view.draw(); savePrefs(prefs) }
  panel.append(sec('Affichage', false,
    range('Taille des points', 'nodeSize', 0.4, 3, 0.1, false),
    range('Épaisseur des liens', 'linkWidth', 0.3, 4, 0.1, false),
    h('label', { class: 'gp-field' }, h('span', { textContent: 'Titres' }), labels),
    check('Flèches (sens des liens)', 'arrows')))

  // Forces
  const reset = h('button', { type: 'button', class: 'btn small', textContent: 'Valeurs par défaut' })
  reset.onclick = () => { Object.assign(s, { repel: DEFAULT_LOOK.repel, linkForce: DEFAULT_LOOK.linkForce, linkDist: DEFAULT_LOOK.linkDist, gravity: DEFAULT_LOOK.gravity, clusters: false }); renderPanel(); view.look = s; view.heat(0.8); savePrefs(prefs) }
  panel.append(sec('Forces', false,
    range('Écartement des notes', 'repel', 0.1, 5, 0.1, true),
    range('Attraction des liens', 'linkForce', 0.1, 3, 0.1, true),
    range('Longueur des liens', 'linkDist', 15, 250, 5, true),
    range('Gravité vers le centre', 'gravity', 0, 3, 0.1, true),
    check('Regrouper par dossier', 'clusters'), reset))

  // Vues enregistrées
  const vlist = h('div', { class: 'gp-vlist' })
  prefs.views.forEach((v, i) => {
    const use = h('button', { type: 'button', class: 'btn small', textContent: v.name, title: 'Appliquer cette vue' })
    use.onclick = () => { Object.assign(s, structuredClone(v.s)); search.value = s.search; renderPanel(); rebuild() }
    const del = h('button', { type: 'button', class: 'iconbtn', textContent: '×', title: 'Supprimer la vue' })
    del.setAttribute('aria-label', `Supprimer la vue ${v.name}`)
    del.onclick = () => { prefs.views.splice(i, 1); savePrefs(prefs); renderViews(); renderPanel() }
    vlist.append(h('div', { class: 'gp-view' }, use, del))
  })
  const vname = h('input', { class: 'dlg-in small', placeholder: 'Nom : Réseau, Cours…' })
  vname.setAttribute('aria-label', 'Nom de la vue')
  const vsave = h('button', { type: 'button', class: 'btn small primary', textContent: 'Enregistrer' })
  vsave.onclick = () => {
    const name = vname.value.trim()
    if (!name) { vname.focus(); return }
    const copy = structuredClone(s)
    const i = prefs.views.findIndex((v) => fold(v.name) === fold(name))
    if (i >= 0) prefs.views[i] = { name, s: copy }; else prefs.views.push({ name, s: copy })
    savePrefs(prefs); renderViews(); renderPanel(); toast(`Vue « ${name} » enregistrée`)
  }
  panel.append(sec('Vues enregistrées', prefs.views.length > 0, vlist, h('div', { class: 'gp-vsave' }, vname, vsave)))
}

// ------------------------------------------------------------------ petit graphe (tableau de bord)
export function miniGraph(app: App, host: HTMLElement): () => void {
  const prefs = loadGraphPrefs()
  const center = app.lastNoteId()
  const s: Settings = { ...prefs.s, search: '', local: !!center, depth: 2, labels: 'hover' }
  const view = new GraphView(host, true)
  view.onOpen = (n) => openNode(app, n, () => {})
  const draw = () => {
    const { g, tags } = graphOf(app, s, center)
    view.tagsOf = tags
    view.center = s.local ? center : null
    view.look = s
    view.set(g)
    if (!g.nodes.length) host.dataset.empty = '1'; else delete host.dataset.empty
  }
  let gone = false
  const alive = () => !gone && host.isConnected
  if (!whenIndexed(app, alive, () => { draw(); needEquipment(app, s, () => { if (alive()) draw() }) })) {
    host.dataset.loading = '1'
    host.setAttribute('aria-busy', 'true')
    void app.search.whenReady().then(() => { delete host.dataset.loading; host.removeAttribute('aria-busy') })
  }
  return () => { gone = true; view.destroy() }
}
