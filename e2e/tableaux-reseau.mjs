// Tableau d'adressage : valeur suivante en gris (Tab, ou toucher), « N à vérifier » et sa correction, coin tiré au
// doigt qui remplit, dans la vraie application : node e2e/tableaux-reseau.mjs (après build VITE_E2E=1)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const same = (a, e, m) => ok(JSON.stringify(a) === JSON.stringify(e), `${m}${JSON.stringify(a) === JSON.stringify(e) ? '' : ` : ${JSON.stringify(a)} au lieu de ${JSON.stringify(e)}`}`)
const table = (rows, cls = 'tr2') => ({ type: 'table', attrs: { cls }, content: rows.map((r, i) => ({ type: 'tableRow', content: r.map((t) => ({ type: i ? 'tableCell' : 'tableHeader', content: [{ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] }] })) })) })
const show = (p, ...content) => p.evaluate((c) => { const e = window.trame.editor; e.commands.setContent({ type: 'doc', content: c }, { emitUpdate: true }); e.commands.blur() }, content)
const texts = (p) => p.evaluate(() => { let T = null; window.trame.editor.state.doc.descendants((x) => { if (x.type.name === 'table') { T ??= []; if (!T.length) x.forEach((r) => { const L = []; r.forEach((c) => L.push(c.textContent)); T.push(L) }) } return true }); return T })
const at = (p, r, c) => p.locator('.ProseMirror table').first().locator('tr').nth(r).locator('td,th').nth(c)
async function open(p) {
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.evaluate(() => window.trame.newNote('Baie'))
  await p.waitForSelector('.ProseMirror')
}
const H = ['Équipement', 'Adresse IP', 'Port', 'VLAN'], E = ['', '', '', '']
const NET = [H, ['SRV-1', '192.168.10.11/24', 'Gi0/1', '10'], ['PC-01', '192.168.10.20/24', 'Gi0/2', '10'], ['PC-02', '192.168.10.11/24', 'Gi0/3', '10'], E, E]
const NEXT = { type: 'paragraph' }

try {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 850 } }), p = await ctx.newPage()
  await open(p)
  await show(p, table(NET), NEXT)
  same(await p.locator('[data-next]').count(), 0, 'rien en gris tant qu’on n’est pas dans une case vide')
  await at(p, 4, 0).click()
  same(await p.locator('[data-next]').getAttribute('data-next'), 'PC-03', 'case vide : la suite est proposée')
  same((await texts(p))[4], E, 'proposée, pas écrite')
  await p.screenshot({ path: 'e2e/out-tableaux-reseau.png' })
  for (let i = 0; i < 4; i++) await p.keyboard.press('Tab')
  same((await texts(p))[4], ['PC-03', '192.168.10.12/24', 'Gi0/4', '10'], 'quatre fois Tab : la ligne est remplie')
  await p.keyboard.type('NAS-1'); await p.keyboard.press('Tab')
  same((await texts(p))[5][0], 'NAS-1', 'écrire autre chose remplace la proposition')
  await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Enter')
  ok((await texts(p)).slice(5).every((r) => !r[1]), 'Maj+Tab et Entrée n’écrivent rien')

  const check = p.locator('.tr-foot .tr-check')
  same(await check.textContent(), '1 à vérifier', 'adresse en double')
  same(await p.locator('.tr-bad').count(), 1, 'la case est repérée')
  await check.click()
  ok((await p.locator('.tr-checks').textContent()).startsWith('PC-02 et SRV-1 ont la même adresse'), 'la liste dit laquelle')
  await p.screenshot({ path: 'e2e/out-tableaux-reseau2.png' })
  await p.keyboard.press('Escape')
  same(await p.locator('.tr-checks').count(), 0, 'Échap ferme')
  await check.click(); await p.locator('.tr-checks .btn').click()
  same([(await texts(p))[3][1], await check.count(), await p.locator('.tr-checks').count()], ['192.168.10.13/24', 0, 0], 'corrigé en un clic')
  await p.locator('.toast-act').click()
  same((await texts(p))[3][1], '192.168.10.11/24', 'Annuler la remet')

  await show(p, table([['Prix', 'Article'], ['10', 'Câble'], ['11', 'Souris'], ['', '']]), NEXT)
  await at(p, 3, 0).click()
  same([await p.locator('[data-next]').count(), await p.locator('.tr-check').count()], [0, 0], 'tableau ordinaire : rien')
  await show(p, table(NET, null), NEXT); await at(p, 4, 0).click()
  same([await p.locator('[data-next]').count(), await p.locator('.tr-check').count()], [0, 0], 'ancien tableau : rien')
  await ctx.close()

  const ct = await b.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }), t = await ct.newPage()
  await open(t); await t.evaluate(() => window.trame.setEditing(true))
  await show(t, table(NET), NEXT)
  await at(t, 4, 0).tap(); await t.waitForTimeout(150)
  await t.screenshot({ path: 'e2e/out-tableaux-reseau-tel.png' })
  same((await texts(t))[4][0], '', 'téléphone : le premier toucher n’écrit rien')
  await at(t, 4, 0).tap(); await t.waitForTimeout(150)
  same((await texts(t))[4][0], 'PC-03', 'toucher encore écrit la valeur')
  await at(t, 5, 0).tap(); await t.waitForTimeout(150)
  same((await texts(t))[5][0], 'PC-04', 'et passe à la case du dessous')

  // le coin, au doigt
  await show(t, table(NET), NEXT)
  await at(t, 2, 1).tap(); await t.waitForTimeout(200)
  const cdp = await ct.newCDPSession(t), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  const pull = async (r, to) => {
    await at(t, r, 1).tap(); await t.waitForTimeout(200)
    const q = await t.locator('.tr-corner').boundingBox(), z = await at(t, to, 1).boundingBox(), x = q.x + q.width / 2, y = q.y + q.height / 2, y2 = z.y + z.height / 2 + 8
    await touch('touchStart', x, y); for (let i = 1; i <= 6; i++) { await touch('touchMove', x, y + ((y2 - y) * i) / 6); await t.waitForTimeout(20) } await touch('touchEnd'); await t.waitForTimeout(200)
  }
  await pull(3, 5)
  same((await texts(t)).slice(4).map((r) => r[1]), ['192.168.10.12/24', '192.168.10.13/24'], 'tirer le coin sur des cases vides les remplit')
  const before = await texts(t)
  await pull(1, 3)
  same(await texts(t), before, 'sur des cases déjà remplies, il ne fait que les choisir')
  // le menu de la colonne le propose en toutes lettres
  await show(t, table(NET), NEXT)
  await at(t, 0, 1).tap(); await t.waitForTimeout(200); await t.locator('.tr-title').tap(); await t.waitForTimeout(200)
  await t.screenshot({ path: 'e2e/out-tableaux-reseau-tel2.png' })
  await t.locator('.ctxmenu button', { hasText: 'Remplir en dessous : 192.168.10.12/24' }).tap(); await t.waitForTimeout(150)
  same((await texts(t)).slice(4).map((r) => r[1]), ['192.168.10.12/24', '192.168.10.13/24'], 'menu de la colonne : Remplir en dessous')
  await t.evaluate(() => window.trame.editor.commands.blur())
  await at(t, 0, 3).tap(); await t.waitForTimeout(200); await t.locator('.tr-title').tap(); await t.waitForTimeout(150)
  await t.locator('.ctxmenu button', { hasText: 'Trier les lignes du plus grand' }).tap(); await t.waitForTimeout(150)
  same((await texts(t)).map((r) => r[0]), ['Équipement', 'SRV-1', 'PC-01', 'PC-02', '', ''], 'trier au doigt : à égalité, l’ordre reste')
  await at(t, 0, 1).tap(); await t.waitForTimeout(200); await t.locator('.tr-title').tap(); await t.waitForTimeout(150)
  await t.locator('.ctxmenu button', { hasText: 'Trier les lignes du plus grand' }).tap(); await t.waitForTimeout(150)
  same((await texts(t))[1][1], '192.168.10.20/24', 'trier au doigt : la plus grande adresse en premier')
  await ct.close()
  if (errors.length) throw new Error('erreurs de page : ' + errors.join(' | '))
  console.log('TABLEAUX RESEAU OK')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await b.close(); await srv.close() }
