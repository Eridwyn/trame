#!/usr/bin/env node
// Prépare la mise en ligne : la page d'accueil (site/) à la racine, l'appli construite (dist/) sous /app/.
// À lancer après « vite build » (avec VITE_PUBLIC_URL=https://…/app/). Trame.exe et le kit gardent dist/ tel quel.
import { cpSync, rmSync, renameSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { section, bref, toHtml, historique } from './notes.mjs'
import { writeHelp } from './aide.mjs'

const SITE = 'https://trame.markcha.fr'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist'), tmp = join(root, 'dist-app')
if (!existsSync(join(dist, 'index.html'))) { console.error('dist/ absent : lance « vite build » avant.'); process.exit(1) }
if (existsSync(join(dist, 'app'))) { console.error('dist/app existe déjà : site.mjs a déjà été lancé.'); process.exit(1) }

rmSync(tmp, { recursive: true, force: true })
renameSync(dist, tmp)
mkdirSync(dist)
renameSync(tmp, join(dist, 'app'))
const app = join(dist, 'app')

// restent à la racine : en-têtes Cloudflare et pages publiques demandées par Google
for (const f of ['_headers', 'confidentialite.html', 'conditions.html']) renameSync(join(app, f), join(dist, f))
cpSync(join(app, 'icon.svg'), join(dist, 'icon.svg'))

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
cpSync(join(root, 'site'), dist, { recursive: true })
const index = join(dist, 'index.html')
// nouveautés : parties « En bref » de cette version dans CHANGELOG.md, puis des précédentes jusqu'à 5 points au moins
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
const notes = recentes(changelog, version)
if (!notes) console.warn(`⚠ Pas de section ${version} dans CHANGELOG.md : nouveautés vides sur la page d'accueil.`)
writeFileSync(index, readFileSync(index, 'utf8').replaceAll('{{NOUVEAUTES}}', toHtml(notes)).replaceAll('{{VERSION}}', version))
// page « Nouveautés » (/nouveautes) : toutes les versions de CHANGELOG.md
const news = join(dist, 'nouveautes.html')
writeFileSync(news, readFileSync(news, 'utf8').replaceAll('{{HISTORIQUE}}', historique(changelog)).replaceAll('{{VERSION}}', version))

const headers = join(dist, '_headers')
// l'appli (et les liens de partage /app/lire) reste hors des moteurs de recherche : seules les pages publiques y vont
writeFileSync(headers, readFileSync(headers, 'utf8').trimEnd() + '\n/app/sw.js\n  Cache-Control: no-cache\n/app/*\n  X-Robots-Tag: noindex\n')

// plan du site pour les moteurs de recherche (déclaré dans robots.txt)
const pages = ['', ...(await writeHelp(root, dist, SITE)), 'nouveautes', 'soutenir', 'confidentialite', 'conditions']
const today = new Date().toISOString().slice(0, 10)
writeFileSync(join(dist, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  + pages.map((p) => `  <url><loc>${SITE}/${p}</loc><lastmod>${today}</lastmod></url>`).join('\n') + '\n</urlset>\n')
console.log(`Site prêt dans dist/ : accueil à la racine, appli ${version} sous /app/`)

/** « En bref » de `version` et des versions d'avant, chacune sous « ### Version X.Y.Z », jusqu'à `min` points. */
function recentes(text, version, min = 5) {
  const versions = [...text.matchAll(/^## (\d+\.\d+\.\d+)\s*$/gm)].map((m) => m[1])
  const from = versions.indexOf(version)
  if (from < 0) return ''
  const out = []
  let n = 0
  for (const v of versions.slice(from, from + 4)) {
    const b = bref(section(text, v)).replace(/^### .*en bref.*$/gim, '').trim()
    if (!b) continue
    out.push(`### Version ${v}`, b)
    n += (b.match(/^- /gm) || []).length
    if (n >= min) break
  }
  return out.join('\n\n')
}
