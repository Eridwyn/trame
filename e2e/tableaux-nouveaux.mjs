// Nouveau tableau, dans la vraie application : colonnes réglées par leur titre, tri, filtre, déplacement, suites, largeur,
// Entrée, collage, anciens tableaux laissés tels quels, téléphone : node e2e/tableaux-nouveaux.mjs (après build VITE_E2E=1)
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
/** textes ÉCRITS d'un tableau (pas ceux qui s'affichent) */
const texts = (p, n = 0) => p.evaluate((n) => { const T = []; window.trame.editor.state.doc.descendants((x) => { if (x.type.name === 'table') { const R = []; x.forEach((r) => { const L = []; r.forEach((c) => L.push(c.textBetween(0, c.content.size, '\n'))); R.push(L) }); T.push(R); return false } return true }); return T[n] }, n)
const cls = (p) => p.evaluate(() => { let c = null; window.trame.editor.state.doc.descendants((x) => { if (x.type.name === 'table') c ??= x.attrs.cls; return true }); return c })
const at = (p, r, c, t = 0) => p.locator('.ProseMirror table').nth(t).locator('tr').nth(r).locator('td,th').nth(c)
const undo = (p) => p.evaluate(() => { window.trame.editor.commands.undo() })
const item = (p, name) => p.locator('.ctxmenu button', { hasText: name }).first().click()
async function drag(p, from, dx, dy) {
  const q = await from.boundingBox()
  const x = q.x + q.width / 2, y = q.y + q.height / 2
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await p.mouse.move(x + dx, y + dy, { steps: 4 }); await p.mouse.up()
  await p.waitForTimeout(80)
}
const paste = (p, data) => p.evaluate((data) => { const dt = new DataTransfer(); for (const [k, v] of Object.entries(data)) dt.setData(k, v); document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) }, data)
const alt = (p, r, c) => at(p, r, c).locator('p').getAttribute('data-alt').then((x) => x?.replace(/\u00a0/g, ' '))
async function open(p) {
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.evaluate(() => document.querySelector('#newNote')?.click())
  await p.waitForSelector('.ProseMirror')
  await p.fill('#title', 'Tableaux')
}
const SHOP = [['Article', 'Prix', 'Qté', 'Pour le', 'État', 'Qui'], ['Câble', '12,5', '4', '14/01/2027', 'À faire', 'Karim Benali'], ['Écran', '1150', '1', '02/01/2027', 'Fait', 'Léa Martin'], ['Souris', '19 €', '10', '', 'En cours', 'Karim Benali']]
const NET = [['Équipement', 'Adresse IP', 'Port', 'VLAN'], ['SRV-1', '192.168.10.11/24', 'Gi0/1', '10'], ['PC-02', '192.168.20.2/24', 'Gi0/2', '20'], ['', '', '', '']]

try {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 950 } })
  const p = await ctx.newPage()
  await open(p)

  // ---------- les titres règlent les colonnes
  await show(p, table(SHOP), P, table(NET), P, table([['État', 'Capitale'], ['France', 'Paris'], ['Italie', 'Rome']]), P, table(SHOP, null), P)
  await p.waitForTimeout(200)
  await p.screenshot({ path: 'e2e/out-tableaux-nouveaux.png' })
  same(await alt(p, 2, 1), '1 150 €', 'colonne Prix : « 1150 » se lit « 1 150 € »')
  ok(/janv/.test(await alt(p, 1, 3)), 'colonne « Pour le » : date en clair')
  same(await at(p, 2, 4).locator('p').getAttribute('data-mood'), 'ok', 'colonne État : pastille')
  same(await p.locator('.ProseMirror .tr-foot .tr-sum').first().textContent().then((x) => x.replace(/\u00a0/g, ' ')), 'Total 1 390 €, quantités comprises', 'total sous le tableau')
  ok(await p.locator('.ProseMirror .tr-dev.tr-server').count() === 1, 'icône du serveur')
  same(await p.locator('.ProseMirror table').nth(2).locator('.tr-t').count(), 0, 'une colonne « État » qui contient des pays reste du texte')
  same(await p.locator('.ProseMirror table').nth(3).locator('.tr-t').count(), 0, 'ancien tableau : rien n’est habillé')
  same(await texts(p), SHOP, 'le texte de la note n’a pas changé')
  await at(p, 2, 1).click()
  ok(await at(p, 2, 1).locator('.tr-raw').isVisible(), 'curseur dans la case : le texte tel qu’il est écrit')
  await at(p, 1, 0).click()

  // ---------- laisser en texte, en un geste
  await at(p, 0, 4).hover()
  await p.locator('.tr-title').click()
  await item(p, 'Laisser en texte')
  same(await cls(p), 'tr2 is-texte.etat', 'colonne laissée en texte')
  same(await p.locator('.ProseMirror table').first().locator('.tr-etat').count(), 0, 'plus de pastille')
  await p.locator('.toast-act').click()
  same(await cls(p), 'tr2', 'Annuler la remet')

  // ---------- trier, filtrer
  await at(p, 0, 1).hover(); await p.locator('.tr-title').click(); await item(p, 'du plus petit au plus grand')
  same((await texts(p)).map((r) => r[0]), ['Article', 'Câble', 'Souris', 'Écran'], 'tri par prix')
  await undo(p)
  same(await texts(p), SHOP, 'un seul Ctrl+Z annule le tri')
  await at(p, 0, 5).hover(); await p.locator('.tr-title').click(); await item(p, 'Filtrer…')
  await p.locator('.tr-filter label', { hasText: 'Karim' }).click()
  await p.locator('.dlg .btn.primary').click()
  await p.waitForTimeout(100)
  same(await p.locator('.ProseMirror table').first().locator('tr:visible').count(), 2, 'filtre : une ligne et les titres')
  same(await p.locator('.tr-seen').textContent(), '1 ligne sur 3', '« 1 ligne sur 3 »')
  await p.screenshot({ path: 'e2e/out-tableaux-filtre.png' })
  // effacer ce qui se voit ne touche pas ce qui est caché
  await p.evaluate(() => { const e = window.trame.editor, L = []; e.state.doc.descendants((n, pos) => { if (n.type.name === 'tableCell') L.push(pos); return true }); e.chain().focus().setCellSelection({ anchorCell: L[0], headCell: L[17] }).run() })
  await p.keyboard.press('Delete')
  same((await texts(p)).map((r) => r[0]), ['Article', 'Câble', '', 'Souris'], 'Suppr ne vide que les lignes visibles')
  await undo(p)
  await p.evaluate(() => { window.trame.editor.commands.deleteRow() })
  same((await texts(p)).map((r) => r[0]), ['Article', 'Câble', 'Souris'], 'supprimer ne retire que les lignes visibles')
  await undo(p)
  await p.locator('.tr-all').click()
  same(await cls(p), 'tr2', 'Tout afficher')

  // ---------- déplacer, à la souris et au clavier
  await at(p, 3, 0).hover()
  await drag(p, p.locator('.tr-row'), 0, -100)
  same((await texts(p)).map((r) => r[0]), ['Article', 'Souris', 'Câble', 'Écran'], 'ligne tirée tout en haut, sous les titres')
  await undo(p)
  await at(p, 1, 1).hover()
  const next = await at(p, 1, 2).boundingBox()
  await drag(p, p.locator('.tr-col'), next.width + 30, 0)
  same((await texts(p))[0], ['Article', 'Qté', 'Prix', 'Pour le', 'État', 'Qui'], 'colonne tirée d’une place')
  await undo(p)
  await at(p, 1, 0).click()
  await p.keyboard.press('Alt+Shift+ArrowDown')
  same((await texts(p)).map((r) => r[0]), ['Article', 'Écran', 'Câble', 'Souris'], 'Alt+Maj+↓ descend la ligne')
  await p.waitForTimeout(600) // au-delà d'une demi-seconde, écrire est une étape à part
  await p.keyboard.type('!')
  ok((await texts(p))[2][0].includes('!'), 'le curseur a suivi sa ligne')
  await undo(p); await undo(p)

  // ---------- + ligne, + colonne, menus
  await at(p, 1, 0).hover(); await p.locator('.tr-add').first().click()
  same((await texts(p)).length, 5, '+ ajoute une ligne'); await undo(p)
  await at(p, 0, 0).hover(); await p.locator('.tr-row').click(); await item(p, 'Insérer une ligne en dessous')
  same(await p.evaluate(() => { const L = []; window.trame.editor.state.doc.firstChild.forEach((r) => L.push(r.firstChild.type.name)); return L.slice(0, 3) }), ['tableHeader', 'tableCell', 'tableCell'], 'sous les titres : une ligne ordinaire')
  await undo(p)
  await at(p, 2, 0).hover(); await p.locator('.tr-row').click(); await item(p, 'Dupliquer')
  same((await texts(p)).map((r) => r[0]), ['Article', 'Câble', 'Écran', 'Écran', 'Souris'], 'dupliquer une ligne')
  await undo(p)

  // ---------- suites
  await at(p, 1, 0, 1).click()
  await p.evaluate(() => { const e = window.trame.editor, L = []; e.state.doc.child(2).descendants((n, pos) => { if (n.type.name === 'tableCell') L.push(pos); return true }); const o = e.state.doc.child(0).nodeSize + e.state.doc.child(1).nodeSize + 1; e.chain().focus().setCellSelection({ anchorCell: L[4] + o, headCell: L[7] + o }).run() })
  await p.waitForTimeout(80)
  await drag(p, p.locator('.tr-corner'), 0, 42)
  same((await texts(p, 1))[3], ['PC-03', '192.168.20.3/24', 'Gi0/3', '30'], 'poignée : nom, adresse, port et VLAN suivants')
  await p.locator('.toast-act').click()
  same((await texts(p, 1))[3], NET[2], '« Copier à l’identique »')

  // ---------- largeur : tirer un trait ne bouge pas les autres colonnes
  const widths = () => p.$$eval('.ProseMirror table:first-of-type', (T) => [...T[0].rows[0].cells].map((c) => Math.round(c.getBoundingClientRect().width)))
  const w0 = await widths(), q = await at(p, 1, 0).boundingBox()
  await p.mouse.move(q.x + q.width - 2, q.y + 10); await p.waitForTimeout(60); await p.mouse.down(); await p.mouse.move(q.x + q.width + 38, q.y + 10, { steps: 5 }); await p.mouse.up()
  await p.waitForTimeout(150)
  const w1 = await widths()
  ok(Math.abs(w1[0] - w0[0] - 40) < 5 && w1.slice(1).every((w, i) => Math.abs(w - w0[i + 1]) <= 2), `largeur : seule la colonne tirée change (${w0} → ${w1})`)

  // ---------- Entrée, Maj+Entrée, dates, cases à cocher
  await show(p, table([['Tâche', 'Pour le', 'Fait'], ['', '', ''], ['', '', '']]), P)
  await at(p, 1, 0).click()
  await p.keyboard.type('Un'); await p.keyboard.press('Shift+Enter'); await p.keyboard.type('Deux'); await p.keyboard.press('Enter'); await p.keyboard.type('Trois'); await p.keyboard.press('Enter'); await p.keyboard.type('Quatre')
  same((await texts(p)).map((r) => r[0]), ['Tâche', 'Un\nDeux', 'Trois', 'Quatre'], 'Entrée descend et ajoute une ligne, Maj+Entrée reste dans la case')
  await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await p.keyboard.type('après')
  same([(await texts(p)).length, await p.evaluate(() => window.trame.editor.state.doc.lastChild.textContent)], [4, 'après'], 'Entrée sur une dernière ligne vide : on sort du tableau')
  await at(p, 1, 1).click(); await p.keyboard.type('demain'); await p.keyboard.press('Tab')
  ok(/^\d\d\/\d\d\/\d{4}$/.test((await texts(p))[1][1]), '« demain » devient une vraie date')
  const box = await at(p, 2, 2).locator('p').boundingBox()
  await p.mouse.click(box.x + 11, box.y + box.height / 2)
  same((await texts(p))[2][2], 'x', 'un clic coche la case')
  same(await p.locator('.tr-done').textContent(), 'Fait : 1 sur 3', 'avancement sous le tableau')
  await at(p, 1, 0).click()
  await p.screenshot({ path: 'e2e/out-tableaux-taches.png' })

  // ---------- coller
  await show(p, P)
  await p.click('.ProseMirror')
  await paste(p, { 'text/plain': 'Interface   IP-Address    Status  Protocol\nVlan1       10.0.0.1      up      up\nGi0/1       unassigned    down    down' })
  same((await texts(p))[2], ['Gi0/1', 'unassigned', 'down', 'down'], 'sortie de console collée : un tableau')
  await p.locator('.toast-act').click()
  ok(!(await texts(p)) && (await p.textContent('.ProseMirror')).includes('unassigned'), '« Garder en texte »')
  await show(p, table([['a', 'b'], ['1', '2']]), P)
  await at(p, 1, 0).click()
  await paste(p, { 'text/plain': 'x\ty\nz\tt' })
  same(await texts(p), [['a', 'b'], ['x', 'y'], ['z', 't']], 'collé dans un tableau : une valeur par case')
  await show(p, P); await p.click('.ProseMirror')
  await paste(p, { 'text/html': '<style>.xl1{background:#FFFF00;text-align:center}</style><table><tr><td>Nom</td><td>Prix</td></tr><tr><td class="xl1">A</td><td>3</td></tr></table>', 'text/plain': 'Nom\tPrix\nA\t3' })
  same(await p.evaluate(() => { const o = []; window.trame.editor.state.doc.descendants((n) => { if (n.type.name === 'tableCell') o.push(n.attrs.background); if (n.isText && n.marks.length) o.push('surligné'); return true }); return o }), ['#FFFF00', null], 'Excel : la case garde sa couleur, son texte n’est pas surligné')
  same([await cls(p), await p.locator('.ProseMirror th').count()], ['tr2', 2], 'première ligne en titres')

  // ---------- insérer : choix de la taille, puis ancien tableau passé au nouvel aspect
  await show(p, P); await p.click('.ProseMirror')
  await p.locator('button[title^="Insérer un tableau"]').first().click()
  await p.locator('.tr-size button').nth(8 + 3).click()
  same([(await texts(p)).length, (await texts(p))[0].length], [2, 4], 'taille choisie : 2 × 4')
  await show(p, table(SHOP, null), P)
  await at(p, 1, 0).click(); await p.locator('.toolbar button[aria-label^="Tout ce que ce tableau"]').click(); await item(p, 'Passer au nouvel aspect')
  same(await cls(p), 'tr2', 'un ancien tableau change d’aspect seulement si on le demande')

  // ---------- téléphone
  const tel = await b.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })
  const m = await tel.newPage()
  await open(m)
  await show(m, table(SHOP), P, table(NET), P)
  await m.waitForTimeout(200)
  if (!(await m.evaluate(() => document.body.classList.contains('editing')))) await m.tap('#editBtn')
  await at(m, 1, 0).tap()
  await m.waitForTimeout(400)
  await m.screenshot({ path: 'e2e/out-tableaux-tel.png' })
  await m.locator('.tr-row').tap()
  await m.waitForSelector('.ctxmenu')
  const menu = await m.locator('.ctxmenu').boundingBox()
  ok(menu.x >= 0 && menu.x + menu.width <= 390 && menu.y >= 0 && menu.y + menu.height <= 780, 'téléphone : le menu tient à l’écran')
  await m.screenshot({ path: 'e2e/out-tableaux-tel-menu.png' })
  await item(m, 'Descendre')
  same((await texts(m)).map((r) => r[0]), ['Article', 'Écran', 'Câble', 'Souris'], 'téléphone : descendre une ligne')
  ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'téléphone : la page ne déborde pas')
  if (errors.length) throw new Error('erreurs de page : ' + errors.join(' | '))
  console.log('\nNouveau tableau : tout est bon.')
} catch (e) {
  console.error(e.message)
  for (const c of b.contexts()) for (const [i, p] of c.pages().entries()) await p.screenshot({ path: `e2e/out-tableaux-echec-${i}.png` }).catch(() => {})
  if (errors.length) console.error('erreurs de page :', errors)
  process.exitCode = 1
} finally { await b.close(); await srv.close() }
