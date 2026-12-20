// La même note ouverte dans deux onglets : node e2e/deux-onglets.mjs (après une fabrication e2e, voir e2e/run.mjs)
// L'onglet qui écrit enregistre ; l'onglet en lecture seule montre la modif aussitôt, sans jamais rien écrire
// (ni la note, ni son historique). Quand l'onglet qui écrit se ferme, l'autre prend le relais et peut modifier.
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
const errors = []
const watch = (p, nom) => p.on('pageerror', (e) => errors.push(`${nom} pageerror: ${e.message}`))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const texte = (p) => p.evaluate(() => document.querySelector('.ProseMirror').textContent)
/** attend que l'onglet montre ce texte ; rend le délai en ms */
async function attendre(p, bout, max = 3000) {
  const t0 = Date.now()
  await p.waitForFunction((b) => document.querySelector('.ProseMirror')?.textContent.includes(b), bout, { timeout: max, polling: 20 })
  return Date.now() - t0
}
const a = await ctx.newPage(); watch(a, 'A')
let b = null
try {
  await a.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(a)
  // une note avec un peu de texte, enregistrée
  const id = await a.evaluate(async () => {
    const t = window.trame
    t.newNote('Note partagée')
    await t.store.flush()
    return t.current.id
  })
  await a.click('.editor')
  await a.keyboard.type('Début de la note.')
  await a.evaluate(() => { window.trame.commitEditor(); return window.trame.store.flush() })

  // deuxième onglet, même note : lecture seule
  b = await ctx.newPage(); watch(b, 'B')
  await b.goto(`http://localhost:${PORT}/#note=${encodeURIComponent(id)}`)
  await ouvrirCoffre(b, { reprendre: false })
  await b.waitForSelector('#readOnlyTab')
  await b.evaluate((x) => window.trame.open(x), id)
  ok(await b.evaluate(() => window.trame.readOnly), 'le 2e onglet est en lecture seule')
  ok((await texte(b)).includes('Début de la note.'), 'le 2e onglet montre la note')
  const versionsAvant = await b.evaluate((x) => window.trame.store.versions(x).then((v) => v.length), id)
  const majAvant = await b.evaluate((x) => window.trame.store.get(x).updated, id)

  // frappe dans l'onglet qui écrit : visible dans l'autre presque tout de suite
  await a.bringToFront()
  await a.click('.editor')
  await a.keyboard.press('Control+End')
  await a.keyboard.type(' Ajout depuis A.')
  const ms = await attendre(b, 'Ajout depuis A.')
  ok(ms < 1500, `la modif apparaît dans l'autre onglet en ${ms} ms`)
  ok(!(await b.evaluate(() => window.trame.store.isDirty())), "l'onglet en lecture seule n'a rien à enregistrer")

  // titre et nouvelle note suivent aussi
  await a.fill('#title', 'Note partagée (renommée)')
  await b.waitForFunction(() => document.querySelector('#title').value === 'Note partagée (renommée)', null, { timeout: 3000 })
  ok(true, 'le titre suit')
  await a.evaluate(async () => { const t = window.trame; const cur = t.current.id; t.newNote('Autre note'); await t.store.flush(); t.open(cur) })
  await b.waitForFunction(() => [...window.trame.store.notes.values()].some((n) => n.title === 'Autre note'), null, { timeout: 3000 })
  ok(true, "une note créée dans l'onglet qui écrit apparaît dans la liste de l'autre")

  // l'onglet en lecture seule n'a jamais écrit : ni note plus récente que celle de A, ni version en plus
  await a.evaluate(() => { window.trame.commitEditor(); return window.trame.store.flush() })
  const depuisA = await a.evaluate((x) => window.trame.store.get(x).updated, id)
  const enBase = await b.evaluate((x) => window.trame.store.get(x).updated, id)
  ok(enBase === depuisA && enBase > majAvant, "l'onglet en lecture seule a la même version que l'onglet qui écrit")

  // audit 0.3.8 : dans l'onglet en lecture seule, le panneau ☁ est en simple lecture (la synchro est à l'autre onglet)
  await b.bringToFront()
  await b.click('#syncBtn')
  await b.waitForSelector('.dlg')
  const panneau = await b.evaluate(() => ({ txt: document.querySelector('.dlg').textContent, btns: [...document.querySelectorAll('.dlg button')].map((x) => x.textContent) }))
  ok(panneau.txt.includes('La synchro tourne dans l’autre onglet de Trame') && !panneau.txt.includes('Pas de synchro'), 'le panneau ☁ dit que la synchro tourne dans l’autre onglet')
  ok(panneau.btns.length === 1 && panneau.btns[0] === 'Fermer', 'le panneau ☁ n’a aucun bouton qui écrit (' + panneau.btns.join(', ') + ')')
  await b.click('.dlg-btns .btn')
  const refus = await b.evaluate(async () => {
    const t = window.trame
    await t.sync.chooseDrive()
    const fenetre = !!document.querySelector('.overlay .dlg')
    const cle = await t.vault.newRecovery().then(() => 'écrit', (e) => e.name)
    return { fenetre, cle }
  })
  ok(!refus.fenetre, 'choisir un endroit est refusé dans l’onglet en lecture seule')
  ok(refus.cle === 'ReadOnlyError', 'le coffre refuse une nouvelle clé de secours dans l’onglet en lecture seule')

  // A se ferme : B prend le relais et peut modifier
  await a.close()
  await b.waitForFunction(() => !window.trame.readOnly, null, { timeout: 5000 })
  ok(!(await b.$('#readOnlyTab')), 'le bandeau « lecture seule » disparaît quand l’autre onglet se ferme')
  ok((await texte(b)).includes('Ajout depuis A.'), "B garde la dernière modif de A")
  await b.bringToFront()
  await b.click('.editor')
  await b.keyboard.press('Control+End')
  await b.keyboard.type(' Puis B.')
  await b.evaluate(() => { window.trame.commitEditor(); return window.trame.store.flush() })
  const fin = await b.evaluate(async (x) => { const t = window.trame; await t.store.load(); return { txt: JSON.stringify(t.store.get(x).doc), v: (await t.store.versions(x)).length } }, id)
  ok(fin.txt.includes('Ajout depuis A.') && fin.txt.includes('Puis B.'), 'la note enregistrée contient la modif de A puis celle de B')
  ok(fin.v >= versionsAvant, "l'historique est gardé")

  // audit 0.3.8 v4 (sécurité n°1) : verrouiller un onglet verrouille tous les onglets Trame du navigateur
  const verrouille = (p) => p.evaluate(() => !!document.querySelector('#lockScreen') && !(window.trame && window.trame.vault && window.trame.vault.unlocked))
  let c = await ctx.newPage(); watch(c, 'C')
  await c.goto(`http://localhost:${PORT}/#note=${encodeURIComponent(id)}`)
  await ouvrirCoffre(c, { reprendre: false })
  await c.waitForSelector('#readOnlyTab')
  // 1) 🔒 dans l'onglet qui écrit (B) : l'onglet en lecture seule (C) se verrouille, sans reprendre l'écriture
  await b.bringToFront()
  await b.click('#lockBtn')
  await b.waitForSelector('#lockScreen', { timeout: 5000 })
  await c.waitForSelector('#lockScreen', { timeout: 5000 })
  await c.waitForTimeout(1500)
  ok(await verrouille(c), "🔒 dans l'onglet qui écrit verrouille aussi l'onglet en lecture seule")
  ok(!(await c.evaluate(() => document.body.textContent.includes('peut maintenant modifier'))), "l'onglet en lecture seule ne reprend pas l'écriture d'un coffre verrouillé")
  // 2) Ctrl+L dans l'onglet en lecture seule : l'onglet qui écrit se verrouille, et ce qu'il venait de taper est enregistré
  await ouvrirCoffre(b, { reprendre: false })
  await b.evaluate((x) => window.trame.open(x), id)
  ok(!(await b.evaluate(() => window.trame.readOnly)), 'B rouvert écrit de nouveau')
  await ouvrirCoffre(c, { reprendre: false })
  await c.waitForSelector('#readOnlyTab')
  await b.bringToFront()
  await b.click('.editor')
  await b.keyboard.press('Control+End')
  await b.keyboard.type(' Tapé juste avant le verrou.')
  await c.bringToFront()
  await c.click('.editor')
  await c.keyboard.press('Control+l')
  await c.waitForSelector('#lockScreen', { timeout: 5000 })
  await b.waitForSelector('#lockScreen', { timeout: 5000 })
  ok(await verrouille(b), "Ctrl+L dans l'onglet en lecture seule verrouille aussi l'onglet qui écrit")
  await c.close(); c = null
  await ouvrirCoffre(b, { reprendre: false })
  const garde = await b.evaluate(async (x) => { const t = window.trame; await t.store.load(); return JSON.stringify(t.store.get(x).doc) }, id)
  ok(garde.includes('Tapé juste avant le verrou.'), 'ce qui était en cours d’enregistrement dans l’onglet verrouillé à distance est gardé')

  // 3) audit 0.3.8 v5 (données C1, sécurité n°1, interface I1) : un dessin ouvert dans l'onglet qui écrit, pas encore
  //    « Terminé », et 🔒 dans l'autre onglet : le dessin est versé dans la note avant que l'onglet se verrouille
  const dessins = (p) => p.evaluate(async (x) => { const t = window.trame; await t.store.load(); let n = 0; const walk = (d) => { if (d?.type === 'drawing') n++; (d?.content || []).forEach(walk) }; walk(t.store.get(x).doc); return n }, id)
  await b.evaluate((x) => window.trame.open(x), id)
  ok(!(await b.evaluate(() => window.trame.readOnly)), 'B écrit')
  const avantDessin = await dessins(b)
  let d = await ctx.newPage(); watch(d, 'D')
  await d.goto(`http://localhost:${PORT}/#note=${encodeURIComponent(id)}`)
  await ouvrirCoffre(d, { reprendre: false })
  await d.waitForSelector('#readOnlyTab')
  await b.bringToFront()
  await b.click('.editor')
  await b.click('button[title^="Dessin / schéma"]')
  await b.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 })
  const fb = b.frames().find((fr) => /legacy\/dessin\.html/.test(fr.url()))
  await fb.waitForSelector('#inkOv.open', { timeout: 10000 })
  await b.waitForTimeout(400)
  await b.keyboard.press('r').catch(() => {})
  await b.mouse.move(400, 300); await b.mouse.down(); await b.mouse.move(600, 420, { steps: 8 }); await b.mouse.up()
  await b.waitForTimeout(300)
  ok(await fb.evaluate(() => window.TrameInk.pending()), 'B : dessin ouvert, pas encore « Terminé »')
  await d.bringToFront()
  await d.click('#lockBtn')
  await d.waitForSelector('#lockScreen', { timeout: 5000 })
  await b.waitForSelector('#lockScreen', { timeout: 8000 })
  await d.close(); d = null
  await ouvrirCoffre(b, { reprendre: false })
  ok(await dessins(b) === avantDessin + 1, 'verrouillage depuis un autre onglet avec un dessin ouvert : le dessin est dans la note')

  ok(!errors.length, 'aucune erreur dans les pages' + (errors.length ? ' : ' + errors.join(' | ') : ''))
} catch (e) {
  console.error(e)
  await (b ?? a).screenshot({ path: 'e2e/out-deux-onglets.png' }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  await srv.close()
}
