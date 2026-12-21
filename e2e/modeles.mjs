// Essai de bout en bout : modèles de note (fournis, personnalisés, enregistrer comme modèle, note du jour).
// node e2e/modeles.mjs (après une fabrication e2e)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
const shot = (n) => page.screenshot({ path: `e2e/out-tpl-${n}.png` })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const palette = async (cmd) => { await page.keyboard.press('Control+p'); await page.keyboard.type(cmd); await page.waitForTimeout(150); await page.keyboard.press('Enter') }
try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  await page.click('#newNote'); await page.fill('#title', 'Départ')
  await page.waitForTimeout(300)

  // 1. fiche équipement fournie : champs demandés, liste de choix, note remplie
  await palette('/modele')
  await page.waitForSelector('.tpl-grid')
  await shot('1-choix')
  ok((await page.$$('.tpl-card')).length >= 5, 'les modèles fournis sont proposés')
  await page.click('.tpl-card:has-text("Fiche équipement")')
  await page.waitForSelector('.tpl-fields')
  await page.fill('.tpl-fields label:has-text("hôte") input', 'SW-CORE')
  await page.selectOption('.tpl-fields label:has-text("type") select', 'Routeur')
  await page.fill('.tpl-fields label:has-text("ip") input', '10.0.0.1')
  ok(/\d\d\/\d\d\/\d{4}/.test(await page.inputValue('.tpl-fields label:has-text("date") input')), '{date} rempli d’office')
  await shot('2-champs')
  await page.click('.dlg .btn.primary:has-text("Créer la note")')
  await page.waitForTimeout(400)
  ok(await page.inputValue('#title') === 'SW-CORE', 'titre rempli')
  const txt = await page.textContent('.ProseMirror')
  ok(txt.includes('10.0.0.1') && txt.includes('Routeur') && txt.includes('{vlan}'), 'texte rempli, champ vide laissé à compléter')
  ok(await page.$$eval('.ProseMirror table', (t) => t.length) === 3, 'tableaux du modèle présents')

  // 2. personnaliser un modèle fourni : il devient une note du dossier Modèles, avec son bandeau
  await palette('/modele')
  await page.click('.tpl-cell:has-text("Procédure") .tpl-edit')
  await page.waitForSelector('#tplbar:not([hidden])')
  ok((await page.inputValue('#noteFolder')) === 'Modèles', 'copie rangée dans Modèles')
  await page.fill('#tplbar .tpl-title', 'Proc {sujet}')
  await page.press('#tplbar .tpl-title', 'Tab')
  await page.selectOption('#tplbar select', 'Général')
  await shot('3-bandeau')
  await page.click('.ProseMirror'); await page.keyboard.press('Control+End'); await page.keyboard.type(' Contact : {contact}')
  await page.waitForTimeout(400)
  await page.click('#tplbar .btn.primary')
  await page.waitForSelector('.tpl-fields')
  ok(!!(await page.$('.tpl-fields label:has-text("contact")')), 'la modification du modèle est prise en compte')
  await page.fill('.tpl-fields label:has-text("sujet") input', 'Sauvegarde NAS')
  await page.click('.dlg .btn.primary:has-text("Créer la note")')
  await page.waitForTimeout(400)
  ok(await page.inputValue('#title') === 'Proc Sauvegarde NAS', 'titre des notes créées réglé dans le bandeau')
  ok(await page.inputValue('#noteFolder') !== 'Modèles', 'la note créée n’est pas un modèle')
  ok(await page.isHidden('#tplbar'), 'pas de bandeau sur une note ordinaire')
  // le modèle personnalisé remplace celui de Trame dans la liste
  await palette('/modele')
  // la liste se remplit en deux temps (modèles de Trame, puis ceux du dossier Modèles) : on attend qu'elle soit posée
  await page.waitForFunction(() => [...document.querySelectorAll('.tpl-card')].filter((c) => c.textContent.includes('Procédure')).length === 1, null, { timeout: 3000 }).catch(() => {})
  ok((await page.$$('.tpl-card:has-text("Procédure")')).length === 1, 'pas de doublon « Procédure »')
  await page.keyboard.press('Escape')

  // 3. enregistrer une note comme modèle
  await page.click('#notes >> text=Départ')
  await page.waitForTimeout(300)
  await palette('/enregistrer-modele')
  await page.waitForSelector('.dlg:has-text("Enregistrer comme modèle")')
  await page.fill('.dlg input.dlg-in', 'Mon modèle')
  await page.click('.dlg .btn.primary')
  await page.waitForTimeout(400)
  ok(await page.inputValue('#title') === 'Mon modèle' && await page.inputValue('#noteFolder') === 'Modèles', 'note copiée en modèle')

  // 4. note du jour avec le modèle « Journal du jour » de l'utilisateur
  await palette('/modele')
  await page.click('.tpl-cell:has-text("Journal du jour") .tpl-edit')
  await page.waitForSelector('#tplbar:not([hidden])')
  await page.waitForTimeout(400)
  await palette('/jour')
  await page.waitForTimeout(400)
  ok((await page.textContent('.ProseMirror')).includes('Priorités'), 'la note du jour reprend le modèle Journal du jour')

  // 5. bloc de code → commande à variables
  await page.click('#newNote'); await page.fill('#title', 'Config switch')
  await page.click('.ProseMirror'); await page.keyboard.type('```'); await page.keyboard.press('Enter')
  await page.keyboard.type('hostname SW-B204')
  await page.keyboard.press('Enter'); await page.keyboard.type('interface vlan 30')
  await page.keyboard.press('Enter'); await page.keyboard.type(' ip address 10.30.0.1 255.255.255.0')
  await page.waitForTimeout(300)
  await page.hover('.codeblock')
  await page.click('.cb-cmd')
  await page.waitForSelector('.c2c-row')
  ok((await page.$$('.c2c-row')).length === 4, 'hôte, VLAN, IP et masque proposés')
  await page.fill('.c2c-row:has-text("10.30.0.1") .c2c-name', 'passerelle')
  await page.uncheck('.c2c-row:has-text("255.255.255.0") input[type=checkbox]')
  await shot('5-bloc-commande')
  const body = await page.textContent('.c2c-out')
  ok(body.includes('hostname {hôte=SW-B204}') && body.includes('interface vlan {vlan=30}') && body.includes('{passerelle=10.30.0.1} 255.255.255.0'), 'aperçu de la commande')
  await page.click('.dlg .btn.primary:has-text("Ajouter")')
  await page.waitForTimeout(300)
  await page.click('.ProseMirror'); await page.keyboard.press('Control+End')
  await page.keyboard.press('Alt+m')
  await page.waitForSelector('.dlg.cmds')
  await page.click('.cm-item:has-text("SW-B204")')
  ok(await page.inputValue('.cm-form label:has-text("vlan") input') === '30', 'commande enregistrée avec ses valeurs par défaut')
  ok((await page.textContent('.cm-src')).includes('Config switch'), 'lien vers la note d’origine')
  await page.keyboard.press('Escape')

  // 6. clic droit sur un dossier : la note est rangée dans ce dossier, même si le modèle en indique un autre
  await page.click('#folders >> text=Général', { button: 'right' })
  await page.click('text=Nouvelle note depuis un modèle ici')
  await page.click('.tpl-card:has-text("Réunion")')
  await page.fill('.tpl-fields label:has-text("sujet") input', 'Équipe')
  await page.click('.dlg .btn.primary:has-text("Créer la note")')
  await page.waitForTimeout(400)
  ok((await page.inputValue('#title')).startsWith('Réunion Équipe') && await page.inputValue('#noteFolder') === 'Général', 'clic droit sur un dossier : note rangée dedans')
  await shot('4-fin')
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST OK')
} catch (e) { console.error(e); await shot('erreur'); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
