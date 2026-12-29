/** Choix des notes à partager : une note, ses notes liées par [[ ]], ou un dossier. */
import type { JSONContent } from '@tiptap/core'
import type { Note } from '../model'
import { visibleDoc } from '../editor/table/visible'

/** Identifiants des notes citées par des liens [[ ]] dans un document (dans l'ordre, sans doublon). */
export function linksOf(doc: JSONContent | undefined): string[] {
  const out: string[] = []
  const walk = (n: JSONContent) => {
    if (n.type === 'noteLink' && n.attrs?.id && !out.includes(n.attrs.id)) out.push(n.attrs.id)
    n.content?.forEach(walk)
  }
  // un lien dans une ligne cachée par un filtre n'est pas donné à lire : il ne compte pas
  if (doc) walk(visibleDoc(doc))
  return out
}

/**
 * Les notes de départ, plus celles qu'elles citent jusqu'à `depth` liens de distance
 * (0 = seulement celles de départ, Infinity = tout ce qui est relié). Jamais les notes à la corbeille.
 */
export function collect(all: Map<string, Note>, seeds: string[], depth: number): Note[] {
  const seen = new Map<string, Note>()
  let front = seeds.filter((id) => all.get(id) && !all.get(id)!.trashed)
  for (const id of front) seen.set(id, all.get(id)!)
  for (let d = 0; d < depth && front.length; d++) {
    const next: string[] = []
    for (const id of front) for (const l of linksOf(all.get(id)!.doc)) {
      const n = all.get(l)
      if (n && !n.trashed && !seen.has(l)) { seen.set(l, n); next.push(l) }
    }
    front = next
  }
  return [...seen.values()]
}

/** Pour chaque note partagée, les notes partagées qui pointent vers elle. */
export function backlinks(notes: Note[]): Map<string, Note[]> {
  const ids = new Set(notes.map((n) => n.id))
  const m = new Map<string, Note[]>()
  for (const n of notes) for (const l of linksOf(n.doc)) if (ids.has(l) && l !== n.id) m.set(l, [...(m.get(l) ?? []), n])
  return m
}

/**
 * Copie « propre » d'une note pour quelqu'un d'autre : sans les traces de l'ancien carnet ni l'épingle, ni les repères
 * d'import (origin, parts : chemins, tailles et dates des fichiers de MON disque, inutiles chez l'autre).
 */
export function cleanForShare(n: Note): Note {
  const { legacyId: _l, imported: _i, trashed: _t, origin: _o, parts: _p, ...rest } = n
  return { ...rest, pinned: false }
}
