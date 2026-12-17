/**
 * Stockage du navigateur (IndexedDB) : demande de « stockage persistant » (le navigateur ne fera
 * pas le ménage tout seul si le disque se remplit) et place utilisée / place permise.
 */

export interface StorageInfo { persisted: boolean | null; usage: number | null; quota: number | null }

/** Au-delà de cette part de la place permise, Trame prévient (bandeau bien visible, voir space.ts). */
export const NEAR_FULL = 0.9

export async function storageInfo(): Promise<StorageInfo> {
  const s = navigator.storage
  const persisted = s?.persisted ? await s.persisted().catch(() => null) : null
  const est = s?.estimate ? await s.estimate().catch(() => null) : null
  return { persisted, usage: est?.usage ?? null, quota: est?.quota ?? null }
}

/** Demande la protection ; renvoie l'état obtenu (null si le navigateur ne sait pas faire). */
export async function askPersist(): Promise<boolean | null> {
  const s = navigator.storage
  if (!s?.persist) return null
  if (await s.persisted?.().catch(() => false)) return true
  return s.persist().catch(() => false)
}

export function fmtBytes(n: number): string {
  if (n < 1e6) return `${Math.max(1, Math.round(n / 1e3))} Ko`
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace('.', ',')} Mo`
  return `${(n / 1e9).toFixed(1).replace('.', ',')} Go`
}

export function nearFull(i: StorageInfo): boolean {
  return i.usage != null && !!i.quota && i.usage / i.quota >= NEAR_FULL
}

/** Phrase affichée dans le panneau Synchronisation. */
export function describe(i: StorageInfo, hasSync: boolean): { text: string; warn: boolean } {
  const parts: string[] = []
  if (i.usage != null && i.quota) {
    const r = i.usage / i.quota
    parts.push(`${fmtBytes(i.usage)} utilisés sur ${fmtBytes(i.quota)} permis (${r < 0.01 ? 'moins de 1' : Math.round(r * 100)} %).`)
  }
  if (i.persisted === true) parts.push('🔒 Protégé : le navigateur ne l’effacera pas tout seul.')
  else if (i.persisted === false) parts.push('⚠ Non protégé : si le disque est presque plein, le navigateur peut effacer les données de Trame.')
  const full = nearFull(i)
  if (full) parts.push('⚠ La place est presque toute prise : « Libérer de la place » (historique, notes lourdes), ou libère de la place sur le disque. Une fois plein, les notes passent en lecture seule pour ne rien perdre.')
  const risky = full || i.persisted === false
  if (risky && !hasSync) parts.push('Sans synchro, ce navigateur est la seule copie de ton coffre : ajoute Google Drive, ton NAS ou un dossier.')
  return { text: parts.join(' '), warn: risky && !hasSync || full }
}
