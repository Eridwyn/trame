// Essai de bout en bout : clipper (adresse, favori), Word, commentaires. node e2e/clipper.mjs (après npm run build)
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { createServer } from 'node:http'
import { ouvrirCoffre } from './coffre-ui.mjs'

// un faux site, servi en local (le relais de Trame va le chercher comme un vrai site)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHUlEQVR4nGP8z8DAwMDAxMDAwMDAwMDAwMDAwAAAPZEBEYkUYiwAAAAASUVORK5CYII=', 'base64')
const para = '<p>Le protocole DHCP attribue automatiquement une adresse IP, un masque, une passerelle et des serveurs DNS aux postes du réseau, selon le cycle DORA : Discover, Offer, Request, Ack. </p>'
const site = createServer((req, res) => {
  if (req.url === '/vieux') { res.writeHead(301, { location: '/article' }); return res.end() }
  if (req.url === '/article') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(`<html><head><title>DHCP en 5 minutes - Le Blog</title></head><body><nav>ACCUEIL | MENU</nav><article><h1>DHCP en 5 minutes</h1>${para.repeat(5)}<img src="/schema.png" alt="DORA"><p>Fin</p></article><aside>PUB PUB</aside></body></html>`) }
  if (req.url === '/coop') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cross-origin-opener-policy': 'same-origin' }); return res.end(`<html><head><title>Page protégée</title></head><body><article><h1>Page protégée COOP</h1>${para.repeat(5)}</article></body></html>`) }
  if (req.url === '/protege') { res.writeHead(403, { 'content-type': 'text/html; charset=UTF-8' }); return res.end(`<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt={}</script><script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script></body></html>`) }
  if (req.url === '/schema.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG) }
  res.writeHead(404).end()
}).listen(4999)

const srv = await preview({ root: '/home/user/trame', preview: { port: 4173, strictPort: true } })
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
const shot = (p, n) => p.screenshot({ path: `e2e/out-clip-${n}.png` })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
try {
  await page.goto('http://localhost:4173/')
  await ouvrirCoffre(page)
  await page.waitForSelector('#clipBtn')

  // 1) par l'adresse (avec redirection)
  await page.click('#clipBtn')
  await page.waitForSelector('.dlg.clipper')
  await shot(page, '1-fenetre')
  await page.fill('.clipper input[type=url]', 'http://localhost:4999/vieux')
  await page.click('.clipper .btn.primary')
  await page.waitForFunction(() => document.querySelector('#title')?.value === 'DHCP en 5 minutes', null, { timeout: 15000 })
  ok(true, 'page capturée, titre propre')
  const ed = await page.textContent('.editor')
  ok(ed.includes('DORA') && !ed.includes('MENU') && !ed.includes('PUB PUB'), 'article gardé, menus et pub retirés')
  ok(ed.includes('Source') && (await page.$eval('.editor .callout a', (a) => a.getAttribute('href'))) === 'http://localhost:4999/article', 'source notée (adresse finale après redirection)')
  ok(await page.$eval('.editor img', (i) => i.naturalWidth === 16), 'image rapatriée et affichée')
  ok((await page.inputValue('#noteFolder')) === 'Web', 'rangée dans le dossier « Web »')
  await shot(page, '2-note')

  // 2) commentaire sur un passage
  await page.click('.editor p:has-text("DHCP attribue")', { clickCount: 3 })
  await page.click('#toolbar button[title^="Commenter"]')
  await page.fill('.dlg input', 'Vérifier le bail par défaut')
  await page.click('.dlg .btn.primary')
  await page.waitForTimeout(300)
  ok((await page.getAttribute('.editor .cmt', 'data-comment')) === 'Vérifier le bail par défaut', 'commentaire posé sur le passage')
  await shot(page, '3-commentaire')

  // 3b) site qui coupe le lien entre onglets (COOP) : Trame capture par l'adresse
  const coop = await ctx.newPage()
  await coop.goto('http://localhost:4173/#clip=' + encodeURIComponent('http://localhost:4999/coop'))
  await page.waitForSelector('.dlg:has-text("Capturer cette page")', { timeout: 15000 })
  ok((await page.textContent('.dlg:has-text("Capturer cette page")')).includes('localhost:4999/coop'), 'adresse reçue par #clip= : passée à l’onglet Trame déjà ouvert, capturée après confirmation')
  await page.click('.dlg:has-text("Capturer cette page") .btn.primary')
  await page.waitForFunction(() => document.querySelectorAll('.note-item').length === 2, null, { timeout: 15000 })
  // 3c) site protégé par un anti-robot : message court, puis « Coller une page »
  await page.click('#clipBtn')
  await page.fill('.clipper input[type=url]', 'http://localhost:4999/protege')
  await page.click('.clipper .btn.primary')
  await page.waitForFunction(() => /anti-robot/.test(document.querySelector('.clipper')?.textContent || ''), null, { timeout: 15000 })
  const msg = await page.textContent('.clipper')
  ok(!msg.includes('<!DOCTYPE') && !msg.includes('_cf_chl'), 'site protégé : message court, sans le HTML de la page')
  await shot(page, '6-anti-robot')
  await page.focus('.clip-paste')
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/html', '<h1>Article protégé</h1><p>Le <strong>NAT</strong> traduit les adresses privées.</p><img src="http://localhost:4999/schema.png" alt="NAT">')
    dt.setData('text/plain', 'Article protégé')
    document.querySelector('.clip-paste').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await page.waitForFunction(() => document.querySelector('#title')?.value === 'Article protégé', null, { timeout: 15000 })
  ok((await page.textContent('.editor strong')) === 'NAT' && await page.$eval('.editor img', (i) => i.naturalWidth === 16), 'page collée : gras et image gardés')
  ok((await page.$eval('.editor .callout a', (a) => a.getAttribute('href'))) === 'http://localhost:4999/protege', 'adresse saisie notée comme source')
  await shot(page, '7-colle')
  // 4) Word
  await page.click('#clipBtn')
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('.clipper .btn:has-text("Word")')])
  await fc.setFiles('e2e/test.docx')
  await page.waitForFunction(() => document.querySelector('#title')?.value === 'Procédure de sauvegarde', null, { timeout: 15000 })
  ok((await page.textContent('.editor table')).includes('SRV-AD') && (await page.textContent('.editor strong, .editor b')) === 'wbadmin', 'Word : tableau et gras modifiables')
  await shot(page, '5-word')

  const page_ = page
  // 5) module coupé → bouton masqué
  await page_.click('#modulesBtn'); await page_.click('.md-prof:has-text("Notes simples")'); await page_.click('.mods .btn.primary')
  ok(await page_.isHidden('#clipBtn'), 'module « Capture web » coupé : bouton masqué')
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST OK')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close(); site.close() }
