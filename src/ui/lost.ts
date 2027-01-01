/**
 * Le même texte a changé sur deux appareils : le plus récent reste, l'autre est dans les versions (sync/engine.ts).
 * L'appareil où le texte perdant a été écrit le dit, jusqu'à ce qu'on ait regardé, même après un redémarrage.
 */
import { Editor, Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { JSONContent } from '@tiptap/core'
import type { App } from './app'
import type { Note, Version } from '../model'
import type { SyncReport } from '../sync/engine'
import { stable, textPrint } from '../sync/merge'
import { schemaExtensions } from '../editor/schema'
import { SecretView } from '../secret/view'
import { loadDoc } from '../editor/editor'
import * as db from '../store/db'
import { h, modal, toast } from './dom'

/** propre à cet appareil (isLocalOnly) : chacun n'est prévenu que de ce qui a été écrit chez lui */
const KEY = 'sync:textes-remplaces'
const MAX = 50
interface Lost { id: string; t: number }

const read = async () => (await db.get<Lost[]>('meta', KEY).catch(() => undefined)) ?? []
const forget = async (id: string) => { await db.put('meta', (await read()).filter((x) => x.id !== id), KEY) }
const nameOf = (n: Pick<Note, 'title'>) => `«\u00a0${n.title || 'Sans titre'}\u00a0»`

/** Après une synchro : ce qui a été remplacé ici est retenu puis montré ; ce qui a perdu ailleurs est dit une fois. */
export async function tellLost(app: App, lost: SyncReport['lost']) {
  const mine = lost.filter((x) => x.here)
  if (mine.length) {
    const ids = new Set(mine.map((x) => x.id))
    await db.put('meta', [...(await read()).filter((x) => !ids.has(x.id)), ...mine.map(({ id, t }) => ({ id, t }))].slice(-MAX), KEY)
  }
  const others = lost.filter((x) => !x.here)
  if (others.length === 1) {
    const [o] = others
    toast(`«\u00a0${o.title}\u00a0» avait aussi changé sur un autre appareil. Le texte d’ici, plus récent, est gardé ; l’autre est dans 🕘 Versions.`, 9000,
      { label: 'Voir les deux', keys: false, run: () => void openOne(app, o, false) })
  } else if (others.length) toast(`${others.length} notes avaient aussi changé sur un autre appareil. Les textes d’ici, plus récents, sont gardés ; les autres sont dans 🕘 Versions.`, 9000)
  await showLost(app)
}

/** La note et sa version, si l'alerte a encore un sens : plus rien à dire quand le texte a été repris ou la note jetée. */
async function pairOf(app: App, x: Lost): Promise<{ note: Note; v: Version } | null> {
  const note = app.store.get(x.id)
  const v = note && !note.trashed ? await db.get<Version>('versions', [x.id, x.t]).catch(() => undefined) : undefined
  return note && v && textPrint(v) !== textPrint(note) ? { note, v } : null
}

/** Le bandeau : refait à chaque synchro et au démarrage. */
export async function showLost(app: App) {
  const list = await read()
  const pairs: { x: Lost; note: Note }[] = []
  for (const x of list) { const p = await pairOf(app, x); if (p) pairs.push({ x, note: p.note }) }
  if (pairs.length !== list.length && !app.store.readOnly) await db.put('meta', pairs.map((p) => p.x), KEY)
  if (!pairs.length) { document.getElementById('lostText')?.remove(); return }
  const names = pairs.slice(0, 2).map((p) => nameOf(p.note)).join(', ') + (pairs.length > 2 ? ` et ${pairs.length - 2} autre${pairs.length > 3 ? 's' : ''}` : '')
  const text = pairs.length === 1
    ? `${names} a changé sur deux appareils. Ton texte d’ici a été remplacé par l’autre, plus récent. Il est gardé. `
    : `${pairs.length} notes ont changé sur deux appareils : ${names}. Tes textes d’ici ont été remplacés par les autres, plus récents. Ils sont gardés. `
  if (document.getElementById('lostText')?.firstChild?.textContent === text) return // déjà là : pas refait sous le doigt
  const b = app.banner(text, 'warn', 'lostText', { label: 'Voir les deux versions', run: () => void openOne(app, pairs[0].x, true) })
  b.setAttribute('role', 'status')
}

async function openOne(app: App, x: Lost, here: boolean) {
  app.commitEditor()
  await app.store.flush()
  const p = await pairOf(app, x)
  if (!p) { toast('Ces deux versions sont maintenant identiques, ou la note n’est plus là.'); await showLost(app); return }
  openBoth(app, p.note, p.v, here, () => void forget(x.id).then(() => showLost(app)).catch((e) => console.warn('Trame : alerte pas effacée', e)))
}

/** Signale les blocs qui n'existent pas de l'autre côté. */
const marks = (other: JSONContent) => {
  const known = new Set((other.content ?? []).map(stable))
  return Extension.create({
    name: 'differences',
    addProseMirrorPlugins: () => [new Plugin({
      props: {
        decorations: (state) => {
          const out: Decoration[] = []
          state.doc.forEach((n, at) => { if (!known.has(stable(n.toJSON()))) out.push(Decoration.node(at, at + n.nodeSize, { class: 'differs' })) })
          return DecorationSet.create(state.doc, out)
        },
      },
    })],
  })
}

/** Les deux textes côte à côte (l'un sous l'autre au téléphone). Regarder suffit : l'alerte ne revient pas. */
function openBoth(app: App, note: Note, v: Version, here: boolean, seen: () => void) {
  const eds: Editor[] = []
  const side = (title: string, at: number, name: string, doc: JSONContent, other: JSONContent) => {
    const body = h('div', { class: 'ver-preview' })
    const ed = new Editor({ element: body, extensions: [...schemaExtensions(), SecretView, marks(other)], editable: false, editorProps: { attributes: { class: 'editor', 'aria-label': title, 'aria-readonly': 'true' } }, content: { type: 'doc', content: [{ type: 'paragraph' }] } })
    loadDoc(ed, doc)
    eds.push(ed)
    return h('section', {}, h('h4', { textContent: title }),
      h('p', { class: 'muted small', textContent: new Date(at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) + (v.title !== note.title ? ` · «\u00a0${name || 'Sans titre'}\u00a0»` : '') }), body)
  }
  const closeBtn = h('button', { type: 'button', class: 'btn primary', textContent: 'Laisser comme ça' })
  const takeBtn = h('button', { type: 'button', class: 'btn', textContent: here ? 'Reprendre mon texte d’ici' : 'Reprendre l’autre texte' })
  takeBtn.disabled = app.store.readOnly
  const box = h('div', { class: 'dlg wide both' }, h('h3', { textContent: `Les deux versions de ${nameOf(note)}` }),
    h('p', { class: 'muted small', textContent: 'Ce qui diffère est marqué sur le côté. Tu peux copier un passage de l’une pour le coller dans ta note.' }),
    h('div', { class: 'both-body' },
      side('Dans ta note', note.updated, note.title, note.doc, v.doc),
      side(here ? 'Écrit sur cet appareil' : 'Écrit sur l’autre appareil', v.t, v.title, v.doc, note.doc)),
    h('div', { class: 'dlg-btns' }, takeBtn, closeBtn))
  const ov = h('div', { class: 'overlay' }, box)
  const release = modal(ov, box, () => close())
  let closed = false
  const close = () => { if (closed) return; closed = true; for (const e of eds) e.destroy(); release(); seen() }
  closeBtn.onclick = close
  closeBtn.focus()
  for (const e of eds) e.view.dom.querySelector('.differs')?.scrollIntoView({ block: 'nearest' })
  takeBtn.onclick = async () => {
    takeBtn.disabled = true
    try { await app.store.restore(v) } catch (e) { takeBtn.disabled = false; toast('Texte pas repris : ' + (e instanceof Error ? e.message : String(e))); return }
    close()
    app.current = null
    app.open(note.id)
    toast('Texte repris. Celui qu’il remplace est dans 🕘 Versions.')
  }
}
