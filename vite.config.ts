import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
// @ts-expect-error module JS sans types
import { handleProxy } from './scripts/webdav-proxy.mjs'
// @ts-expect-error module JS sans types
import { pdfjs } from './scripts/vite-pdfjs.mjs'

/** Le relais WebDAV aussi en développement et en aperçu (vite dev / vite preview). */
const relais = {
  name: 'trame-relais-webdav',
  configureServer(s: { middlewares: { use(f: unknown): void } }) { s.middlewares.use((req: unknown, res: unknown, next: () => void) => (handleProxy(req, res) ? undefined : next())) },
  configurePreviewServer(s: { middlewares: { use(f: unknown): void } }) { s.middlewares.use((req: unknown, res: unknown, next: () => void) => (handleProxy(req, res) ? undefined : next())) },
}

export default defineConfig({
  base: './',
  // trois pages : l'appli, le module de dessin (ouvert dans un cadre), et la lecture d'un partage par lien
  build: { rollupOptions: { input: { main: 'index.html', dessin: 'legacy/dessin.html', lire: 'lire.html' } } },
  plugins: [
    relais,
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
