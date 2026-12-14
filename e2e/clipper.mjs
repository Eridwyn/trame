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

  // 3) favori « Envoyer à Trame » depuis une page (avec sélection)
  const href = await (await page.click('#clipBtn'), page.getAttribute('.clip-fav', 'href'))
  await page.click('.clipper .btn:has-text("Fermer")')
  const other = await ctx.newPage()
  await other.goto('http://localhost:4999/article')
  await other.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelectorAll('article p')[1]); getSelection().removeAllRanges(); getSelection().addRange(r) })
  const [popup] = await Promise.all([
    ctx.waitForEvent('page'),
    other.evaluate((code) => { eval(decodeURIComponent(code.slice('javascript:'.length))) }, href),
  ])
  await page.waitForSelector('.dlg:has-text("Capturer cette page")', { timeout: 15000 })
  ok(true, 'la page arrive dans l’onglet Trame déjà ouvert (sans redemander le mot de passe)')
  await popup.waitForEvent('close', { timeout: 5000 }).catch(() => {})
  ok(popup.isClosed() || (await popup.textContent('body')).includes('Envoyé à Trame'), 'l’onglet du favori se referme')
  ok((await page.isChecked('.dlg:has-text("Capturer cette page") input[type=checkbox]')), 'passage sélectionné proposé')
  await shot(page, '4-favori')
  await page.click('.dlg:has-text("Capturer cette page") .btn.primary')
  await page.waitForTimeout(1200)
  const notes = await page.$$eval('.note-item .t', (x) => x.map((e) => e.textContent))
  ok(notes.filter((t) => t.includes('DHCP')).length === 2, 'seconde capture créée')
  ok((await page.$$('.editor p')).length <= 3, 'seulement le passage sélectionné')

  // 3b) site qui coupe le lien entre onglets (COOP) : Trame capture par l'adresse
  const coop = await ctx.newPage()
  await coop.goto('http://localhost:4999/coop')
  await coop.evaluate((code) => { eval(decodeURIComponent(code.slice('javascript:'.length))) }, href)
  await page.waitForSelector('.dlg:has-text("Capturer cette page")', { timeout: 15000 })
  ok((await page.textContent('.dlg:has-text("Capturer cette page")')).includes('localhost:4999/coop'), 'sans lien entre onglets (site « COOP », Vivaldi…) : capture par l’adresse, dans l’onglet Trame')
  await page.click('.dlg:has-text("Capturer cette page") .btn.primary')
  await page.waitForFunction(() => document.querySelectorAll('.note-item').length === 3, null, { timeout: 15000 })
  // 4) Word
  await page.click('#clipBtn')
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('.clipper .btn:has-text("Word")')])
  await fc.setFiles('e2e/test.docx')
  await page.waitForFunction(() => document.querySelector('#title')?.value === 'Procédure de sauvegarde', null, { timeout: 15000 })
  ok((await page.textContent('.editor table')).includes('SRV-AD') && (await page.textContent('.editor strong, .editor b')) === 'wbadmin', 'Word : tableau et gras modifiables')
  await shot(page, '5-word')

  // 4b) Trame fermée : le favori ouvre Trame, on ouvre le coffre, puis la capture est proposée
  await page.close()
  const [p2] = await Promise.all([ctx.waitForEvent('page'), other.evaluate((code) => { getSelection().removeAllRanges(); eval(decodeURIComponent(code.slice('javascript:'.length))) }, href)])
  await ouvrirCoffre(p2)
  await p2.waitForSelector('.dlg:has-text("Capturer cette page")', { timeout: 15000 })
  ok(!(await p2.$('.dlg:has-text("Capturer cette page") input[type=checkbox]')), 'Trame fermée : ouverte par le favori, capture proposée après le mot de passe')
  await p2.click('.dlg:has-text("Capturer cette page") .btn.primary')
  await p2.waitForFunction(() => document.querySelectorAll('.note-item').length === 5)
  ok(true, 'troisième capture créée')
  const page_ = p2
  // 5) module coupé → bouton masqué
  await page_.click('#modulesBtn'); await page_.click('.md-prof:has-text("Notes simples")'); await page_.click('.mods .btn.primary')
  ok(await page_.isHidden('#clipBtn'), 'module « Capture web » coupé : bouton masqué')
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST OK')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close(); site.close() }
