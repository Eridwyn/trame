/** Les données d'un dessin enregistré, sans ouvrir l'outil. */
import { bodyOf } from '../../secret/ink'
import { migrateDoc } from './migrate'
import type { InkDoc } from './types'

/** `lh` : ses calques masqués, gardés à la demande */
export function dataOf(src: string, lh = false): InkDoc | null {
  const m = /<metadata\b[^>]*id=['"]inkdata['"][^>]*>([\s\S]*?)<\/metadata>/.exec(bodyOf(src) || '')
  if (!m) return null
  try {
    const d = JSON.parse(m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')) as InkDoc & { lh?: unknown }
    if (!lh) delete d.lh
    migrateDoc(d)
    return d
  } catch { return null }
}
