/**
 * Imprimer une page (et donc « Enregistrer au format PDF »). Dans un navigateur : nouvel onglet,
 * comme avant. Dans Trame.exe, la fenêtre de l'appli n'ouvre pas d'autre fenêtre : la page est
 * imprimée depuis un cadre invisible de la fenêtre actuelle. Idem si le navigateur bloque l'onglet.
 */
import { isDesktop } from '../platform/desktop'
import { numberPages } from '../share/pages'

/** Onglet à ouvrir tout de suite (au clic), avant de préparer la page ; null = cadre invisible. */
export function printTarget(): Window | null {
  if (isDesktop()) return null
  const w = window.open('', '_blank')
  w?.document.write('<p style="font-family:sans-serif">Préparation…</p>')
  return w
}

export async function printHtml(html: string, w: Window | null = null): Promise<void> {
  if (w && !w.closed) {
    w.document.open(); w.document.write(html); w.document.close()
    await images(w.document)
    await numberPages(w.document)
    w.focus(); w.print()
    return
  }
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.append(f)
  const fw = f.contentWindow!
  fw.document.open(); fw.document.write(html); fw.document.close()
  await images(fw.document)
  await numberPages(fw.document)
  // le nom proposé pour le PDF vient du titre de la fenêtre : celui de la page imprimée
  const before = document.title
  document.title = fw.document.title || before
  const end = () => { document.title = before; f.remove() }
  fw.addEventListener('afterprint', () => setTimeout(end, 100), { once: true })
  setTimeout(() => { if (f.isConnected) end() }, 120_000)
  fw.focus(); fw.print()
}

const images = (d: Document) => Promise.all([...d.images].map((i) => i.decode().catch(() => {})))
