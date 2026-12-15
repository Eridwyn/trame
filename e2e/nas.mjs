// Synchro avec un « NAS » WebDAV en HTTPS à certificat auto-signé, comme un Synology en IP locale :
// node e2e/nas.mjs (après npm run build). Passe par le relais du serveur local (vite preview).
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import https from 'node:https'
import { execSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeDav } from '../tests/fake-webdav.ts'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'

const dir = mkdtempSync(join(tmpdir(), 'nas-'))
execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${dir}/k.pem -out ${dir}/c.pem -days 1 -subj /CN=192.168.1.10 2>/dev/null`)
const dav = new FakeDav('eridwyn', 'nas-pw'); dav.dirs.add('/home/')
const nas = https.createServer({ key: readFileSync(`${dir}/k.pem`), cert: readFileSync(`${dir}/c.pem`) }, (req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c)).on('end', () => {
    const h = {}; for (const [k, v] of Object.entries(req.headers)) h[k] = String(v)
    const r = dav.handle(req.method, req.url, h, new Uint8Array(Buffer.concat(chunks)))
    res.writeHead(r.status, r.headers).end(r.body ?? undefined)
  })
})
await new Promise((r) => nas.listen(5106, '127.0.0.1', r))
const NAS = 'https://127.0.0.1:5106/home/Trame'

const s1 = await preview({ root: process.cwd(), preview: { port: 4193, strictPort: true } })
const s2 = await preview({ root: process.cwd(), preview: { port: 4194, strictPort: true } })
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const page = async (port) => { const p = await (await browser.newContext({ viewport: { width: 1300, height: 850 } })).newPage(); p.on('pageerror', (e) => errors.push(e.message)); await p.goto(`http://localhost:${port}/`); return p }
async function remplir(p, { pass = 'nas-pw', insecure = true } = {}) {
  const f = p.locator('.dlg')
  await f.locator('input[placeholder^="https://"]').fill(NAS)
  await f.locator('input[placeholder="identifiant DSM"]').fill('eridwyn')
  await f.locator('input[type=password]').fill(pass)
  await f.locator('.lock-check input').first().setChecked(insecure)
  await f.locator('.btn.primary').click()
}
try {
  const A = await page(4193)
  await ouvrirCoffre(A)
  await A.click('#newNote'); await A.fill('#title', 'Plan d’adressage'); await A.click('.editor'); await A.keyboard.type('LAN 192.168.10.0/24 passerelle .254')
  await A.waitForTimeout(900)
  await A.click('#syncBtn'); await A.click('.vault-settings button:has-text("NAS")')
  await A.waitForSelector('.dlg input[placeholder^="https://"]')
  // mauvais mot de passe puis certificat refusé, puis bon
  await remplir(A, { pass: 'faux' })
  await A.waitForSelector('.dlg .lock-msg:has-text("refusé")')
  await remplir(A, { insecure: false })
  await A.waitForSelector('.dlg .lock-msg:has-text("auto-signé")')
  await A.screenshot({ path: 'e2e/out-nas-1-formulaire.png' })
  await A.locator('.dlg .lock-check input').first().check()
  await A.click('.dlg .btn.primary')
  await A.waitForFunction(() => window.trame.sync.status.kind === 'ok', null, { timeout: 20000 })
  ok(dav.files.has('/home/Trame/coffre.json') && [...dav.files.keys()].some((k) => k.includes('/n/')), `NAS rempli (${dav.files.size} fichiers)`)
  ok(![...dav.files.values()].some((f) => Buffer.from(f.data).toString('latin1').includes('192.168.10.0')), 'rien de lisible sur le NAS')

  const B = await page(4194)
  await B.waitForSelector('#lockScreen')
  await B.click('#lockScreen button:has-text("Mon NAS")') // accueil : retrouver ses notes d'abord
  await B.waitForSelector('.dlg input[placeholder^="https://"]')
  await remplir(B)
  await B.waitForSelector('.dlg input[type=password][placeholder*="Mot de passe de ce coffre"]')
  await B.fill('.dlg input[type=password]', MDP); await B.click('.dlg .btn.primary')
  await B.waitForSelector('#lockScreen input.pin', { timeout: 60000 })
  await B.click('#lockScreen .btn:not(.primary)')
  await B.waitForSelector('.note-item:has-text("Plan d’adressage")', { timeout: 20000 })
  ok(true, 'PC 2 : coffre ouvert depuis le NAS, note reçue')
  // au redémarrage, la synchro NAS reprend seule (réglages gardés, chiffrés)
  await B.reload(); await ouvrirCoffre(B)
  await B.waitForFunction(() => window.trame.sync.status.kind === 'ok', null, { timeout: 20000 })
  ok(true, 'après rechargement : synchro NAS reprise sans rien redemander')
  await B.click('#syncBtn'); await B.waitForSelector('.vault-settings')
  await B.screenshot({ path: 'e2e/out-nas-2-panneau.png' })
  ok((await B.textContent('.vault-settings')).includes('NAS : « 127.0.0.1:5106/home/Trame »'), 'panneau : NAS affiché')
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) { console.error(e); console.error(errors); process.exitCode = 1 } finally { await browser.close(); s1.httpServer.close(); s2.httpServer.close(); nas.close() }
