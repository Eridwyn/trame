// Essai de bout en bout : l'aide (0.3.14).   node e2e/aide.mjs (après build VITE_E2E=1)
//   1. un robot suit chaque guide jusqu'au bout avec « Montre-moi », sur PC et au téléphone ;
//   2. les vrais gestes : mauvais bouton, arrêt et reprise, note changée, guide demandé par le site ;
//   3. le panneau « ? » et la palette, sans connexion ;
//   4. les pages /aide du site.
// node e2e/aide.mjs sans-robot : tout sauf 1.
// node e2e/aide.mjs pc couleur-tableau,nas : seulement ces guides, sur cet appareil (étapes affichées).
import { devices } from '@playwright/test'
import { preview } from 'vite'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
import { writeHelp } from '../scripts/aide.mjs'
import { writeAtelier } from '../scripts/atelier.mjs'

const [appareil, choix] = process.argv.slice(2)
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const GUIDES = readFileSync(join(ROOT, 'src/aide/guided.ts'), 'utf8').match(/'[a-z-]+'/g).map((x) => x.slice(1, -1))
/** Guides qui expliquent seulement pourquoi ce n'est pas possible ici (ranger : sans IA branchée ; avec, voir aide-simulation.mjs). */
const IMPOSSIBLES = { pc: ['fenetres', 'ia-ranger'], tel: ['fenetres', 'ia-ranger', 'fusionner', 'explorateur', 'dossier-entier'] }
/** Suivis ailleurs : avec un vrai point de rendez-vous (partage-direct.mjs), avec un faux Google (aide-simulation.mjs). */
const AILLEURS = ['envoyer-lien', 'lien-drive']

const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const cell = (x) => ({ type: 'tableCell', content: [p(x)] })
const DOC = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Routage' }] },
    p('Le routeur a une sous-interface par VLAN.'),
    { type: 'table', content: [{ type: 'tableRow', content: [cell('VLAN 10'), cell('Compta')] }, { type: 'tableRow', content: [cell('VLAN 20'), cell('Ventes')] }] },
    { type: 'codeBlock', content: [{ type: 'text', text: 'switchport access vlan {vlan}' }] },
    p('Fin.'),
  ],
}
const OPTIONS = { pc: { viewport: { width: 1280, height: 800 } }, tel: devices['Pixel 7'] }

async function ouvrir(d, plus = {}) {
  const ctx = await browser.newContext({ ...OPTIONS[d], ...plus })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(`${d} : ${e.message}`))
  await page.addInitScript(() => { window.print = () => {} })
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  return page
}
const lancer = (page, id) => page.evaluate((x) => { location.hash = '#guide=' + x }, id)
/** Ce que montre le guide : texte, « Étape n sur N », place de la lumière. */
const etat = (page) => page.evaluate(() => {
  const b = document.querySelector('.g-bul')
  if (!b) return null
  const s = document.querySelector('.g-spot'), r = s && !s.hidden ? s.getBoundingClientRect() : null, q = b.getBoundingClientRect()
  return { texte: b.querySelector('.g-tx').textContent, etape: b.querySelector('.g-ba span').textContent, lumiere: r && r.width > 0, dehors: q.left < 0 || q.top < 0 || q.right > innerWidth + 1 || q.bottom > innerHeight + 1 }
})
const attendre = async (page, test, ms = 6000) => {
  const fin = Date.now() + ms
  let s
  do { s = await etat(page); if (s && test(s)) return s; await page.waitForTimeout(100) } while (Date.now() < fin)
  return s
}
const bouton = (page) => page.evaluate(() => [...document.querySelectorAll('.g-ba button')].pop()?.click())

// ------------------------------------------------------------------ 1. le robot
async function robot(d, ids) {
  const page = await ouvrir(d)
  const rates = []
  for (const id of ids) {
    // une note « Routage » neuve, une autre à la corbeille, et l'écran d'accueil
    await page.evaluate((doc) => {
      document.querySelector('.ai-panel:not([hidden]) [aria-label="Fermer l’assistant"]')?.click()
      const a = window.trame
      a.newNote('Jetée'); a.editor.commands.setContent(doc); a.commitEditor(); a.store.update(a.current.id, { trashed: Date.now() })
      a.newNote('Routage'); a.editor.commands.setContent(doc); a.commitEditor()
      a.renderSide(); a.showHome()
    }, DOC)
    await lancer(page, id)
    const vu = []
    let cle = '', fois = 0, fin = null, souci = ''
    while (!souci && !fin) {
      const s = await attendre(page, (x) => (x.lumiere || (!x.etape && !/une seconde/.test(x.texte))) && x.texte + x.etape !== cle, 4000)
      if (!s) { souci = 'plus de bulle'; break }
      // la bulle glisse d'un bouton à l'autre (0,25 s) : on juge sa place une fois arrivée, pas pendant le trajet
      if (s.dehors) { await page.waitForTimeout(400); s.dehors = (await etat(page))?.dehors }
      if (!s.etape) { fin = s.texte; break }
      vu.push(`${s.etape} : ${s.texte}`)
      if (!s.lumiere) souci = 'rien d’éclairé'
      else if (s.dehors) souci = 'bulle hors de l’écran'
      else if (s.texte + s.etape === cle && ++fois > 1) souci = 'bloqué'
      else if (/est caché/.test(s.texte)) souci = 'fenêtre par-dessus'
      cle = s.texte + s.etape
      await bouton(page)
    }
    const possible = !IMPOSSIBLES[d].includes(id)
    if (!souci && /^(Voilà|À toi)/.test(fin) !== possible) souci = 'fin inattendue'
    if (souci) { rates.push(id); await page.screenshot({ path: `e2e/out-aide-${d}-${id}.png` }) }
    if (souci || choix) console.log(`${souci ? '✗' : '✓'} ${d} ${id} ${souci}\n   ${[...vu, fin].join('\n   ')}`)
    await page.evaluate(() => document.querySelector('.g-ba button.p')?.click())
    // l'outil schéma ouvert par le guide : on le referme sans rien garder
    const outil = await page.$('iframe.ink-frame:not([hidden])')
    if (outil) { await (await outil.contentFrame()).click('[data-a=cancel]'); await page.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' }) }
    if (id === 'explorateur') await page.keyboard.press('Escape')
    if (id === 'tableau-bord') await page.click('#home button:has-text("Terminer"), #home button:has-text("✓")').catch(() => {})
    for (let i = 0; i < 4 && await page.$('.overlay'); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(60) }
  }
  await page.context().close()
  return rates
}

// ------------------------------------------------------------------ 2. les vrais gestes
async function gestes() {
  const page = await ouvrir('pc')
  await page.evaluate((doc) => { const a = window.trame; a.newNote('Autre'); a.newNote('Routage'); a.editor.commands.setContent(doc); a.commitEditor() }, DOC)
  await lancer(page, 'couleur-tableau')
  await attendre(page, (s) => /une case/.test(s.texte))
  ok(true, 'note déjà ouverte : le guide commence à la case')
  await page.click('.editor td')
  await attendre(page, (s) => /🎨/.test(s.texte))
  await page.click('#toolbar button[title^="Gras"]')
  ok(/^Celui-là, c’est «\u00a0Gras/.test((await attendre(page, (s) => /Celui-là/.test(s.texte))).texte), 'mauvais bouton : nommé, et le bon reste éclairé')
  await page.click('.cellpal>button')
  await attendre(page, (s) => /Choisis ta couleur/.test(s.texte))
  await page.click('.g-tx') // toucher la bulle ne ferme pas la palette
  ok(await page.isVisible('.cellpal .pal.open'), 'toucher la bulle ne ferme pas le menu ouvert')
  await page.locator('.cellpal .pal.open .pal-sw').nth(2).click()
  ok(/^Voilà/.test((await attendre(page, (s) => /^Voilà/.test(s.texte))).texte) && await page.evaluate(() => JSON.stringify(window.trame.editor.getJSON()).includes('"background":"#')), 'couleur posée, guide terminé')
  await page.screenshot({ path: 'e2e/out-aide-fin.png' })
  await page.click('.g-ba button.p')

  await lancer(page, 'commenter')
  await attendre(page, (s) => /Sélectionne/.test(s.texte))
  await page.click('.side .note-item:has-text("Autre")')
  ok(/changé de note/.test((await attendre(page, (s) => /changé/.test(s.texte))).texte), 'note changée : le guide demande où continuer')
  await page.click('.g-ba button:has-text("Revenir")')
  await attendre(page, (s) => /Sélectionne/.test(s.texte))
  ok(await page.evaluate(() => window.trame.current.title) === 'Routage', '« Revenir à l’autre » rouvre la note')
  await page.click('.g-x')
  await page.click('.g-again button:has-text("Reprendre")')
  ok((await attendre(page, (s) => /Sélectionne/.test(s.texte)))?.lumiere, 'guide arrêté puis repris')
  // une fenêtre s'ouvre par-dessus
  await page.keyboard.press('F1')
  await attendre(page, (s) => /est caché/.test(s.texte))
  await page.click('.g-ba button')
  await attendre(page, (s) => /Sélectionne/.test(s.texte))
  ok(!(await page.$('.overlay')), 'fenêtre par-dessus : le guide propose de la fermer')
  // un écran entier aussi (l'explorateur), qui n'est pas une fenêtre
  await page.click('#xpBtn')
  await attendre(page, (s) => /est caché/.test(s.texte))
  await page.click('.g-ba button')
  ok((await attendre(page, (s) => /Sélectionne/.test(s.texte))).lumiere, 'explorateur par-dessus : pareil')
  await page.keyboard.press('Escape')
  ok(!(await page.$('.g-bul')) && await page.isVisible('.g-again'), 'Échap arrête le guide')

  // « Me guider dans Trame » depuis le site : l'onglet déjà ouvert guide, et un coffre verrouillé attend
  const autre = await page.context().newPage()
  await autre.goto(`http://localhost:${PORT}/#guide=nas`)
  await autre.waitForSelector('.fatal h2')
  ok(/autre onglet/.test(await autre.textContent('.fatal h2')), 'Trame déjà ouverte : le second onglet renvoie vers elle')
  await autre.close()
  ok(/en haut de la liste/.test((await attendre(page, (s) => s.lumiere)).texte), 'et le guide démarre dans le premier')
  await page.click('.g-x')
  await page.click('#lockBtn')
  await page.waitForSelector('#lockScreen')
  await page.goto('about:blank')
  await page.goto(`http://localhost:${PORT}/#guide=nas`)
  await page.waitForSelector('#lockScreen')
  await page.waitForTimeout(800)
  ok(!(await page.$('.g-bul')), 'coffre verrouillé : le guide attend')
  await ouvrirCoffre(page, { reprendre: false })
  ok((await attendre(page, (s) => s.lumiere, 9000))?.lumiere, 'coffre ouvert : le guide démarre')
  await page.context().close()
}

// ------------------------------------------------------------------ 3. le panneau et la palette
async function panneau(d) {
  const page = await ouvrir(d, { colorScheme: d === 'pc' ? 'light' : 'dark' })
  // hors ligne : les images et films du site sont coupés ici, que la machine d'essai ait Internet ou non
  await page.context().route('https://trame.markcha.fr/**', (r) => r.abort())
  await page.evaluate((doc) => { const a = window.trame; a.newNote('Routage'); a.editor.commands.setContent(doc); a.commitEditor() }, DOC)
  if (d === 'tel') await page.tap('#listBtn')
  await page.click('#helpBtn')
  await page.waitForSelector('.help-panel')
  const box = await page.locator('.help-panel').boundingBox()
  ok(Math.round(box.width) === (d === 'pc' ? 440 : await page.evaluate(() => innerWidth)), `${d} : panneau d’aide ${d === 'pc' ? 'à droite' : 'en plein écran'}`)
  await page.screenshot({ path: `e2e/out-aide-panneau-${d}.png` })
  await page.fill('.help-panel input', 'mettre de la couleur dans un tablo')
  ok(/couleur d’un tableau/.test(await page.textContent('.hp-card b')), 'recherche avec une faute : la bonne fiche en premier')
  await page.click('.hp-card [data-topic]')
  await page.waitForSelector('.help-panel h1')
  // le texte reste, sans image cassée
  for (let y = 0; y < 8; y++) { await page.evaluate(() => document.querySelector('.hp-body').scrollBy(0, 500)); await page.waitForTimeout(60) }
  await page.waitForFunction(() => ![...document.querySelectorAll('.hp-body figure img')].some((i) => i.checkVisibility()), null, { timeout: 8000 })
  ok(await page.locator('.hp-body .a-pas li').count() >= 3, 'fiche lisible sans connexion : étapes là, images cachées')
  ok(await page.evaluate(() => { const b = document.querySelector('.hp-body'); return b.scrollWidth <= b.clientWidth + 1 }), 'rien ne dépasse du panneau')
  await page.evaluate(() => document.querySelector('.hp-body').scrollTo(0, 0))
  await page.screenshot({ path: `e2e/out-aide-fiche-${d}.png` })
  await page.click('.help-panel [data-go]')
  ok(!(await page.$('.help-panel')) && (await attendre(page, (s) => s.lumiere)).lumiere, '« Me guider » ferme le panneau et lance le guide')
  await page.screenshot({ path: `e2e/out-aide-guide-${d}.png` })
  await page.click('.g-x')
  if (d === 'pc') {
    await page.click('#paletteBtn')
    await page.fill('.pal-in', 'commenter')
    await page.click('.pal-item.help')
    ok(/Commenter/.test(await page.textContent('.help-panel h1')), 'palette : la fiche se trouve sans « / »')
    await page.keyboard.press('Escape')
    ok(!(await page.$('.help-panel')), 'Échap ferme l’aide')
  }
  await page.context().close()
}

// ------------------------------------------------------------------ 4. le site
async function site() {
  const dist = mkdtempSync(join(tmpdir(), 'trame-aide-'))
  cpSync(join(ROOT, 'site'), dist, { recursive: true })
  const pages = await writeHelp(ROOT, dist, 'https://exemple.test')
  await writeAtelier(ROOT, dist)
  const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.mp4': 'video/mp4' }
  const http = createServer((q, r) => {
    const u = decodeURIComponent(new URL(q.url, 'http://x').pathname)
    const f = [u, u + '.html'].map((x) => join(dist, x)).find((x) => extname(x) && existsSync(x))
    r.writeHead(f ? 200 : 404, { 'Content-Type': TYPES[extname(f ?? '')] ?? 'application/octet-stream' })
    r.end(f ? readFileSync(f) : '')
  }).listen(PORT + 1)
  const base = `http://localhost:${PORT + 1}`
  try {
    for (const d of ['pc', 'tel']) {
      const page = await (await browser.newContext({ ...OPTIONS[d] })).newPage()
      await page.addInitScript(() => localStorage.removeItem('trame-barre')) // posée par launch() : ici, un vrai nouveau venu
      const soucis = []
      page.on('pageerror', (e) => soucis.push(e.message))
      page.on('console', (m) => { if (m.type() === 'error' && !/icon\.svg/.test(m.location().url)) soucis.push(m.text()) })
      page.on('response', (r) => { if (r.status() >= 400 && !/favicon|icon\.svg/.test(r.url())) soucis.push(r.status() + ' ' + r.url()) })
      for (const x of pages) {
        await page.goto(`${base}/${x}`)
        const large = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        if (large > 1) soucis.push(`${x} dépasse de ${large} px`)
        if (await page.locator('h1').count() !== 1) soucis.push(`${x} : un titre et un seul attendu`)
      }
      await page.goto(`${base}/aide`)
      await page.fill('#q', 'drive')
      await page.waitForFunction(() => /Drive/.test(document.querySelector('#found a')?.textContent ?? ''))
      await page.click('#found a')
      await page.waitForURL(/\/aide\/.+/)
      ok(await page.isVisible('.a-gd[href^="/app/#guide="]'), `site (${d}) : recherche, fiche et « Me guider dans Trame »`)
      ok(await page.isVisible(d === 'pc' ? '.a-dev.a-pc' : '.a-dev.a-tel') && !(await page.isVisible(d === 'pc' ? '.a-dev.a-tel' : '.a-dev.a-pc')), `site (${d}) : la fiche montre l’appareil de la personne`)
      // l'accueil ne renvoie plus vers l'appli : il propose « Ouvrir mon carnet » à qui s'en sert déjà
      const boutons = () => page.$$eval('.hero .ctas a', (l) => l.filter((x) => x.checkVisibility()).map((x) => x.textContent.trim()))
      await page.goto(`${base}/index.html`)
      ok((await boutons())[0] === 'Télécharger pour Windows', `site (${d}) : nouveau venu, le téléchargement d’abord`)
      await page.evaluate(() => localStorage.setItem('trame-last', 'x'))
      await page.reload()
      ok(/index\.html$/.test(page.url()) && (await boutons())[0] === 'Ouvrir mon carnet', `site (${d}) : déjà utilisée, l’accueil reste affiché avec « Ouvrir mon carnet »`)
      // la grande fenêtre à essayer : le vrai contrôle d'adresses, le vrai chiffrement, et la mosaïque qui s'ouvre
      await page.click('#t-schema')
      await page.click('#s-double')
      ok(/bon réseau/.test(await page.textContent('#s-alerte')) && /192\.168\.30\.11/.test(await page.textContent('#s-config')), `site (${d}) : accueil, le schéma repère l’adresse fautive et réécrit la config`)
      await page.click('#s-corriger')
      ok(/Tout est bon/.test(await page.textContent('#s-alerte')) && /192\.168\.10\.11/.test(await page.textContent('#s-config')), `site (${d}) : accueil, l’erreur du schéma se corrige en un clic`)
      await page.click('#s-plan [aria-label="PC-01"]')
      ok(/192\.168\.10\.254/.test(await page.textContent('#s-plan .netfiche')), `site (${d}) : accueil, toucher un équipement montre sa fiche`)
      await page.click('#s-modes [data-m="trajet"]')
      await page.waitForFunction(() => /Oui, ça passe/.test(document.querySelector('#s-dit').textContent), null, { timeout: 8000 })
      await page.click('#s-modes [data-m="coupe"]')
      await page.click('#s-plan [aria-label="SW1"]')
      ok(/touchées/.test(await page.textContent('#s-dit')), `site (${d}) : accueil, couper le switch dit qui est touché`)
      await page.click('#t-coffre')
      await page.fill('#k-clair', 'bonjour')
      await page.waitForFunction(() => /^[\w+/=]{100,}$/.test(document.querySelector('#k-chiffre').textContent))
      for (const t of ['commande', 'partage', 'ia', 'aide']) { await page.click('#t-' + t); await page.waitForSelector('#sc-' + t, { state: 'visible' }) }
      // la pile : une languette sort sa fiche, un geste lance celle du dessus, les 16 languettes restent touchables
      const devant = () => page.locator('.fiche.devant .languette').textContent()
      await page.evaluate(() => scrollTo({ top: document.querySelector('.pile').getBoundingClientRect().top + scrollY - 80, behavior: 'instant' }))
      await page.waitForTimeout(800)
      const cachees = await page.$$eval('.languette', (l) => l.filter((b) => { const r = b.getBoundingClientRect(); return !b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 14)) }).map((b) => b.textContent))
      ok(!cachees.length, `site (${d}) : pile, les 16 languettes dépassent ${cachees.join(', ')}`)
      await page.click('.fiche:nth-child(7) .languette', { position: { x: 30, y: 14 } })
      ok(/Graphe/.test(await devant()), `site (${d}) : pile, une languette amène sa fiche devant`)
      await page.waitForTimeout(900)
      const r = await page.locator('.fiche.devant .corps').boundingBox()
      await page.mouse.move(r.x + r.width / 2, r.y + 60)
      await page.mouse.down(); await page.mouse.move(r.x + r.width / 2 - 150, r.y + 64, { steps: 5 }); await page.mouse.up()
      ok(/Clavier/.test(await devant()), `site (${d}) : pile, la fiche lancée passe dessous`)
      await page.focus('.devant .languette'); await page.keyboard.press('ArrowRight')
      ok(/Partage/.test(await devant()) && await page.evaluate(() => document.activeElement === document.querySelector('.devant .languette') && document.querySelectorAll('.fiche .corps:not([inert])').length === 1), `site (${d}) : pile, au clavier, et seule la fiche du dessus se lit`)
      await page.waitForTimeout(900)
      const haut = await page.evaluate(() => document.documentElement.scrollHeight / innerHeight)
      ok(haut < 6 && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `site (${d}) : accueil court (${haut.toFixed(1)} écrans) et rien ne dépasse`)
      ok(!soucis.length, `site (${d}) : ${pages.length} pages sans erreur ni débordement ${soucis.slice(0, 5).join(' | ')}`)
      await page.context().close()
    }
  } finally { http.close(); rmSync(dist, { recursive: true, force: true }) }
}

try {
  if (choix) await robot(appareil, choix.split(','))
  else {
    if (appareil !== 'sans-robot') {
      // le dessin s'ouvre en plein écran : en dernier
      const ouvreDessin = (x) => /schema|^(simuler|dossier-technique|verifier-ip)$/.test(x), ids = GUIDES.filter((x) => !AILLEURS.includes(x)).sort((a, b) => ouvreDessin(a) - ouvreDessin(b))
      const [pc, tel] = await Promise.all([robot('pc', ids), robot('tel', ids)])
      ok(!pc.length && !tel.length, `${ids.length} guides suivis jusqu’au bout, sur PC et au téléphone ${[...pc, ...tel].join(', ')}`)
    }
    await gestes()
    await panneau('pc')
    await panneau('tel')
    await site()
    ok(!errors.length, 'aucune erreur de page ' + errors.join(' | '))
  }
  console.log('\nAIDE OK')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await browser.close()
  await srv.close()
}
