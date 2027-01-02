/** Fenêtres des modules : réglage des modules/profils, et commandes à variables. */
import type { Editor } from '@tiptap/core'
import { h, toast, dialog, modal } from '../ui/dom'
import { MODULES, PROFILES, current, saveModules, profileOf, type ModuleId } from './modules'
import { loadTemplates, saveTemplate, deleteTemplate, visible, newTemplate, parseVars, fill, loadFavs, saveFavs, type Template, type Variable } from './commandes'
import type { Candidate, Kind } from './detect'
import { ctx } from '../editor/context'
import { spotsOf } from '../secret/spots'
import { NO_PREFS, braceName, braces, splitBlock, type VarPrefs } from './braces'
import { gcalTrial, setGcalTrial } from '../calendar/ui'

function overlay(box: HTMLElement) {
  const ov = h('div', { class: 'overlay' }, box)
  // modale : focus gardé dedans, Échap (la fenêtre du dessus d'abord), focus rendu, voile sans perte de saisie
  const close: () => void = modal(ov, box, () => close())
  return close
}

// ------------------------------------------------------------------ modules et profils
/** Option discrète : Google Agenda en essai (appli pas encore validée par Google), sur cet appareil seulement. */
function trialBox() {
  const cb = h('input', { type: 'checkbox', checked: gcalTrial() })
  cb.onchange = () => { setGcalTrial(cb.checked); toast(cb.checked ? 'Google Agenda (essai) activé sur cet appareil' : 'Google Agenda (essai) coupé sur cet appareil') }
  return h('details', { class: 'md-trial' }, h('summary', { textContent: '🧪 Essais' }),
    h('label', { class: 'md-item' }, cb, h('span', { class: 'md-ic', textContent: '📆' }), h('span', {}, h('b', { textContent: 'Google Agenda (essai)' }),
      h('small', { textContent: 'Tes agendas Google dans le calendrier. En attente de validation par Google : la connexion affiche « appli non validée ». Sur cet appareil seulement.' }))))
}

export function openModules() {
  let on = new Set<ModuleId>(current().on)
  const profBox = h('div', { class: 'md-profiles' })
  const list = h('div', { class: 'md-list' })
  const save = h('button', { class: 'btn primary', textContent: 'Enregistrer' })
  const cancel = h('button', { class: 'btn', textContent: 'Annuler' })
  const box = h('div', { class: 'dlg wide mods', role: 'dialog' },
    h('h3', { textContent: '🧩 Modules' }),
    h('p', { class: 'muted', textContent: 'Choisis un profil, ou coche seulement les outils dont tu te sers. Un module coupé disparaît des barres et des raccourcis ; ce qui est déjà dans tes notes reste affiché. Le choix est gardé dans le coffre et suit tes autres appareils.' }),
    h('div', { class: 'section-label', textContent: 'Profils' }), profBox,
    h('div', { class: 'section-label', textContent: 'Modules' }), list,
    h('p', { class: 'muted small', textContent: 'Toujours présents : texte, titres, listes, tableaux, images, liens web et liens [[ ]] entre notes, recherche, versions.' }),
    trialBox(),
    h('div', { class: 'dlg-btns' }, cancel, save))
  const close = overlay(box)
  cancel.onclick = close
  save.onclick = async () => { await saveModules(MODULES.map((m) => m.id).filter((id) => on.has(id))); close(); toast('Modules enregistrés') }

  function render() {
    const prof = profileOf([...on])
    profBox.innerHTML = ''
    for (const p of [...PROFILES, { id: 'perso', name: 'Personnalisé', desc: 'Ton propre choix de modules.', on: null }]) {
      const b = h('button', { type: 'button', class: 'md-prof' + (prof === p.id ? ' on' : '') }, h('b', { textContent: p.name }), h('small', { textContent: p.desc }))
      if (p.on) b.onclick = () => { on = new Set(p.on); render() }
      else b.disabled = prof !== 'perso'
      profBox.append(b)
    }
    list.innerHTML = ''
    for (const m of MODULES) {
      const cb = h('input', { type: 'checkbox', checked: on.has(m.id) })
      cb.onchange = () => { if (cb.checked) on.add(m.id); else on.delete(m.id); render() }
      list.append(h('label', { class: 'md-item' }, cb, h('span', { class: 'md-ic', textContent: m.icon }), h('span', {}, h('b', { textContent: m.name }), h('small', { textContent: m.desc }))))
    }
  }
  render()
}

// ------------------------------------------------------------------ commandes à variables
const lastValues: Record<string, string> = {} // gardées pendant la session seulement (jamais écrites en clair)

export async function openCommandes(editor: Editor, startId?: string) {
  const store = await loadTemplates()
  const sel = editor.state.selection
  // un passage flouté choisi ne remplit pas une variable : il s'afficherait en clair dans la fenêtre
  const selText = sel.empty || spotsOf(editor.state.doc).some((s) => s.from < sel.to && s.to > sel.from) ? '' : editor.state.doc.textBetween(sel.from, sel.to, '\n')
  let chosen: Template | null = visible(store).find((t) => t.id === startId) ?? visible(store)[0] ?? null
  let values: Record<string, string> = {}

  const filter = h('input', { class: 'dlg-in', type: 'search', placeholder: 'Filtrer les modèles…' })
  const list = h('div', { class: 'cm-list' })
  const right = h('div', { class: 'cm-right' })
  const addB = h('button', { class: 'btn small', textContent: '＋ Nouveau', title: 'Créer un modèle' })
  const fromSel = h('button', { class: 'btn small', textContent: '＋ Depuis la sélection', title: 'Créer un modèle à partir du texte sélectionné dans la note', disabled: !selText })
  const box = h('div', { class: 'dlg wide cmds', role: 'dialog' },
    h('h3', { textContent: '🧩 Commandes à variables' }),
    h('div', { class: 'cm-cols' }, h('div', { class: 'cm-left' }, filter, list, h('div', { class: 'cm-add' }, addB, fromSel)), right))
  const close = overlay(box)
  filter.oninput = () => renderList()
  addB.onclick = () => edit(newTemplate())
  fromSel.onclick = () => edit(newTemplate('', selText))

  function renderList() {
    const q = filter.value.trim().toLowerCase()
    const items = visible(store).filter((t) => !q || t.name.toLowerCase().includes(q) || t.body.toLowerCase().includes(q))
    list.innerHTML = ''
    for (const t of items) {
      const b = h('button', { type: 'button', class: 'cm-item' + (t.id === chosen?.id ? ' on' : ''), textContent: t.name || 'Sans nom' })
      b.onclick = () => { chosen = t; renderList(); show() }
      list.append(b)
    }
    if (!items.length) list.append(h('p', { class: 'muted', textContent: q ? 'Aucun modèle trouvé' : 'Aucun modèle : crée le premier.' }))
  }

  function show() {
    right.innerHTML = ''
    if (!chosen) { right.append(h('p', { class: 'muted', textContent: 'Choisis un modèle à gauche, ou crée-en un.' })); return }
    const t = chosen
    const vars = parseVars(t.body)
    values = Object.fromEntries(vars.map((v) => [v.name, lastValues[v.name] ?? v.def]))
    const out = h('pre', { class: 'cm-out' })
    const update = () => { out.textContent = fill(t.body, values) }
    const form = h('div', { class: 'cm-form' })
    for (const v of vars) {
      let input: HTMLInputElement | HTMLSelectElement
      if (v.choices) {
        input = h('select', { class: 'dlg-in' })
        for (const c of v.choices) input.append(h('option', { value: c, textContent: c || '(rien)' }))
      } else input = h('input', { class: 'dlg-in', placeholder: v.def || v.name, spellcheck: false })
      input.value = values[v.name]
      input.oninput = input.onchange = () => { values[v.name] = input.value; lastValues[v.name] = input.value; update() }
      form.append(h('label', {}, h('span', { textContent: v.name }), input))
    }
    const asCode = h('input', { type: 'checkbox', checked: localStorage.getItem('trame-cmd-text') !== '1' })
    asCode.onchange = () => localStorage.setItem('trame-cmd-text', asCode.checked ? '0' : '1')
    const ins = h('button', { class: 'btn primary', textContent: '📥 Insérer dans la note', disabled: !editor.isEditable })
    const copy = h('button', { class: 'btn', textContent: '📋 Copier' })
    const ed = h('button', { class: 'btn', textContent: '✎ Modifier' })
    const del = h('button', { class: 'btn', textContent: '🗑' , title: 'Supprimer le modèle' })
    ins.onclick = () => { insert(editor, out.textContent ?? '', asCode.checked); close() }
    // 0.3.10 : le modèle tel quel (avec ses {variables}) dans la note : son bouton « ▶ Générer » le remplit plus tard
    const insVars = h('button', { class: 'btn', textContent: '📌 Dans la note, à remplir', title: 'Mettre cette commande dans la note avec ses {variables} : le bouton « ▶ Générer » du bloc la remplira et la copiera', disabled: !editor.isEditable || !vars.length })
    insVars.onclick = () => { insert(editor, t.body, true); close() }
    copy.onclick = async () => { await navigator.clipboard.writeText(out.textContent ?? ''); toast('Copié') }
    ed.onclick = () => edit(t)
    del.onclick = async () => {
      if (!(await dialog({ title: 'Supprimer ce modèle ?', body: `« ${t.name} » sera supprimé (sur tous tes appareils).`, ok: 'Supprimer', danger: true }))) return
      await deleteTemplate(t.id); Object.assign(store, await loadTemplates())
      chosen = visible(store)[0] ?? null; renderList(); show()
    }
    const srcTitle = t.noteId ? ctx.noteTitle(t.noteId) : null
    const src = srcTitle ? h('button', { type: 'button', class: 'btn small cm-src', textContent: `📝 ${srcTitle}`, title: 'Ouvrir la note d’où vient cette commande' }) : ''
    if (src) src.onclick = () => { close(); ctx.openNote(t.noteId!) }
    right.append(h('h4', { textContent: t.name || 'Sans nom' }), src,
      vars.length ? form : h('p', { class: 'muted', textContent: 'Ce modèle n’a pas de variable.' }),
      h('div', { class: 'section-label', textContent: 'Résultat' }), out,
      h('label', { class: 'cm-opt' }, asCode, ' insérer en bloc de code'),
      h('div', { class: 'dlg-btns' }, del, ed, insVars, copy, ins))
    update()
    ;(form.querySelector('input,select') as HTMLElement | null)?.focus()
  }

  function edit(t: Template) {
    right.innerHTML = ''
    const name = h('input', { class: 'dlg-in', value: t.name, placeholder: 'Nom du modèle, ex : Cisco : port en accès' })
    const body = h('textarea', { class: 'dlg-in cm-body', rows: 10, spellcheck: false, value: t.body, placeholder: 'interface {interface=Gi0/1}\n switchport access vlan {vlan}' })
    const vars = h('p', { class: 'muted small' })
    const showVars = () => { const v = parseVars(body.value); vars.textContent = v.length ? 'Variables : ' + v.map((x) => x.name + (x.choices ? ' (choix)' : x.def ? ` (= ${x.def})` : '')).join(', ') : 'Aucune variable pour l’instant.' }
    body.oninput = showVars; showVars()
    const ok = h('button', { class: 'btn primary', textContent: 'Enregistrer' })
    const no = h('button', { class: 'btn', textContent: 'Annuler' })
    no.onclick = () => show()
    ok.onclick = async () => {
      if (!name.value.trim()) { name.focus(); toast('Donne un nom au modèle'); return }
      const changed = !!t.updated && t.body !== body.value
      await saveTemplate({ ...t, name: name.value.trim(), body: body.value })
      // 0.3.10 : notes qui contiennent cette commande (« ⚡ En commande ») : Trame PROPOSE de les mettre à jour
      if (changed) void ctx.syncCommandNotes?.(t.id, body.value)
      Object.assign(store, await loadTemplates())
      chosen = store.list.find((x) => x.id === t.id) ?? null
      renderList(); show()
    }
    right.append(h('h4', { textContent: t.updated ? 'Modifier le modèle' : 'Nouveau modèle' }), name, body,
      h('p', { class: 'muted small', innerHTML: '<code>{ip}</code> champ à remplir · <code>{masque=255.255.255.0}</code> avec valeur par défaut · <code>{proto=tcp|udp}</code> liste de choix · <code>{{</code> et <code>}}</code> pour une accolade' }),
      vars, h('div', { class: 'dlg-btns' }, no, ok))
    ;(t.name ? body : name).focus()
  }

  renderList()
  if (selText && !chosen) edit(newTemplate('', selText)); else show()
}

// ------------------------------------------------------------------ « ▶ Générer » dans une note (0.3.10)
/** Les variables d'un bloc de commande écrit dans une note (sans ${…}, %{…}, @{…}, #{…} ni {{ … }} sauf choix contraire, voir braces.ts). */
export function blockVars(code: string, prefs: VarPrefs = NO_PREFS): Variable[] {
  const out = new Map<string, Variable>()
  for (const part of splitBlock(code, prefs)) {
    const v = 'pick' in part ? { name: part.pick, def: part.text, choices: null } : 'trame' in part ? parseVars(part.text)[0] : null
    if (!v) continue
    const o = out.get(v.name)
    if (!o) out.set(v.name, v)
    else if (!o.choices && v.choices) { o.choices = v.choices; o.def ||= v.def }
    else if (!o.def && v.def) o.def = v.def
  }
  return [...out.values()]
}
/** La commande complète, variables remplies, le reste tel quel (un texte choisi laissé vide reste tel quel). */
export const fillBlock = (code: string, values: Record<string, string>, prefs: VarPrefs = NO_PREFS) =>
  splitBlock(code, prefs).map((p) => ('pick' in p ? values[p.pick] || p.text : 'trame' in p ? fill(p.text, values) : p.text)).join('')

/**
 * Bloc de commande d'une note : un champ par variable (valeurs gardées pendant la session, comme dans 🧩), la
 * commande complète en direct, « Copier la commande ». « Ce qui est à remplir » : les accolades du bloc, à
 * cocher ou décocher (choix gardé dans la note par `save`).
 */
export async function openGenerate(code: string, prefs0: VarPrefs = NO_PREFS, save?: (p: VarPrefs) => void) {
  const prefs: VarPrefs = { off: [...prefs0.off], pick: prefs0.pick.map((p) => ({ ...p })) }
  let vars = blockVars(code, prefs)
  const values: Record<string, string> = {}
  const out = h('pre', { class: 'cm-out' })
  const update = () => { out.textContent = fillBlock(code, values, prefs) }
  const form = h('div', { class: 'cm-form' })
  const picks = h('div', { class: 'cm-picks' })
  let first: HTMLElement | null = null
  const buildForm = () => {
    vars = blockVars(code, prefs)
    for (const v of vars) values[v.name] ??= lastValues[v.name] ?? v.def
    form.replaceChildren()
    first = null
    for (const v of vars) {
      let input: HTMLInputElement | HTMLSelectElement
      if (v.choices) {
        input = h('select', { class: 'dlg-in' })
        for (const c of v.choices) input.append(h('option', { value: c, textContent: c || '(rien)' }))
      } else input = h('input', { class: 'dlg-in', placeholder: v.def || v.name, spellcheck: false })
      input.value = values[v.name]
      input.oninput = input.onchange = () => { values[v.name] = input.value; lastValues[v.name] = input.value; update() }
      first ??= input
      form.append(h('label', {}, h('span', { textContent: v.name }), input))
    }
    if (!vars.length) form.append(h('p', { class: 'muted small', textContent: 'Rien à remplir : coche ci-dessous ce qui doit l’être, ou sélectionne un texte du bloc puis « { } Variable ».' }))
    // ce qui est à remplir : les accolades du bloc et les textes choisis, cochés ou non
    picks.replaceChildren()
    const items = [...braces(code).map((b) => ({ text: b.text, guess: b.guess })), ...prefs.pick.filter((p) => !braces(code).some((b) => b.text === p.text)).map((p) => ({ text: p.text, guess: false }))]
    for (const it of items) {
      const pick = prefs.pick.find((p) => p.text === it.text)
      const on = !!pick || (it.guess && !prefs.off.includes(it.text))
      const box = h('input', { type: 'checkbox', checked: on })
      box.onchange = () => {
        if (box.checked) {
          if (it.guess) prefs.off = prefs.off.filter((x) => x !== it.text)
          else prefs.pick.push({ text: it.text, name: braceName(it.text) })
        } else {
          if (pick) prefs.pick = prefs.pick.filter((p) => p.text !== it.text)
          if (it.guess) prefs.off.push(it.text)
        }
        save?.(prefs)
        buildForm(); update()
      }
      picks.append(h('label', { class: 'cm-pick' }, box, h('code', { textContent: it.text }), pick && pick.name !== it.text ? h('span', { class: 'muted small', textContent: ' → ' + pick.name }) : ''))
    }
    picksWrap.hidden = !items.length
  }
  const picksWrap = h('details', { class: 'cm-picks-wrap' }, h('summary', { textContent: 'Ce qui est à remplir' }),
    h('p', { class: 'muted small', textContent: 'Coche ce qui doit être demandé, décoche le reste (gardé tel quel). Ton choix est retenu dans la note.' }), picks)
  buildForm(); update()
  if (!vars.length) picksWrap.open = true
  const body = h('div', { class: 'cm-gen' }, form, picksWrap, h('div', { class: 'section-label', textContent: 'Commande complète' }), out,
    h('p', { class: 'muted small', textContent: 'Entrée ou « Copier » : la commande part dans le presse-papiers. Les valeurs sont gardées jusqu’à la fermeture de Trame.' }))
  body.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'checkbox') { e.preventDefault(); (body.closest('.dlg')?.querySelector('.dlg-btns .primary') as HTMLElement | null)?.click() }
  })
  const ok = await dialog({ title: '▶ Générer la commande', body, ok: '📋 Copier la commande', wide: true, focus: first })
  if (!ok) return
  const text = out.textContent ?? ''
  const empty = vars.filter((v) => !values[v.name] && !prefs.pick.some((p) => p.name === v.name)).map((v) => v.name)
  const { copyText } = await import('../editor/code')
  const done = await copyText(text)
  toast(!done ? 'Copie impossible : sélectionne la commande puis Ctrl+C'
    : empty.length ? `Commande copiée (à compléter : ${empty.join(', ')})` : 'Commande copiée ✅', 4000)
}

export function insert(editor: Editor, text: string, asCode: boolean) {
  if (!text) return
  const ch = editor.chain().focus()
  if (asCode && !editor.isActive('codeBlock')) ch.insertContent({ type: 'codeBlock', content: [{ type: 'text', text }] }).run()
  else if (asCode || !text.includes('\n')) ch.insertContent({ type: 'text', text }).run()
  else ch.insertContent(text.split('\n').map((l) => ({ type: 'paragraph', content: l ? [{ type: 'text', text: l }] : [] }))).run()
}

// ------------------------------------------------------------------ bloc de code → commande
const KIND_LABEL: Record<Kind, string> = {
  ip: 'adresse IP', masque: 'masque', wildcard: 'masque inverse', passerelle: 'passerelle', dns: 'DNS',
  interface: 'interface', vlan: 'VLAN', 'hôte': 'nom d’hôte', port: 'port',
}

/**
 * « ⚡ En commande » sur un bloc de code : ce qui change d'une fois à l'autre est proposé en variables
 * (cochées d'office, renommables), aperçu en direct, puis la commande rejoint tes commandes favorites.
 */
export async function openCodeToCommand(code: string, from: { noteId?: string; title?: string; lang?: string } = {}, update?: (text: string, id: string) => void) {
  // repérage chargé au premier usage (pas au démarrage de l'appli)
  const { detect, toTemplate, validName } = await import('./detect')
  const cands = detect(code)
  const on = new Set<Candidate>(cands)
  const first = code.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  const name = h('input', { class: 'dlg-in', value: (from.title ? from.title + ' : ' : '') + first.slice(0, 40), placeholder: 'Nom de la commande, ex : Cisco : VLAN + port en accès' })
  name.setAttribute('aria-label', 'Nom de la commande')
  const defaults = h('input', { type: 'checkbox', checked: true })
  const fav = h('input', { type: 'checkbox', checked: true })
  // 0.3.10 (uniformisation) : le bloc de la note prend la même forme que la commande
  const same = h('input', { type: 'checkbox', checked: true })
  const rows = h('div', { class: 'c2c-rows' })
  const out = h('pre', { class: 'cm-out c2c-out' })
  const msg = h('p', { class: 'lock-msg', role: 'alert' })
  /** Ce qui empêche d'enregistrer (nom invalide, ou même nom pour deux valeurs différentes) ; '' si rien. */
  const problem = () => {
    const chosen = cands.filter((c) => on.has(c))
    const bad = chosen.find((c) => !validName(c.name))
    if (bad) return `Nom de variable invalide : « ${bad.name} » (lettres, chiffres, - et _).`
    const dup = chosen.find((c, i) => chosen.some((d, j) => j < i && d.name.toLowerCase() === c.name.toLowerCase() && d.value !== c.value))
    return dup ? `Deux valeurs différentes portent le nom « ${dup.name} » : renomme l’une d’elles.` : ''
  }
  const render = () => {
    msg.textContent = problem()
    out.textContent = toTemplate(code, cands.filter((c) => on.has(c)), defaults.checked)
  }
  const nameOf = new Map<Candidate, HTMLInputElement>()
  /** Le champ de nom de la variable fautive (nom invalide, ou le second de deux noms identiques). */
  const badField = (): HTMLElement | null => {
    const chosen = cands.filter((c) => on.has(c))
    const bad = chosen.find((c) => !validName(c.name)) ??
      chosen.find((c, i) => chosen.some((d, j) => j < i && d.name.toLowerCase() === c.name.toLowerCase() && d.value !== c.value))
    return (bad && nameOf.get(bad)) ?? null
  }
  for (const c of cands) {
    const cb = h('input', { type: 'checkbox', checked: true })
    cb.setAttribute('aria-label', `Variable pour ${c.value} (${KIND_LABEL[c.kind]})`)
    const nm = h('input', { class: 'c2c-name', value: c.name, spellcheck: false })
    nm.setAttribute('aria-label', `Nom de la variable pour ${c.value} (${KIND_LABEL[c.kind]})`)
    nameOf.set(c, nm as HTMLInputElement)
    cb.onchange = () => { if (cb.checked) on.add(c); else on.delete(c); nm.disabled = !cb.checked; render() }
    nm.oninput = () => { c.name = nm.value.trim(); render() }
    rows.append(h('label', { class: 'c2c-row' }, cb, h('code', { textContent: c.value }), h('small', { class: 'muted', textContent: KIND_LABEL[c.kind] + (c.spans.length > 1 ? ` · ${c.spans.length} fois` : '') }), h('span', { textContent: '→ {' }), nm, h('span', { textContent: '}' })))
  }
  defaults.onchange = render
  render()
  const body = h('div', { class: 'c2c' },
    cands.length
      ? h('p', { class: 'muted small', textContent: 'Coche ce qui doit devenir une variable, et renomme-la si tu veux. Une même valeur à plusieurs endroits = une seule variable.' })
      : h('p', { class: 'muted small', textContent: 'Rien de repéré (IP, interface, VLAN, nom d’hôte, port) : la commande sera enregistrée telle quelle ; tu pourras ajouter des {variables} avec ✎ Modifier.' }),
    rows,
    h('label', { class: 'cm-opt' }, defaults, ' garder les valeurs actuelles comme valeurs par défaut'),
    h('div', { class: 'section-label', textContent: 'Commande' }), out,
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Nom' }), name),
    h('label', { class: 'cm-opt' }, fav, ' ★ en favorite (en haut du widget « Commandes »)'),
    update ? h('label', { class: 'cm-opt' }, same, ' mettre aussi le bloc de la note à jour (mêmes variables, ▶ Générer ; Ctrl+Z pour revenir)') : null,
    msg)
  // champ à corriger : la fenêtre se rouvre avec le focus dessus (pas sur le bouton)
  let focusOn: HTMLElement | null = name
  for (;;) {
    const p = dialog({ title: '⚡ Faire une commande de ce bloc', body, ok: 'Ajouter à mes commandes', wide: true })
    focusOn?.focus()
    const ok = await p
    if (!ok) return
    msg.textContent = problem()
    if (msg.textContent) { focusOn = badField(); continue }
    if (!name.value.trim()) { msg.textContent = 'Donne un nom à la commande.'; focusOn = name; continue }
    break
  }
  const t: Template = { ...newTemplate(name.value.trim(), out.textContent ?? ''), ...(from.noteId ? { noteId: from.noteId } : {}) }
  await saveTemplate(t)
  if (fav.checked) { const f = loadFavs(); f.add(t.id); saveFavs(f) }
  // forme « note » : mêmes variables, sans doubler les accolades du texte ; le bloc garde le lien vers la commande
  const noteText = toTemplate(code, cands.filter((c) => on.has(c)), defaults.checked, false)
  const synced = !!update && same.checked
  if (synced) update!(noteText, t.id)
  toast(`Commande « ${t.name} » ajoutée${synced && noteText !== code ? ', et la note mise à jour' : ''} : 🧩 Alt+M pour la remplir`, 5000)
}
