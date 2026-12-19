/**
 * « ✨ Ranger mes notes » : l'IA propose un plan de dossiers et des déplacements ; rien ne bouge tant que
 * la liste n'est pas cochée et validée. Tout se défait d'un coup (Annuler / Ctrl+Z pendant le message, ou
 * /annuler-rangement, même après un rechargement, pendant 7 jours).
 *
 * Un rangement ne MODIFIE pas les notes : ni version « Avant modification », ni nouvelle date « modifiée »
 * (NoteStore.move). La synchro le propage quand même, et le fusionne avec un texte tapé ailleurs.
 *
 * Ce qui part chez le fournisseur d'IA choisi : la liste des dossiers, et pour chaque note son titre,
 * son dossier et ses premiers caractères. Jamais les images, pièces jointes ni le reste du texte.
 * Les modèles (dossier « Modèles ») et les notes du jour (« Journal ») ne bougent pas.
 */
import type { App } from '../ui/app'
import type { Note } from '../model'
import { h, toast, dialog } from '../ui/dom'
import { docText } from '../editor/text'
import { normFolder, withParents, inFolder, SEP } from '../clip/folder'
import * as db from '../store/db'
import { LOG_KEY, type FolderLog } from '../store/folder-log'
import { isTemplateFolder } from '../templates/templates'
import { JOURNAL } from '../ui/dashboard'
import { ask, loadConfig, missing, ALL_PROVIDERS, modelOf, AiError } from './providers'

export const MAX_NOTES = 300
const EXCERPT = 180

export interface Move { id: string; from: string; to: string; title: string }
export interface Plan { folders: string[]; moves: Move[]; why: string }

/** Notes que le rangement peut déplacer (dans `scope` et ses sous-dossiers ; tout le coffre si null). */
export function candidates(notes: Note[], scope: string | null): Note[] {
  return notes
    .filter((n) => !n.trashed && !isTemplateFolder(n.folder) && n.folder !== JOURNAL && !n.folder.startsWith(JOURNAL + SEP))
    .filter((n) => !scope || inFolder(n.folder, scope))
    .sort((a, b) => b.updated - a.updated)
    .slice(0, MAX_NOTES)
}

export const SYSTEM_ORGANIZE = `Tu aides à ranger le carnet de notes d'un technicien systèmes et réseaux. Tu proposes une arborescence de dossiers claire et des déplacements de notes.
Règles :
- Garde les dossiers existants qui ont du sens ; crée peu de nouveaux dossiers (noms courts, en français, sans emoji). Deux niveaux au plus.
- Un sous-dossier s'écrit « Parent / Enfant » (espace, barre oblique, espace).
- Ne propose un déplacement que s'il améliore vraiment le rangement ; une note bien rangée ne bouge pas.
- N'utilise jamais les dossiers « Modèles » ni « Journal ».
Réponds UNIQUEMENT avec un objet JSON, sans texte autour :
{"explication":"2 ou 3 phrases sur le plan","dossiers":["Réseau","Réseau / VLAN"],"deplacements":[{"note":12,"vers":"Réseau / VLAN"}]}
"note" est le numéro de la note dans la liste fournie.`

/** Le message envoyé : dossiers existants, puis une ligne par note (numéro, dossier, titre, début du texte). */
export function buildRequest(list: Note[], folders: string[], scope: string | null): string {
  const lines = list.map((n, i) => {
    const text = docText(n.doc).replace(/\s+/g, ' ').trim().slice(0, EXCERPT)
    return `${i + 1}. [${n.folder}] ${n.title || 'Sans titre'}${text ? ' — ' + text : ''}`
  })
  return [
    scope ? `Range seulement les notes du dossier « ${scope} » (dans ce dossier ou ses sous-dossiers, ou ailleurs si c'est clairement mieux).` : 'Range l’ensemble du carnet.',
    `Dossiers existants : ${folders.filter((f) => !isTemplateFolder(f) && f !== JOURNAL).join(' ; ') || '(aucun)'}`,
    `Notes (${list.length}) :`,
    ...lines,
  ].join('\n')
}

/** Lit la réponse de l'IA (JSON, éventuellement entouré de texte ou d'un bloc ```), et ne garde que le valide. */
export function parsePlan(raw: string, list: Note[]): Plan {
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) throw new AiError('Réponse de l’IA illisible (pas de plan). Réessaie.')
  let j: { explication?: unknown; dossiers?: unknown; deplacements?: unknown }
  try { j = JSON.parse(raw.slice(start, end + 1)) } catch { throw new AiError('Réponse de l’IA illisible (JSON abîmé). Réessaie.') }
  const clean = (f: unknown): string | null => {
    if (typeof f !== 'string') return null
    // au plus 3 niveaux et 60 caractères par nom ; « Modèles » et « Journal » refusés même écrits autrement
    const parts = f.split(/\s*\/\s*/).map((p) => normFolder(p).slice(0, 60).trim()).filter(Boolean).slice(0, 3)
    const name = parts.join(SEP)
    const top = parts[0]?.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    if (!name || top === 'modeles' || top === 'journal' || isTemplateFolder(name) || name === JOURNAL || name.startsWith(JOURNAL + SEP)) return null
    return name
  }
  const moves: Move[] = []
  const seen = new Set<string>()
  for (const m of Array.isArray(j.deplacements) ? j.deplacements : []) {
    const i = Number((m as { note?: unknown })?.note) - 1
    const n = Number.isInteger(i) ? list[i] : undefined
    const to = clean((m as { vers?: unknown })?.vers)
    if (!n || !to || to === n.folder || seen.has(n.id)) continue
    seen.add(n.id)
    moves.push({ id: n.id, from: n.folder, to, title: n.title || 'Sans titre' })
  }
  const folders = [...new Set([...(Array.isArray(j.dossiers) ? j.dossiers : []).map(clean), ...moves.map((m) => m.to)].filter((x): x is string => !!x))]
  return { folders, moves, why: typeof j.explication === 'string' ? j.explication.slice(0, 600) : '' }
}

// ------------------------------------------------------------------ appliquer / défaire
/** `stamps` : heure notée dans le journal des dossiers pour chaque dossier créé par ce rangement. */
interface Undo { moves: Move[]; newFolders: string[]; stamps: Record<string, number>; t: number }
let last: Undo | null = null
/**
 * audit 0.3.8 (reste 0.3.4) : le dernier rangement se défait aussi après un rechargement ou un verrouillage
 * (gardé 7 jours dans la base locale : numéros de notes et noms de dossiers, sans titre ni texte).
 */
const UNDO_KEY = 'ia-rangement-annuler'
const UNDO_DAYS = 7
let peeked = false
async function loadUndo(): Promise<Undo | null> {
  const u = await db.get<Undo>('meta', UNDO_KEY).catch(() => undefined)
  if (!u || !Array.isArray(u.moves) || Date.now() - u.t > UNDO_DAYS * 864e5) return null
  return { ...u, moves: u.moves.map((m) => ({ ...m, title: '' })) }
}
const saveUndo = (u: Undo | null) => (u ? db.put('meta', { ...u, moves: u.moves.map(({ id, from, to }) => ({ id, from, to })) }, UNDO_KEY) : db.del('meta', [UNDO_KEY])).catch(() => undefined)
export const canUndoOrganize = () => {
  if (!last && !peeked) { peeked = true; void loadUndo().then((u) => { if (u && !last) last = u }) }
  return !!last
}

/** Déplace les notes choisies ; rend de quoi défaire (et devient le rangement que /annuler-rangement défait). */
export async function applyMoves(app: App, moves: Move[]): Promise<Undo> {
  app.commitEditor()
  const before = new Set(app.allFolders())
  // la note a bougé entre-temps : on n'y touche pas
  const ok = moves.filter((m) => { const n = app.store.get(m.id); return n && !n.trashed && n.folder === m.from })
  // une seule écriture, sans version ni nouvelle date
  const moved = new Set(await app.store.move(ok.map((m) => ({ id: m.id, folder: m.to }))))
  const done = ok.filter((m) => moved.has(m.id))
  // sans doublon (plusieurs notes vers le même dossier) : sinon « N dossiers créés » compte double
  const wanted = withParents([...new Set([...app.store.folders, ...done.map((m) => m.to)])])
  await app.store.setFolders(wanted)
  await app.store.flush()
  const newFolders = [...new Set(wanted.filter((f) => !before.has(f)))]
  const log = (await db.get<FolderLog>('meta', LOG_KEY).catch(() => undefined)) ?? {}
  const stamps: Record<string, number> = {}
  for (const f of newFolders) { const e = log[f]; if (e && !e.del) stamps[f] = e.t }
  last = { moves: done, newFolders, stamps, t: Date.now() }
  await saveUndo(last)
  return last
}

/** Remet chaque note dans son ancien dossier (si personne ne l'a déplacée depuis) et retire les dossiers créés restés vides. */
export async function undoOrganize(app: App, only?: Undo): Promise<number> {
  const u = last ?? (only ? null : await loadUndo())
  if (!u || (only && only !== u)) return 0 // le bouton d'un rangement plus ancien n'annule pas le dernier
  if (app.readOnly || !app.roomToWrite()) return 0
  last = null
  await saveUndo(null)
  app.commitEditor()
  const back = (await app.store.move(u.moves.filter((m) => {
    const n = app.store.get(m.id)
    return n && !n.trashed && n.folder === m.to
  }).map((m) => ({ id: m.id, folder: m.from })))).length
  const used = new Set(app.store.active.map((n) => n.folder))
  // un dossier créé par le rangement n'est retiré que s'il est vide ET que personne ne l'a (re)créé depuis :
  // le journal des dossiers doit encore porter l'heure notée au rangement (sinon il vient d'ailleurs, il reste)
  const log = (await db.get<FolderLog>('meta', LOG_KEY).catch(() => undefined)) ?? {}
  const ours = (f: string) => u.newFolders.includes(f) && u.stamps[f] !== undefined && log[f]?.t === u.stamps[f] && !log[f]?.del
  const keep = app.store.folders.filter((f) => !ours(f) || used.has(f) || app.store.folders.some((x) => x !== f && inFolder(x, f) && used.has(x)))
  await app.store.setFolders(withParents([...keep, ...u.moves.map((m) => m.from)]))
  await app.store.flush()
  app.renderSide()
  return back
}

// ------------------------------------------------------------------ fenêtres
export async function openOrganize(app: App, scope: string | null = null) {
  if (app.readOnly) { toast('Lecture seule'); return }
  const cfg = await loadConfig()
  const why = missing(cfg)
  if (why) { toast(why, 6000); return }
  const list = candidates(app.store.active, scope)
  if (list.length < 2) { toast('Pas assez de notes à ranger ici'); return }
  const prov = ALL_PROVIDERS.find((p) => p.id === cfg.provider)?.name ?? cfg.provider
  const total = app.store.active.filter((n) => !scope || inFolder(n.folder, scope)).length
  const ok = await dialog({
    title: '✨ Ranger mes notes' + (scope ? ` : « ${scope} »` : ''),
    body: h('div', {},
      h('p', { textContent: `L’IA (${prov}${modelOf(cfg) ? ', ' + modelOf(cfg) : ''}) va proposer un plan de dossiers et des déplacements pour ${list.length} note${list.length > 1 ? 's' : ''}${total > list.length ? ` (les ${MAX_NOTES} plus récentes)` : ''}. Rien ne bouge avant que tu aies coché et validé.` }),
      h('p', { class: 'muted small', textContent: 'Envoyés : la liste des dossiers et, pour chaque note, son titre, son dossier et ses premiers mots. Jamais les images, pièces jointes ni le reste du texte. Les modèles et le Journal ne bougent pas.' })),
    ok: 'Demander un plan',
  })
  if (!ok) return
  const ctrl = new AbortController()
  const wait = h('p', { class: 'muted', textContent: 'L’IA réfléchit… (quelques secondes à une minute)' })
  const waitDlg = dialog({ title: '✨ Ranger mes notes', body: wait, ok: 'Annuler', plain: true, cancel: false })
  let cancelled = false
  void waitDlg.then(() => { cancelled = true; ctrl.abort() })
  let plan: Plan
  try {
    const raw = await ask(cfg, { system: SYSTEM_ORGANIZE, messages: [{ role: 'user', text: buildRequest(list, app.allFolders(), scope) }], signal: ctrl.signal, maxTokens: 8000 })
    plan = parsePlan(raw, list)
  } catch (e) {
    if (!cancelled) { (wait.closest('.dlg')?.querySelector('.dlg-btns .btn') as HTMLButtonElement | null)?.click(); toast(e instanceof Error ? e.message : String(e), 7000) }
    return
  }
  if (cancelled) return
  ;(wait.closest('.dlg')?.querySelector('.dlg-btns .btn') as HTMLButtonElement | null)?.click()
  await review(app, plan)
}

/** Liste cochable, groupée par dossier d'arrivée. */
async function review(app: App, plan: Plan) {
  if (!plan.moves.length) { toast('L’IA trouve tes notes déjà bien rangées : aucun déplacement proposé.', 6000); return }
  const chosen = new Set(plan.moves)
  const existing = new Set(app.allFolders())
  const groups = new Map<string, Move[]>()
  for (const m of plan.moves) groups.set(m.to, [...(groups.get(m.to) ?? []), m])
  const count = h('b')
  const okLabel = () => {
    count.textContent = `${chosen.size} / ${plan.moves.length} déplacement${plan.moves.length > 1 ? 's' : ''} cochés`
    // rien de coché : le bouton « Ranger » ne fait rien, on le grise (une fois la fenêtre ouverte)
    const okB = count.closest('.dlg')?.querySelector<HTMLButtonElement>('.dlg-btns button:last-child')
    if (okB) okB.disabled = !chosen.size
  }
  const list = h('div', { class: 'org-list' })
  const boxes: HTMLInputElement[] = []
  for (const [to, ms] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr'))) {
    const all = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement
    const rows = ms.map((m) => {
      const cb = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement
      boxes.push(cb)
      cb.onchange = () => { if (cb.checked) chosen.add(m); else chosen.delete(m); all.checked = ms.every((x) => chosen.has(x)); okLabel() }
      return h('label', { class: 'org-row' }, cb, h('span', { textContent: m.title }), h('small', { class: 'muted', textContent: `depuis ${m.from}` }))
    })
    all.onchange = () => { for (const [i, m] of ms.entries()) { if (all.checked) chosen.add(m); else chosen.delete(m); (rows[i].firstChild as HTMLInputElement).checked = all.checked } okLabel() }
    list.append(h('div', { class: 'org-group' },
      h('label', { class: 'org-head' }, all, ` 📁 ${to}`, existing.has(to) ? '' : h('span', { class: 'org-new', textContent: 'nouveau' })),
      ...rows))
  }
  const none = h('button', { type: 'button', class: 'btn small', textContent: 'Tout décocher' })
  none.onclick = () => { chosen.clear(); list.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((c) => { c.checked = false }); okLabel() }
  okLabel()
  const body = h('div', { class: 'org' },
    plan.why ? h('p', { class: 'org-why', textContent: plan.why }) : '',
    h('div', { class: 'org-bar' }, count, none), list)
  const asked = dialog({ title: '✨ Plan de rangement proposé', body, ok: 'Ranger les notes cochées', wide: true })
  okLabel()
  const ok = await asked
  if (!ok || !chosen.size) return
  const mine = await applyMoves(app, plan.moves.filter((m) => chosen.has(m)))
  app.renderSide()
  const n = mine.moves.length
  toast(`${n} note${n > 1 ? 's' : ''} rangée${n > 1 ? 's' : ''}${mine.newFolders.length ? `, ${mine.newFolders.length} dossier${mine.newFolders.length > 1 ? 's' : ''} créé${mine.newFolders.length > 1 ? 's' : ''}` : ''}`, 12000, {
    label: 'Annuler', anywhere: true, run: () => void undoOrganize(app, mine).then((k) => toast(`Rangement annulé : ${k} note${k > 1 ? 's' : ''} remise${k > 1 ? 's' : ''} en place`)),
  })
}
