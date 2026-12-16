// Vidéo YouTube dans une note : lecture sur place (▶ ou double-clic), fermeture, ouverture dans le navigateur.
// node e2e/youtube.mjs (après npm run build). YouTube est simulé : l'essai ne dépend pas du réseau.
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'

const srv = await preview({ root: '/home/user/trame', preview: { port: 4173, strictPort: true } })
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
const errors = []
const opened = []
await ctx.route(/youtube(-nocookie)?\.com/, (r) => r.request().resourceType() === 'image'
  ? r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#4a6"/></svg>' })
  : r.fulfill({ contentType: 'text/html', body: '<body style="background:#222;color:#fff">lecteur</body>' }))
const page = await ctx.newPage()
ctx.on('page', (p) => opened.push(p))
page.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('OK', m) }
try {
  await page.goto('http://localhost:4173/')
  await ouvrirCoffre(page)
  await page.click('#newNote')
  await page.waitForTimeout(400)
  await page.click('.editor')
  await page.click('button[title="Vidéo YouTube"]')
  await page.fill('.dlg input', 'https://www.youtube.com/watch?v=bj-Yfakjllc&t=1m30s')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.tr-yt img')
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'e2e/out-yt-1.png' })

  await page.click('.tr-yt .play')
  const src = await page.getAttribute('.tr-yt iframe', 'src')
  ok(src.startsWith('https://www.youtube-nocookie.com/embed/bj-Yfakjllc?autoplay=1') && src.includes('start=90'), 'le lecteur s’ouvre dans la note, au bon moment')
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'e2e/out-yt-2.png' })
  ok(!(await page.isVisible('.tr-yt img')), 'la vignette laisse la place au lecteur')

  await page.click('.tr-yt .yt-stop')
  ok((await page.$$('.tr-yt iframe')).length === 0 && await page.isVisible('.tr-yt img'), 'le ✕ referme le lecteur')

  await page.dblclick('.tr-yt img', { position: { x: 30, y: 30 } })
  ok((await page.$$('.tr-yt iframe')).length === 1, 'le double-clic lit aussi la vidéo')
  await page.click('.tr-yt .yt-stop')

  await page.click('.tr-yt .yt-ext')
  await page.waitForTimeout(500)
  if (opened[0]) await opened[0].waitForURL(/youtube\.com\/watch/, { timeout: 5000 }).catch(() => {})
  ok(opened.length === 1 && opened[0].url().includes('youtube.com/watch'), '« Ouvrir sur YouTube » ouvre un seul onglet sur la vidéo : ' + opened.map((p) => p.url()))
  ok(!(await page.$('.tr-yt iframe')), 'sans lancer le lecteur dans la note')

  ok(errors.length === 0, 'aucune erreur JS ' + errors.join(' | '))
} finally {
  await browser.close()
  srv.httpServer.close()
}
