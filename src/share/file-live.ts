/**
 * Liens déposés sur ton Drive en « toujours à jour » : quand une note du lien change, la page est refaite,
 * chiffrée avec la MÊME clé (le lien ne change pas) et le fichier est remplacé sur le Drive.
 * Fait par l'onglet qui écrit, coffre ouvert, sur n'importe lequel de tes appareils connecté au Drive.
 * La personne qui lit voit la nouvelle version en rechargeant la page ; elle la lit même PC éteint.
 */
import type { Note } from '../model'
import { utf8 } from '../crypto/bytes'
import { loadLinks, isActive, setFileSig, setFileErr } from './links'
import { NeedsLogin } from '../sync/google-auth'
import { sealPage, type LinkHost } from './link'
import { makePage } from './render'
import { cleanForShare } from './collect'

/** Au plus un dépôt toutes les GAP ms par lien pendant qu'on écrit (la première modif après un moment calme part tout de suite). */
export const GAP = 30_000
const last = new Map<string, number>()

/** Page déposée à la place des notes quand elles sont toutes à la corbeille : le lien reste, elles y reviennent si on les restaure. */
const withdrawn = (title: string): Note => ({
  id: 'retiree', title, folder: '', created: 0, updated: 0, pinned: false,
  doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Le contenu de ce lien a été retiré par la personne qui l’a partagé.' }] }] },
})

/** Empreinte de ce qui est déposé : notes (identifiant, date, titre), titre du lien, échéance, PDF. */
export async function fileSig(notes: Note[], title: string, expires: number | null, pdf: boolean): Promise<string> {
  const raw = JSON.stringify([title, expires, pdf, notes.map((n) => [n.id, n.updated, n.title])])
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(raw)))
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('')
}

/**
 * Remet à jour les liens déposés « toujours à jour » dont une note a changé.
 * Stockage pas connecté (ou connexion Google à refaire) : réessayé au prochain passage, sans fenêtre.
 * Rend le délai (ms) au bout duquel repasser pour un dépôt repoussé, ou null.
 */
export async function maintainFileLinks(getNote: (id: string) => Note | undefined, hosts: LinkHost[], opts: { now?: boolean; force?: string } = {}): Promise<number | null> {
  let due: number | null = null
  for (const l of (await loadLinks()).list) {
    if (!l.file?.live || !l.src || !isActive(l)) continue
    const host = hosts.find((h) => h.id === l.host)
    if (!host?.ready() || !host.update) { await setFileErr(l.id, 'Google Drive n’est pas connecté sur cet appareil'); continue }
    const known = l.file.noteIds.map(getNote).filter((n): n is Note => !!n), active = known.filter((n) => !n.trashed)
    // aucune connue ici (pas encore reçue sur cet appareil, illisible) : on ne touche à rien
    if (!known.length) continue
    const notes = active.length ? active : [withdrawn(l.title)]
    const sig = await fileSig(notes, l.title, l.expires, l.file.pdf)
    if (sig === l.file.sig && opts.force !== l.id) continue
    const wait = opts.now ? 0 : GAP - (Date.now() - (last.get(l.id) ?? 0))
    if (wait > 0) { due = Math.min(due ?? Infinity, wait); continue }
    last.set(l.id, Date.now())
    try {
      const html = await makePage(notes.map(cleanForShare), { title: l.title }, undefined, l.file.net)
      const { data } = await sealPage(html, l.expires, l.file.pdf, l.file.key)
      // révoqué pendant la préparation : on ne redépose pas
      const cur = (await loadLinks()).list.find((x) => x.id === l.id)
      if (!cur || !isActive(cur)) continue
      await host.update(l.src, data)
      await setFileSig(l.id, sig)
    } catch (e) {
      console.warn('Trame : lien Drive « toujours à jour »', e)
      await setFileErr(l.id, e instanceof NeedsLogin ? 'connexion Google à refaire (bouton ↻)' : String(e instanceof Error ? e.message : e))
    }
  }
  return due
}
