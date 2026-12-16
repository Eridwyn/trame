/**
 * Journal des dossiers : pour chaque nom, la dernière fois qu'il a été ajouté ou supprimé.
 *
 * Sans lui, deux appareils qui changent leurs dossiers en même temps se réunissent en faisant
 * l'UNION des deux listes : un dossier supprimé (ou renommé) d'un côté revenait de l'autre.
 * Avec lui, la fusion sait qui a raison : le plus récent gagne, nom par nom.
 */
export const LOG_KEY = 'folders:log'
export type FolderLog = Record<string, { t: number; del?: true }>

/** Note dans le journal ce qui a changé entre deux listes. */
export function record(log: FolderLog, before: string[], after: string[], now = Date.now()): FolderLog {
  const out = { ...log }
  const a = new Set(after), b = new Set(before)
  for (const f of before) if (!a.has(f)) out[f] = { t: now, del: true }
  for (const f of after) if (!b.has(f)) out[f] = { t: now }
  return out
}

/** Le plus récent gagne, nom par nom (à égalité, la suppression). */
export function mergeLogs(x: FolderLog | undefined, y: FolderLog | undefined): FolderLog {
  const out: FolderLog = { ...(x ?? {}) }
  for (const [k, v] of Object.entries(y ?? {})) {
    const o = out[k]
    if (!o || v.t > o.t || (v.t === o.t && v.del && !o.del)) out[k] = v
  }
  return out
}

/** Fusion de deux listes de dossiers : tout ce qui existe d'un côté ou de l'autre, sauf ce que le journal dit supprimé. */
export function mergeFolders(mine: string[], theirs: string[], log: FolderLog): string[] {
  return [...new Set([...mine, ...theirs])].filter((f) => !log[f]?.del)
}
