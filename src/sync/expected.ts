/**
 * Garde-fou des suppressions en masse : lesquelles sont NORMALES ? L'éclaircissement de l'historique
 * (versionsToDrop) ou la suppression définitive d'une note font partir des dizaines de fichiers d'un coup, sans
 * que rien ne manque. Appelé seulement quand l'alerte allait se déclencher ; il ne peut que la lever.
 *
 * Dans le doute (illisible, trop de fichiers, une partie seulement expliquée), une suppression n'est PAS normale :
 *  - note : elle était à la corbeille, ou a été supprimée définitivement ici. Il suffit qu'UNE note parte sans
 *    explication pour qu'aucune ne soit tenue pour normale : un stockage vidé perd aussi la corbeille ;
 *  - historique : note par note, tout ou rien. L'éclaircissement garde toujours la version la plus récente : si
 *    elle manque aussi, c'est l'historique qui a disparu ;
 *  - fichier joint : plus rien ne l'utilise ici, et aucune note ni version ne part sans explication.
 */
import * as db from '../store/db'
import { versionsToDrop } from '../store/versions'
import type { Note, Version } from '../model'

/** Au-delà, l'historique n'est pas relu (stockage lent) : l'alerte reste. */
const MAX_READ = 2000

export interface ExpectedInput {
  /** noms des fichiers qui seraient supprimés */
  dels: string[]
  /** la note, la version telle qu'elle est encore du côté où elle va être supprimée (null : illisible) */
  readNote(name: string): Promise<Note | null>
  readVersion(name: string): Promise<Version | null>
  /** nom d'un fichier de la note, du fichier joint */
  noteName(id: string): Promise<string>
  assetName(id: string): Promise<string>
  /** notes supprimées définitivement sur cet appareil */
  purged: Set<string>
  /** fichiers joints utilisés ici, sans compter ces versions-là (clé : `noteId\u0000t`) */
  usedAssets(without: Set<string>): Promise<Set<string>>
  /** lectures menées en même temps */
  parallel: number
}

export async function expectedDeletions(x: ExpectedInput): Promise<Set<string>> {
  const ok = new Set<string>()
  const of = (d: string) => x.dels.filter((n) => n.startsWith(d))
  const read = async <T>(names: string[], f: (n: string) => Promise<T | null>): Promise<Map<string, T | null>> => {
    const out = new Map<string, T | null>(), queue = [...names]
    const worker = async () => { for (let n = queue.shift(); n !== undefined; n = queue.shift()) out.set(n, await f(n)) }
    await Promise.all(Array.from({ length: x.parallel }, worker))
    return out
  }

  // ---------- notes
  const purgedNames = new Set(await Promise.all([...x.purged].map((id) => x.noteName(id))))
  const notes = of('n/')
  const unknown = notes.filter((n) => !purgedNames.has(n))
  if (notes.length > MAX_READ) return ok
  const trash = await read(unknown, x.readNote)
  const notesOk = unknown.every((n) => trash.get(n)?.trashed)
  if (notesOk) for (const n of notes) ok.add(n)

  // ---------- historique
  const names = of('v/')
  if (names.length > MAX_READ) return ok
  const versions = await read(names, x.readVersion)
  const byNote = new Map<string, { name: string; v: Version }[]>()
  let versionsOk = true
  for (const [name, v] of versions) {
    if (!v) { versionsOk = false; continue }
    const l = byNote.get(v.noteId)
    if (l) l.push({ name, v }); else byNote.set(v.noteId, [{ name, v }])
  }
  const gone = new Set<string>()
  for (const [id, list] of byNote) {
    const file = await x.noteName(id)
    const here = (await db.rawGet('notes', id)) !== undefined
    let normal = ok.has(file) || (!here && purgedNames.has(file) && notesOk)
    if (!normal) {
      const going = new Set(list.map((e) => e.v.t))
      const rest = ((await db.unlessDamaged(db.getAllByIndex<Version>('versions', 'byNote', id))) ?? []).filter((v) => !going.has(v.t))
      const drop = new Set(versionsToDrop([...rest, ...list.map((e) => e.v)]).map((v) => v.t))
      normal = list.every((e) => drop.has(e.v.t))
    }
    if (!normal) { versionsOk = false; continue }
    for (const e of list) { ok.add(e.name); gone.add(`${id}\u0000${e.v.t}`) }
  }

  // ---------- fichiers joints (leur nom suffit : rien n'est lu)
  const assets = of('a/')
  if (assets.length && notesOk && versionsOk) {
    // une note illisible ici : on ne sait pas quels fichiers elle utilise, aucun départ n'est tenu pour normal
    const ids = await db.unlessDamaged(x.usedAssets(gone))
    if (!ids) return ok
    const used = new Set(await Promise.all([...ids].map((id) => x.assetName(id))))
    for (const n of assets) if (!used.has(n)) ok.add(n)
  }
  return ok
}
