// Essai e2e (0.3.8) : « Quoi de neuf » après une mise à jour, une seule fois ; rouvrable par le numéro de version ;
// badge « nouvelle version ». node e2e/nouveautes.mjs (après une fabrication e2e, voir e2e/run.mjs)
import { preview } from 'vite'
import { readFileSync } from 'node:fs'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const version = JSON.parse(readFileSync(`${ROOT}/package.json`, 'utf8')).version
// la fenêtre montre cinq versions au plus : la plus ancienne montrée, et celle d'avant (qu'on « avait »)
const [plusAncienne, avait] = [...readFileSync(`${ROOT}/CHANGELOG.md`, 'utf8').matchAll(/^## (\d+\.\d+\.\d+)\s*$/gm)].map((m) => m[1]).slice(4, 6)
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const quoiDeNeuf = () => page.waitForSelector(`.dlg:has-text("Quoi de neuf dans Trame ${version}")`, { timeout: 4000 }).then(() => true, () => false)
try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  ok(!(await quoiDeNeuf()), 'tout premier lancement : pas de fenêtre')
  ok(await page.evaluate(() => localStorage.getItem('trame-vu')) === version, 'version notée')

  // « mise à jour » depuis la version d'il y a cinq versions
  await page.evaluate((v) => localStorage.setItem('trame-vu', v), avait)
  await page.reload()
  await ouvrirCoffre(page)
  ok(await quoiDeNeuf(), `après une mise à jour : « Quoi de neuf dans Trame ${version} »`)
  const txt = await page.textContent('.dlg')
  ok(txt.includes(`Version ${version}`) && txt.includes('Version ' + plusAncienne) && !txt.includes('Version ' + avait), 'les versions depuis celle qu’on avait, pas avant')
  await page.screenshot({ path: 'e2e/out-nouveautes-1.png' })
  await page.click('.dlg .btn.primary')
  await page.reload()
  await ouvrirCoffre(page)
  ok(!(await quoiDeNeuf()), 'une seule fois')

  // audit 0.3.8 v4 (ci I1) : mise à jour depuis la 0.3.7, qui n'écrit pas trame-vu (coffre déjà là)
  await page.evaluate(() => localStorage.removeItem('trame-vu'))
  await page.reload()
  await ouvrirCoffre(page)
  ok(await quoiDeNeuf(), 'mise à jour depuis la 0.3.7 (sans trame-vu) : « Quoi de neuf » est montré')
  const txt37 = await page.textContent('.dlg')
  ok(txt37.includes(`Version ${version}`) && !txt37.includes('Version 0.3.7'), 'les nouveautés depuis la 0.3.7, pas avant')
  await page.click('.dlg .btn.primary')
  ok(await page.evaluate(() => localStorage.getItem('trame-vu')) === version, 'version notée après la 0.3.7')

  // rouvrable : palette Ctrl+K « /nouveautes »
  await page.keyboard.press('Control+k')
  await page.keyboard.type('/nouveautes')
  await page.waitForTimeout(300)
  await page.keyboard.press('Enter')
  ok(await page.waitForSelector('.dlg:has-text("Nouveautés de Trame")', { timeout: 4000 }).then(() => true, () => false), 'rouvrable depuis Ctrl+K')
  await page.click('.dlg .btn.primary')

  // badge (simulé : une nouvelle version attend)
  const badge = await page.$('#majBadge')
  ok(badge && await badge.isHidden(), 'badge caché tant qu’il n’y a rien')
  await page.evaluate(() => { const b = document.getElementById('majBadge'); b.hidden = false; b.textContent = '⬆ Trame 0.3.9 disponible' })
  await page.screenshot({ path: 'e2e/out-nouveautes-2.png' })

  // prête pendant que Trame est encore verrouillée : proposée dès l'ouverture, pas perdue
  await page.reload()
  await page.waitForSelector('#lockScreen input[type=password]')
  await page.evaluate(() => { window.trame.banner('Une nouvelle version de Trame est prête. ', 'warn') })
  await page.fill('#lockScreen input[type=password]', MDP)
  await page.click('#lockScreen .btn.primary')
  ok(await page.waitForSelector('#banners .banner:has-text("nouvelle version")', { timeout: 20000 }).then(() => true, () => false), 'mise à jour prête avant le mot de passe : proposée une fois Trame ouverte')
  ok(errors.length === 0, 'aucune erreur de page' + (errors.length ? ' : ' + errors.join(' | ') : ''))
  console.log('\nNOUVEAUTÉS OK')
} catch (e) {
  console.error(e.message)
  await page.screenshot({ path: 'e2e/out-nouveautes-echec.png' }).catch(() => undefined)
  process.exitCode = 1
} finally {
  await browser.close()
  await srv.close()
}
