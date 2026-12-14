#!/usr/bin/env node
/**
 * Mini-serveur local, sans dépendance, pour utiliser Trame depuis le dossier « dist » (ou le kit portable).
 * Adresse FIXE http://localhost:5317 : tes notes sont rangées par le navigateur pour cette adresse précise,
 * ne la change pas sinon Trame repartirait d'un carnet vide (tes notes ne seraient pas perdues, juste à l'autre adresse).
 */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { exec } from 'node:child_process'
import { handleProxy } from './webdav-proxy.mjs'

const PORT = 5317
const here = dirname(fileURLToPath(import.meta.url))
const arg = process.argv.slice(2).find((a) => !a.startsWith('--'))
const root = arg ? normalize(arg) : join(here, 'app')
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' }

createServer(async (req, res) => {
  try {
    if (handleProxy(req, res)) return // relais vers le NAS (WebDAV)
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    if (p.endsWith('/')) p += 'index.html'
    const file = normalize(join(root, p))
    if (!file.startsWith(root)) { res.writeHead(403).end(); return }
    const s = await stat(file).catch(() => null)
    const f = s?.isFile() ? file : join(root, 'index.html')
    const body = await readFile(f)
    res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream', 'Cache-Control': /(sw\.js|\.html|\.webmanifest)$/.test(f) ? 'no-cache' : 'max-age=31536000' })
    res.end(body)
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); res.end() }
}).listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}/`
  console.log(`Trame tourne sur ${url}  (ferme cette fenêtre pour l'arrêter)`)
  if (!process.argv.includes('--no-open')) exec(process.platform === 'win32' ? `start "" "${url}"` : `xdg-open ${url}`)
}).on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log(`Trame tourne déjà sur http://localhost:${PORT}/`); exec(process.platform === 'win32' ? `start "" "http://localhost:${PORT}/"` : 'true') }
  else console.error(e)
})
