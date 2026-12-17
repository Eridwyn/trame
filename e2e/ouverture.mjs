// Ouvrir une note ne la modifie pas : node e2e/ouverture.mjs (après une fabrication e2e, voir e2e/run.mjs)
// Notes importées (documents « bruts », pas encore passés par l'éditeur) puis ouvertes, quittées, rouvertes,
// passées en lecture / écriture : la date « modifiée », l'historique et la synchro ne doivent pas bouger.
// Une vraie frappe, elle, change la date.
import { preview } from 'vite'
import { ouvrirCoffre, reglage } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
/** date, nombre de versions et « à enregistrer » de chaque note */
const etat = () => page.evaluate(async () => {
  const s = window.trame.store
  await s.flush()
  const out = {}
  for (const n of s.notes.values()) out[n.title] = { updated: n.updated, versions: (await s.versions(n.id)).length, dirty: s.isDirty(n.id) }
  return out
})
try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  await page.waitForSelector('#homeBtn')
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), reglage(page, '#importBtn')])
  await fc.setFiles('e2e/sample-backup.json')
  await page.waitForSelector('.dlg.wide')
  await page.click('.dlg.wide .btn.primary')
  await page.waitForTimeout(1500)
  const avant = await etat()
  const titres = Object.keys(avant)
  ok(titres.length >= 3, `${titres.length} notes importées`)
  await page.waitForTimeout(50)

  // ouvrir chaque note, aller-retour entre notes, tableau de bord, lecture seule ↔ modifiable
  for (const t of titres) {
    await page.click(`.note-item:has-text("${t}")`)
    await page.waitForTimeout(400)
    await page.click('.editor')
    await page.waitForTimeout(100)
  }
  await page.click(`.note-item:has-text("${titres[0]}")`)
  await page.waitForTimeout(200)
  await page.evaluate(() => { const a = window.trame; a.applyEditable(); a.setEditing(true); a.setEditing(false); a.applyEditable() })
  await page.click('#homeBtn').catch(() => {})
  await page.waitForTimeout(300)
  await page.click(`.note-item:has-text("${titres[1]}")`)
  await page.waitForTimeout(1500) // plus que le délai d'enregistrement
  const apres = await etat()
  for (const t of titres) {
    ok(apres[t].updated === avant[t].updated, `« ${t} » : date « modifiée » inchangée après ouverture`)
    ok(apres[t].versions === avant[t].versions, `« ${t} » : aucune version d'historique en plus`)
    ok(!apres[t].dirty, `« ${t} » : rien à enregistrer ni à synchroniser`)
  }

  // une vraie frappe compte toujours
  await page.click('.editor')
  await page.keyboard.press('End')
  await page.keyboard.type(' ajout')
  await page.waitForTimeout(1500)
  const fin = await etat()
  ok(fin[titres[1]].updated > avant[titres[1]].updated, 'une vraie modification change la date')
  ok(!errors.length, 'aucune erreur dans la page' + (errors.length ? ' : ' + errors.join(' | ') : ''))
} catch (e) {
  console.error(e)
  await page.screenshot({ path: 'e2e/out-ouverture.png' }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  await srv.close()
}
