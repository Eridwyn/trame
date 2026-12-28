// Essai de bout en bout : ajouter ses propres ports dans 🧰 Outils réseau. node e2e/ports.mjs (après une fabrication e2e)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 850 } })
  page.on('pageerror', (e) => errors.push(e.message))
  const shot = (n) => page.screenshot({ path: `e2e/out-ports-${n}.png` })
  const ouvrir = async () => { await page.click('.editor'); await page.keyboard.press('Alt+O'); await page.click('.tl-tabs button:has-text("Ports")') }
  const champ = (l) => page.locator(`.tl-port label:has-text("${l}") >> css=input,select`)
  const ligne = (t) => page.locator(`.tl-out tbody tr:has-text("${t}")`)
  const ajouter = async (port, proto, service, usage) => {
    await page.click('.tl-row button:has-text("Ajouter un port")')
    await champ('Port').fill(port); await champ('Protocole').selectOption(proto)
    await champ('Service').fill(service); await champ('Usage').fill(usage)
    await page.keyboard.press('Enter')
  }
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  await page.click('#newNote')
  await page.fill('#title', 'Essai ports')
  await ouvrir()
  ok(await page.locator('.tl-acts').count() === 0, 'la liste fournie ne se modifie pas')

  await ajouter('99999', 'TCP', 'Proxmox', 'Interface <b>web</b>')
  ok((await page.textContent('.tl-port .merr')).includes('65535'), 'port impossible : expliqué, saisie gardée')
  await champ('Port').fill('8006'); await page.keyboard.press('Enter')
  await ligne('Proxmox').waitFor()
  ok((await ligne('Proxmox').innerText()).includes('Interface <b>web</b>'), 'port ajouté, texte affiché tel quel')
  ok(await page.evaluate(() => { const n = [...document.querySelectorAll('.tl-out tbody tr b')].map((b) => parseInt(b.textContent)); return n.every((x, i) => !i || x >= n[i - 1]) }), 'rangé à sa place, par numéro')
  await shot('liste')
  await ajouter('5000-5010', 'UDP', 'Caméras', 'Flux vidéo')
  await ligne('Caméras').waitFor()

  // Échap dans le formulaire : il se ferme, pas la fenêtre
  await page.click('.tl-row button:has-text("Ajouter un port")'); await shot('formulaire')
  await page.keyboard.press('Escape')
  ok(await page.locator('.tl-port').count() === 0 && await page.isVisible('.dlg.tools'), 'Échap ferme seulement le formulaire')

  await ligne('Caméras').locator('button[title^="Modifier"]').click()
  ok(await champ('Port').inputValue() === '5000-5010' && await champ('Protocole').inputValue() === 'UDP', 'modifier : champs préremplis')
  await champ('Service').fill('Caméras hall'); await page.keyboard.press('Enter')
  await ligne('Caméras hall').waitFor()
  ok(await page.locator('.tl-acts').count() === 2, 'modifié, pas doublé')

  await page.fill('.tl-row input', 'proxmox')
  ok(await page.locator('.tl-out tbody tr').count() === 1, 'trouvé par le filtre')
  await page.click('.tools .dlg-btns .btn.primary')
  const note = await page.locator('.editor table').innerText()
  ok(note.includes('8006') && note.includes('Proxmox') && !/[✎🗑]/u.test(note), 'inséré dans la note, sans les boutons')
  await page.waitForFunction(() => document.querySelector('#status')?.textContent.includes('Enregistré'), null, { timeout: 10000 })

  await page.reload(); await ouvrirCoffre(page)
  await ouvrir()
  await ligne('Proxmox').waitFor()
  ok(await page.locator('.tl-acts').count() === 2, 'gardés après rechargement')

  await ligne('Proxmox').locator('button[title^="Supprimer"]').click()
  await page.click('.dlg:has-text("Supprimer ce port") .btn.danger')
  await page.waitForFunction(() => document.querySelectorAll('.tl-acts').length === 1)
  ok(await ligne('Proxmox').count() === 0, 'supprimé')

  await page.setViewportSize({ width: 390, height: 800 })
  ok(await page.evaluate(() => { const b = document.querySelector('.dlg.tools'); const o = document.querySelector('.tl-out'); return b.scrollWidth <= b.clientWidth + 1 && o.scrollWidth <= o.clientWidth + 1 }), 'au téléphone, rien ne sort de la fenêtre')
  await ligne('Caméras hall').scrollIntoViewIfNeeded(); await shot('telephone')
  await page.click('.tl-row button:has-text("Ajouter un port")'); await shot('telephone-formulaire')
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST BON')
} finally { await browser.close(); await srv.close() }
