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
  ok(await at(p, 2, 1).locator('.tr-src').isVisible(), 'curseur dans la case : le texte tel qu’il est écrit')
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
  if (await p.locator('.tb-row button[title^="Insérer un tableau"]').first().isVisible()) await p.locator('.tb-row button[title^="Insérer un tableau"]').first().click()
  else { await p.keyboard.type('/tableau'); await p.waitForTimeout(250); await p.keyboard.press('Enter'); await p.waitForSelector('.tr-size') } // barre légère
  await p.locator('.tr-size button').nth(8 + 3).click()
  same([(await texts(p)).length, (await texts(p))[0].length], [2, 4], 'taille choisie : 2 × 4')
  await show(p, table(SHOP, null), P)
  await at(p, 1, 0).click(); await p.locator('.toolbar button[aria-label^="Tout ce que ce tableau"]').click(); await item(p, 'Passer au nouvel aspect')
  same(await cls(p), 'tr2', 'un ancien tableau change d’aspect seulement si on le demande')

  // ---------- lignes cachées : aucun geste sur ce qu'on voit ne les touche
  const LY = 'tr2 cache.site.' + Buffer.from('["Lyon"]').toString('base64url')
  const sites = (...rows) => table([['Site', 'Note'], ...rows], LY)
  await show(p, sites(['Metz', 'm1'], ['Lyon', 'secret'], ['Lyon', 'autre']), P)
  await at(p, 1, 1).click(); await p.keyboard.press('Enter'); await p.keyboard.type('XX')
  same(await texts(p), [['Site', 'Note'], ['Metz', 'm1'], ['', 'XX'], ['Lyon', 'secret'], ['Lyon', 'autre']], 'filtre : Entrée ajoute sous la ligne visible, sans écrire dans une ligne cachée')
  await show(p, sites(['Metz', 'm1'], ['Lyon', 'secret']), P)
  await at(p, 1, 1).click(); await p.keyboard.press('Tab'); await p.keyboard.type('YY')
  same(await texts(p), [['Site', 'Note'], ['Metz', 'm1'], ['YY', ''], ['Lyon', 'secret']], 'filtre : Tab non plus')
  await show(p, sites(['Metz', 'm1'], ['', ''], ['Lyon', 'secret'], ['Lyon', 'autre']), P)
  await at(p, 2, 0).click(); await p.keyboard.press('Enter')
  same(await texts(p), [['Site', 'Note'], ['Metz', 'm1'], ['Lyon', 'secret'], ['Lyon', 'autre']], 'filtre : sortir par une ligne vide ne mange pas les lignes cachées')
  const M4 = [['Metz', 'a'], ['Lyon', 's1'], ['Metz', 'b'], ['Lyon', 's2']]
  const zone = async () => { const a = await at(p, 1, 0).boundingBox(), z = await at(p, 3, 1).boundingBox(); await p.mouse.move(a.x + 30, a.y + 12); await p.mouse.down(); await p.mouse.move(z.x + 30, z.y + 12, { steps: 6 }); await p.mouse.up() }
  await show(p, sites(...M4), P); await zone()
  await paste(p, { 'text/plain': 'zz' })
  same(await texts(p), [['Site', 'Note'], ...M4], 'filtre : coller un mot sur plusieurs lignes est refusé')
  await p.keyboard.press('Control+Delete')
  same(await texts(p), [['Site', 'Note'], ['', ''], ['Lyon', 's1'], ['', ''], ['Lyon', 's2']], 'filtre : Ctrl+Suppr ne vide que ce qui se voit')
  const clip = (type) => p.evaluate((type) => { const dt = new DataTransfer(), e = new ClipboardEvent(type, { clipboardData: dt, bubbles: true, cancelable: true }); document.querySelector('.ProseMirror').dispatchEvent(e); return dt.getData('text/html') + dt.getData('text/plain') }, type)
  await show(p, sites(...M4), P); await zone()
  const cut = await clip('cut')
  ok(cut.includes('<table') && !/s1|Lyon|cache/.test(cut), 'filtre : couper garde la mise en forme et laisse les lignes cachées')
  // couper toute la note, puis copier aussitôt : le second geste ne profite pas du premier (qui, lui, emporte tout)
  await show(p, sites(...M4), P)
  const fast = await p.evaluate(async () => {
    const e = window.trame.editor, go = (type) => { const dt = new DataTransfer(); document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent(type, { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData('text/html') + dt.getData('text/plain') }
    e.commands.selectAll(); e.view.focus(); const cut = go('cut'); await Promise.resolve(); e.commands.undo(); e.commands.selectAll(); return [cut, go('copy')]
  })
  ok(/s1/.test(fast[0]), 'filtre : couper toute la note emporte aussi les lignes cachées')
  ok(fast[1].includes('Metz') && !/s1|Lyon|cache/.test(fast[1]), 'filtre : copier juste après ne les donne pas')
  await show(p, sites(...M4), P); await p.evaluate(() => { window.trame.editor.commands.selectAll(); window.trame.editor.view.focus() })
  const all = await clip('copy')
  const copied = all.includes('Metz') && !/s1|Lyon|cache/.test(all)
  if (!copied) console.log('copié :', all.slice(0, 1500), await p.evaluate(() => JSON.stringify(window.trame.editor.state.selection)))
  ok(copied, 'filtre : copier toute la note ne donne pas les lignes cachées')
  ok((await clip('cut')).includes('s1'), 'filtre : couper toute la note garde tout')
  await show(p, sites(...M4), P); await at(p, 0, 0).click(); await p.keyboard.press('End'); await p.keyboard.type('s du groupe')
  same(await p.locator('.tr-off').count(), 2, 'filtre : renommer sa colonne ne montre pas les lignes cachées')

  // ---------- une image dans une case, une case fusionnée, le curseur
  const pic = { type: 'image', attrs: { src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' } }
  const withPic = () => p.evaluate(() => { let n = 0; window.trame.editor.state.doc.descendants((x) => { if (/image/i.test(x.type.name)) n++ }); return n })
  const photo = table([['Objet', 'Reçu', 'Date'], ['A', '', ''], ['B', '', '']])
  photo.content[1].content[1].content.push(pic); photo.content[1].content[2].content.push(pic)
  await show(p, photo, P); same(await withPic(), 2, 'deux images dans le tableau')
  await at(p, 1, 1).locator('p').click(); await p.keyboard.press('Space'); await at(p, 1, 2).locator('p').click(); await p.keyboard.type('demain'); await at(p, 2, 0).click()
  same(await withPic(), 2, 'cocher ou écrire une date à côté d’une image ne l’efface pas')
  const tall = table([['A1', 'fusion zzzz', 'C1'], ['A2', '', 'C2'], ['A3 garder', 'B3 garder', 'C3']])
  tall.content[0].content.forEach((c) => { c.type = 'tableCell' }); tall.content[0].content[1].attrs = { rowspan: 2 }; tall.content[1].content.splice(1, 1)
  await show(p, tall, P)
  await p.evaluate(() => { const e = window.trame.editor, L = []; e.state.doc.descendants((n, q) => { if (n.type.name === 'tableCell') L.push(q) }); e.commands.setCellSelection({ anchorCell: L[0], headCell: L[4] }) })
  await at(p, 0, 0).hover(); await p.waitForTimeout(80); await p.locator('.tr-row').click(); await item(p, 'Vider')
  same(await texts(p), [['', '', ''], ['', ''], ['A3 garder', 'B3 garder', 'C3']], 'vider avec une case fusionnée : seulement les cases choisies')
  await show(p, table([['Tâche', 'Fait'], ['', '']]), P)
  await at(p, 1, 0).click(); await p.keyboard.type('un'); await p.keyboard.press('Tab'); await p.keyboard.press('Space'); await p.keyboard.press('Tab'); await p.keyboard.type('deux')
  same(await texts(p), [['Tâche', 'Fait'], ['un', 'x'], ['deux', '']], 'cocher au clavier : le curseur reste, on continue à écrire')
  await show(p, table([['Nom', 'Pour le'], ['a', '']]), P)
  await at(p, 1, 1).click(); await p.keyboard.type('demain'); await p.keyboard.press('Tab')
  ok(/^\d\d\/\d\d\/\d{4}$/.test((await texts(p))[1][1]), 'date dans la dernière colonne, puis Tab : une vraie date')
  await p.keyboard.press('Control+z'); same((await texts(p))[1][1], 'demain', 'Ctrl+Z rend ce qu’on avait écrit')
  await show(p, table([['Nom', 'Pour le', 'Fait'], ['a', 'lundi', ''], ['b', '', '']]), P)
  await at(p, 1, 1).click(); const k = await at(p, 2, 2).locator('p').boundingBox(); await p.mouse.click(k.x + 11, k.y + k.height / 2); await at(p, 2, 0).click()
  same((await texts(p))[1][1], 'lundi', 'un ancien « lundi » n’est pas réécrit parce qu’on coche ailleurs')

  // ---------- menu resté ouvert pendant un changement de note, message devenu sans objet
  await show(p, table([['a', 'b'], ['1', '2'], ['3', '4']]), P)
  await at(p, 2, 0).hover(); await p.waitForTimeout(80); await p.locator('.tr-row').click(); await p.waitForSelector('.ctxmenu')
  await p.evaluate(() => window.trame.editor.commands.setContent('<p>Autre note, un</p><p>Autre note, deux</p>', { emitUpdate: true }))
  await item(p, 'Monter')
  same(await p.evaluate(() => window.trame.editor.getText({ blockSeparator: '|' })), 'Autre note, un|Autre note, deux', 'un menu resté ouvert n’écrit pas dans une autre note')
  await show(p, table([['a', 'b'], ['1', '2'], ['3', '4']]), P)
  await at(p, 2, 0).hover(); await p.waitForTimeout(80); await p.locator('.tr-row').click(); await item(p, 'Supprimer la ligne')
  await at(p, 1, 0).click(); await p.keyboard.type('Z'); await p.waitForTimeout(400)
  ok(!(await p.locator('#toast.on .toast-act').count()), 'le bouton « Annuler » s’en va dès qu’on écrit')
  await show(p, table([['a', 'b'], ['1', '2']]), P)
  const wide = () => p.evaluate(() => JSON.stringify(window.trame.editor.getJSON()))
  const j0 = await wide(), e0 = await at(p, 1, 0).boundingBox()
  await p.mouse.move(e0.x + e0.width - 2, e0.y + 10); await p.waitForTimeout(60); await p.mouse.down(); await p.waitForTimeout(700); await p.mouse.up(); await p.waitForTimeout(80)
  same(await wide(), j0, 'un simple clic sur le trait ne change rien')
  await p.mouse.move(e0.x + e0.width - 3, e0.y + 12); await p.waitForTimeout(60); await p.mouse.down(); await p.mouse.move(e0.x + e0.width + 30, e0.y + 10, { steps: 4 }); await p.waitForTimeout(700); await p.mouse.up(); await p.waitForTimeout(80)
  ok(await wide() !== j0, 'largeur changée'); await undo(p); same(await wide(), j0, 'largeur : un seul Ctrl+Z')

  // ---------- frappe dans un long tableau
  await show(p, table([['Équipement', 'Adresse IP', 'Port', 'VLAN', 'État', 'Prix'], ...Array.from({ length: 300 }, (_, i) => [`PC-${i}`, `10.0.${i % 250}.2/24`, `Gi0/${i}`, '10', 'Fait', String(i)])]), P)
  await at(p, 20, 0).click()
  const ms = await p.evaluate(() => { const v = window.trame.editor.view, T = []; for (let i = 0; i < 30; i++) { const t = performance.now(); v.dispatch(v.state.tr.insertText('a')); T.push(performance.now() - t) } return T.sort((a, b) => a - b)[15] })
  ok(ms < 60, `300 lignes : ${Math.round(ms)} ms de calcul par lettre`)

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
  // une ligne du bas : le menu remonte sous le doigt, et ne doit rien lancer tout seul
  await show(m, table([['a', 'b'], ...Array.from({ length: 30 }, (_, i) => [String(i), 'x'])]), P)
  for (const r of [5, 9, 11]) {
    await at(m, r, 0).tap(); await m.waitForTimeout(150)
    const was = JSON.stringify(await texts(m)), q = await m.locator('.tr-row').boundingBox()
    await m.touchscreen.tap(q.x + q.width / 2, q.y + q.height / 2); await m.waitForTimeout(120)
    ok(await m.locator('.ctxmenu').count() === 1 && JSON.stringify(await texts(m)) === was, `téléphone : la poignée de la ligne ${r} ouvre le menu, sans rien changer`)
    await m.keyboard.press('Escape')
  }
  await show(m, table(SHOP), P); await at(m, 0, 1).tap(); await m.waitForTimeout(200)
  const f = await m.locator('.tr-title').boundingBox()
  await m.touchscreen.tap(f.x + f.width / 2, f.y + f.height / 2)
  ok(await m.locator('.ctxmenu button', { hasText: 'Filtrer' }).count(), 'téléphone : toucher le milieu de la flèche d’un titre ouvre son menu')
  const l0 = await at(m, 0, 1).boundingBox(); await m.keyboard.press('Escape'); await m.locator('.tr-col').tap(); await item(m, 'Plus large'); await m.waitForTimeout(100)
  ok((await at(m, 0, 1).boundingBox()).width > l0.width + 30, 'téléphone : élargir une colonne')
  if (errors.length) throw new Error('erreurs de page : ' + errors.join(' | '))
  console.log('\nNouveau tableau : tout est bon.')
} catch (e) {
  console.error(e.message)
  for (const c of b.contexts()) for (const [i, p] of c.pages().entries()) await p.screenshot({ path: `e2e/out-tableaux-echec-${i}.png` }).catch(() => {})
  if (errors.length) console.error('erreurs de page :', errors)
  process.exitCode = 1
} finally { await b.close(); await srv.close() }
