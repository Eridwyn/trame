/** La page d'un projet, et le tri des notes (à ranger, ou les anciennes). */
import type { App } from '../ui/app'
import type { Note } from '../model'
import type { JSONContent } from '@tiptap/core'
import { dialog, fmtDate, fold, h, toast } from '../ui/dom'
import { openTasks } from '../ui/dashboard'
import { inFolder, leafName, SEP } from '../clip/folder'
import { ctx } from '../editor/context'
import { betterTitle, chips, file, FOLDER, pickPlace, undoFiling } from './offer'
import { readShared } from './shared'
import { lastFiling } from './undo'
import { canBeProject, decideNote, dropProject, inbox, INBOX, inSlices, itemsOf, knownIndex, link, loose, nameOf, notesIn, project, projects, readAll } from './projets'
import type { Decision, Guess, Item } from './clues'

const some = (d: JSONContent | undefined, t: string): boolean => !!d && (d.type === t || !!d.content?.some((c) => some(c, t)))
const HOWTO = /^(comment|procedure|proc\b|mise en|installer|installation|configurer|configuration|remplacer|restaurer|creer|ajouter)/
const section = (title: string, ...kids: (Node | string)[]) => h('section', { class: 'pj-sec' }, h('h2', { textContent: title }), ...kids)
const noteRow = (app: App, n: Note, sub: string) => { const b = h('button', { type: 'button', class: 'pj-row' }, h('span', { class: 'pj-t', textContent: n.title || 'Sans titre' }), h('small', { textContent: sub })); b.onclick = () => app.open(n.id); return b }
const btn = (label: string, run: () => void, cls = '') => h('button', { type: 'button', class: 'btn small ' + cls, textContent: label, onclick: run })

// ---------------------------------------------------------------- un projet
export function projectPage(app: App, f: string, el: HTMLElement) {
  const p = project(f)
  if (!p) { app.showHome(); return }
  const L = app.sorted(notesIn(app, f)), where = (n: Note) => (n.folder === f ? '' : n.folder.slice(f.length + SEP.length) + ' · ') + fmtDate(n.updated)
  const linked = h('div', { class: 'pj-links' }, h('span', { class: 'pj-lab', textContent: p.links.length ? 'Lié à' : 'Lié à aucun projet' }), ...p.links.map((o) => {
    const c = h('span', { class: 'pj-chip' }), go = h('button', { type: 'button', textContent: nameOf(o), onclick: () => app.showProject(o) }), x = h('button', { type: 'button', class: 'x', textContent: '×', title: `Ne plus lier à ${nameOf(o)}`, onclick: () => { void link(f, o, false).then(() => app.afterFiling()); toast(`${nameOf(f)} et ${nameOf(o)} ne sont plus liés : le fil ne passe plus de l’un à l’autre.`, 8000, { label: 'Annuler', run: () => void link(f, o, true).then(() => app.afterFiling()) }) } })
    x.setAttribute('aria-label', x.title); c.append(go, ...(app.readOnly ? [] : [x])); return c
  }), app.readOnly ? '' : btn('＋ Lier', () => void askLink(app, f)))
  const head = h('div', { class: 'pj-head' }, h('div', { class: 'pj-name' }, h('span', { class: 'pj-ic', innerHTML: FOLDER }), h('h1', { textContent: nameOf(f) })), linked,
    h('div', { class: 'pj-tools' }, app.readOnly ? '' : btn('＋ Note', () => app.newNote(), 'primary'), btn('⌕ Chercher', () => app.searchFor('')), app.readOnly ? '' : btn('⋯', () => void menu(app, f), 'pj-more')))
  const out: Node[] = [head], used = new Set<string>()
  const drawn = L.map((n) => ({ n, src: firstDrawing(n.doc) })).filter((x) => x.src).slice(0, 2)
  if (drawn.length) out.push(section(drawn.length > 1 ? 'Schémas' : 'Schéma', ...drawn.map(({ n, src }) => { used.add(n.id); const img = h('img', { alt: 'Schéma : ' + (n.title || 'Sans titre') }), b = h('button', { type: 'button', class: 'pj-draw', title: 'Ouvrir la note' }, img, h('small', { textContent: n.title })); void ctx.displayUrl(src!).then((u) => { img.src = u }, () => b.remove()); b.onclick = () => app.open(n.id); return b })))
  const todo = L.flatMap((n) => openTasks(n.doc).map((t) => ({ n, t: t.text })))
  if (todo.length) out.push(section('À faire', ...todo.slice(0, 6).map(({ n, t }) => { const r = noteRow(app, n, n.title); r.querySelector('.pj-t')!.textContent = '☐ ' + t; return r })))
  const tables = L.filter((n) => !used.has(n.id) && some(n.doc, 'table')), pick = (A: Note[]) => { A.forEach((n) => used.add(n.id)); return A.map((n) => noteRow(app, n, where(n))) }
  if (tables.length) out.push(section('Tableaux', ...pick(tables)))
  const how = L.filter((n) => !used.has(n.id) && (some(n.doc, 'orderedList') || HOWTO.test(fold(n.title))))
  if (how.length) out.push(section('Comment faire', ...pick(how)))
  const rest = L.filter((n) => !used.has(n.id))
  if (rest.length) out.push(section(used.size ? 'Autres notes' : 'Notes', ...pick(rest)))
  if (!L.length) out.push(section('Vide pour l’instant', h('p', { class: 'muted', textContent: 'Écris une note ici, ou envoie-lui celles qui traînent dans tes dossiers.' }), btn('Trier mes anciennes notes', () => app.showSort('anciennes'))))
  const page = h('div', { class: 'pj-page' }, ...out)
  el.replaceChildren(page)
  void readAll(app, () => page.isConnected).then((ok) => { const s = ok && knownBy(app, f); if (s) page.append(s) })
}
/** d'où vient l'idée : la réponse à « comment Trame sait que SRV1 est à ce projet » */
function knownBy(app: App, f: string): HTMLElement | null {
  const known = new Map<string, { s: string; n: number; also: string[] }>(), all = itemsOf(app)
  for (const it of all) if (it.p === f) for (const c of it.clues) if (c.kind !== 'net') { const k = known.get(c.k); if (k) k.n++; else known.set(c.k, { s: c.s, n: 1, also: [] }) }
  for (const it of all) if (it.p && it.p !== f) for (const c of it.clues) { const k = known.get(c.k); if (k && !k.also.includes(it.p)) k.also.push(it.p) }
  const K = [...known.values()].sort((a, b) => Number(!!a.also.length) - Number(!!b.also.length) || b.n - a.n).slice(0, 14), names = (k: { also: string[] }) => k.also.slice(0, 2).map(nameOf).join(', ') + (k.also.length > 2 ? '…' : '')
  return K.length ? section('Ce qui le fait reconnaître', h('p', { class: 'pj-note', textContent: 'Lu dans les notes déjà rangées ici. Une nouvelle note qui en parle sera proposée pour ce projet.' }), h('div', { class: 'pj-clues' }, ...K.map((k) => h('span', { class: k.also.length ? 'shared' : '', title: k.also.length ? 'Aussi chez ' + names(k) : 'Seulement ici' }, k.s, k.also.length ? h('small', { textContent: 'aussi ' + names(k) }) : '')))) : null
}
function firstDrawing(d: JSONContent): string | null {
  if (d.type === 'drawing' && typeof d.attrs?.src === 'string' && d.attrs.src.startsWith('data:')) return d.attrs.src
  for (const c of d.content ?? []) { const r = firstDrawing(c); if (r) return r }
  return null
}
export async function askLink(app: App, f: string) {
  const p = project(f)!, others = projects().filter((o) => o.f !== f)
  if (!others.length) { toast('Il n’y a pas encore d’autre projet.'); return }
  const boxes = others.map((o) => ({ o: o.f, box: h('input', { type: 'checkbox', checked: p.links.includes(o.f) }) }))
  const ok = await dialog({ title: `Lier ${nameOf(f)} à…`, body: h('div', { class: 'pj-check' }, h('p', { class: 'muted', textContent: 'Le fil ira de l’un à l’autre. Les projets pas cochés ne sont jamais touchés.' }), ...boxes.map(({ o, box }) => h('label', {}, box, nameOf(o)))), ok: 'Valider' })
  if (!ok) return
  for (const { o, box } of boxes) if (box.checked !== p.links.includes(o)) await link(f, o, box.checked)
  app.afterFiling()
}
async function menu(app: App, f: string) {
  const box = h('div', { class: 'pj-pick' }), close = () => (box.closest('.dlg')!.querySelector('.dlg-btns .btn') as HTMLElement).click()
  const add = (t: string, sub: string, run: () => void) => { const b = h('button', { type: 'button', class: 'pj-row' }, h('span', { class: 'pj-t', textContent: t }), h('small', { textContent: sub })); b.onclick = () => { close(); setTimeout(run) }; box.append(b) }
  add('Renommer', '', () => void app.renameFolder(f))
  add('Ajouter un sous-dossier', 'si tu en veux un : rien n’y oblige', () => void app.addFolder(f))
  add('Redevenir un simple dossier', 'les notes restent dedans', () => void dropProject(f).then(() => app.showHome()))
  await dialog({ title: nameOf(f), body: box, ok: 'Fermer', cancel: false, plain: true })
}

// ---------------------------------------------------------------- trier
export type SortTab = 'ranger' | 'anciennes'
interface Pile { p: string; rows: { n: Note; g: Guess; title?: string }[] }
/** décochées à la main : elles le restent tant que Trame est ouverte */
const skipped = new Set<string>()
const SHOWN = 40
/** une longue liste : le début, puis le reste à la demande */
function rowsOf<T>(L: T[], row: (x: T) => HTMLElement): Node[] {
  const out: Node[] = L.slice(0, SHOWN).map(row)
  if (L.length > SHOWN) {
    const more = btn(`Voir les ${L.length - SHOWN} autres`, () => { const at = Number(more.dataset.at), next = L.slice(at, at + 200); more.before(...next.map(row)); more.dataset.at = String(at + 200); more.textContent = `Voir les ${L.length - at - 200} autres`; if (at + 200 >= L.length) more.remove() }, 'pj-morerows')
    more.dataset.at = String(SHOWN); out.push(more)
  }
  return out
}
let turn = 0
export function sortPage(app: App, tab: SortTab, el: HTMLElement) {
  const mine = ++turn, alive = () => mine === turn && app.pageKey === 'tri'
  if (!el.querySelector('.pj-sort')) el.replaceChildren(h('div', { class: 'pj-page pj-sort' }, h('div', { class: 'pj-head' }, h('h1', { textContent: 'Trier mes notes' }), h('p', { class: 'pj-note', textContent: 'Trame lit tes notes…' }))))
  void (async () => {
    await readShared()
    if (!(await readAll(app, alive))) return
    const box = inbox(app), old = loose(app), L = tab === 'ranger' ? box : old, ix = knownIndex(app)
    const found: Found = { piles: new Map(), ask: [], none: [] }
    if (!(await inSlices(app.sorted(L), (n) => place(n, decideNote(n, ix), found), alive))) return
    const F = tab === 'anciennes' ? await likely(app, alive) : []
    if (alive()) draw(app, tab, el, { box: box.length, old: old.length, L: L.length }, found, F)
  })()
}
interface Found { piles: Map<string, Pile>; ask: { n: Note; list: Guess[] }[]; none: Note[] }
function place(n: Note, d: Decision, to: Found) {
  if (d.state === 'rien') to.none.push(n)
  else if (d.state === 'hesite') to.ask.push({ n, list: d.list })
  else { const p = d.list[0].p, pile = to.piles.get(p) ?? { p, rows: [] }; to.piles.set(p, pile); pile.rows.push({ n, g: d.list[0], title: betterTitle(n) }) }
}
function draw(app: App, tab: SortTab, el: HTMLElement, k: { box: number; old: number; L: number }, { piles, ask, none }: Found, F: Likely[]) {
  const ro = app.readOnly, was = (n: Note) => (n.folder === INBOX ? '' : n.folder), see = (n: Note) => h('button', { type: 'button', class: 'pj-see', textContent: 'Voir', onclick: () => app.open(n.id) })
  const tabs = h('div', { class: 'pj-tabs' }, ...(([['ranger', `À ranger (${k.box})`], ['anciennes', `Mes anciens dossiers (${k.old})`]]) as [SortTab, string][]).map(([t, label]) => { const b = h('button', { type: 'button', class: t === tab ? 'on' : '', textContent: label, onclick: () => app.showSort(t) }); b.setAttribute('aria-pressed', String(t === tab)); return b }))
  const sure = [...piles.values()].reduce((a, p) => a + p.rows.length, 0), u = lastFiling()
  const out: Node[] = [h('div', { class: 'pj-head' }, h('div', { class: 'pj-name' }, h('h1', { textContent: 'Trier mes notes' })), tabs,
    h('p', { class: 'pj-note', textContent: !k.L ? 'Rien à trier ici.' : `Trame reconnaît ${sure} note${sure > 1 ? 's' : ''} sur ${k.L}. Rien ne bouge sans ton accord, et tout s’annule pendant 7 jours.` }),
    u && !ro ? h('p', { class: 'pj-note' }, `Dernier rangement : ${u.moves.length} note${u.moves.length > 1 ? 's' : ''}, ${fmtDate(u.t)}. `, h('button', { type: 'button', class: 'pj-see', textContent: 'Annuler ce rangement', onclick: () => void undoFiling(app) })) : '')]
  if (F.length && !ro) out.push(section('Ça ressemble à un projet', h('p', { class: 'pj-note', textContent: 'Des dossiers avec leurs propres machines et adresses. En faire un projet ne déplace rien dedans.' }), ...F.map(({ f, n, s }) => h('div', { class: 'pj-line' }, h('div', { class: 'pj-t' }, h('span', { textContent: leafName(f) }), h('small', { textContent: `${n} notes · ${s} · ${f}` })), btn('En faire un projet', () => void app.makeProject(f))))))
  for (const p of [...piles.values()].sort((a, b) => b.rows.length - a.rows.length)) {
    const chosen = () => p.rows.filter((r) => !skipped.has(r.n.id)), go = btn('', () => {
      const M = chosen()
      void file(app, M.map((r) => ({ id: r.n.id, folder: p.p, title: r.title })), `${M.length > 1 ? `${M.length} notes rangées` : 'Une note rangée'} dans ${nameOf(p.p)}.`)
    }, 'primary'), count = () => { const c = chosen().length; go.textContent = c > 1 ? `Ranger ces ${c} notes` : 'Ranger cette note'; go.disabled = !c }
    const rows = rowsOf(p.rows, (r) => {
      const c = h('input', { type: 'checkbox', checked: !skipped.has(r.n.id), disabled: ro }), v = see(r.n)
      c.onchange = () => { if (c.checked) skipped.delete(r.n.id); else skipped.add(r.n.id); count() }
      c.setAttribute('aria-label', 'Ranger ' + (r.n.title || 'Sans titre'))
      const e = h('div', { class: 'pj-line' }, c, h('div', { class: 'pj-t' }, r.title ? h('span', {}, h('del', { textContent: r.n.title || 'Sans titre' }), ' ', h('ins', { textContent: r.title })) : h('span', { textContent: r.n.title || 'Sans titre' }), h('small', { textContent: `${chips(r.g)}${was(r.n) ? ` · était dans ${was(r.n)}` : ''}` })), v)
      e.addEventListener('click', (ev) => { if (ev.target !== c && ev.target !== v) c.click() })
      return e
    })
    count()
    out.push(h('section', { class: 'pj-sec' }, h('h2', {}, h('span', { class: 'pj-ic', innerHTML: FOLDER }), nameOf(p.p)), ...rows, ro ? '' : h('div', { class: 'pj-tools' }, go)))
  }
  if (ask.length) out.push(section('À toi de dire', h('p', { class: 'pj-note', textContent: 'Le même nom ou la même adresse existe dans plusieurs projets.' }), ...rowsOf(ask, ({ n, list }) => h('div', { class: 'pj-line ask' }, h('div', { class: 'pj-t' }, h('span', { textContent: n.title || 'Sans titre' }), h('small', { textContent: `${chips(list[0])}${was(n) ? ` · dans ${was(n)}` : ''}` })), h('div', { class: 'pj-acts' }, ...(ro ? [] : list.slice(0, 3).map((g) => btn(nameOf(g.p), () => void file(app, [{ id: n.id, folder: g.p, title: betterTitle(n) }])))), btn('Voir', () => app.open(n.id)))))))
  if (none.length) out.push(h('details', { class: 'pj-sec', open: tab === 'ranger' }, h('summary', { textContent: `Rien reconnu (${none.length}) : elles restent où elles sont` }), ...rowsOf(none, (n) => {
    const t = betterTitle(n)
    return h('div', { class: 'pj-line' }, h('div', { class: 'pj-t' }, h('span', { textContent: n.title || t || 'Sans titre' }), h('small', { textContent: was(n) || fmtDate(n.updated) })), see(n), ro ? '' : h('button', { type: 'button', class: 'pj-see', textContent: 'Ranger…', onclick: () => void pickPlace(app, `Ranger « ${n.title || 'Sans titre'} »`).then((f) => { if (f) void file(app, [{ id: n.id, folder: f, title: t }]) }) }))
  })))
  el.replaceChildren(h('div', { class: 'pj-page pj-sort' }, ...out))
}
interface Likely { f: string; n: number; s: string }
/** les dossiers hors projet qui ont leurs propres machines : le plus bas de chaque branche où au moins 3 notes les partagent */
async function likely(app: App, alive: () => boolean): Promise<Likely[]> {
  const by = new Map<string, Item[]>(), all = app.allFolders(), out: Likely[] = []
  for (const i of itemsOf(app)) if (!i.p) { const f = app.store.get(i.id)!.folder, L = by.get(f); if (L) L.push(i); else by.set(f, [i]) }
  await inSlices(all, (f) => {
    if (!canBeProject(f)) return
    const L = [...by].flatMap(([x, l]) => (inFolder(x, f) ? l : []))
    if (L.length < 3 || L.length > 60) return
    if (!by.has(f) && all.filter((x) => x.startsWith(f + SEP) && !x.slice(f.length + SEP.length).includes(SEP)).length < 2) return
    const seen = new Map<string, { s: string; n: number }>()
    for (const i of L) for (const c of i.clues) if (c.kind === 'nom' || c.kind === 'dom') { const k = seen.get(c.k); if (k) k.n++; else seen.set(c.k, { s: c.s, n: 1 }) }
    const S = [...seen.values()].filter((x) => x.n > 1).sort((a, b) => b.n - a.n)
    if (S.length >= 2) out.push({ f, n: L.length, s: S.slice(0, 3).map((x) => x.s).join(', ') })
  }, alive)
  return out.filter((o) => !out.some((x) => x !== o && inFolder(x.f, o.f)))
}
