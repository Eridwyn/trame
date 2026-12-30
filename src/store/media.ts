/**
 * Affichage des fichiers référencés par les notes, chargés à la demande depuis le magasin.
 * Un dessin dont les images sont rangées à part est ré-assemblé ici, au moment de l'afficher.
 */
import * as assets from './assets'
import { inlineSvg, svgHasRefs } from './externalize'
import { bareSvg, inkBlurred } from '../secret/ink'

const loader = (id: string) => assets.load(assets.ASSET_PREFIX + id)

const drawingUrls = new Map<string, string>()
const MAX_DRAWINGS = 60

/** URL affichable pour une image, une vidéo ou un dessin. */
export async function displayUrl(src: string): Promise<string> {
  if (assets.isAssetRef(src)) return assets.displayUrl(src)
  // « Enregistrer l'image » du navigateur prend ce qui est affiché : un dessin flouté s'affiche sans ses données
  if (inkBlurred(src)) src = bareSvg(src)
  if (!svgHasRefs(src)) return src
  const hit = drawingUrls.get(src)
  if (hit) return hit
  const r = await inlineSvg(src, loader)
  if (r.missing.length) console.warn('Trame : fichier(s) introuvable(s) dans un dessin', r.missing)
  const u = URL.createObjectURL(new Blob([r.svg], { type: 'image/svg+xml' }))
  drawingUrls.set(src, u)
  // on ne garde que les derniers dessins affichés (les clés sont petites, mais les SVG ré-assemblés lourds)
  if (drawingUrls.size > MAX_DRAWINGS) {
    const [k, old] = drawingUrls.entries().next().value as [string, string]
    drawingUrls.delete(k)
    setTimeout(() => URL.revokeObjectURL(old), 30_000)
  }
  return u
}

/** Version autonome (data:) : pour ouvrir dans le module de dessin, exporter ou imprimer. */
export async function inlineUrl(src: string): Promise<string> {
  if (assets.isAssetRef(src)) return assets.inlineUrl(src)
  if (!svgHasRefs(src)) return src
  return (await inlineSvg(src, loader)).src
}
