// Panneau ☁ : état du stockage du navigateur : node e2e/stockage.mjs (après npm run build)
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'

const srv = await preview({ root: process.cwd(), preview: { port: 4197, strictPort: true } })
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const errors = []
try {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 } })
  // simule un navigateur qui refuse la protection et un stockage presque plein
  await ctx.addInitScript(() => {
    if (!location.search.includes('plein')) return
    navigator.storage.persisted = async () => false
    navigator.storage.persist = async () => false
    navigator.storage.estimate = async () => ({ usage: 9e8, quota: 1e9 })
  })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto('http://localhost:4197/')
  await ouvrirCoffre(p)
  await p.click('#syncBtn'); await p.waitForSelector('.vault-settings')
  const t = await p.textContent('.vault-settings')
  ok(t.includes('Stockage de ce navigateur') && t.includes('utilisés sur'), 'place utilisée affichée')
  await p.screenshot({ path: 'e2e/out-stockage-1.png' })
  await p.goto('http://localhost:4197/?plein')
  await ouvrirCoffre(p)
  await p.waitForSelector('#storageFull', { timeout: 10000 })
  ok(true, 'alerte « presque plein » au démarrage')
  await p.click('#syncBtn'); await p.waitForSelector('.vault-settings')
  const t2 = await p.textContent('.vault-settings')
  ok(t2.includes('Non protégé') && t2.includes('seule copie') && t2.includes('presque toute prise'), 'alertes non protégé / sans synchro / plein')
  ok(await p.isVisible('.warn-text'), 'texte en encadré d’alerte')
  await p.screenshot({ path: 'e2e/out-stockage-2.png' })
  ok(errors.length === 0, 'aucune erreur JS ' + errors.join(' | '))
} finally { await browser.close(); srv.httpServer.close() }
