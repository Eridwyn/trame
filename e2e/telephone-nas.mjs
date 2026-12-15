// Téléphone + NAS sans serveur local : Trame servi comme en ligne (fichiers statiques seuls, pas de
// relais local), le NAS joint « en direct » à travers scripts/relais-nas.mjs (CORS).
// node e2e/telephone-nas.mjs (après npm run build)
import { chromium, devices } from '@playwright/test'
import http from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'
import { FakeDav } from '../tests/fake-webdav.ts'
import { createRelay } from '../scripts/relais-nas.mjs'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.wasm': 'application/wasm' }
const statique = (port) => new Promise((ok) => {
  const s = http.createServer((req, res) => {
    let p = join('dist', decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html')
    if (!existsSync(p)) { res.writeHead(404).end(); return }
    res.writeHead(200, { 'Content-Type': TYPES[extname(p)] || 'application/octet-stream' }).end(readFileSync(p))
  }).listen(port, () => ok(s))
})
const dav = new FakeDav('eridwyn', 'nas-pw'); dav.dirs.add('/home/')
const nas = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c)).on('end', () => {
    const h = {}; for (const [k, v] of Object.entries(req.headers)) h[k] = String(v)
    const r = dav.handle(req.method, req.url, h, new Uint8Array(Buffer.concat(chunks)))
    res.writeHead(r.status, r.headers).end(r.body ?? undefined)
  })
}).listen(5105, '127.0.0.1')
const relais = createRelay({ origins: ['http://localhost:4195', 'http://localhost:4196'], dav: 'http://127.0.0.1:5105' }).listen(5107)
const NAS = 'http://localhost:5107/home/Trame'

const s1 = await statique(4195), s2 = await statique(4196)
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const page = async (port, opts) => { const p = await (await browser.newContext(opts)).newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`http://localhost:${port}/`); return p }
async function remplir(p, pass = 'nas-pw') {
  const f = p.locator('.dlg')
  await f.locator('input[placeholder^="https://"]').fill(NAS)
  await f.locator('input[placeholder="identifiant DSM"]').fill('eridwyn')
  await f.locator('input[type=password]').fill(pass)
  await f.locator('.btn.primary').click()
}
try {
  // PC : Trame en ligne (pas de serveur local) → NAS en direct
  const A = await page(4195, { viewport: { width: 1300, height: 850 } })
  await ouvrirCoffre(A)
  await A.click('#newNote'); await A.fill('#title', 'Plan d’adressage'); await A.click('.editor'); await A.keyboard.type('LAN 192.168.10.0/24 passerelle .254')
  await A.waitForTimeout(900)
  await A.click('#syncBtn'); await A.click('.vault-settings button:has-text("NAS")')
  await A.waitForSelector('.dlg input[placeholder^="https://"]')
  ok(!(await A.$('.dlg .lock-check input')) && (await A.textContent('.dlg')).includes('relais Trame'), 'pas de serveur local : formulaire « relais du NAS »')
  await remplir(A, 'faux')
  await A.waitForSelector('.dlg .lock-msg:has-text("refusé")')
  ok(true, 'mauvais mot de passe : message de Trame (pas de fenêtre du navigateur)')
  await remplir(A)
  await A.waitForFunction(() => window.trame.sync.status.kind === 'ok', null, { timeout: 20000 })
  ok(dav.files.has('/home/Trame/coffre.json'), `NAS rempli à travers le relais (${dav.files.size} fichiers)`)

  // téléphone : rejoint le coffre du NAS
  const B = await page(4196, { ...devices['Pixel 7'] })
  await B.waitForSelector('#lockScreen')
  await B.click('#lockScreen button:has-text("Mon NAS")') // accueil : retrouver ses notes d'abord
  await B.waitForSelector('.dlg input[placeholder^="https://"]')
  await remplir(B)
  await B.waitForSelector('.dlg input[type=password][placeholder*="Mot de passe de ce coffre"]')
  await B.fill('.dlg input[type=password]', MDP); await B.click('.dlg .btn.primary')
  await B.waitForSelector('#lockScreen input.pin', { timeout: 60000 })
  await B.click('#lockScreen .btn:not(.primary)')
  await B.waitForSelector('.note-item:has-text("Plan d’adressage")', { timeout: 20000 })
  ok(true, 'téléphone : coffre ouvert depuis le NAS, note reçue')
  await B.tap('.note-item:has-text("Plan d’adressage")')
  ok((await B.textContent('.editor')).includes('192.168.10.0/24'), 'téléphone : note lisible')
  await B.screenshot({ path: 'e2e/out-telnas-1.png' })
  // modification sur le téléphone → revient sur le PC
  await B.tap('#editBtn'); await B.click('.editor p'); await B.keyboard.press('End'); await B.keyboard.type(' (vu sur le téléphone)')
  await B.tap('#editBtn')
  await B.evaluate(() => window.trame.sync.syncNow?.())
  await A.evaluate(() => window.trame.sync.syncNow?.())
  await A.waitForFunction(() => document.querySelector('.editor')?.textContent.includes('vu sur le téléphone'), null, { timeout: 30000 })
  ok(true, 'modification du téléphone reçue sur le PC')
  // autre site : refusé par le relais
  const r = await fetch('http://localhost:5107/home/Trame/coffre.json', { headers: { Origin: 'https://pirate.exemple' } })
  ok(r.status === 403, 'relais : une page d’un autre site est refusée')
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) { console.error(e); console.error(errors); process.exitCode = 1 } finally { await browser.close(); s1.close(); s2.close(); nas.close(); relais.close() }
