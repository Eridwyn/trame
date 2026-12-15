// Essai de bout en bout : modules par profil + commandes à variables. node e2e/modules.mjs (après npm run build)
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'

const srv = await preview({ root: '/home/user/trame', preview: { port: 4173, strictPort: true } })
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
const shot = (n) => page.screenshot({ path: `e2e/out-mod-${n}.png` })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const visibleBtn = (mod) => page.evaluate((m) => [...document.querySelectorAll(`#toolbar [data-mod="${m}"]`)].some((b) => !b.hidden), mod)
try {
  await page.goto('http://localhost:4173/')
  await ouvrirCoffre(page)
  await page.waitForSelector('#modulesBtn')
  await page.click('#newNote')
  await page.fill('#title', 'Essai modules')
  ok(await visibleBtn('reseau') && await visibleBtn('commandes'), 'profil TSSR par défaut : tout est là')

  // profil « Notes simples »
  await page.click('#modulesBtn')
  await page.click('.md-prof:has-text("Notes simples")')
  await shot('1-modules')
  await page.click('.mods .btn.primary')
  ok(!(await visibleBtn('reseau')) && !(await visibleBtn('dessin')) && !(await visibleBtn('pdf')), 'notes simples : boutons masqués')
  await page.click('.editor'); await page.keyboard.press('Alt+O'); await page.waitForTimeout(200)
  ok(!(await page.isVisible('.dlg.tools')), 'Alt+O ne fait rien quand le module est coupé')
  await shot('2-barre-simple')

  // rechargement : le choix est gardé (dans le coffre)
  await page.reload(); await ouvrirCoffre(page); await page.waitForTimeout(800)
  ok(!(await visibleBtn('reseau')), 'choix gardé après rechargement')

  // personnalisé : seulement commandes
  await page.click('#modulesBtn')
  await page.click('.md-item:has-text("Commandes à variables") input')
  ok((await page.textContent('.md-prof.on')).includes('Personnalisé'), 'cocher à la main → profil personnalisé')
  await page.click('.mods .btn.primary')
  ok(await visibleBtn('commandes') && !(await visibleBtn('reseau')), 'seul le module commandes est visible')

  // commandes à variables
  await page.click('.editor'); await page.keyboard.press('End')
  await page.keyboard.press('Alt+M')
  await page.waitForSelector('.dlg.cmds')
  await page.click('.cm-item:has-text("VLAN + port")')
  await page.fill('.cm-form label:has-text("vlan") input', '20')
  await page.fill('.cm-form label:has-text("nom") input', 'COMPTA')
  await shot('3-commandes')
  const out = await page.textContent('.cm-out')
  ok(out.includes('switchport access vlan 20') && out.includes(' name COMPTA') && out.includes('GigabitEthernet0/1'), 'aperçu rempli (valeur par défaut comprise)')
  await page.click('.cmds .btn.primary')
  await page.waitForTimeout(300)
  ok((await page.textContent('.editor pre')).includes('switchport access vlan 20'), 'inséré en bloc de code')

  // nouveau modèle depuis la sélection
  await page.click('.editor'); await page.keyboard.press('Control+End'); await page.keyboard.press('Enter')
  await page.keyboard.type('ping {ip} -n {fois=4}')
  await page.keyboard.down('Shift'); await page.keyboard.press('Home'); await page.keyboard.up('Shift')
  await page.keyboard.press('Alt+M')
  await page.waitForSelector('.dlg.cmds')
  await page.click('.cm-add button:has-text("sélection")')
  ok((await page.inputValue('.cm-body')).includes('ping {ip}'), 'nouveau modèle prérempli avec la sélection')
  await page.fill('.cm-right input.dlg-in', 'Ping Windows')
  await page.click('.cm-right .btn.primary')
  await page.fill('.cm-form label:has-text("ip") input', '8.8.8.8')
  ok((await page.textContent('.cm-out')) === 'ping 8.8.8.8 -n 4', 'modèle enregistré et utilisable')
  await shot('4-nouveau-modele')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  ok(!(await page.isVisible('.dlg.cmds')), 'Échap ferme la fenêtre')

  // mobile : la fenêtre reste utilisable
  await page.setViewportSize({ width: 400, height: 800 })
  await page.click('#editBtn') // sur téléphone, la note s'ouvre en lecture
  await page.click('.editor'); await page.keyboard.press('Alt+M'); await page.waitForSelector('.dlg.cmds')
  await shot('5-mobile')
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST OK')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
