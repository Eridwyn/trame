// Import d'une vraie sauvegarde dans Chrome : REAL=chemin node e2e/real-ui.mjs (après build)
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
const srv = await preview({ root: '/home/user/trame', preview: { port: 4177, strictPort: true } })
const b = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const p = await b.newPage({ viewport: { width: 1400, height: 900 } })
const errs = []; p.on('pageerror', (e) => errs.push(e.message))
try {
  await p.goto('http://localhost:4177/')
  await ouvrirCoffre(p)
  const t0 = Date.now()
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#importBtn')])
  await fc.setFiles(process.env.REAL)
  await p.waitForSelector('.dlg.wide', { timeout: 120000 })
  console.log('conversion', Date.now() - t0, 'ms :', (await p.textContent('.imp-report')).slice(0, 300))
  const t1 = Date.now()
  await p.click('.dlg.wide .btn.primary')
  await p.waitForSelector('.dlg.wide', { state: 'detached', timeout: 120000 })
  await p.waitForTimeout(500)
  console.log('écriture', Date.now() - t1, 'ms ; notes listées :', await p.$$eval('.note-item', (a) => a.length))
  // ouvre les 5 notes les plus lourdes en dessins et mesure
  const titles = await p.$$eval('.note-item .t', (a) => a.map((x) => x.textContent))
  for (const t of titles.slice(0, 42)) {
    const t2 = Date.now()
    await p.click(`.note-item:has-text(${JSON.stringify(t.replace(/^📌 /, ''))})`)
    await p.waitForTimeout(50)
    const ms = Date.now() - t2
    if (ms > 400) console.log('ouverture lente', ms, 'ms')
  }
  await p.reload(); await p.waitForTimeout(1500)
  console.log('après rechargement :', await p.$$eval('.note-item', (a) => a.length), 'notes, statut', await p.textContent('#status'))
} catch (e) { console.log('ECHEC', e.message) }
finally { console.log('ERR', errs.slice(0, 5)); await b.close(); await srv.close() }
