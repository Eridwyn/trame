// Import PDF (outil de l'ancien carnet, pdf.js local) : node e2e/pdf.mjs (après build)
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
const srv = await preview({ root: '/home/user/trame', preview: { port: 4176, strictPort: true } })
const b = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const p = await b.newPage({ viewport: { width: 1400, height: 900 } })
const errs = []; p.on('pageerror', (e) => errs.push(e.message))
try {
  await p.goto('http://localhost:4176/')
  await ouvrirCoffre(p)
  await p.click('#newNote'); await p.fill('#title', 'PDF'); await p.click('.editor')
  await p.waitForTimeout(2000)
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.tb-row button[title^="Insérer un PDF"]')])
  await fc.setFiles('/home/user/trame/e2e/test.pdf')
  const fr = p.frameLocator('iframe.ink-frame')
  await fr.locator('#dlg.open').waitFor({ timeout: 15000 })
  await p.screenshot({ path: '/home/user/trame/e2e/out-pdf-1.png' })
  await fr.locator('#dlgFoot button:has-text("Pages")').click()
  await p.waitForSelector('.editor .tr-media img', { timeout: 15000 })
  await p.waitForTimeout(500)
  console.log('PAGES:', await p.$$eval('.editor .tr-media img', (a) => a.length), 'cadre caché:', await p.$eval('iframe.ink-frame', (f) => f.hidden))
  await p.screenshot({ path: '/home/user/trame/e2e/out-pdf-2.png' })
  await p.fill('#q', 'bonjour')
  await p.waitForTimeout(400)
  console.log('RECHERCHE texte du PDF:', await p.$$eval('.note-item .t', (a) => a.map((x) => x.textContent)))
} catch (e) { console.log('ECHEC', e.message); await p.screenshot({ path: '/home/user/trame/e2e/out-pdf-err.png' }) }
finally { console.log('ERR', errs); await b.close(); await srv.close() }
