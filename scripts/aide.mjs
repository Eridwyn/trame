// Pages d'aide du site : /aide (recherche, toutes les fiches) et /aide/<fiche>, écrites depuis src/aide/ (les mêmes
// fiches que le « ? » de Trame). Appelé par scripts/site.mjs. Tout est statique : une fiche se lit sans JavaScript.
import { build } from 'vite'
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'"

/** Largeur et hauteur d'un .webp avec perte (en-tête VP8), sinon null. */
export function webpSize(file) {
  const b = readFileSync(file)
  if (b.toString('latin1', 8, 16) !== 'WEBPVP8 ') return null
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff]
}

export async function bundle(root, entry, format, name) {
  const r = await build({ root, configFile: false, publicDir: false, logLevel: 'warn', build: { write: false, minify: format === 'iife', target: 'es2020', lib: { entry: join(root, entry), formats: [format], name } } })
  return (Array.isArray(r) ? r[0] : r).output.find((o) => o.type === 'chunk').code
}

/** Écrit les pages dans dist/aide/ (les images et les films y sont déjà : site/aide/) et rend leurs adresses. */
export async function writeHelp(root, dist, site) {
  const out = join(dist, 'aide')
  mkdirSync(out, { recursive: true })
  const tmp = join(out, '.pages.mjs')
  writeFileSync(tmp, await bundle(root, 'src/aide/pages.ts', 'es', 'pages'))
  const { render } = await import(pathToFileURL(tmp).href)
  rmSync(tmp)
  writeFileSync(join(out, 'aide.js'), await bundle(root, 'src/aide/site.ts', 'iife', 'aide'))
  writeFileSync(join(out, 'aide.css'), readFileSync(join(root, 'src/aide/aide.css'), 'utf8') + readFileSync(join(root, 'src/aide/site.css'), 'utf8'))

  const size = (f) => (existsSync(join(out, 'img', f)) ? webpSize(join(out, 'img', f)) : null)
  const { pages, media } = render(size)
  const lost = media.filter((f) => !existsSync(join(out, f)))
  if (lost.length) throw new Error(`Aide : ${lost.length} image(s) ou film(s) manquent dans site/aide/ : ${lost.slice(0, 5).join(', ')}`)
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  for (const p of pages) {
    const url = `${site}/${p.path}`
    writeFileSync(join(dist, p.path + '.html'), `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.description)}">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<meta name="theme-color" content="#16183f">
<link rel="canonical" href="${url}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Trame">
<meta property="og:locale" content="fr_FR">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:image" content="${site}/${p.image ?? 'apercu-partage.jpg'}">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/aide/aide.css">
<script src="/aide/aide.js" defer></script>
</head>
<body class="aide">
${p.body}
</body>
</html>
`)
  }
  return pages.map((p) => p.path)
}
