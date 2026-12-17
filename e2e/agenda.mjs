// Essai de bout en bout : tâches à échéance (saisie rapide) et calendrier du tableau de bord (sans Google).
// node e2e/agenda.mjs (après une fabrication e2e)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
const shot = (n) => page.screenshot({ path: `e2e/out-cal-${n}.png` })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const pad = (n) => String(n).padStart(2, '0')
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page, { reprendre: false })
  await page.click('#homeBtn')
  await page.waitForSelector('.w-calendrier .cal-grid')
  ok((await page.$$('.w-calendrier .cal-day-cell')).length === 42, 'calendrier du mois affiché')
  ok(!(await page.$('.w-calendrier button:has-text("Connecter Google Agenda")')), 'Google Agenda caché tant que l’essai n’est pas activé')
  await page.evaluate(() => window.trame.run('google-agenda-essai'))
  await page.waitForSelector('.w-calendrier button:has-text("Connecter Google Agenda")', { timeout: 5000 })
  ok(true, '/google-agenda-essai : « Connecter Google Agenda » proposé (pas obligatoire)')
  await page.evaluate(() => window.trame.run('google-agenda-essai'))
  await page.waitForSelector('.w-calendrier button:has-text("Connecter Google Agenda")', { state: 'detached', timeout: 5000 })
  ok(true, 'essai recoupé : bouton retiré')

  // saisie rapide d'une tâche avec échéance demain
  const demain = new Date(); demain.setDate(demain.getDate() + 1)
  await page.fill('.w-taches .w-due', iso(demain))
  await page.fill('.w-taches .w-in:not(.w-due)', 'Rendre le TP VLAN')
  await page.press('.w-taches .w-in:not(.w-due)', 'Enter')
  await page.waitForSelector('.w-taches .w-task:has-text("Rendre le TP VLAN")')
  ok((await page.textContent('.w-taches .w-task:has-text("Rendre le TP VLAN")')).includes('demain'), 'échéance affichée « demain »')
  // une tâche sans date, puis une en retard écrite à la main : la plus urgente d'abord
  await page.fill('.w-taches .w-in:not(.w-due)', 'Ranger le labo')
  await page.press('.w-taches .w-in:not(.w-due)', 'Enter')
  await page.waitForTimeout(300)
  const hier = new Date(); hier.setDate(hier.getDate() - 1)
  await page.fill('.w-taches .w-in:not(.w-due)', `Facture 📅 ${iso(hier)}`)
  await page.press('.w-taches .w-in:not(.w-due)', 'Enter')
  await page.waitForTimeout(400)
  const order = await page.$$eval('.w-taches .w-task-t', (b) => b.map((x) => x.textContent))
  ok(order[0] === 'Facture' && order[1] === 'Rendre le TP VLAN' && order[2] === 'Ranger le labo', 'en retard, puis échéance, puis sans date : ' + order.join(' / '))
  ok(!!(await page.$('.w-taches .w-due-l.late')), 'retard en rouge')
  await shot('1-taches')

  // le jour de demain dans le calendrier
  if (demain.getMonth() !== new Date().getMonth()) await page.click('.w-calendrier .cal-nav[title="Mois suivant"]')
  const cell = page.locator('.w-calendrier .cal-day-cell:not(.out)').nth(demain.getDate() - 1)
  ok((await cell.textContent()).includes('☐'), 'la tâche apparaît sur son jour')
  await cell.click()
  await page.waitForSelector('.cal-day')
  ok((await page.textContent('.cal-day')).includes('Rendre le TP VLAN'), 'la fenêtre du jour liste la tâche')
  await shot('2-jour')
  // ajouter une tâche ce jour-là
  await page.click('.cal-day button:has-text("Tâche ce jour-là")')
  await page.fill('.dlg input.dlg-in', 'Imprimer le rapport')
  await page.click('.dlg .btn.primary')
  await page.waitForTimeout(400)
  ok((await page.textContent('.w-taches')).includes('Imprimer le rapport'), 'tâche ajoutée depuis le calendrier')
  // note de ce jour
  await cell.click()
  await page.click('.cal-day button:has-text("Note de ce jour")')
  await page.waitForTimeout(400)
  ok((await page.inputValue('#title')).startsWith(iso(demain)), 'note du jour de demain ouverte')

  // la note « À faire » contient les tâches, cochables depuis le tableau de bord
  await page.click('#homeBtn')
  await page.check('.w-taches .w-task:has-text("Ranger le labo") input')
  await page.waitForTimeout(300)
  await page.click('#notes >> text=À faire')
  await page.waitForTimeout(300)
  ok((await page.$$('.ProseMirror li[data-checked="true"]')).length === 1, 'cochée dans la note')
  // palette /agenda
  await page.keyboard.press('Control+p'); await page.keyboard.type('/agenda'); await page.waitForTimeout(150); await page.keyboard.press('Enter')
  await page.waitForSelector('.cal-big .cal-grid')
  await shot('3-palette')
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST OK')
} catch (e) { console.error(e); await shot('erreur'); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
