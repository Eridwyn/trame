// Vérifie que le module de dessin extrait démarre sans erreur et rend un dessin : node e2e/dessin.mjs
import { chromium } from '@playwright/test'
import { preview, createServer } from 'vite'
const srv = await createServer({ root: '/home/user/trame', server: { port: 5179, strictPort: true } }); await srv.listen()
const b = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const p = await b.newPage({ viewport: { width: 1300, height: 850 } })
const errs = []
p.on('pageerror', (e) => errs.push(e.message))
try {
  await p.goto('http://localhost:5179/legacy/dessin.html')
  await p.waitForTimeout(800)
  console.log('API:', await p.evaluate(() => typeof window.TrameInk))
  const res = p.evaluate(() => window.TrameInk.open(null, [], 'light'))
  await p.waitForTimeout(800)
  await p.screenshot({ path: 'e2e/out-dessin-1.png' })
  // trace un rectangle à la souris
  await p.keyboard.press('r').catch(() => {})
  await p.mouse.move(400, 300); await p.mouse.down(); await p.mouse.move(600, 450, { steps: 8 }); await p.mouse.up()
  await p.waitForTimeout(300)
  await p.screenshot({ path: 'e2e/out-dessin-2.png' })
  const doneBtn = await p.$('#inkOv [data-a="done"], #inkOv button:has-text("Terminer")')
  console.log('BOUTON TERMINER:', !!doneBtn)
  if (doneBtn) await doneBtn.click()
  const r = await Promise.race([res, new Promise((x) => setTimeout(() => x('timeout'), 3000))])
  console.log('RESULTAT:', r && typeof r === 'object' ? { src: r.src.slice(0, 60) + '… (' + r.src.length + ')', plan: !!r.plan } : r)
} finally {
  console.log('ERREURS:', errs.length ? errs.join(' | ') : 'aucune')
  await b.close(); await srv.close()
}
