// Essai de bout en bout : partage (page web, paquet chiffré, PDF). node e2e/partage.mjs (après npm run build)
import { preview } from 'vite'
import { readFileSync } from 'node:fs'
import { ouvrirCoffre, reglage } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
const shot = (p, n) => p.screenshot({ path: `e2e/out-part-${n}.png` })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHUlEQVR4nGP8z8DAwMDAxMDAwMDAwMDAwMDAwAAAPZEBEYkUYiwAAAAASUVORK5CYII='
async function newNote(title, typing) {
  await page.click('#newNote'); await page.fill('#title', title); await page.click('.editor')
  for (const t of typing) {
    if (typeof t === 'object') { await page.keyboard.type('[[' + t.link); await page.waitForTimeout(250); await page.keyboard.press('Enter') }
    else await page.keyboard.type(t)
  }
  await page.waitForTimeout(400)
}
try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  await page.waitForSelector('#shareBtn', { state: 'attached' })
  await newNote('STP', ['Protocole anti-boucle.'])
  await newNote('Trunk 802.1Q', ['Voir ', { link: 'STP' }, ' pour les boucles.'])
  await newNote('Cours VLAN', ['Les VLAN, puis ', { link: 'Trunk' }, '. '])
  // une image dans la note de départ
  await page.evaluate(async (src) => { const b = await (await fetch(src)).blob(); const f = new File([b], 'cap.png', { type: 'image/png' }); const dt = new DataTransfer(); dt.items.add(f); document.querySelector('.editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) }, PNG)
  await page.waitForTimeout(800)

  await page.click('#shareBtn')
  await page.waitForSelector('.dlg.share')
  ok((await page.textContent('.sh-modes')).includes('qu’elle cite (+ 1 note)'), 'note + notes citées : « + 1 note » en plus d’elle') // audit 0.3.8 : on compte les notes en plus
  await page.click('.sh-modes label:has-text("tout ce qui y est relié")')
  ok((await page.textContent('.share .muted.small')).includes('3 notes partagées'), 'tout ce qui est relié = 3 notes')
  await shot(page, '1-fenetre')

  // 0) lien : fabrication sans adresse en ligne (essai) → explication claire et autres moyens proposés
  // (la fenêtre d'options du partage direct est vérifiée par e2e/lien.mjs et e2e/partage-direct.mjs)
  await page.click('.sh-out:has-text("Lien à envoyer")')
  await page.waitForSelector('.dlg:has-text("sans l’adresse")')
  ok((await page.textContent('.dlg:has-text("sans l’adresse")')).includes('page web'), 'lien : explique ce qu’il manque')
  await shot(page, '1b-lien-sans-adresse')
  await page.click('.dlg:has-text("sans l’adresse") .btn.primary')

  // 1) page web
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.sh-out:has-text("Page web")')])
  const html = readFileSync(await dl.path(), 'utf8')
  ok(dl.suggestedFilename() === 'Cours VLAN.html', 'nom du fichier : ' + dl.suggestedFilename())
  ok(!html.includes('asset:') && html.includes('data:image/png'), 'image intégrée à la page')
  ok(!/<script/i.test(html), 'aucun script dans la page')
  const view = await ctx.newPage()
  await view.setContent(html)
  ok(await view.isVisible('section:first-of-type h1.title'), 'la première note s’affiche')
  ok(await view.evaluate(() => document.querySelector('section img')?.naturalWidth === 16), 'image visible dans la page'); await shot(view, '2a-premiere')
  await view.click('section:first-of-type a.notelink:has-text("Trunk")')
  ok((await view.textContent('section:target h1')).includes('Trunk'), 'clic sur un lien [[ ]] → la note liée')
  await view.click('section:target a.notelink:has-text("STP")')
  ok((await view.textContent('section:target h1')) === 'STP', 'de lien en lien jusqu’à STP')
  ok((await view.textContent('section:target .back')).includes('Trunk'), 'liens retour affichés')
  await shot(view, '2-page')
  await view.setViewportSize({ width: 390, height: 800 }); await shot(view, '3-page-mobile')
  await view.close()

  // 2) PDF : ouvre une fenêtre d'impression avec la page
  const [pop] = await Promise.all([ctx.waitForEvent('page'), page.click('.sh-out:has-text("PDF")')])
  await pop.waitForSelector('section'); ok((await pop.$$('section')).length === 3, 'fenêtre d’impression : 3 notes')
  await pop.emulateMedia({ media: 'print' }); await shot(pop, '4-impression'); await pop.close()

  // 3) paquet chiffré puis import
  await page.click('.sh-out:has-text("Paquet chiffré")')
  await page.fill('input[placeholder="Mot de passe du partage"]', 'court')
  await page.click('.dlg .btn.primary:has-text("Créer")')
  ok((await page.textContent('.dlg .warn.small')).includes('8'), 'mot de passe trop court refusé')
  await page.fill('input[placeholder="Mot de passe du partage"]', 'partage-123')
  await page.fill('input[placeholder="Le même, encore une fois"]', 'partage-123')
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('.dlg .btn.primary:has-text("Créer")')])
  const pkgPath = await dl2.path()
  ok(!readFileSync(pkgPath).toString('latin1').includes('Trunk'), 'paquet .trame : rien en clair')
  await page.click('.dlg.share .btn:has-text("Fermer")')

  const [fc] = await Promise.all([page.waitForEvent('filechooser'), reglage(page, '#importBtn')])
  await fc.setFiles({ name: 'Cours VLAN.trame', mimeType: 'application/octet-stream', buffer: readFileSync(pkgPath) })
  await page.fill('.dlg input[type=password]', 'faux-mot-de-passe'); await page.click('.dlg .btn.primary')
  await page.waitForTimeout(300)
  ok((await page.textContent('.dlg')).includes('incorrect'), 'mauvais mot de passe : redemandé')
  await page.fill('.dlg input[type=password]', 'partage-123'); await page.click('.dlg .btn.primary')
  await page.waitForSelector('.dlg.wide:has-text("Ouvrir un partage")')
  await shot(page, '5-import')
  await page.click('.dlg.wide .btn.primary')
  await page.waitForTimeout(800)
  ok((await page.textContent('#folders')).includes('Partage : Cours VLAN'), 'nouveau dossier « Partage : Cours VLAN »')
  ok((await page.$$('.note-item')).length === 6, '3 notes d’origine + 3 reçues (rien écrasé)')
  await page.click('.folder:has-text("Partage : Cours VLAN")')
  await page.click('.note-item:has-text("Cours VLAN")')
  await page.waitForTimeout(300)
  ok(await page.isVisible('.editor img'), 'image reçue affichée')
  await page.click('.editor a.notelink:has-text("Trunk")')
  await page.waitForTimeout(300)
  ok((await page.inputValue('#title')).includes('Trunk') && (await page.inputValue('#noteFolder')) === 'Partage : Cours VLAN', 'le lien mène à la copie reçue, pas à l’originale')
  await shot(page, '6-recu')

  // glisser le .trame sur la note ouverte : c'est un partage à ouvrir (mot de passe), pas un fichier à joindre
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const dt = new DataTransfer(); dt.items.add(new File([bytes], 'Cours VLAN.trame'))
    const ed = document.querySelector('.editor')
    ed.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
    ed.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, readFileSync(pkgPath).toString('base64'))
  await page.waitForSelector('.dlg input[type=password]')
  ok((await page.textContent('.dlg')).includes('mot de passe'), 'paquet glissé : mot de passe demandé')
  await page.fill('.dlg input[type=password]', 'partage-123'); await page.click('.dlg .btn.primary')
  await page.waitForSelector('.dlg.wide:has-text("Ouvrir un partage")')
  await shot(page, '7-glisse')
  await page.click('.dlg.wide .btn.primary')
  await page.waitForTimeout(800)
  ok((await page.$$eval('.folder', (f) => f.filter((x) => x.textContent.includes('Partage : Cours VLAN')).length)) >= 1, 'paquet glissé importé')
  await page.click('.folder:has-text("Partage : Cours VLAN")'); await page.waitForTimeout(300)
  ok((await page.$$('.note-item')).length === 6, 'les 3 notes reçues une 2e fois, à côté des premières : ' + (await page.$$('.note-item')).length)
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST OK')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
