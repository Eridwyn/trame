// Essai de bout en bout : affichage téléphone (liste / note, lecture, ✏️). node e2e/mobile.mjs (après npm run build)
import { chromium, devices } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'

const srv = await preview({ root: '/home/user/trame', preview: { port: 4173, strictPort: true } })
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const ctx = await browser.newContext({ ...devices['Pixel 7'] })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
const shot = (n) => page.screenshot({ path: `e2e/out-mob-${n}.png` })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const vis = (s) => page.isVisible(s)
try {
  await page.goto('http://localhost:4173/')
  await ouvrirCoffre(page)
  // une note avec un lien vers une deuxième, un tableau large
  await page.tap('#newNote')
  ok(await vis('.editor') && !(await vis('.side')), 'nouvelle note : plein écran')
  ok(await page.evaluate(() => document.body.classList.contains('editing')), 'nouvelle note : en modification')
  await page.fill('#title', 'Routage')
  await page.click('.editor')
  await page.keyboard.type('Le routeur choisit la meilleure route. Voir ')
  await page.keyboard.type('[[DHCP')
  await page.waitForSelector('.nl-pop, .suggest, [class*=suggest]')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  await page.tap('#editBtn')
  ok(!(await page.evaluate(() => document.body.classList.contains('editing'))) && !(await vis('#toolbar')), '✓ : retour en lecture, barre d’outils cachée')
  ok(await page.$eval('.editor .ProseMirror, .editor', (e) => e.closest('[contenteditable]')?.getAttribute('contenteditable')) === 'false', 'lecture : pas de clavier')
  await shot('2-lecture')
  // ☰ liste
  await page.tap('#listBtn')
  await page.waitForTimeout(200)
  ok(await vis('.side') && !(await vis('.main')), '☰ : la liste plein écran')
  await shot('1-liste')
  ok((await page.$$('.note-item')).length >= 2, 'les deux notes dans la liste')
  await page.tap('.note-item:has-text("Routage")')
  ok(await vis('.main') && !(await page.evaluate(() => document.body.classList.contains('editing'))), 'note ouverte en lecture')
  // lien [[ ]] en lecture
  await page.tap('.editor a.notelink')
  await page.waitForFunction(() => document.querySelector('#title')?.value === 'DHCP')
  ok(true, 'lien [[ ]] suivi en lecture')
  // retour du téléphone → liste
  await page.tap('#listBtn')
  await page.waitForTimeout(200)
  ok(await vis('.side'), 'retour à la liste')
  await page.tap('.note-item:has-text("Routage")')
  await page.goBack()
  await page.waitForTimeout(300)
  ok(await vis('.side'), 'bouton retour du téléphone : revient à la liste')
  // recherche
  await page.fill('#q', 'rout')
  await page.waitForTimeout(300)
  ok((await page.$$('.note-item')).length === 1, 'recherche dans la liste')
  await shot('3-recherche')
  // rechargement : arrive sur la liste
  await page.reload()
  await ouvrirCoffre(page)
  ok(await vis('.side') && !(await vis('.main')), 'au démarrage : la liste')
  // grand écran : rien ne change
  await page.setViewportSize({ width: 1300, height: 800 })
  await page.waitForTimeout(200)
  ok(await vis('.side') && await vis('.main') && !(await vis('#listBtn')) && await page.evaluate(() => document.body.classList.contains('editing')), 'écran large : deux colonnes, modifiable')
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST OK')
} catch (e) { console.error(e.message); await shot('erreur'); process.exitCode = 1 }
await browser.close(); srv.httpServer.close()
