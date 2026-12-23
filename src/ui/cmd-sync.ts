/**
 * 0.3.10 : une commande de 🧩 tirée d'un bloc de code (« ⚡ En commande ») garde le lien avec ce bloc
 * (attributs cmd / cmdSum). Quand la commande est modifiée, Trame PROPOSE de mettre à jour les notes qui la
 * contiennent, jamais toute seule : on choisit les notes, un bloc retouché à la main depuis est signalé (et
 * décoché), et tout s'annule d'un clic.
 */
import type { JSONContent } from '@tiptap/core'
import type { Note } from '../model'
import { h, dialog, toast } from './dom'
import { noteFormOf, textSum } from '../modules/braces'

interface Hit { note: Note; blocks: number; edited: number }

const textOf = (n: JSONContent) => (n.content ?? []).map((c) => c.text ?? '').join('')

/** Blocs de code liés à la commande `id` dans un document : combien, et combien retouchés à la main. */
export function linkedBlocks(doc: JSONContent, id: string): { blocks: number; edited: number } {
  let blocks = 0, edited = 0
  const walk = (n: JSONContent) => {
    if (n.type === 'codeBlock' && n.attrs?.cmd === id) { blocks++; if (n.attrs.cmdSum !== textSum(textOf(n))) edited++ }
    n.content?.forEach(walk)
  }
  walk(doc)
  return { blocks, edited }
}

/** Le document avec les blocs liés à `id` remplacés par `text` (les autres blocs ne bougent pas). */
export function relinkDoc(doc: JSONContent, id: string, text: string): JSONContent {
  const map = (n: JSONContent): JSONContent => {
    if (n.type === 'codeBlock' && n.attrs?.cmd === id) {
      return { ...n, attrs: { ...n.attrs, vars: null, cmdSum: textSum(text) }, content: text ? [{ type: 'text', text }] : [] }
    }
    return n.content ? { ...n, content: n.content.map(map) } : n
  }
  return map(doc)
}

export interface CmdSyncHost {
  notes(): Note[]
  commitEditor(): void
  update(id: string, doc: JSONContent): void
  refresh(ids: string[]): Promise<void>
}

export async function syncCommandNotes(host: CmdSyncHost, id: string, body: string) {
  host.commitEditor()
  const hits: Hit[] = []
  for (const note of host.notes()) {
    if (note.trashed) continue
    const r = linkedBlocks(note.doc, id)
    if (r.blocks) hits.push({ note, ...r })
  }
  if (!hits.length) return
  const text = noteFormOf(body)
  const boxes = hits.map((x) => {
    const cb = h('input', { type: 'checkbox', checked: !x.edited })
    return { x, cb, row: h('label', { class: 'cs-row' }, cb,
      h('span', {}, h('b', { textContent: x.note.title || 'Sans titre' }),
        x.blocks > 1 ? ` · ${x.blocks} blocs` : '',
        x.edited ? h('small', { class: 'warn-text', textContent: ` · retouché à la main depuis : tes changements dans la note seraient remplacés` }) : null)) }
  })
  const ok = await dialog({
    title: 'Mettre aussi à jour les notes ?',
    body: h('div', { class: 'cs' },
      h('p', { textContent: `Cette commande est aussi dans ${hits.length > 1 ? `${hits.length} notes` : 'une note'}. Coche celles à mettre à jour avec la nouvelle version (mêmes variables, ▶ Générer).` }),
      ...boxes.map((b) => b.row),
      h('p', { class: 'muted small', textContent: 'Les notes non cochées gardent leur bloc tel quel. Tu pourras tout annuler juste après, et l’ancienne version reste dans l’historique de chaque note.' })),
    ok: 'Mettre à jour les notes cochées', cancel: 'Pas maintenant', wide: true,
  })
  if (!ok) return
  const chosen = boxes.filter((b) => b.cb.checked).map((b) => b.x.note)
  if (!chosen.length) return
  const before = new Map(chosen.map((n) => [n.id, n.doc]))
  host.commitEditor()
  for (const n of chosen) host.update(n.id, relinkDoc(n.doc, id, text))
  await host.refresh(chosen.map((n) => n.id))
  toast(`${chosen.length} note(s) mise(s) à jour`, 10000, {
    label: 'Annuler',
    run: () => { host.commitEditor(); for (const [nid, doc] of before) host.update(nid, doc); void host.refresh([...before.keys()]) },
  })
}
