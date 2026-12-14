import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  // deux pages : l'appli, et le module de dessin (ouvert dans un cadre)
  build: { rollupOptions: { input: { main: 'index.html', dessin: 'legacy/dessin.html' } } },
  plugins: [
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
      workbox: { globPatterns: ['**/*.{js,css,html,svg,woff2}'], maximumFileSizeToCacheInBytes: 8 * 1024 * 1024 },
    }),
  ],
  test: {
    environment: 'happy-dom',
    setupFiles: ['tests/setup.ts'],
    // essais sur une vraie sauvegarde : E2E=1 REAL=chemin npx vitest run e2e/…
    include: process.env.E2E ? ['e2e/**/*.test.ts'] : ['tests/**/*.test.ts'],
  },
})
