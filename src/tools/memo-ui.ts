/** Onglet « Mémos » des Outils réseau : choisir, écrire, modifier et supprimer ses propres tableaux. */
import { h, esc, toast, dialog } from '../ui/dom'
import { loadMemos, saveMemo, deleteMemo, applyDraft, draftOf, newDraft, newRow, parseGrid, MAX_COLS, MAX_ROWS, type Memo, type MemoDraft } from './memos'
import { uid } from '../model'

export interface MemoHost { body: HTMLElement; out: HTMLElement; result: (r: { title: string; html: string } | null) => void }
export interface MemoTab {
  /** affiche l'onglet */
  build: () => void
  /** quitter l'onglet ou la fenêtre : demande d'abord si une modification n'est pas enregistrée */
  leave: () => Promise<boolean>
}

let chosen = '' // dernier mémo regardé, pendant la session
const why = (x: unknown) => (x instanceof Error ? x.message : String(x))

export function memoHtml(m: Memo): string {
  const d = draftOf(m)
  const head = d.cols.some((c) => c.name) ? `<thead><tr>${d.cols.map((c) => `<th>${esc(c.name)}</th>`).join('')}</tr></thead>` : ''
  return `<table>${head}<tbody>${d.rows.map((r) => `<tr>${d.cols.map((c) => `<td>${esc(r.cells[c.id] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}

export function memoTab(host: MemoHost): MemoTab {
  let memos: Memo[] = []
  let changed: (() => boolean) | null = null // un mémo est en cours de modification
  let asking = false

  const leave = async () => {
    if (!changed?.()) { changed = null; return true }
    if (asking) return false
    asking = true
    const ok = await dialog({ title: 'Quitter sans enregistrer ?', body: 'Ce que tu as écrit dans ce mémo n’est pas enregistré : il sera perdu.', ok: 'Quitter quand même', cancel: 'Continuer', danger: true })
    asking = false
    if (ok) changed = null
    return !!ok
  }

  function show() {
    changed = null
    const m = memos.find((x) => x.id === chosen) ?? memos[0]
    const add = h('button', { type: 'button', class: 'btn', textContent: '＋ Nouveau mémo' })
    add.onclick = () => edit()
    const row = h('div', { class: 'tl-row' })
    host.body.replaceChildren(row)
    if (!m) {
      row.append(add)
      host.out.innerHTML = '<p class="muted">Aucun mémo pour l’instant. Note ici tes VLAN, tes codes d’erreur ou tes adresses habituelles, et insère-les dans une note quand tu en as besoin.</p>'
      host.result(null)
      return
    }
    chosen = m.id
    const pick = h('select', { class: 'dlg-in', ariaLabel: 'Mémo affiché' }, ...memos.map((x) => h('option', { value: x.id, textContent: x.title })))
    pick.value = m.id
    pick.onchange = () => { chosen = pick.value; show(); host.body.querySelector('select')?.focus() }
    const ed = h('button', { type: 'button', class: 'btn', textContent: '✎ Modifier' })
    const del = h('button', { type: 'button', class: 'btn', textContent: '🗑', title: 'Supprimer ce mémo', ariaLabel: 'Supprimer ce mémo' })
    ed.onclick = () => edit(m)
    del.onclick = () => void remove(m)
    row.append(pick, ed, del, add)
    const html = memoHtml(m)
    host.out.innerHTML = draftOf(m).rows.length ? html : '<p class="muted">Ce mémo est vide.</p>'
    host.result(draftOf(m).rows.length ? { title: '📋 ' + esc(m.title), html } : null)
  }

  async function remove(m: Memo) {
    if (!(await dialog({ title: 'Supprimer ce mémo ?', body: `« ${m.title} » sera supprimé (sur tous tes appareils). Les tableaux déjà insérés dans tes notes restent.`, ok: 'Supprimer', danger: true }))) return
    try { memos = await deleteMemo(m) } catch (x) { console.warn('Trame : mémo non supprimé', x); toast('Le mémo n’a pas pu être supprimé : ' + why(x)); return }
    show()
  }

  function edit(old?: Memo) {
    host.out.replaceChildren()
    host.result(null)
    const form = memoForm(old, {
      cancel: () => void leave().then((ok) => { if (ok) { show(); host.body.querySelector<HTMLElement>('select,button')?.focus() } }),
      saved: (list, m) => { memos = list; chosen = m.id; if (form.el.isConnected) { show(); host.body.querySelector<HTMLElement>('select')?.focus() } },
    })
    changed = form.changed
    host.body.replaceChildren(form.el)
    form.el.querySelector('input')!.focus()
  }

  const build = () => {
    show()
    loadMemos().then((l) => { memos = l; if (!changed && host.body.isConnected && host.body.querySelector('.tl-row')) show() })
      .catch((x) => { console.warn('Trame : mémos illisibles', x); toast('Tes mémos n’ont pas pu être lus') })
  }
  return { build, leave }
}

/** Le tableau en cases à remplir : Entrée descend, un tableau copié d'un tableur se colle d'un coup. */
function memoForm(old: Memo | undefined, on: { cancel: () => void; saved: (list: Memo[], m: Memo) => void }): { el: HTMLFormElement; changed: () => boolean } {
  const d: MemoDraft = old ? draftOf(old) : newDraft()
  if (old) d.rows.push(newRow())
  const snap = () => JSON.stringify([d.title.trim(), d.cols.map((c) => c.name.trim()), d.rows.map((r) => d.cols.map((c) => r.cells[c.id]?.trim() ?? '')).filter((r) => r.some(Boolean))])
  const start = snap()

  // data-saved : la question « fermer sans valider ? » est posée ici, pas par la fenêtre
  const box = (value: string, label: string, set: (v: string) => void) => {
    const e = h('input', { class: 'dlg-in', value, ariaLabel: label, spellcheck: false, data: { saved: '' } })
    e.oninput = () => set(e.value)
    return e
  }
  const title = box(d.title, 'Nom du mémo', (v) => { d.title = v })
  title.placeholder = 'Nom du mémo, ex : VLAN du site'
  title.maxLength = 120
  const grid = h('div', { class: 'mm-grid' })
  const err = h('p', { class: 'merr', role: 'alert' })
  const ok = h('button', { type: 'submit', class: 'btn primary', textContent: 'Enregistrer' })
  const no = h('button', { type: 'button', class: 'btn', textContent: 'Annuler' })
  const addRow = h('button', { type: 'button', class: 'btn small', textContent: '＋ Ligne' })
  const addCol = h('button', { type: 'button', class: 'btn small', textContent: '＋ Colonne' })
  const HINTS = ['ex : VLAN', 'ex : Nom', 'ex : Réseau']

  const focusCell = (r: number, c: number) => grid.querySelector<HTMLInputElement>(`[data-rc="${r}:${c}"]`)?.focus()
  /** Colle un tableau à partir de la case (r, c) ; r = -1 : les titres de colonnes. */
  const paste = (r: number, c: number, g: string[][]) => {
    const wide = Math.max(...g.map((l) => l.length))
    const cut = c + wide > MAX_COLS || r + g.length > MAX_ROWS
    while (d.cols.length < Math.min(c + wide, MAX_COLS)) d.cols.push({ id: uid(), name: '' })
    while (d.rows.length < Math.min(r + g.length, MAX_ROWS)) d.rows.push(newRow())
    g.forEach((line, i) => line.forEach((v, j) => {
      const col = d.cols[c + j]
      if (!col) return
      if (r + i < 0) col.name = v
      else if (d.rows[r + i]) d.rows[r + i].cells[col.id] = v
    }))
    draw()
    focusCell(r, c)
    err.textContent = cut ? `Un mémo s’arrête à ${MAX_ROWS} lignes et ${MAX_COLS} colonnes : le reste n’a pas été collé.` : ''
  }
  const cell = (r: number, c: number, value: string, label: string, set: (v: string) => void) => {
    const e = box(value, label, set)
    e.dataset.rc = `${r}:${c}`
    e.onpaste = (ev) => {
      const g = parseGrid(ev.clipboardData?.getData('text/plain') ?? '')
      if (g) { ev.preventDefault(); paste(r, c, g) }
    }
    e.onkeydown = (ev) => {
      if (ev.key !== 'Enter' || ev.ctrlKey || ev.metaKey || ev.isComposing) return
      ev.preventDefault() // descend au lieu d'enregistrer
      if (r + 1 >= d.rows.length && !more()) return
      focusCell(r + 1, c)
    }
    return e
  }
  const cross = (label: string, off: boolean, run: () => void) => {
    const b = h('button', { type: 'button', class: 'mm-x', textContent: '✕', title: label, ariaLabel: label, disabled: off, tabIndex: -1 })
    b.onclick = run
    return b
  }
  const more = () => {
    if (d.rows.length >= MAX_ROWS) { err.textContent = `Un mémo s’arrête à ${MAX_ROWS} lignes.`; return false }
    d.rows.push(newRow()); draw(); return true
  }
  function draw() {
    const head = h('tr', {}, ...d.cols.map((col, c) => {
      const e = cell(-1, c, col.name, `Titre de la colonne ${c + 1}`, (v) => { col.name = v })
      e.placeholder = (!old && HINTS[c]) || `Colonne ${c + 1}`
      return h('th', {}, h('div', { class: 'mm-th' }, e, cross(`Supprimer la colonne ${c + 1}`, d.cols.length < 2, () => { d.cols.splice(c, 1); draw() })))
    }), h('th'))
    const rows = d.rows.map((row, r) => h('tr', {},
      ...d.cols.map((col, c) => h('td', {}, cell(r, c, row.cells[col.id] ?? '', `Ligne ${r + 1}, colonne ${c + 1}`, (v) => { row.cells[col.id] = v }))),
      h('td', {}, cross(`Supprimer la ligne ${r + 1}`, d.rows.length < 2, () => { d.rows.splice(r, 1); draw() }))))
    grid.replaceChildren(h('table', {}, h('thead', {}, head), h('tbody', {}, ...rows)))
    addCol.disabled = d.cols.length >= MAX_COLS
  }
  addRow.onclick = () => { if (more()) focusCell(d.rows.length - 1, 0) }
  addCol.onclick = () => { d.cols.push({ id: uid(), name: '' }); draw(); focusCell(-1, d.cols.length - 1) }

  const el = h('form', { class: 'mm-form' }, title, grid, h('div', { class: 'mm-add' }, addRow, addCol, h('span', { class: 'muted small', textContent: 'Tu peux coller un tableau copié d’Excel ou d’une page web.' })), err, h('div', { class: 'dlg-btns' }, no, ok))
  no.onclick = on.cancel
  el.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); on.cancel() }
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); el.requestSubmit() }
  }
  el.onsubmit = async (e) => {
    e.preventDefault()
    if (ok.disabled) return
    if (!d.title.trim()) { err.textContent = 'Donne un nom au mémo.'; title.focus(); return }
    ok.disabled = true
    try {
      const m = applyDraft(old, d)
      const list = await saveMemo(m)
      toast(`Mémo « ${m.title} » enregistré`)
      on.saved(list, m)
    } catch (x) {
      console.warn('Trame : mémo non enregistré', x)
      ok.disabled = false
      err.textContent = 'Le mémo n’a pas pu être enregistré : ' + why(x)
    }
  }
  draw()
  return { el, changed: () => snap() !== start }
}
