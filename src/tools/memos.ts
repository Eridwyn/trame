/**
 * « Mes mémos » (🧰 Outils réseau) : des petits tableaux à soi (VLAN, codes d'erreur, adresses habituelles…).
 * Rangés dans le coffre (chiffrés), suivis par la synchro et les sauvegardes. Chaque ligne et chaque colonne a son
 * identifiant : deux appareils qui complètent le même mémo gardent les lignes des deux.
 */
import * as db from '../store/db'
import { uid } from '../model'
import { mergeById, type Dated } from './merge'

/** `at` : place dans le tableau */
export interface MemoCol extends Dated { name: string; at: number }
/** `cells` : une valeur par identifiant de colonne */
export interface MemoRow extends Dated { cells: Record<string, string>; at: number }
export interface Memo extends Dated { title: string; cols: MemoCol[]; rows: MemoRow[] }
export interface MemoStore { list: Memo[] }

/** Ce que la fenêtre montre et modifie : seulement ce qui est visible, dans l'ordre. */
export interface MemoDraft { title: string; cols: { id: string; name: string }[]; rows: { id: string; cells: Record<string, string> }[] }

export const KEY = 'memos'
export const MAX_COLS = 12
export const MAX_ROWS = 500

function mergeMemo(a: Memo, b: Memo): Memo {
  // supprimé d'un côté : supprimé, même si l'autre y a touché entre-temps (la suppression a été confirmée)
  if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b
  const [w] = mergeById([a], [b])
  return a.deleted ? w : { ...w, cols: mergeById(a.cols, b.cols), rows: mergeById(a.rows, b.rows) }
}

/** Synchro et sauvegarde : mémo par mémo, puis ligne par ligne et colonne par colonne. */
export function mergeMemos(mine: MemoStore | undefined, theirs: MemoStore | undefined): MemoStore {
  const m = new Map<string, Memo>()
  for (const x of [...(mine?.list ?? []), ...(theirs?.list ?? [])]) { const o = m.get(x.id); m.set(x.id, o ? mergeMemo(o, x) : x) }
  return { list: [...m.values()].sort((a, b) => (a.id < b.id ? -1 : 1)) }
}

const shown = <T extends Dated & { at: number }>(l: T[]) => l.filter((x) => !x.deleted).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))

export const draftOf = (m: Memo): MemoDraft => ({
  title: m.title,
  cols: shown(m.cols).map(({ id, name }) => ({ id, name })),
  rows: shown(m.rows).map(({ id, cells }) => ({ id, cells: { ...cells } })),
})
export const newRow = () => ({ id: uid(), cells: {} as Record<string, string> })
export const newDraft = (): MemoDraft => ({ title: '', cols: [1, 2, 3].map(() => ({ id: uid(), name: '' })), rows: [newRow(), newRow(), newRow()] })

/** Le mémo après modification : seul ce qui a changé prend une nouvelle date, le reste cède à une version plus récente. */
export function applyDraft(old: Memo | undefined, d: MemoDraft, now = Date.now()): Memo {
  const all = old ? [old, ...old.cols, ...old.rows] : []
  const t = Math.max(now, ...all.map((x) => x.updated + 1))
  const cells = (c: Record<string, string>) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v))
  function side<T extends Dated & { at: number }, D extends { id: string }>(before: T[], after: D[], make: (x: D) => object, same: (o: T, x: D) => boolean): T[] {
    const left = new Set(after.map((x) => x.id))
    let at = 0
    const kept = after.map((x) => {
      const o = before.find((y) => y.id === x.id && !y.deleted)
      if (o) at = Math.max(at, o.at)
      return o && same(o, x) ? o : ({ id: x.id, updated: t, ...make(x), at: o ? o.at : ++at } as unknown as T)
    })
    return [...kept, ...before.filter((o) => !left.has(o.id)).map((o) => (o.deleted ? o : { ...o, updated: t, deleted: true }))]
  }
  const title = d.title.trim()
  return {
    id: old?.id ?? uid(), updated: old && old.title === title ? old.updated : t, title,
    cols: side(old?.cols ?? [], d.cols, (c) => ({ name: c.name.trim() }), (o, c) => o.name === c.name.trim()),
    // une ligne laissée vide ne compte pas
    rows: side(old?.rows ?? [], d.rows.filter((r) => d.cols.some((c) => r.cells[c.id]?.trim())), (r) => ({ cells: cells(r.cells) }),
      (o, r) => { const a = cells(r.cells), b = o.cells; return Object.keys({ ...a, ...b }).every((k) => (a[k] ?? '') === (b[k] ?? '')) }),
  }
}

/** Texte copié d'un tableur ou d'un tableau : lignes et colonnes ; null si ce n'est qu'une valeur. */
export function parseGrid(text: string): string[][] | null {
  const s = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  return /[\t\n]/.test(s) ? s.split('\n').map((l) => l.split('\t').map((c) => c.trim())) : null
}

const read = async (): Promise<MemoStore> => (await db.get<MemoStore>('meta', KEY)) ?? { list: [] }
const live = (s: MemoStore) => s.list.filter((m) => !m.deleted).sort((a, b) => a.title.localeCompare(b.title, 'fr', { numeric: true }) || (a.id < b.id ? -1 : 1))
export const loadMemos = async () => live(await read())

// relu juste avant d'écrire : la synchro a pu apporter des lignes pendant la modification, elles sont gardées
async function put(m: Memo): Promise<Memo[]> {
  const s = mergeMemos(await read(), { list: [m] })
  await db.put('meta', s, KEY)
  return live(s)
}
export const saveMemo = put
/** Suppression = marque sans contenu, pour que la synchro la propage. */
export const deleteMemo = (m: Memo) => put({ id: m.id, updated: Math.max(Date.now(), m.updated + 1), deleted: true, title: '', cols: [], rows: [] })
