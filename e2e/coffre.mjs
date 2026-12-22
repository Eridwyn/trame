// Essai de bout en bout du coffre : node e2e/coffre.mjs (après npm run build)
import { preview } from 'vite'
import { readFileSync } from 'node:fs'
import { ouvrirCoffre, MDP, reglage } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 }, acceptDownloads: true })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
const shot = (n) => page.screenshot({ path: `e2e/out-coffre-${n}.png` })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
try {
  await page.goto(`http://localhost:${PORT}/`)
  await page.waitForSelector('#lockScreen')
  await shot('1-creation')
  const t0 = Date.now()
  await ouvrirCoffre(page, { pin: '246810' })
  console.log('création + Argon2 :', Date.now() - t0, 'ms')
  // une note
  await page.click('#newNote')
  await page.fill('#title', 'Note secrète')
  await page.click('.editor')
  await page.keyboard.type('mot de passe du routeur : R0uteur!')
  await page.waitForTimeout(1200)
  // rien en clair dans IndexedDB
  const dump = await page.evaluate(async () => {
    const d = await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => r(q.result) })
    let s = ''
    for (const st of ['notes', 'versions', 'meta']) {
      const all = await new Promise((r) => { const q = d.transaction(st).objectStore(st).getAll(); q.onsuccess = () => r(q.result) })
      s += JSON.stringify(all, (k, v) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : v))
    }
    return s + JSON.stringify(localStorage)
  })
  ok(!dump.includes('R0uteur') && !dump.includes('Note secrète'), 'IndexedDB et localStorage ne contiennent rien en clair')
  // sauvegarde zip
  await page.evaluate(() => { delete window.showSaveFilePicker }) // « Enregistrer sous » du navigateur : ici, téléchargement habituel
  const [dl] = await Promise.all([page.waitForEvent('download'), reglage(page, '#exportBtn')])
  const zipPath = 'e2e/out-coffre.zip'
  await dl.saveAs(zipPath)
  const zip = readFileSync(zipPath)
  ok(zip.length > 200 && !zip.toString('latin1').includes('R0uteur'), 'sauvegarde .zip téléchargée, illisible sans l’appli')
  // verrouillage
  await page.click('#lockBtn')
  await page.waitForSelector('#lockScreen input.pin')
  await shot('2-verrou-pin')
  ok(!(await page.content()).includes('R0uteur'), 'verrouillé : plus rien à l’écran')
  await page.fill('#lockScreen input.pin', '000000')
  await page.waitForSelector('.lock-msg:has-text("incorrect")')
  await shot('3-pin-faux')
  await page.fill('#lockScreen input.pin', '246810')
  await page.waitForSelector('#homeBtn')
  await page.waitForSelector('.note-item:has-text("Note secrète")')
  await page.click('.note-item:has-text("Note secrète")')
  ok((await page.textContent('.editor')).includes('R0uteur'), 'PIN : coffre rouvert, note intacte')
  // réglages
  await reglage(page, '#vaultBtn')
  await page.waitForSelector('.vault-settings')
  await shot('4-reglages')
  await page.keyboard.press('Escape')
  // autre navigateur : restauration du zip avec le mot de passe
  const ctx2 = await browser.newContext({ viewport: { width: 1300, height: 850 } })
  const p2 = await ctx2.newPage()
  p2.on('pageerror', (e) => errors.push('p2: ' + e.message))
  await p2.goto(`http://localhost:${PORT}/`)
  await p2.waitForSelector('#lockScreen')
  // coffre différent dans ce navigateur (accueil → « Créer mon coffre »)
  await p2.click('#lockScreen button:has-text("Créer mon coffre")')
  await p2.waitForSelector('#lockScreen h2:has-text("Protège")')
  const [a, b] = await p2.$$('#lockScreen input[type=password]')
  await a.fill('autre mot de passe'); await b.fill('autre mot de passe')
  await p2.click('#lockScreen .btn.primary')
  await p2.waitForSelector('#lockScreen code.recovery', { timeout: 60000 })
  await p2.screenshot({ path: 'e2e/out-coffre-5-secours.png' })
  await p2.check('#lockScreen input[type=checkbox]'); await p2.click('#lockScreen .btn.primary')
  await p2.click('#lockScreen .btn:not(.primary)')
  await p2.waitForSelector('#homeBtn')
  // coffre neuf : Trame propose tout de suite la synchro
  await p2.waitForSelector('.dlg:has-text("Où ranger ton coffre")')
  ok((await p2.textContent('.dlg')).includes('Google Drive'), 'coffre neuf : synchro proposée tout de suite (Drive, NAS, dossier)')
  await p2.click('.dlg:has-text("Où ranger ton coffre") .dlg-btns .btn')
  const [fc] = await Promise.all([p2.waitForEvent('filechooser'), reglage(p2, '#importBtn')])
  await fc.setFiles(zipPath)
  await p2.waitForSelector('.dlg input[type=password]')
  await p2.fill('.dlg input[type=password]', MDP)
  await p2.click('.dlg .btn.primary')
  await p2.waitForSelector('.dlg:has-text("1 note")')
  await p2.click('.dlg .btn.primary')
  await p2.waitForSelector('.note-item:has-text("Note secrète")')
  ok(true, 'sauvegarde restaurée dans un autre navigateur avec son mot de passe')
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) {
  await shot('ERREUR'); console.error(e); console.error(errors); process.exitCode = 1
} finally { await browser.close(); srv.httpServer.close() }
