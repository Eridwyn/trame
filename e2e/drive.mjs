// Google Drive simulé (script Google + API Drive interceptés) : node e2e/drive.mjs (après npm run build)
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { FakeDrive } from '../tests/fake-drive.ts'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'

const CID = '1234567890-trame.apps.googleusercontent.com'
const drive = new FakeDrive()
drive.token = 'jeton-google'
let logins = 0
const GIS = `window.google = { accounts: { oauth2: { initTokenClient(o) { return { requestAccessToken(r) {
  if (o.client_id !== '${CID}') { o.error_callback && o.error_callback({ type: 'unknown', message: 'invalid_client' }); return }
  window.__logins = (window.__logins || 0) + 1
  if (window.__refuse) { setTimeout(() => o.error_callback && o.error_callback({ type: 'popup_closed' }), 50); return }
  setTimeout(() => o.callback({ access_token: 'jeton-google', expires_in: 3599, scope: o.scope }), 50)
} } } } } }`

const s1 = await preview({ root: process.cwd(), preview: { port: 4195, strictPort: true } })
const s2 = await preview({ root: process.cwd(), preview: { port: 4196, strictPort: true } })
const s3 = await preview({ root: process.cwd(), preview: { port: 4197, strictPort: true } })
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
async function device(port, drv = drive) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 } })
  await ctx.route('https://accounts.google.com/gsi/client', (r) => { logins++; r.fulfill({ contentType: 'text/javascript', body: GIS }) })
  await ctx.route('https://www.googleapis.com/**', async (route) => {
    const q = route.request()
    const body = q.postDataBuffer()
    const res = await drv.fetch(q.url(), { method: q.method(), headers: { ...(await q.allHeaders()), Authorization: (await q.allHeaders()).authorization, 'Content-Type': (await q.allHeaders())['content-type'] }, body: body ? new Uint8Array(body).buffer : undefined })
    route.fulfill({ status: res.status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: Buffer.from(await res.arrayBuffer()) })
  })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(port + ': ' + e.message))
  await p.goto(`http://localhost:${port}/`)
  return p
}
try {
  const A = await device(4195)
  await ouvrirCoffre(A)
  await A.click('#newNote'); await A.fill('#title', 'Routage OSPF'); await A.click('.editor'); await A.keyboard.type('router ospf 1 area 0')
  await A.waitForTimeout(900)
  await A.click('#syncBtn'); await A.click('.vault-settings button:has-text("Google Drive")')
  await A.waitForSelector('.dlg input[placeholder*="googleusercontent"]')
  await A.fill('.dlg input[placeholder*="googleusercontent"]', 'pas-un-identifiant'); await A.click('.dlg .btn.primary')
  await A.waitForSelector('.dlg .lock-msg:has-text("ressemble pas")')
  await A.fill('.dlg input[placeholder*="googleusercontent"]', CID)
  await A.screenshot({ path: 'e2e/out-drive-1-formulaire.png' })
  await A.click('.dlg .btn.primary')
  await A.waitForFunction(() => window.trame.sync.status.kind === 'ok', null, { timeout: 20000 })
  const names = [...drive.files.values()].map((f) => f.name)
  ok(names.includes('Trame-coffre') && names.includes('coffre.json') && names.some((n) => n.startsWith('n_')), `Drive rempli (${names.length} fichiers dans Trame-coffre)`)
  ok(![...drive.files.values()].some((f) => Buffer.from(f.data).toString('latin1').includes('ospf')), 'rien de lisible sur le Drive')

  // jeton bientôt expiré → le prochain clic le renouvelle tout seul (fenêtre Google qui se referme), sans bandeau
  const avant = await A.evaluate(() => window.__logins)
  await A.evaluate(() => { window.trame.sync.auth.saved = { access_token: 'jeton-google', exp: Date.now() + 60_000 } })
  await A.click('.note-item:has-text("Routage OSPF")')
  await A.waitForFunction((n) => window.__logins > n && window.trame.sync.auth.expiresAt() > Date.now() + 30 * 60_000, avant, { timeout: 10000 })
  ok(!(await A.$('#syncBanner')) && !(await A.$('#gWait')), 'jeton bientôt expiré : renouvelé au clic suivant, sans bandeau')

  // jeton expiré pendant une absence : synchro en pause SANS bandeau, puis un clic n'importe où et ça reprend
  await A.evaluate(() => { window.trame.sync.auth.saved = { access_token: 'vieux', exp: 0 } })
  await A.evaluate(() => window.trame.sync.syncNow())
  ok((await A.evaluate(() => window.trame.sync.status.kind)) === 'reconnect' && !(await A.$('#syncBanner')), 'jeton expiré : pause discrète, pas de bandeau')
  await A.click('#title')
  await A.waitForFunction(() => window.trame.sync.status.kind === 'ok', null, { timeout: 20000 })
  ok(!(await A.$('#syncBanner')), 'un clic dans Trame : jeton renouvelé et synchro reprise')

  // si Google refuse le renouvellement discret → bandeau « Reconnecter Google Drive » → un clic → reprise
  await A.evaluate(() => { window.__refuse = true; window.trame.sync.auth.saved = { access_token: 'vieux', exp: 0 } })
  await A.evaluate(() => window.trame.sync.syncNow())
  await A.click('#title')
  await A.waitForSelector('#syncBanner button:has-text("Reconnecter Google Drive")')
  await A.screenshot({ path: 'e2e/out-drive-2-reconnecter.png' })
  await A.evaluate(() => { window.__refuse = false })
  await A.click('#syncBanner button')
  await A.waitForFunction(() => window.trame.sync.status.kind === 'ok' && !document.getElementById('syncBanner'), null, { timeout: 20000 })
  ok(true, 'renouvellement refusé : bandeau « Reconnecter Google Drive », un clic et la synchro reprend')

  const B = await device(4196)
  await B.waitForSelector('#lockScreen')
  await B.click('#lockScreen button:has-text("Google Drive")') // accueil : retrouver ses notes d'abord
  await B.waitForSelector('.dlg input[placeholder*="googleusercontent"]')
  await B.fill('.dlg input[placeholder*="googleusercontent"]', CID); await B.click('.dlg .btn.primary')
  await B.waitForSelector('.dlg input[type=password][placeholder*="Mot de passe de ce coffre"]', { timeout: 20000 })
  await B.fill('.dlg input[type=password]', MDP); await B.click('.dlg .btn.primary')
  await B.waitForSelector('#lockScreen input.pin', { timeout: 60000 })
  await B.click('#lockScreen .btn:not(.primary)')
  await B.waitForSelector('.note-item:has-text("Routage OSPF")', { timeout: 20000 })
  ok(true, 'PC 2 : coffre ouvert depuis Google Drive, note reçue')
  await B.reload(); await ouvrirCoffre(B)
  await B.waitForFunction(() => window.trame.sync.status.kind === 'ok', null, { timeout: 20000 })
  ok(true, 'après rechargement : synchro Drive reprise sans reconnexion (jeton gardé, chiffré)')

  // Drive VIDE à l'accueil : « Aucun coffre Trame ici » → créer le coffre, rangé directement sur ce Drive
  const vide = new FakeDrive(); vide.token = 'jeton-google'
  const C = await device(4197, vide)
  await C.waitForSelector('#lockScreen')
  await C.click('#lockScreen button:has-text("Google Drive")')
  await C.waitForSelector('.dlg input[placeholder*="googleusercontent"]')
  await C.fill('.dlg input[placeholder*="googleusercontent"]', CID); await C.click('.dlg .btn.primary')
  await C.waitForSelector('.dlg:has-text("Aucun coffre Trame ici")', { timeout: 20000 })
  await C.screenshot({ path: 'e2e/out-drive-3-vide.png' })
  await C.click('.dlg .btn.primary')
  await C.waitForSelector('#lockScreen h2:has-text("Protège")')
  await ouvrirCoffre(C)
  ok(!(await C.$('.dlg:has-text("Où ranger ton coffre")')), 'pas de question « Où ranger » : déjà rangé sur le Drive')
  await C.waitForFunction(() => window.trame.sync.status.kind === 'ok', null, { timeout: 20000 })
  ok([...vide.files.values()].some((f) => f.name === 'coffre.json'), 'Drive vide : coffre créé et envoyé sur ce Drive')
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) { console.error(e); console.error(errors); process.exitCode = 1 } finally { await browser.close(); s1.httpServer.close(); s2.httpServer.close(); s3.httpServer.close() }
