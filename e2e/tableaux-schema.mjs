// Un tableau de réseau montré en schéma et en configuration, et le schéma qui change le tableau, dans la vraie
// application : node e2e/tableaux-schema.mjs (après build VITE_E2E=1)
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
const shapes = (p) => p.locator('.tr-foot .tv-seg button').allTextContents()
const go = async (p, name) => { await p.locator('.tr-foot .tv-seg button', { hasText: name }).first().click(); await p.waitForTimeout(500) }
const undo = async (p) => { await p.evaluate(() => { window.trame.editor.commands.undo() }); await p.waitForTimeout(80) }
const node = (p, name) => p.locator('.tv-device', { hasText: name })
async function open(p) {
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.evaluate(() => document.querySelector('#newNote')?.click())
  await p.waitForSelector('.ProseMirror')
  await p.fill('#title', 'Baie SW-01')
}
const NET = [['Équipement', 'Adresse IP', 'Port SW-01', 'VLAN', 'Notes'], ['PC-01', '192.168.10.11/24', 'Gi0/1', '10', 'Accueil'], ['PC-02', '192.168.10.12/24', 'Gi0/2', '10', ''], ['SRV-FIC01', '192.168.20.10/24', 'Gi0/3', '20', 'Partage'], ['IMP-01', '192.168.20.50/24', 'Gi0/4', '20', '']]

try {
  const c = await b.newContext({ viewport: { width: 1360, height: 950 }, acceptDownloads: true })
  const p = await c.newPage()
  await open(p)
  await show(p, table(NET), P)
  same(await shapes(p), ['Tableau', 'Les deux', 'Schéma', 'Config'], 'tableau de réseau : schéma et configuration')
  await go(p, 'Les deux')
  await p.waitForSelector('.tv-schema svg')
  await p.waitForTimeout(400)
  await p.screenshot({ path: 'e2e/out-schema-tableau-deux.png' })
  ok(await p.locator('.ProseMirror table').isVisible() && await p.locator('.tv-schema svg').isVisible(), '« Les deux » : le tableau et son schéma')
  same(await p.locator('.tv-device').count(), 4, 'un équipement par ligne')
  ok((await p.locator('.tv-schema').textContent()).includes('SW-01'), 'le switch vient du titre de la colonne')

  // ---------- du tableau vers le schéma
  await p.locator('.ProseMirror table tr').nth(1).locator('td').nth(1).click()
  await p.keyboard.press('End'); await p.keyboard.press('Control+A').catch(() => undefined)
  await p.evaluate(() => { const e = window.trame.editor; let at = 0; e.state.doc.descendants((n, pos) => { if (!at && n.isText && n.text === '192.168.10.11/24') at = pos; return true }); e.view.dispatch(e.state.tr.insertText('192.168.10.77/24', at, at + 16)) })
  await p.waitForTimeout(200)
  ok((await p.locator('.tv-schema').textContent()).includes('192.168.10.77'), 'changer la case change le schéma')
  await undo(p)

  // ---------- du schéma vers le tableau
  await go(p, 'Schéma')
  await p.waitForSelector('.tv-schema svg')
  ok(!(await p.locator('.ProseMirror table').isVisible()), '« Schéma » : le schéma seul')
  await node(p, 'PC-02').click()
  await p.locator('.tv-form input').first().fill('PC-Accueil')
  await p.screenshot({ path: 'e2e/out-schema-tableau-fiche.png' })
  await p.locator('.tv-form button', { hasText: 'Terminé' }).click()
  await p.waitForTimeout(450)
  same((await texts(p))[2][0], 'PC-Accueil', 'renommer sur le schéma renomme dans le tableau')
  await undo(p)
  await p.locator('.tv-plus').first().click()
  await p.waitForTimeout(450)
  const added = (await texts(p)).find((r) => r[0] === 'PC-03')
  same(added, ['PC-03', '192.168.10.13/24', 'Gi0/5', '10', ''], '+ ajoute la machine suivante, avec une adresse et un port libres')
  await undo(p)
  const from = await node(p, 'PC-02').boundingBox(), to = await node(p, 'IMP-01').boundingBox()
  await p.mouse.move(from.x + from.width / 2, from.y + 20); await p.mouse.down(); await p.mouse.move(from.x + from.width / 2 + 30, from.y + 30, { steps: 4 }); await p.mouse.move(to.x + to.width / 2, to.y + 30, { steps: 8 }); await p.waitForTimeout(80); await p.mouse.up(); await p.waitForTimeout(500)
  same((await texts(p))[2].slice(1, 4), ['192.168.20.11/24', 'Gi0/2', '20'], 'tirer dans l’autre VLAN change le VLAN et l’adresse')
  same(await p.locator('.tv-form').count(), 0, 'et n’ouvre pas la fiche')
  await undo(p)
  same(await texts(p), NET, 'tout s’annule en une fois')
  await node(p, 'IMP-01').click()
  await p.locator('.tv-form .tv-remove').click()
  await p.waitForTimeout(450)
  same((await texts(p)).length, 4, 'retirer du schéma retire la ligne')
  ok(/IMP-01 retiré du schéma et du tableau/.test(await p.locator('#toast, .toast').first().textContent()), 'et c’est dit clairement')
  await p.locator('#toast button, .toast button', { hasText: 'Annuler' }).first().click()
  same(await texts(p), NET, '« Annuler » la remet')

  // ---------- configuration
  await go(p, 'Config')
  await p.screenshot({ path: 'e2e/out-schema-tableau-config.png' })
  const conf = await p.locator('.tv-config pre').textContent()
  ok(/interface Gi(gabitEthernet)?0\/3/.test(conf) && /switchport access vlan 20/.test(conf) && /vlan 10/.test(conf), 'la configuration des ports est là')

  // ---------- adresse en double : visible sur le schéma
  await show(p, table([...NET.slice(0, 2), ['PC-02', '192.168.10.11/24', 'Gi0/2', '10', ''], ...NET.slice(3)], 'tr2 vue-sch'), P)
  await p.waitForSelector('.tv-schema svg')
  ok((await p.locator('.tv-schema svg').innerHTML()).includes('#c62828'), 'une adresse en double se voit sur le schéma')
  ok(await p.locator('.tr-check').isVisible(), 'et « à vérifier » reste sous le schéma')

  // ---------- page partagée
  await show(p, table(NET, 'tr2 vue-deux'), P)
  await p.waitForTimeout(700)
  await p.click('#shareBtn'); await p.waitForSelector('.dlg.share')
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.sh-out:has-text("Page web")')])
  const { readFileSync } = await import('node:fs')
  const html = readFileSync(await dl.path(), 'utf8'), v = await c.newPage()
  await v.setContent(html); await v.waitForTimeout(300)
  await v.screenshot({ path: 'e2e/out-schema-tableau-page.png' })
  ok(await v.locator('.editor table').isVisible() && await v.evaluate(() => { const i = document.querySelector('.tv-schema img'); return !!i && i.complete && i.naturalWidth > 100 }), 'page partagée : le tableau et le schéma')

  // ---------- texte en tableau : le texte choisi prend sa place, sinon une fenêtre
  const para = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] }), L = ['tout est sur sw-b204', 'pc1 192.168.10.11/24 gi0/1 vlan 10 poste formateur', 'pc2 v10 gi0/2 192.168.10.12/24']
  const command = async (o = p) => { await o.keyboard.press('Control+P'); await o.waitForSelector('.pal-in'); await o.keyboard.press('Control+A'); await o.keyboard.type('/texte-en-tableau'); await o.waitForTimeout(150); await o.keyboard.press('Enter'); await o.waitForTimeout(300) }
  await p.keyboard.press('Escape'); await p.waitForTimeout(150)
  await show(p, para('Avant'), ...L.map(para), para('Après'))
  await p.evaluate(() => { const e = window.trame.editor; let a = 0, z = 0; e.state.doc.forEach((n, o) => { if (/sw-b204/.test(n.textContent)) a = o + 3; if (/^pc2/.test(n.textContent)) z = o + 5 }); e.chain().focus().setTextSelection({ from: a, to: z }).run() })
  await command()
  same(await texts(p), [['Équipement', 'Adresse IP', 'Port SW-B204', 'VLAN', 'Notes'], ['PC1', '192.168.10.11/24', 'Gi0/1', '10', 'Poste formateur'], ['PC2', '192.168.10.12/24', 'Gi0/2', '10', '']], 'le texte choisi devient un tableau')
  same(await p.evaluate(() => { const o = []; window.trame.editor.state.doc.forEach((n) => { if (n.type.name !== 'table' && n.textContent) o.push(n.textContent) }); return o }), ['Avant', L[0], 'Après'], 'le reste de la note n’a pas bougé')
  await undo(p)
  ok((await texts(p)) === null && (await p.locator('.ProseMirror').innerText()).includes(L[2]), 'Ctrl+Z rend le texte')
  // deux lignes choisies dans une liste de trois : la troisième ne part pas avec, la fenêtre s'ouvre avec le texte choisi
  await show(p, { type: 'bulletList', content: [...L.slice(1), 'pc9 10.0.0.9 gi0/9 à garder'].map((t) => ({ type: 'listItem', content: [para(t)] })) }, P)
  await p.evaluate(() => { const e = window.trame.editor; let z = 0; e.state.doc.descendants((n, o) => { if (n.isText && /^pc2/.test(n.text)) z = o + 5; return true }); e.chain().focus().setTextSelection({ from: 4, to: z }).run() })
  await command()
  await p.waitForSelector('.tools textarea')
  same(await p.locator('.tools textarea').inputValue(), L.slice(1).join('\n'), 'une partie d’une liste : la fenêtre s’ouvre avec les lignes choisies')
  ok((await p.locator('.ProseMirror').innerText()).includes('à garder'), 'et la liste reste entière')
  await p.click('.tools button:has-text("Fermer")')
  await show(p, P)
  await p.evaluate(() => { window.trame.editor.commands.focus('end') })
  await command()
  await p.waitForSelector('.tools textarea')
  await p.click('.tools button:has-text("Mettre un exemple")')
  await p.screenshot({ path: 'e2e/out-texte-tableau.png' })
  await p.click('.tools button:has-text("Insérer dans la note")')
  await p.waitForTimeout(200)
  same((await texts(p)).length, 5, 'l’exemple de la fenêtre arrive dans la note')

  // ---------- téléphone
  const t = await b.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true })
  const q = await t.newPage()
  await open(q)
  await show(q, table(NET, 'tr2 vue-sch'), P)
  await q.waitForSelector('.tv-schema svg'); await q.waitForTimeout(300)
  await q.screenshot({ path: 'e2e/out-schema-tableau-tel.png' })
  await node(q, 'PC-01').tap()
  await q.waitForSelector('.tv-form')
  await q.screenshot({ path: 'e2e/out-schema-tableau-tel-fiche.png' })
  const f = await q.locator('.tv-form').boundingBox()
  ok(f.x >= 0 && f.x + f.width <= 390 && f.y >= 0 && f.y + f.height <= 780, 'téléphone : la fiche tient dans l’écran')
  await q.locator('.tv-form button', { hasText: 'Terminé' }).tap()
  await q.keyboard.press('Alt+O')
  await q.click('.tl-tabs button:has-text("Texte en tableau")')
  await q.click('.tools button:has-text("Mettre un exemple")')
  await q.screenshot({ path: 'e2e/out-texte-tableau-tel.png' })
  same(errors, [], 'aucune erreur dans la page')
} finally { await b.close(); await srv.close() }
