/**
 * Modèles de note : choisir un modèle, remplir ses champs, créer la note ; enregistrer une note comme modèle ;
 * bandeau d'un modèle ouvert (titre des notes créées, dossier où les ranger, « Utiliser »).
 */
import { INBOX, placeForNew } from '../projets/projets'
import type { App } from '../ui/app'
import { h, toast, dialog, fold } from '../ui/dom'
import { withParents, folderTree } from '../clip/folder'
import { BUILTINS } from './builtins'
import { TEMPLATE_DIR, isTemplateFolder, userTemplates, templateVars, initialValues, instantiate, AUTO, type TemplateDef } from './templates'
import type { Variable } from '../modules/commandes'
import type { Note } from '../model'

/** Tous les modèles : ceux de l'utilisateur d'abord, puis ceux de Trame qu'il n'a pas déjà personnalisés. */
export function allTemplates(app: App): TemplateDef[] {
  const mine = userTemplates(app.store.active)
  const names = new Set(mine.map((t) => fold(t.name)))
  return [...mine, ...BUILTINS.filter((b) => !names.has(fold(b.name)))]
}

/** Fenêtre « Nouvelle note depuis un modèle ». `folder` : dossier imposé (clic droit sur un dossier). */
export async function openTemplatePicker(app: App, folder?: string, arg = '') {
  if (app.readOnly) { toast('Lecture seule'); return }
  const list = allTemplates(app)
  // « /modele tp » : le modèle qui correspond, directement
  if (arg) {
    const k = fold(arg)
    const hit = list.find((t) => fold(t.name) === k) ?? list.find((t) => fold(t.name).includes(k))
    if (hit) { await useTemplate(app, hit, folder); return }
  }
  let close = () => {}
  let picked: TemplateDef | null = null
  let after: (() => void) | null = null
  const grid = h('div', { class: 'tpl-grid' })
  const add = (t: TemplateDef) => {
    const b = h('button', { type: 'button', class: 'tpl-card' }, h('span', { class: 'tpl-ic', textContent: t.icon }), h('b', { textContent: t.name }), h('small', { class: 'muted', textContent: t.desc ?? (t.folder ? `Rangée dans « ${t.folder} »` : 'Ton modèle') }))
    b.onclick = () => { picked = t; close() }
    if (t.builtin) {
      const edit = h('button', { type: 'button', class: 'tpl-edit', textContent: '✎', title: `Personnaliser « ${t.name} » (il devient ton modèle, dans le dossier ${TEMPLATE_DIR})` })
      edit.setAttribute('aria-label', edit.title)
      edit.onclick = (e) => { e.stopPropagation(); after = () => void customize(app, t); close() }
      grid.append(h('div', { class: 'tpl-cell' }, b, edit))
    } else grid.append(h('div', { class: 'tpl-cell' }, b))
  }
  list.forEach(add)
  const foot = h('div', { class: 'tpl-foot' })
  const blank = h('button', { type: 'button', class: 'btn small', textContent: '＋ Nouveau modèle vide' })
  blank.onclick = () => { after = () => void newBlankTemplate(app); close() }
  foot.append(blank)
  if (app.current && !app.atHome && !isTemplateFolder(app.current.folder)) {
    const save = h('button', { type: 'button', class: 'btn small', textContent: '📋 Enregistrer la note ouverte comme modèle' })
    save.onclick = () => { after = () => void saveAsTemplate(app); close() }
    foot.append(save)
  }
  const body = h('div', {},
    h('p', { class: 'muted small', textContent: `Tes modèles sont des notes du dossier « ${TEMPLATE_DIR} » : modifie-les comme une note. Champs à remplir : {hôte}, {salle=B204}, {état=En cours|Fait} ; {date}, {heure}, {jour} se remplissent seuls.` }),
    grid, foot)
  const p = dialog({ title: '📋 Nouvelle note depuis un modèle' + (folder ? ` dans « ${folder} »` : ''), body, ok: 'Fermer', cancel: false, wide: true })
  close = () => (body.closest('.dlg')?.querySelector('.dlg-btns .btn') as HTMLButtonElement | null)?.click()
  // focus sur le premier modèle (la fenêtre le met sinon sur « Fermer », tout en bas)
  grid.querySelector<HTMLElement>('.tpl-card')?.focus()
  await p
  if (picked) await useTemplate(app, picked, folder)
  else (after as (() => void) | null)?.()
}

/** Fenêtre des champs à remplir ; null = annulé. */
async function askFields(vars: Variable[], name: string): Promise<Record<string, string> | null> {
  const values = initialValues(vars)
  if (!vars.length) return values
  const rows: HTMLElement[] = []
  const inputs: [string, HTMLInputElement | HTMLSelectElement][] = []
  for (const v of vars) {
    let el: HTMLInputElement | HTMLSelectElement
    if (v.choices) {
      el = h('select', {}) as HTMLSelectElement
      for (const c of v.choices) el.append(h('option', { value: c, textContent: c }))
      el.value = values[v.name]
    } else {
      el = h('input', { value: values[v.name], autocomplete: 'off', spellcheck: false, placeholder: AUTO.has(v.name.toLowerCase()) ? '' : 'laisser vide = à compléter plus tard' }) as HTMLInputElement
    }
    inputs.push([v.name, el])
    rows.push(h('label', { class: 'lock-field' }, h('span', { textContent: v.name }), el))
  }
  const body = h('div', { class: 'tpl-fields' }, ...rows)
  setTimeout(() => inputs[0]?.[1].focus(), 0)
  body.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); (body.closest('.dlg')?.querySelector('.dlg-btns .btn.primary') as HTMLButtonElement | null)?.click() }
  })
  const ok = await dialog({ title: `📋 ${name}`, body, ok: 'Créer la note' })
  if (!ok) return null
  for (const [k, el] of inputs) values[k] = el.value.trim()
  return values
}

/** Crée une note depuis un modèle (champs demandés s'il y en a) et l'ouvre. */
export async function useTemplate(app: App, tpl: TemplateDef, folder?: string) {
  if (app.readOnly) { toast('Lecture seule'); return }
  if (!app.roomToWrite()) return
  app.commitEditor()
  // le modèle ouvert vient peut-être d'être modifié : on prend sa version à jour
  const fresh = tpl.builtin ? tpl : userTemplates(app.store.active).find((t) => t.id === tpl.id) ?? tpl
  const values = await askFields(templateVars(fresh), fresh.name)
  if (!values) return
  const { title, doc } = instantiate(fresh, values)
  // modèle de note du jour (« {note-du-jour} » dans le titre) : la note de ce jour existe déjà ? on l'ouvre
  if (fresh.title.includes('{note-du-jour}')) {
    const ex = app.store.active.find((n) => n.title === title && !isTemplateFolder(n.folder))
    if (ex) { app.open(ex.id); toast('Cette note du jour existe déjà : la voici.'); return }
  }
  const cur = app.current?.folder
  let target = folder ?? fresh.folder ?? placeForNew(app) ?? (cur && !isTemplateFolder(cur) ? cur : undefined) ?? app.store.folders.find((f) => !isTemplateFolder(f)) ?? 'Général'
  if (isTemplateFolder(target)) target = 'Général' // une note faite d'un modèle n'est pas un modèle
  if (target !== INBOX && !app.allFolders().includes(target)) await app.store.setFolders(withParents([...app.store.folders, target])).catch((e) => console.warn('Trame : dossier du modèle', e))
  const n = app.store.create(target, title, doc)
  app.open(n.id)
  app.editor.commands.focus('start')
  toast(`Note créée depuis « ${fresh.name} »` + (fresh.folder || folder ? ` dans « ${target} »` : ''))
}

/**
 * Réglages d'un modèle qu'on vient de créer, posés DANS LA MÊME ÉTAPE que la création : la note n'est pas
 * encore écrite (l'écriture part juste après), donc pas de « modification » ni de version « Avant modification »
 * inutile (créer puis modifier en faisait une à chaque fois).
 */
function setTemplateMeta(n: Note, meta: Pick<Note, 'tplTitle' | 'tplFolder'>) {
  Object.assign(n, meta)
}

async function ensureTemplateDir(app: App) {
  if (!app.store.folders.includes(TEMPLATE_DIR)) await app.store.setFolders([...app.store.folders, TEMPLATE_DIR])
}

/** Copie un modèle de Trame dans « Modèles » pour le modifier. */
export async function customize(app: App, tpl: TemplateDef) {
  if (!app.roomToWrite()) return
  await ensureTemplateDir(app)
  app.commitEditor()
  const n = app.store.create(TEMPLATE_DIR, tpl.name, structuredClone(tpl.doc))
  setTemplateMeta(n, { tplTitle: tpl.title, ...(tpl.folder ? { tplFolder: tpl.folder } : {}) })
  app.open(n.id)
  toast(`« ${tpl.name} » est maintenant ton modèle : modifie-le comme une note.`, 6000)
}

async function newBlankTemplate(app: App) {
  const name = (await dialog({ title: 'Nouveau modèle', input: '', placeholder: 'Nom : Fiche serveur, Compte rendu…', ok: 'Créer' }))?.trim()
  if (!name || !app.roomToWrite()) return
  await ensureTemplateDir(app)
  app.commitEditor()
  const n = app.store.create(TEMPLATE_DIR, name)
  app.open(n.id)
  app.editor.commands.focus('start')
}

/** Copie la note ouverte dans « Modèles » (la note elle-même ne bouge pas). */
export async function saveAsTemplate(app: App) {
  const cur = app.current
  if (!cur || app.atHome) { toast('Ouvre d’abord la note à copier en modèle'); return }
  if (isTemplateFolder(cur.folder)) { toast('Cette note est déjà un modèle'); return }
  if (!app.roomToWrite()) return
  app.commitEditor()
  const name = h('input', { class: 'dlg-in', value: cur.title, placeholder: 'Nom du modèle' })
  const sel = folderSelect(app, cur.folder)
  const body = h('div', {},
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Nom du modèle' }), name),
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Ranger les notes créées dans' }), sel),
    h('p', { class: 'muted small', textContent: 'Astuce : remplace ensuite dans le modèle ce qui change à chaque fois par un champ, par exemple {hôte} ou {ip} ; Trame le demandera à la création.' }))
  if (!(await dialog({ title: '📋 Enregistrer comme modèle', body, ok: 'Créer le modèle' }))) return
  await ensureTemplateDir(app)
  const fresh = app.store.get(cur.id) ?? cur
  const n = app.store.create(TEMPLATE_DIR, name.value.trim() || cur.title || 'Modèle', structuredClone(fresh.doc))
  if (sel.value) setTemplateMeta(n, { tplFolder: sel.value })
  app.open(n.id)
  toast('Modèle créé : remplace ce qui change par des {champs}.', 7000)
}

function folderSelect(app: App, value = ''): HTMLSelectElement {
  const sel = h('select', { class: 'dlg-in' }) as HTMLSelectElement
  sel.append(h('option', { value: '', textContent: '(le dossier ouvert à ce moment-là)' }))
  for (const r of folderTree(app.allFolders())) {
    if (isTemplateFolder(r.key)) continue
    sel.append(h('option', { value: r.key, textContent: '\u00a0\u00a0'.repeat(r.depth) + '📁 ' + r.label }))
  }
  sel.value = value && [...sel.options].some((o) => o.value === value) ? value : ''
  return sel
}

/** Bandeau sous le titre d'un modèle ouvert. Vide (caché) pour une note ordinaire. */
export function renderTemplateBar(app: App, bar: HTMLElement) {
  const n = app.current
  bar.replaceChildren()
  bar.hidden = !n || !!n.trashed || !isTemplateFolder(n.folder)
  if (bar.hidden || !n) return
  const ro = app.readOnly
  const title = h('input', { class: 'tpl-title', value: n.tplTitle ?? '', placeholder: n.title || 'titre du modèle', disabled: ro, spellcheck: false }) as HTMLInputElement
  title.setAttribute('aria-label', 'Titre des notes créées avec ce modèle')
  title.title = 'Titre des notes créées, avec des champs : TP {sujet} · {date}. Vide : le nom du modèle.'
  title.onchange = () => { app.store.update(n.id, { tplTitle: title.value.trim() || undefined }) }
  const sel = folderSelect(app, n.tplFolder)
  sel.disabled = ro
  sel.classList.remove('dlg-in')
  sel.setAttribute('aria-label', 'Dossier où ranger les notes créées avec ce modèle')
  sel.onchange = () => { app.store.update(n.id, { tplFolder: sel.value || undefined }) }
  const use = h('button', { type: 'button', class: 'btn small primary', textContent: '＋ Nouvelle note avec ce modèle', disabled: ro })
  use.onclick = () => { const t = userTemplates([app.store.get(n.id) ?? n])[0]; if (t) void useTemplate(app, t) }
  const fields = templateVars({ title: n.tplTitle ?? n.title, doc: n.doc }).map((v) => v.name)
  bar.append(
    h('span', { class: 'tpl-badge', textContent: '📋 Modèle' }),
    h('label', {}, h('span', { class: 'muted small', textContent: 'Titre des notes ' }), title),
    h('label', {}, h('span', { class: 'muted small', textContent: 'rangées dans ' }), sel),
    use,
    h('small', { class: 'muted tpl-vars', textContent: fields.length ? `Champs : ${fields.map((f) => `{${f}}`).join(' ')}` : 'Pas encore de champ : écris {hôte}, {ip}, {date}… là où le texte change.' }),
  )
}
