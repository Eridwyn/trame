/// <reference types="vitest/config" />
import { createHash } from 'node:crypto'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
// @ts-expect-error module JS sans types
import { handleProxy } from './scripts/webdav-proxy.mjs'
// @ts-expect-error module JS sans types
import { pdfjs } from './scripts/vite-pdfjs.mjs'
import { section, bref, readChangelog } from './scripts/notes.mjs'

/**
 * « Quoi de neuf » : les parties « En bref » des dernières versions de CHANGELOG.md, intégrées à l'appli
 * (fenêtre affichée au premier lancement après une mise à jour, même hors ligne).
 */
const nouveautes = {
  name: 'trame-nouveautes',
  resolveId: (id: string) => (id === 'virtual:nouveautes' ? '\0virtual:nouveautes' : undefined),
  load(id: string) {
    if (id !== '\0virtual:nouveautes') return undefined
    const text = readChangelog()
    const list = [...text.matchAll(/^## (\d+\.\d+\.\d+)\s*$/gm)].slice(0, 15).map((m) => ({
      v: m[1],
      md: bref(section(text, m[1])).replace(/^### .*en bref.*$/gim, '').trim(),
    }))
    return `export default ${JSON.stringify(list)}`
  },
}

/** Le relais WebDAV aussi en développement et en aperçu (vite dev / vite preview). */
const relais = {
  name: 'trame-relais-webdav',
  configureServer(s: { middlewares: { use(f: unknown): void } }) { s.middlewares.use((req: unknown, res: unknown, next: () => void) => (handleProxy(req, res) ? undefined : next())) },
  configurePreviewServer(s: { middlewares: { use(f: unknown): void } }) { s.middlewares.use((req: unknown, res: unknown, next: () => void) => (handleProxy(req, res) ? undefined : next())) },
}

/**
 * Politique de sécurité du contenu (audit du 16/12) : seul le code de Trame s'exécute. Un lien piégé
 * (javascript:), un script injecté ou un gestionnaire onclick dans une note sont bloqués par le navigateur,
 * même si un nettoyage en laissait passer un. Mise dans l'appli et la page de lecture à la fabrication
 * (pas en développement : Vite y injecte ses propres scripts). Même politique dans Trame.exe (tauri.conf.json).
 */
export const CSP = [
  "default-src 'self'",
  // hash-wasm (Argon2) : WebAssembly ; connexion Google : son script officiel
  "script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "font-src 'self' data:",
  // Drive, NAS, fournisseurs d'IA (dont Ollama en local) : l'adresse est choisie par la personne
  'connect-src \'self\' data: blob: https: http: wss: ws://localhost:* ws://127.0.0.1:*',
  "frame-src 'self' blob: https://www.youtube-nocookie.com https://accounts.google.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ')

/**
 * Module de dessin (repris de l'ancien carnet, scripts dans la page) : même politique, mais ses scripts en ligne
 * sont autorisés un par un par leur empreinte (sha256), calculée à la fabrication. Un script injecté reste bloqué.
 * L'empreinte se calcule sur le texte tel que le navigateur le lit : il transforme les fins de ligne Windows (CRLF,
 * CR) en LF avant tout. Sans cette normalisation, Trame.exe (fabriqué sous Windows, fichiers en CRLF) bloquait
 * tous les scripts du dessin (0.2.18 à 0.2.21 : « Dessin indisponible … reading 'open' »).
 */
export function dessinCsp(html: string): string {
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n?/g, '\n'), 'utf8').digest('base64')}'`)
  return CSP.replace("script-src 'self'", `script-src 'self' ${hashes.join(' ')}`)
}

const csp = {
  name: 'trame-csp',
  apply: 'build' as const,
  transformIndexHtml: {
    order: 'post' as const,
    handler(html: string, ctx: { path: string }) {
      const policy = /dessin\.html$/.test(ctx.path) ? dessinCsp(html) : CSP
      return html.replace('<head>', `<head>\n  <meta http-equiv="Content-Security-Policy" content="${policy}">`)
    },
  },
}

export default defineConfig({
  base: './',
  // trois pages : l'appli, le module de dessin (ouvert dans un cadre), et la lecture d'un partage par lien
  build: {
    rollupOptions: {
      input: { main: 'index.html', dessin: 'legacy/dessin.html', lire: 'lire.html' },
      // le paquet commun tiptap/prosemirror portait le nom d'un petit module voisin (« prefs-*.js », 549 kB) :
      // on le nomme pour ce qu'il est, sans rien changer au découpage
      output: { chunkFileNames: (c: { name: string; moduleIds: string[] }) => (c.moduleIds.some((id) => /node_modules[\\/]prosemirror-model[\\/]/.test(id)) ? 'assets/editeur-commun-[hash].js' : 'assets/[name]-[hash].js') },
    },
  },
  plugins: [
    nouveautes,
    relais,
    csp,
    pdfjs,
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Trame',
        short_name: 'Trame',
        description: 'Carnet de notes local-first',
        lang: 'fr',
        theme_color: '#4343bf',
        background_color: '#f8f7f4',
        display: 'standalone',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: { navigateFallbackDenylist: [/\/__trame\//, /\/(confidentialite|conditions)(\.html)?$/], globPatterns: ['**/*.{js,mjs,css,html,svg,woff2}'], maximumFileSizeToCacheInBytes: 8 * 1024 * 1024 },
    }),
  ],
  test: {
    environment: 'happy-dom',
    setupFiles: ['tests/setup.ts'],
    // essais sur une vraie sauvegarde : E2E=1 REAL=chemin npx vitest run e2e/…
    include: process.env.E2E ? ['e2e/**/*.test.ts'] : ['tests/**/*.test.ts'],
  },
})
