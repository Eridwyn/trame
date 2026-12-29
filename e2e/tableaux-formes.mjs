// Un tableau montré autrement (fiches, par état, calendrier, graphique, organigramme), dans la vraie application :
// node e2e/tableaux-formes.mjs (après build VITE_E2E=1)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const same = (a, e, m) => ok(JSON.stringify(a) === JSON.stringify(e), `${m}${JSON.stringify(a) === JSON.stringify(e) ? '' : ` : ${JSON.stringify(a)} au lieu de ${JSON.stringify(e)}`}`)
const cell = (t, head) => ({ type: head ? 'tableHeader' : 'tableCell', content: [{ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] }] })
const table = (rows, cls = 'tr2') => ({ type: 'table', attrs: { cls }, content: rows.map((r, i) => ({ type: 'tableRow', content: r.map((t) => cell(t, !i)) })) })
const P = { type: 'paragraph' }
const show = (p, ...content) => p.evaluate((c) => { const e = window.trame.editor; e.commands.setContent({ type: 'doc', content: c }, { emitUpdate: true }); e.commands.blur() }, content)
const texts = (p) => p.evaluate(() => { let T = null; window.trame.editor.state.doc.descendants((x) => { if (x.type.name === 'table') { T ??= []; if (!T.length) x.forEach((r) => { const L = []; r.forEach((c) => L.push(c.textContent)); T.push(L) }) } return true }); return T })
const cls = (p) => p.evaluate(() => { let c = null; window.trame.editor.state.doc.descendants((x) => { if (x.type.name === 'table') c ??= x.attrs.cls; return true }); return c })
const shapes = (p) => p.locator('.tr-foot .tv-seg button').allTextContents()
const go = async (p, name) => { await p.locator('.tr-foot .tv-seg button', { hasText: name }).first().click(); await p.waitForTimeout(450) }
const undo = (p) => p.evaluate(() => { window.trame.editor.commands.undo() })
async function open(p) {
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.evaluate(() => document.querySelector('#newNote')?.click())
  await p.waitForSelector('.ProseMirror')
  await p.fill('#title', 'Formes')
}
const drag = async (p, from, to) => {
  const a = await from.boundingBox(), z = await to.boundingBox()
  await p.mouse.move(a.x + a.width - 45, a.y + a.height - 5); await p.mouse.down(); await p.mouse.move(a.x + a.width, a.y + 30, { steps: 4 }); await p.mouse.move(z.x + z.width / 2, z.y + z.height / 2, { steps: 6 }); await p.waitForTimeout(60); await p.mouse.up(); await p.waitForTimeout(450)
}
const day = (n) => { const d = new Date(); d.setDate(15); d.setMonth(d.getMonth() + 1); d.setDate(n); return `${String(n).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` }
const TASKS = [['Tâche', 'Qui', 'Pour le', 'État'], ['Tirer les câbles', 'Karim Benali', day(12), 'À faire'], ['Configurer le switch', 'Léa Martin', day(14), 'En cours'], ['Étiqueter la baie', 'Karim Benali', '', 'Fait']]
const LAMPS = [['Projecteur', 'Prix', 'Luminosité', 'Garantie', 'Avis'], ['Epson EB-W51', '449', '4000 lumens', '2 ans', 'Très lumineux'], ['BenQ MW560', '420', '4000 lumens', '3 ans', 'Bon rapport'], ['Optoma HD146X', '599', '3600 lumens', '1 an', 'Cinéma'], ['ViewSonic PA503W', '389', '3800 lumens', '3 ans', '']]
const TEAM = [['Nom', 'Poste', 'Rattaché à'], ['Nadia Roux', 'Directrice', ''], ['Léa Martin', 'Réseau', 'Nadia Roux'], ['Karim Benali', 'Support', 'Nadia Roux'], ['Tom Petit', 'Alternant', 'Léa Martin']]
const POWER = [['Date', 'Consommation'], ['01/09/2026', '212 kWh'], ['01/10/2026', '240 kWh'], ['01/11/2026', '310 kWh'], ['01/12/2026', '355 kWh'], ['01/01/2027', '342 kWh']]

try {
  const c = await b.newContext({ viewport: { width: 1360, height: 950 } })
  const p = await c.newPage()
  await open(p)

  // ---------- seulement les formes qui vont au tableau
  await show(p, table([['Pays', 'Capitale'], ['France', 'Paris'], ['Italie', 'Rome']]), P)
  same(await shapes(p), [], 'un petit tableau de texte : rien de plus sous le tableau')
  await show(p, table(TASKS, null), P)
  same(await shapes(p), [], 'ancien tableau : rien de plus')
  await show(p, table([['Équipement', 'Adresse IP', 'Date'], ['PC-1', '192.168.1.1/24', day(3)], ['PC-2', '192.168.1.2/24', day(4)]]), P)
  same(await shapes(p), ['Tableau', 'Les deux', 'Schéma'], 'tableau de réseau : ni fiches, ni calendrier')
  await show(p, table(TASKS), P)
  same(await shapes(p), ['Tableau', 'Fiches', 'Par état', 'Calendrier'], 'liste de tâches : fiches, par état, calendrier')

  // ---------- par état
  await go(p, 'Par état')
  await p.screenshot({ path: 'e2e/out-formes-etat.png' })
  same(await p.locator('.tv-lane').evaluateAll((L) => L.map((l) => [l.dataset.state, l.querySelectorAll('.tv-item').length])), [['À faire', 1], ['En cours', 1], ['Fait', 1]], 'une colonne par état')
  ok(!(await p.locator('.ProseMirror table').isVisible()), 'le tableau n’est plus montré en double')
  same(await texts(p), TASKS, 'le texte du tableau n’a pas changé')
  await drag(p, p.locator('.tv-item').first(), p.locator('.tv-lane').nth(1))
  same((await texts(p))[1][3], 'En cours', 'carte tirée dans « En cours » : la case État change')
  await p.locator('.tv-item', { hasText: 'Tirer' }).locator('.tv-move').click()
  await p.locator('.ctxmenu button', { hasText: 'Fait' }).click()
  same((await texts(p))[1][3], 'Fait', 'le menu de la carte change aussi l’état')
  await undo(p); await undo(p)
  same(await texts(p), TASKS, 'Ctrl+Z rend les deux gestes, un par un')
  same(await p.locator('.tv-lane').count(), 3, 'et la forme reste « Par état »')

  // ---------- écrire sur place
  await p.locator('.tv-item .tv-val', { hasText: 'Tirer les câbles' }).click()
  await p.keyboard.press('Control+A'); await p.keyboard.type('Tirer 12 câbles'); await p.keyboard.press('Enter')
  same((await texts(p))[1][0], 'Tirer 12 câbles', 'écrire dans une carte écrit dans la case')
  await p.locator('.tv-item .tv-val', { hasText: '12 câbles' }).click()
  await p.keyboard.type('zzz'); await p.keyboard.press('Escape')
  same((await texts(p))[1][0], 'Tirer 12 câbles', 'Échap abandonne')
  await undo(p)

  // ---------- fiches
  await go(p, 'Fiches')
  await p.screenshot({ path: 'e2e/out-formes-fiches.png' })
  same(await p.locator('.tv-card').count(), 3, 'une fiche par ligne')
  ok(/vue-fic/.test(await cls(p)), 'la forme choisie est gardée avec la note')
  await p.locator('.tv-card').first().locator('dd').first().locator('.tv-val').click()
  await p.locator('.ctxmenu button', { hasText: 'Léa' }).click()
  same((await texts(p))[1][1], 'Léa Martin', 'une personne se choisit dans la liste')
  await undo(p)

  // ---------- calendrier
  await go(p, 'Calendrier')
  await p.screenshot({ path: 'e2e/out-formes-calendrier.png' })
  same(await p.locator('.tv-month .tv-event').count(), 2, 'les deux dates sont dans le mois montré')
  ok(await p.locator('.tv-cal>.tv-event', { hasText: 'Étiqueter' }).isVisible(), 'ce qui n’a pas de date reste visible')
  await drag(p, p.locator('.tv-event', { hasText: 'Tirer' }), p.locator('.tv-cell:not(.tv-out)').nth(19))
  same((await texts(p))[1][2], day(20), 'tirer sur un autre jour change la date')
  await undo(p)
  const month = await p.locator('.tv-title b').textContent()
  await p.locator('.tv-turn').last().click()
  ok(await p.locator('.tv-title b').textContent() !== month, 'mois suivant')

  // ---------- le curseur n'entre jamais dans un tableau caché
  await p.locator('.ProseMirror>p').last().click(); await p.keyboard.type('après')
  await p.keyboard.press('Home'); await p.keyboard.press('ArrowUp'); await p.keyboard.type('X')
  same(await texts(p), TASKS, 'les flèches et la frappe ne vont pas dans les cases cachées')
  await p.keyboard.press('Home'); await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace')
  same(await texts(p), TASKS, 'Effacer juste après non plus')
  await go(p, 'Tableau')
  ok(await p.locator('.ProseMirror table').isVisible(), 'retour au tableau')

  // ---------- graphiques
  await show(p, table(LAMPS), P)
  same(await shapes(p), ['Tableau', 'Fiches', 'Graphique'], 'des mesures : un graphique')
  await go(p, 'Graphique')
  await p.waitForTimeout(500)
  await p.screenshot({ path: 'e2e/out-formes-croise.png' })
  same(await p.locator('.tv-dot').count(), 4, 'croisé : un point par ligne')
  const said = (await p.locator('.tv-best').textContent()).replace(/\u00a0/g, ' ')
  ok(said.startsWith('Meilleur rapport : ViewSonic PA503W') && said.includes('lumens par euro'), 'meilleur rapport écrit en clair : ' + said)
  await p.locator('.tv-caption select').first().selectOption({ label: 'Garantie' })
  await p.waitForTimeout(450)
  ok(/graph\.xy\.prix\.garantie/.test(await cls(p)), 'les colonnes à croiser se choisissent, et se gardent')
  const dot = await p.locator('.tv-dot').first().boundingBox()
  await p.mouse.move(dot.x + 5, dot.y + 5)
  ok((await p.locator('.tv-tip').textContent()).includes('Prix'), 'la bulle dit les valeurs du point')
  await p.locator('.tv-chart .tv-seg button', { hasText: 'Barres' }).click()
  await p.waitForTimeout(700)
  await p.screenshot({ path: 'e2e/out-formes-barres.png' })
  ok(!(await p.locator('.ProseMirror table').isVisible()), 'changer un réglage ne fait pas revenir le tableau')
  same(await p.locator('.tv-figure').count(), 3, 'barres : un graphique par mesure')
  const over = await p.evaluate(() => [...document.querySelectorAll('.tv-bar')].filter((x) => x.scrollWidth > x.clientWidth + 1).length)
  same(over, 0, 'aucun nombre ne sort de son graphique')
  await show(p, table(POWER), P)
  await go(p, 'Graphique')
  await p.waitForTimeout(500)
  await p.screenshot({ path: 'e2e/out-formes-courbe.png' })
  same(await p.locator('.tv-line').count(), 1, 'des dates : une courbe')

  // ---------- organigramme
  await show(p, table(TEAM), P)
  await go(p, 'Organigramme')
  await p.screenshot({ path: 'e2e/out-formes-organigramme.png' })
  same(await p.locator('.tv-tree ul ul ul .tv-node').count(), 1, 'trois étages')
  await drag(p, p.locator('.tv-node', { hasText: 'Tom' }), p.locator('.tv-node', { hasText: 'Karim' }))
  same((await texts(p))[4][2], 'Karim Benali', 'tirer une personne sur une autre la rattache')
  await drag(p, p.locator('.tv-node', { hasText: 'Karim' }), p.locator('.tv-node', { hasText: 'Tom' }))
  same((await texts(p))[3][2], 'Nadia Roux', 'jamais sous quelqu’un qui dépend d’elle')

  // ---------- le fil part aussi d'une fiche
  await p.evaluate(async (d) => { window.trame.store.create('Général', 'Devis', d); await window.trame.store.flush() }, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Epson EB-W51 : 449 €' }] }] })
  await show(p, table(LAMPS, 'tr2 vue-fic'), P)
  await p.locator('.tv-card').first().locator('.tv-price .tv-val').click()
  await p.keyboard.press('Control+A'); await p.keyboard.type('479'); await p.keyboard.press('Enter')
  await p.waitForSelector('.fil-panel', { timeout: 8000 })
  ok((await p.locator('.fil-panel').last().textContent()).includes('Devis'), 'un prix changé dans une fiche : le fil montre l’autre note')
  await p.keyboard.press('Escape'); await p.waitForTimeout(400)

  // ---------- note en lecture seule
  await p.evaluate(() => window.trame.editor.setEditable(false))
  same(await p.locator('.tv-seg:visible').count(), 0, 'lecture seule : pas de choix de forme')
  await p.evaluate(() => window.trame.editor.setEditable(true))

  // ---------- téléphone
  const t = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true })
  const q = await t.newPage()
  await open(q)
  await show(q, table(TASKS), P)
  for (const [name, file] of [['Par état', 'etat'], ['Calendrier', 'calendrier'], ['Fiches', 'fiches']]) {
    await go(q, name)
    await q.screenshot({ path: `e2e/out-formes-tel-${file}.png` })
    ok(await q.evaluate(() => { const s = document.querySelector('.ProseMirror').closest('.scroll') ?? document.documentElement; return s.scrollWidth <= s.clientWidth + 1 }), `téléphone, ${name} : rien ne dépasse de l’écran`)
  }
  await show(q, table(LAMPS), P)
  await go(q, 'Graphique'); await q.waitForTimeout(500)
  await q.screenshot({ path: 'e2e/out-formes-tel-croise.png' })
  await show(q, table(TASKS, 'tr2 vue-etat'), P)
  await q.locator('.tv-item .tv-move').first().tap()
  await q.locator('.ctxmenu button', { hasText: 'En cours' }).tap()
  same((await texts(q))[1][3], 'En cours', 'téléphone : changer d’état par le menu de la carte')

  same(errors, [], 'aucune erreur dans la page')
} finally { await b.close(); await srv.close() }
