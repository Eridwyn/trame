/** Le bandeau « On dirait Client Nantes » sous une note à ranger, sa preuve (« Pourquoi ? »), et le rangement, qui s'annule toujours. */
import '../thread/thread.css'
import './projets.css'
import type { App } from '../ui/app'
import type { Note } from '../model'
import { $, dialog, fold, h, toast } from '../ui/dom'
import { isPhone } from '../ui/phone'
import { folderTree, normFolder, withParents } from '../clip/folder'
import { calm, ThreadDrawing } from '../thread/draw'
import { clues, linesOf, vague, type Decision, type Guess, type Proof } from './clues'
import { canBeProject, decideNote, guessTitle, INBOX, isInbox, knownIndex, nameOf, project, projects, readAll, refuse } from './projets'
import { refusedFor } from './store'
import { isShared, readShared } from './shared'
import { dropUndo, filings, keepUndo, lastFiling, type Undone } from './undo'

const KIND: Record<string, string> = { ip: 'Adresse', net: 'Même réseau', dom: 'Domaine', nom: 'Machine', titre: 'Nom du projet' }
export const chips = (g: Guess, n = 3) => [...new Set(g.proofs.map((p) => p.s))].slice(0, n).join(' · ')
export const FOLDER = '<svg class="pj-svg" viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 6a1.5 1.5 0 0 1 1.5-1.5h3.6l1.7 2H16A1.5 1.5 0 0 1 17.5 8v6.5A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5z"/></svg>'

// ---------------------------------------------------------------- ranger
export interface Filing { id: string; folder: string; title?: string }
/** Range d'un coup : une seule écriture, sans version ni nouvelle date. Chaque rangement se défait pendant 7 jours. */
export async function file(app: App, L: Filing[], say?: string) {
  if (app.store.readOnly) { app.store.onReadOnly?.(); return }
  app.commitEditor()
  const moves: Undone[] = []
  for (const m of L) {
    const n = app.store.get(m.id)
    if (!n || n.trashed) continue
    const title = m.title !== undefined && m.title !== n.title ? m.title : undefined
    if (n.folder !== m.folder || title !== undefined) moves.push({ id: m.id, from: n.folder, to: m.folder, ...(title === undefined ? {} : { was: n.title, now: title }) })
  }
  if (!moves.length) return
  const done = new Set(await app.store.move(moves.map((m) => ({ id: m.id, folder: m.to, title: m.now }))))
  const u = { t: Date.now(), moves: moves.filter((m) => done.has(m.id)) }
  if (!u.moves.length) return
  await keepUndo(u)
  app.afterFiling()
  toast(say ?? `Rangée dans ${nameOf(L[0].folder)}.`, 9000, { label: 'Annuler', anywhere: true, run: () => void undoFiling(app, u) })
}
/** Remet un rangement comme avant (le dernier, si rien n'est dit). Une note déplacée ou renommée depuis n'est pas touchée. */
export async function undoFiling(app: App, u = lastFiling()) {
  if (!u || !filings().includes(u)) { toast('Rien à annuler'); return }
  if (app.store.readOnly) { app.store.onReadOnly?.(); return }
  app.commitEditor()
  const back = u.moves.flatMap((m) => {
    const n = app.store.get(m.id)
    return n && !n.trashed && n.folder === m.to ? [{ id: m.id, folder: m.from, title: m.was !== undefined && n.title === m.now ? m.was : undefined }] : []
  })
  const done = new Set(await app.store.move(back)), k = done.size
  await dropUndo(u, done)
  app.afterFiling()
  toast(k === u.moves.length ? 'Tout est revenu comme avant.' : `${k} note${k > 1 ? 's' : ''} sur ${u.moves.length} remise${k > 1 ? 's' : ''} en place : les autres ont bougé depuis.`, 5000)
}
/** le titre proposé, si celui de la note ne dit rien (et s'il ne se verrait pas dans un lien partagé) */
export const betterTitle = (n: Note) => { if (!vague(n.title) || isShared(n.id)) return undefined; const t = guessTitle(n); return t && t !== n.title ? t : undefined }

/** choisir un projet ou un dossier, ou en créer un */
export async function pickPlace(app: App, title: string, guesses: Guess[] = []): Promise<string | null> {
  return new Promise((res) => {
    let picked: string | null = null
    const list = h('div', { class: 'pj-pick' }), field = h('input', { class: 'dlg-in', type: 'text', placeholder: 'Chercher, ou nom d’un nouveau projet' })
    field.setAttribute('aria-label', 'Chercher un projet ou un dossier')
    const done = (f: string) => { picked = f; (list.closest('.dlg')!.querySelector('.dlg-btns .btn') as HTMLElement).click() }
    const row = (f: string, sub: string, cls = '') => { const b = h('button', { type: 'button', class: 'pj-row ' + cls, innerHTML: FOLDER }, h('span', { class: 'pj-t', textContent: nameOf(f) }), h('small', { textContent: sub })); b.onclick = () => done(f); return b }
    const draw = () => {
      const q = fold(field.value.trim()), ok = (f: string) => !q || fold(f).includes(q), P = projects().filter((p) => ok(p.f)), G = guesses.filter((g) => ok(g.p))
      const rest = P.filter((p) => !G.some((g) => g.p === p.f)), F = folderTree(app.allFolders()).filter((r) => r.key !== INBOX && !projects().some((p) => p.f === r.key) && ok(r.key))
      list.replaceChildren(...G.map((g) => row(g.p, 'à cause de ' + chips(g), 'top')), ...rest.map((p) => row(p.f, 'projet')), ...(F.length ? [h('h4', { textContent: 'Dossiers' })] : []), ...F.map((r) => row(r.key, r.parent ?? '')))
      const name = normFolder(field.value)
      if (name && canBeProject(name) && !app.allFolders().includes(name)) { const b = h('button', { type: 'button', class: 'pj-row new' }, h('span', { class: 'pj-t', textContent: `＋ Créer le projet « ${name} »` })); b.onclick = () => { void newProject(app, name).then(() => done(name)) }; list.append(b) }
    }
    field.oninput = draw; draw()
    void dialog({ title, body: h('div', {}, field, list), ok: 'Fermer', cancel: false, plain: true, focus: isPhone() ? null : field }).then(() => res(picked))
  })
}
export async function newProject(app: App, name: string) {
  if (!app.allFolders().includes(name)) await app.store.setFolders(withParents([...app.store.folders, name]))
  await app.firstProject(name)
}
export async function askProject(app: App) {
  const name = normFolder((await dialog({ title: 'Nouveau projet', body: 'Un client, une formation, un chantier… Pour partir d’un dossier que tu as déjà : clic droit (ou appui long) sur ce dossier, « En faire un projet ».', input: '', placeholder: 'Nom du projet', ok: 'Créer' })) ?? '')
  if (!name) return
  if (!canBeProject(name)) { toast(project(name) ? 'Ce projet existe déjà.' : 'Un projet ne peut pas être dans un autre projet, ni en contenir un.', 5000); if (project(name)) app.showProject(name); return }
  await newProject(app, name); app.showProject(name)
}

// ---------------------------------------------------------------- le bandeau, sous la note
let proof: { close(): void } | null = null
export const closeProof = () => proof?.close()

export function wireOffer(app: App) {
  const strip = h('div', { class: 'pj-offer', hidden: true })
  strip.setAttribute('role', 'status')
  $('#scroll').after(strip)
  strip.addEventListener('mousedown', (e) => { if (!isPhone()) e.preventDefault() }) // le curseur reste dans la note
  let timer: ReturnType<typeof setTimeout> | undefined, last = ''
  const later = new Set<string>()
  const title = $('#title') as HTMLTextAreaElement
  const hide = () => { turn++; clearTimeout(timer); strip.hidden = true; last = ''; closeProof() }
  const name = (f: string) => h('b', { textContent: nameOf(f) })
  function show(n: Note, d: Decision) {
    const t = betterTitle(n)
    if (later.has(n.id) || (!d.list.length && !refusedFor(n.id).size && linesOf(n.doc).map((l) => l.s).join('').length < 25)) { hide(); return }
    const key = d.state + d.list.map((g) => g.p + chips(g)).join() + t
    if (key === last && !strip.hidden) return
    const fresh = strip.hidden
    last = key
    const go = (f: string) => { closeProof(); void file(app, [{ id: n.id, folder: f, title: betterTitle(app.store.get(n.id) ?? n) }]).then(hide) }
    const btn = (label: string, run: () => void, cls = '') => h('button', { type: 'button', class: 'btn small ' + cls, textContent: label, onclick: run })
    const choose = btn(d.state === 'rien' ? 'Choisir où' : 'Ailleurs…', () => void pickPlace(app, 'Ranger cette note', d.list).then((f) => { if (f) go(f) }))
    const x = h('button', { type: 'button', class: 'pj-x', textContent: '×', title: 'Plus tard : elle reste dans « À ranger »', ariaLabel: 'Plus tard', onclick: () => { later.add(n.id); hide() } })
    const top = d.list[0], line = h('div', { class: 'pj-say' }), acts = h('div', { class: 'pj-acts' })
    if (d.state === 'sur') {
      line.append(h('span', {}, 'On dirait ', name(top.p)), h('small', { textContent: chips(top) }))
      acts.append(btn('Ranger', () => go(top.p), 'primary'), btn('Pourquoi ?', () => openProof(app, top, go, () => void refuse(n.id, top.p).then(() => check(0)))), choose)
    } else if (d.state === 'hesite') {
      line.append(h('span', { textContent: d.list.length > 2 ? 'Plusieurs projets possibles' : 'C’est pour qui ?' }), h('small', { textContent: 'même indice des deux côtés : ' + chips(top) }))
      acts.append(...d.list.slice(0, 2).map((g) => btn(nameOf(g.p), () => go(g.p), 'primary')), choose)
    } else { line.append(h('span', { textContent: 'Dans « À ranger »' }), h('small', { textContent: 'rien dedans qui rappelle un projet' })); acts.append(choose) }
    strip.replaceChildren(line, x, acts)
    strip.hidden = false
    if (fresh && !calm()) strip.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' })
  }
  let turn = 0
  function check(wait = 1200) {
    clearTimeout(timer)
    const mine = ++turn
    timer = setTimeout(() => void look(() => mine === turn), wait)
  }
  async function look(alive: () => boolean) {
    app.commitEditor()
    const n = app.current && app.store.get(app.current.id), here = !!n && !app.atHome && !n.trashed && isInbox(n.folder)
    const t = here && !n.title ? guessTitle(n) : ''
    title.placeholder = t || 'Titre de la note'; title.classList.toggle('pj-guess', !!t); $('#meta').classList.toggle('pj-named', !!t)
    if (!here || app.store.readOnly) { hide(); return }
    // les notes déjà rangées sont lues une fois, par petits morceaux : la frappe n'attend jamais
    await readShared()
    if (!(await readAll(app, alive)) || !alive() || app.current?.id !== n.id) return
    const now = app.store.get(n.id)
    if (now) show(now, decideNote(now, knownIndex(app, n.id)))
  }
  app.editor.on('update', () => { closeProof(); check() })
  title.addEventListener('input', () => check())
  const born = Date.now()
  /** on quitte une note écrite à l'instant sans titre : elle garde celui qui était proposé */
  const leave = (n: Note | null) => { if (n && !n.title && !n.trashed && isInbox(n.folder) && n.created > born && app.store.get(n.id)) { const t = guessTitle(n); if (t) app.store.update(n.id, { title: t }) } }
  return { check, hide, leave }
}

// ---------------------------------------------------------------- « Pourquoi ? » : le fil relie l'indice aux notes déjà rangées
type Marks = { set(k: string, v: unknown): void; delete(k: string): void }
const marks = () => (CSS as unknown as { highlights?: Marks }).highlights
function rangesOf(root: HTMLElement, words: string[]): Range[] {
  const out: Range[] = [], w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let t = w.nextNode(); t; t = w.nextNode()) for (const s of words) { const i = fold(t.textContent ?? '').indexOf(fold(s)); if (i >= 0) { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + s.length); out.push(r) } }
  return out
}
function openProof(app: App, g: Guess, go: (f: string) => void, notHere: () => void) {
  if (proof) { proof.close(); return }
  const host = $('#editorHost'), list = h('div', { class: 'fil-list' }), dots: HTMLElement[] = [], rows: HTMLElement[] = []
  const sayOf = (p: Proof) => p.kind === 'titre' ? 'son nom est écrit dans ta note' : p.kind === 'net' ? `${p.notes.length > 1 ? `${p.notes.length} notes ont` : '1 note a'} des adresses de ce réseau` : p.also.length ? `aussi chez ${p.also.map(nameOf).join(', ')}` : 'nulle part ailleurs'
  for (const p of g.proofs) {
    list.append(h('h3', {}, p.s, h('small', { class: 'pj-kind', textContent: ` ${KIND[p.kind].toLowerCase()}, ${sayOf(p)}` })))
    for (const note of p.notes.slice(0, 2)) {
      const line = note.lines.find((l) => clues(l.s).some((c) => c.k === p.k)), dot = h('i', { class: 'fil-dot' })
      const row = h('div', { class: 'fil-row pj-proof' }, dot, h('span', { class: 'fil-txt' }, h('span', { class: 'fil-line' }, ...mark(line?.s ?? note.t, p.s)), h('small', { textContent: `${note.t} · ${line?.kind ?? 'titre'}` })))
      row.onclick = () => { close(); app.open(note.id) }
      dots.push(dot); rows.push(row); list.append(row)
    }
  }
  const btn = (label: string, run: () => void, cls = '') => h('button', { type: 'button', class: 'btn ' + cls, textContent: label, onclick: () => { close(); run() } })
  const x = h('button', { type: 'button', class: 'fil-x pj-close', textContent: '×', ariaLabel: 'Fermer', onclick: () => close() })
  const panel = h('aside', { class: 'fil-panel pj-panel' }, h('header', {}, h('b', { textContent: `Pourquoi ${nameOf(g.p)} ?` }), x), h('p', { class: 'fil-change pj-why', textContent: 'Ce que ta note a en commun avec ce qui y est déjà rangé.' }), list, h('footer', {}, btn('Ranger', () => go(g.p), 'primary'), btn('Pas là', notHere)))
  panel.setAttribute('role', 'complementary'); panel.setAttribute('aria-label', 'Pourquoi ce projet')
  const found = rangesOf(host, [...new Set(g.proofs.map((p) => p.s.replace(/x$/, '')))])
  const HL = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  if (HL && found.length) marks()?.set('pj-indice', new HL(...found))
  const drawing = new RangeThread(found[0] ?? null, panel, list, dots)
  panel.style.setProperty('--fil-top', `${Math.max(0, Math.round($('.topbar').getBoundingClientRect().bottom))}px`)
  document.body.append(panel, drawing.svg); document.body.classList.add('fil-open')
  list.addEventListener('scroll', drawing.soon)
  const r = found[0]?.getBoundingClientRect(), area = $('#scroll').getBoundingClientRect(), low = isPhone() ? panel.getBoundingClientRect().top : area.bottom
  if (r && (r.top < area.top + 30 || r.bottom > low - 30)) $('#scroll').scrollTop += r.top - area.top - 60
  drawing.weave(rows)
  if (!calm()) panel.animate([{ opacity: 0, transform: isPhone() ? 'translateY(24px)' : 'translateX(14px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' })
  if (isPhone()) (document.activeElement as HTMLElement | null)?.blur()
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.overlay')) close() }
  document.addEventListener('keydown', key)
  const self = { close }
  function close() { if (proof !== self) return; proof = null; document.removeEventListener('keydown', key); marks()?.delete('pj-indice'); drawing.destroy(); panel.remove(); document.body.classList.remove('fil-open') }
  proof = self
}
function mark(s: string, w: string): (Node | string)[] {
  const i = fold(s).indexOf(fold(w.replace(/x$/, '')))
  if (i < 0 || fold(s).length !== s.length) return [s.slice(0, 140)]
  const n = w.replace(/x$/, '').length, a = Math.max(0, i - 40)
  return [(a ? '…' : '') + s.slice(a, i), h('mark', { textContent: s.slice(i, i + n) }), s.slice(i + n, i + n + 90)]
}
/** le même brin que le fil, mais parti d'un mot de la note (pas d'une case) */
class RangeThread extends ThreadDrawing {
  constructor(range: Range | null, panel: HTMLElement, list: HTMLElement, dots: HTMLElement[]) {
    // une ancre posée sur le mot : le dessin mesure un élément
    const anchor = h('span', { class: 'pj-anchor' })
    document.body.append(anchor)
    super(() => {
      if (!range) return null
      const r = range.getBoundingClientRect()
      Object.assign(anchor.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
      return { panel, list, from: anchor, area: $('#scroll'), knots: dots.map((dot) => ({ dot, on: true })) }
    })
    const end = this.destroy.bind(this)
    this.destroy = () => { end(); anchor.remove() }
  }
}
