/** Les notes montrées par un lien « toujours à jour » : un nouveau titre s'y verrait, Trame n'en propose donc pas. */
import { isActive, loadLinks } from '../share/links'

let ids = new Set<string>()
export async function readShared() {
  const L = await loadLinks().catch(() => ({ list: [] }))
  ids = new Set(L.list.filter((l) => isActive(l)).flatMap((l) => [...(l.p2p?.live ? l.p2p.noteIds : []), ...(l.file?.live ? l.file.noteIds : [])]))
}
export const isShared = (id: string) => ids.has(id)
