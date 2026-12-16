// pdf.js n'est plus copié à la main dans public/ : il est pris dans node_modules/pdfjs-dist (version « legacy »,
// la plus compatible avec les vues web du bureau) et servi sous legacy/pdfjs/, en développement comme au build.
// Utilisé par src/clip/pdf.ts (import d'un dossier) et legacy/dessin.html (outil PDF du module de dessin).
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const DIST = dirname(require.resolve('pdfjs-dist/package.json'))
/** fichier servi (sous legacy/pdfjs/) → fichier du paquet */
export const PDFJS_FILES = {
  'pdf.min.mjs': 'legacy/build/pdf.min.mjs',
  'pdf.worker.min.mjs': 'legacy/build/pdf.worker.min.mjs',
  LICENSE: 'LICENSE',
}

function serve(s) {
  s.middlewares.use((req, res, next) => {
    const m = /\/legacy\/pdfjs\/([^/?#]+)(?:[?#]|$)/.exec(req.url ?? '')
    const src = m && PDFJS_FILES[m[1]]
    if (!src) return next()
    res.setHeader('Content-Type', m[1].endsWith('.mjs') ? 'text/javascript; charset=utf-8' : 'text/plain; charset=utf-8')
    res.end(readFileSync(join(DIST, src)))
  })
}

export const pdfjs = {
  name: 'trame-pdfjs',
  configureServer: serve,
  generateBundle() {
    for (const [name, src] of Object.entries(PDFJS_FILES))
      this.emitFile({ type: 'asset', fileName: `legacy/pdfjs/${name}`, source: readFileSync(join(DIST, src)) })
  },
}
