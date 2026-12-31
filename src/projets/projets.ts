/** Les projets vus par l'appli : à qui est une note, jusqu'où va le fil, et le projet que son contenu rappelle. */
import type { App } from '../ui/app'
import type { Note } from '../model'
import { inFolder, leafName } from '../clip/folder'
import { isTemplateFolder } from '../templates/templates'
import { decide, indexOf, isRead, itemOf, linesOf, titleFrom, type Decision, type Index, type Item } from './clues'
import { projects, refusedFor } from './store'

export { addProject, dropProject, link, projects, refuse, renameProjects } from './store'

/** Les notes écrites hors de tout projet y attendent d'être rangées. N'existe que s'il y a des projets. */
export const INBOX = 'À ranger'
const JOURNAL = 'Journal'
/** Sans projet, Trame reste telle qu'elle était : rien de tout ceci ne se montre. */
export const active = () => projects().length > 0
export const isInbox = (folder: string) => folder === INBOX && active()
export const project = (f: string) => projects().find((p) => p.f === f)
export const nameOf = (f: string) => leafName(f)
/** le projet où vit un dossier (lui-même ou un de ses sous-dossiers) */
export const projectOf = (folder: string): string | null => projects().find((p) => inFolder(folder, p.f))?.f ?? null
/** ce dossier peut-il devenir un projet ? (pas un projet dans un projet) */
export const canBeProject = (f: string) => !quietFolder(f) && f !== INBOX && !projects().some((p) => inFolder(f, p.f) || inFolder(p.f, f))
/** jusqu'où va le fil depuis un dossier : son projet et ceux qui lui sont liés ; hors projet, les notes hors projet */
export function sameScope(from: string, to: string): boolean {
  const a = projectOf(from), b = projectOf(to)
  return a === b || (!!a && !!b && !!project(a)?.links.includes(b))
}
/** Où va une nouvelle note, une capture, un PDF, quand rien n'a été choisi exprès (null : comme avant les projets). */
export const placeForNew = (app: Pick<App, 'scope'>): string | null => (active() ? app.scope ?? INBOX : null)

// ---------------------------------------------------------------- reconnaître
const quietFolder = (f: string) => isTemplateFolder(f) || inFolder(f, JOURNAL)
/** les modèles et le Journal ne se rangent pas, et n'apprennent rien */
export const quiet = (n: Note) => quietFolder(n.folder)
export const itemsOf = (app: App): Item[] => app.store.active.filter((n) => !quiet(n)).map((n) => itemOf(n, projectOf(n.folder)))
export const knownIndex = (app: App, but?: string): Index => indexOf(itemsOf(app).filter((x) => x.id !== but))
const known = () => projects().map((p) => ({ f: p.f, name: nameOf(p.f), links: p.links }))
export const decideNote = (n: Note, ix: Index): Decision => decide(itemOf(n, null), known(), ix, refusedFor(n.id))
export const guessTitle = (n: Pick<Note, 'doc'>) => titleFrom(linesOf(n.doc).map((l) => l.s).join('\n'))
export const inbox = (app: App) => app.store.active.filter((n) => n.folder === INBOX)
/** les notes rangées ailleurs que dans un projet */
export const loose = (app: App) => app.store.active.filter((n) => n.folder !== INBOX && !projectOf(n.folder) && !quiet(n))
export const notesIn = (app: App, f: string) => app.store.active.filter((n) => projectOf(n.folder) === f)
/** combien de notes par projet, en une seule lecture de la liste */
export function countByProject(app: App): Map<string, number> {
  const seen = new Map<string, string | null>(), out = new Map<string, number>()
  for (const n of app.store.active) {
    let p = seen.get(n.folder)
    if (p === undefined) seen.set(n.folder, p = projectOf(n.folder))
    if (p) out.set(p, (out.get(p) ?? 0) + 1)
  }
  return out
}

const SLICE = 8
/** rend la main à l'écran ; sans l'attente que le navigateur ajoute aux minuteries enchaînées */
export const breathe = () => new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r() }; c.port2.postMessage(0) })
/** Un long travail en petits morceaux : l'écran et la frappe passent toujours entre deux. Faux : ce n'est plus la peine. */
export async function inSlices<T>(L: readonly T[], each: (x: T) => void, alive: () => boolean = () => true): Promise<boolean> {
  let end = performance.now() + SLICE
  for (const x of L) {
    if (performance.now() > end) { await breathe(); if (!alive()) return false; end = performance.now() + SLICE }
    each(x)
  }
  return alive()
}
/** Lit d'avance les notes pas encore lues (une seule fois par version de chaque note). */
export const readAll = (app: App, alive?: () => boolean) => inSlices(app.store.active.filter((n) => !isRead(n) && !quiet(n)), (n) => { itemOf(n, null) }, alive)
