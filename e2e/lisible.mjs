// Essai de bout en bout : ce qui se lisait mal (0.3.14). Case colorée en thème sombre, commentaire au doigt,
// anciennes versions et menu « Aa » au téléphone.   node e2e/lisible.mjs (après build VITE_E2E=1)
import { devices } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const t = (text, marks) => ({ type: 'text', text, ...(marks ? { marks } : {}) })
const p = (...content) => ({ type: 'paragraph', content })
const cell = (background, ...c) => ({ type: 'tableCell', attrs: { background }, content: [p(...c)] })
const DOC = {
  type: 'doc',
  content: [
    p(t('Le routeur a '), t('une sous-interface par VLAN', [{ type: 'comment', attrs: { text: 'À vérifier avec le prof avant jeudi' } }]), t('.')),
    { type: 'table', content: [{ type: 'tableRow', content: [cell('#dcfce7', t('Pastel')), cell('#1e3a8a', t('Foncée')), cell(null, t('Sans fond')), cell('#fef3c7', t('lien', [{ type: 'link', attrs: { href: 'https://example.org' } }]))] }] },
  ],
}
/** Contraste entre le texte d'une case et son fond réel. */
const contrastes = (page) => page.$$eval('.editor td', (tds) => {
  const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map(Number).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const fond = (e) => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/, 0\)$/.test(c)) return c } return 'rgb(255,255,255)' }
  return tds.map((td) => { const a = lum(getComputedStyle(td.querySelector('a') ?? td.querySelector('p')).color), b = lum(fond(td)); return Math.round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) * 10) / 10 })
})
const ouvrir = async (options) => {
  const ctx = await browser.newContext(options)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  await page.evaluate((doc) => {
    const a = window.trame
    a.newNote('Routage')
    a.editor.commands.setContent(doc)
    a.commitEditor()
  }, DOC)
  return page
}
try {
  for (const colorScheme of ['light', 'dark']) {
    const page = await ouvrir({ viewport: { width: 1200, height: 800 }, colorScheme })
    const c = await contrastes(page)
    ok(c.every((x) => x >= 4.5), `cases colorées lisibles (${colorScheme}) : contrastes ${c.join(', ')}`)
    await page.screenshot({ path: `e2e/out-lis-cases-${colorScheme}.png` })
    // souris, note modifiable : un clic place le curseur, sans bulle
    await page.click('.editor .cmt')
    ok(!(await page.$('.cmt-pop')), 'à la souris, en modification : pas de bulle')
    await page.context().close()
  }
  const page = await ouvrir({ ...devices['Pixel 7'], colorScheme: 'dark' })
  const largeur = await page.evaluate(() => innerWidth)
  const dedans = async (sel) => { const b = await page.locator(sel).boundingBox(); return b.x >= 0 && b.x + b.width <= largeur + 1 && b.y >= 0 && b.y + b.height <= (await page.evaluate(() => innerHeight)) + 1 }

  // menu Aa : aucun bouton ne déborde ni n'en recouvre un autre
  await page.tap('.editor p')
  await page.tap('.tb-main [title^="Insérer :"]') // ＋ : tout le reste de la barre
  await page.locator('.tb-aa>button').tap()
  await page.waitForSelector('.aa-menu.open')
  const serre = await page.$$eval('.aa-menu button', (bs) => bs.some((b, i) => { const r = b.getBoundingClientRect(); return b.scrollWidth > b.clientWidth + 1 || r.height < 44 || bs.slice(i + 1).some((x) => { const q = x.getBoundingClientRect(); return r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1 }) }))
  ok(!serre && await dedans('.aa-menu'), 'menu Aa au téléphone : boutons entiers, de 44 px au moins, sans chevauchement')
  await page.screenshot({ path: 'e2e/out-lis-aa.png' })
  await page.locator('.tb-aa>button').tap()

  // commentaire : au doigt, en modification puis en lecture
  await page.tap('.editor .cmt')
  ok((await page.textContent('.cmt-pop p')) === 'À vérifier avec le prof avant jeudi' && await page.isVisible('.cmt-pop .btn'), 'commentaire au doigt : lisible, avec « Modifier »')
  await page.tap('.cmt-x')
  ok(!(await page.$('.cmt-pop')), '× referme le commentaire')
  await page.tap('#editBtn')
  await page.tap('.editor .cmt')
  ok(await dedans('.cmt-pop') && !(await page.$('.cmt-pop .btn')), 'commentaire en lecture : lisible, sans « Modifier »')
  await page.screenshot({ path: 'e2e/out-lis-commentaire.png' })
  await page.tap('#title', { force: true })
  ok(!(await page.$('.cmt-pop')), 'toucher ailleurs referme le commentaire')

  // anciennes versions : l'aperçu a la largeur de l'écran
  await page.evaluate(async () => {
    const a = window.trame
    for (let i = 0; i < 3; i++) { await a.store.snapshot(a.current.id, 'essai ' + i); a.store.update(a.current.id, { title: 'Routage ' + i }); await a.store.flush() }
  })
  await page.tap('#moreBtn')
  await page.getByText('Versions précédentes').tap()
  await page.waitForSelector('.ver-item')
  const apercu = await page.locator('.ver-preview').boundingBox()
  ok(apercu.width > largeur * 0.75 && apercu.height > 250 && await dedans('.ver-preview'), `anciennes versions : aperçu de ${Math.round(apercu.width)} × ${Math.round(apercu.height)} px`)
  await page.screenshot({ path: 'e2e/out-lis-versions.png' })
  ok(!errors.length, 'aucune erreur ' + errors.join(' | '))
  console.log('\nTout est bon.')
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
} finally {
  await browser.close()
  await srv.close()
}
