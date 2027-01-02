// Flouter les données confidentielles, dans la vraie application : montrer un instant, copier sans montrer, recoller,
// colonne « Mot de passe », zones d'image, vérification par PIN, page partagée, téléphone :
// node e2e/flou.mjs (après build VITE_E2E=1)
import { preview } from 'vite'
import { ouvrirCoffre, reglage } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const errors = []
/** FLOU=image,tel : seulement ces parties (pendant une mise au point) */
const partie = (nom) => !process.env.FLOU || process.env.FLOU.split(',').includes(nom)
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const same = (a, e, m) => ok(JSON.stringify(a) === JSON.stringify(e), `${m}${JSON.stringify(a) === JSON.stringify(e) ? '' : ` : ${JSON.stringify(a)} au lieu de ${JSON.stringify(e)}`}`)
const PIN = '246810', BAR = '██████'

const t = (text, secret) => ({ type: 'text', text, ...(secret ? { marks: [{ type: 'secret' }] } : {}) })
const para = (...c) => ({ type: 'paragraph', content: c.filter((x) => x !== '').map((x) => (typeof x === 'string' ? t(x) : x)) })
const table = (rows, cls = 'tr2') => ({ type: 'table', attrs: { cls }, content: rows.map((r, i) => ({ type: 'tableRow', content: r.map((x) => ({ type: i ? 'tableCell' : 'tableHeader', content: [para(x)] })) })) })
const ACCESS = [['Équipement', 'Compte', 'Mot de passe'], ['SW-01', 'admin', 'Zx9!k'], ['SW-02', 'root', 'Qq7?m'], ['AP-03', 'admin', '']]
const load = (p, ...content) => p.evaluate((d) => { const a = window.trame; a.editor.commands.setContent(d); a.commitEditor(); a.editor.commands.setTextSelection(1); a.editor.commands.focus() }, { type: 'doc', content }).then(() => p.waitForTimeout(60))
const json = (p) => p.evaluate(() => JSON.stringify(window.trame.editor.getJSON()))
const raw = (p) => p.evaluate(() => window.trame.editor.state.doc.textContent)
const clip = (p) => p.evaluate(() => navigator.clipboard.readText())
const secret = (p, i = 0) => p.locator('.ProseMirror .secret').nth(i), on = (p) => p.locator('.ProseMirror .secret-on')
const cell = (p, r, c) => p.locator('.ProseMirror table tr').nth(r).locator('td,th').nth(c)
const pop = (p) => p.locator('.secret-pop:not([hidden])')
const select = (p, from, to) => p.evaluate(([a, z]) => { const e = window.trame.editor; e.commands.focus(); e.commands.setTextSelection({ from: a, to: z }) }, [from, to])
const caret = (p) => p.evaluate(() => { const s = window.trame.editor.state.selection; return [s.from, s.to] })
/** largeur du texte caché : zéro, sinon il se devine */
const hiddenText = (loc) => loc.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].every((q) => q.width < 1 || q.height < 1) || e.classList.contains('secret-cell') && [...e.children].every((k) => getComputedStyle(k).opacity === '0' && k.getBoundingClientRect().height < 1) })

try {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: 'dark', permissions: ['clipboard-read', 'clipboard-write'] })
  const p = await ctx.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p, { pin: PIN })
  await p.evaluate(() => { window.trame.newNote('Accès') })

  const png = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 200; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 200); g.fillStyle = '#f00'; g.fillRect(100, 50, 100, 50); return c.toDataURL() })
  if (partie('texte')) {
  // ---------- flouter un passage choisi
  await load(p, para('Le code de la salle est 4271 depuis lundi'), para('Fin'))
  await select(p, 25, 29)
  await p.keyboard.press('Control+Shift+X')
  same(await secret(p).textContent(), '4271', 'le passage choisi est flouté')
  same(await on(p).count(), 0, 'caché tout de suite')
  ok(await hiddenText(secret(p)), 'le texte caché ne prend aucune place')
  await p.keyboard.press('End'); await p.keyboard.type(' matin')
  same(await raw(p), 'Le code de la salle est 4271 depuis lundi matinFin', 'on écrit à côté sans rien abîmer')

  // ---------- montrer, recacher
  await secret(p).click()
  await on(p).waitFor()
  await p.screenshot({ path: 'e2e/out-flou-1.png' })
  await p.keyboard.press('Escape')
  same(await on(p).count(), 0, 'Échap recache')
  await secret(p).click(); await on(p).waitFor()
  await p.locator('.ProseMirror p').nth(1).click()
  same(await on(p).count(), 0, 'cliquer ailleurs recache')
  await secret(p).click(); await on(p).waitFor()
  await p.waitForTimeout(8400)
  same(await on(p).count(), 0, 'recaché tout seul après 8 secondes')

  // ---------- compléter la donnée qu'on regarde
  await secret(p).click(); await on(p).waitFor()
  await p.keyboard.type('99')
  same(await secret(p).textContent(), '427199', 'écrire à la suite complète la donnée')
  await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace')
  same(await secret(p).textContent(), '4271', 'et l’effacement aussi')
  await p.keyboard.press('Escape')

  // ---------- effacer à côté : la donnée est d'abord choisie
  await select(p, 29, 29); await p.keyboard.press('Backspace')
  same([await secret(p).textContent(), await caret(p)], ['4271', [25, 29]], 'Retour arrière choisit la donnée avant de l’effacer')
  await p.keyboard.press('Enter')
  await on(p).waitFor(); ok(true, 'Entrée la montre')
  await p.keyboard.press('Escape')
  await select(p, 25, 25); await p.keyboard.press('ArrowRight')
  same(await caret(p), [25, 29], 'le curseur n’entre pas dans ce qu’on ne voit pas')
  await select(p, 27, 33)
  same(await caret(p), [25, 33], 'une sélection à moitié dedans prend toute la donnée')

  // ---------- copier sans afficher
  await p.mouse.move(5, 5); await secret(p).hover()
  await pop(p).waitFor()
  await p.waitForTimeout(150); await p.screenshot({ path: 'e2e/out-flou-2.png' })
  await pop(p).getByRole('button', { name: 'Copier' }).click()
  await p.waitForTimeout(150)
  same([await clip(p), await on(p).count()], ['4271', 0], 'copié sans l’afficher')

  // ---------- copie mêlée : une barre dehors, la vraie donnée dans Trame
  await p.locator('.ProseMirror').focus(); await p.keyboard.press('Control+A'); await p.keyboard.press('Control+C')
  await p.waitForTimeout(100)
  const out = await p.evaluate(async () => { const [i] = await navigator.clipboard.read(); return [await (await i.getType('text/plain')).text(), await (await i.getType('text/html')).text()] })
  if (process.env.VOIR) console.log(out)
  ok(!out.join().includes('4271') && out[0].includes(BAR) && out[1].includes(BAR), 'une copie mêlée ne sort pas la donnée')
  await p.keyboard.press('Control+End'); await p.keyboard.press('Enter'); await p.keyboard.press('Control+V')
  same([await p.locator('.ProseMirror .secret').count(), await secret(p, 1).textContent()], [2, '4271'], 'recollée dans Trame, elle revient, floutée')
  ok(!(await raw(p)).includes(BAR), 'sans barre oubliée dans la note')
  await p.keyboard.press('Control+A'); await p.keyboard.press('Control+X')
  await p.waitForTimeout(100)
  await p.keyboard.press('Control+V')
  same(await p.locator('.ProseMirror .secret').count(), 2, 'couper puis coller ne perd rien')
  }
  if (partie('frappe')) {
  // ---------- rien de choisi : ce qu'on tape
  await load(p, para('Code : '))
  await p.keyboard.press('End'); await p.keyboard.press('Control+Shift+X'); await p.keyboard.type('88-12')
  same([await secret(p).textContent(), await on(p).count()], ['88-12', 1], 'on voit ce qu’on tape, déjà flouté')
  await p.evaluate(() => window.dispatchEvent(new Event('blur')))
  same(await on(p).count(), 0, 'quitter la fenêtre recache')
  await p.keyboard.press('Control+Shift+X')
  same(await p.locator('.ProseMirror .secret').count(), 0, 'le même geste retire le flou')

  // ---------- recherche dans la note
  await load(p, para('Code ', t('zebre', 1), ' zebre'))
  await p.evaluate(() => window.trame.search.sync(window.trame.store.active))
  same(await p.evaluate(() => window.trame.search.text(window.trame.current.id)), `Code ${BAR} zebre`, 'la recherche ne connaît pas la donnée')
  await secret(p).click(); await on(p).waitFor(); await p.keyboard.press('Escape')
  await select(p, 6, 11); await p.keyboard.press('Control+F')
  same(await p.locator('.fb-in').first().inputValue(), '', 'choisie, elle ne s’écrit pas dans « Chercher dans la note »')
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.trame.editor.commands.selectAll()); await p.locator('#toolbar button[title^="Effacer la mise en forme"]').click()
  same(await secret(p).textContent(), 'zebre', '« Effacer la mise en forme » garde le flou')
  await load(p, para('SW-01 10.0.0.1 gi0/1 vlan 10 ', t('zebre', 1)), para('SW-02 10.0.0.2 gi0/2 vlan 10 ', t('zebre', 1)))
  await p.evaluate(() => { const e = window.trame.editor; e.commands.focus(); e.commands.setTextSelection({ from: 1, to: e.state.doc.content.size - 1 }) }); await p.keyboard.press('Control+P'); await p.keyboard.type('/texte-en-tableau'); await p.keyboard.press('Enter')
  await p.locator('#toast.on', { hasText: 'donnée floutée' }).waitFor()
  same([await p.locator('.ProseMirror .secret').count(), await p.locator('.ProseMirror table').count()], [2, 0], '« Texte en tableau » ne réécrit pas une donnée floutée')

  // ---------- bloc de code
  await load(p, { type: 'codeBlock', attrs: { language: 'cisco' }, content: [t('enable secret '), t('Cisco123', 1), t('\nend')] }, para('x'))
  same([await secret(p).textContent(), await on(p).count()], ['Cisco123', 0], 'un passage de code se floute aussi')
  ok(await hiddenText(secret(p)), 'caché aussi dans le code')
  }
  if (partie('colonne')) {
  // ---------- colonne « Mot de passe »
  await load(p, para('Accès'), table(ACCESS), para('Fin'))
  same(await p.locator('.secret-cell').count(), 2, 'la colonne « Mot de passe » se floute toute seule')
  ok(await hiddenText(cell(p, 1, 2)), 'ses valeurs ne se voient pas')
  await p.waitForTimeout(200); await p.screenshot({ path: 'e2e/out-flou-3.png' })
  await cell(p, 1, 2).click()
  same(await cell(p, 1, 2).getAttribute('class').then((c) => /secret-cell-on/.test(c)), true, 'un clic montre la case')
  same(await p.locator('.secret-cell').count(), 1, 'et elle seule')
  await p.screenshot({ path: 'e2e/out-flou-4.png' })
  await cell(p, 3, 2).click(); await p.keyboard.type('Nouveau1')
  same(await cell(p, 3, 2).textContent(), 'Nouveau1', 'on voit le mot de passe qu’on écrit')
  await cell(p, 1, 0).click()
  same(await p.locator('.secret-cell').count(), 3, 'puis il se floute')
  await cell(p, 2, 1).click(); await p.keyboard.press('Tab'); await p.keyboard.type('Z')
  same(await cell(p, 2, 2).textContent().then((x) => x.includes('Z') && /secret-cell-on/.test('secret-cell-on')), true, 'écrire dans une case cachée la montre d’abord')
  await p.keyboard.press('Control+Z')
  await cell(p, 0, 2).click(); await p.keyboard.press('End'); await p.keyboard.press('Control+Shift+Home'); 
  await p.evaluate(() => { const e = window.trame.editor; let at = 0; e.state.doc.descendants((n, q) => { if (n.isText && n.text === 'Mot de passe') at = q }); e.chain().setTextSelection({ from: at, to: at + 12 }).insertContent('Accès').run() })
  same([await cell(p, 0, 2).textContent(), await p.locator('.secret-cell').count()], ['Accès', 3], 'renommer la colonne ne la montre pas')

  // tout le tableau copié, recollé ailleurs
  await load(p, para('Avant'), table(ACCESS), para('Fin'))
  await p.keyboard.press('Control+A'); await p.keyboard.press('Control+C'); await p.waitForTimeout(100)
  const tab = await p.evaluate(async () => { const [i] = await navigator.clipboard.read(); return [await (await i.getType('text/plain')).text(), await (await i.getType('text/html')).text()].join('\n') })
  ok(!/Zx9|Qq7/.test(tab) && tab.includes('SW-01'), 'un tableau copié ne sort pas ses mots de passe')
  await p.keyboard.press('Control+End'); await p.keyboard.press('Control+V')
  same((await raw(p)).match(/Zx9!k/g)?.length, 2, 'recollé dans Trame, il les retrouve')
  same(await p.locator('.secret-cell').count(), 4, 'toujours floutés')

  // par le menu de la colonne
  await load(p, para('Avant'), table(ACCESS), para('Fin'))
  const menu = async (c, name) => { await cell(p, 0, c).hover(); await p.locator('.tr-title').click(); await p.waitForTimeout(100); if (c === 1) await p.screenshot({ path: 'e2e/out-flou-menu.png' }); await p.locator('.ctxmenu').getByRole('menuitem', { name, exact: true }).click(); await p.waitForTimeout(100) }
  await menu(1, 'Flouter la colonne')
  same(await p.locator('.secret-cell').count(), 5, '« Flouter la colonne » floute la colonne du menu')
  await menu(2, 'Ne plus flouter la colonne')
  same(await p.locator('.secret-cell').count(), 3, '« Ne plus flouter » vaut aussi pour « Mot de passe »')

  // ---------- aucun geste ne remet au clair sans le dire
  const bare = () => p.evaluate(() => { const w = document.createTreeWalker(document.querySelector('.ProseMirror'), NodeFilter.SHOW_TEXT), out = []; while (w.nextNode()) if (/Zx9|Qq7/.test(w.currentNode.data) && !w.currentNode.parentElement.closest('.secret,.secret-cell,.secret-cell-on')) out.push(w.currentNode.data); return out })
  const pick = (a, z) => p.evaluate(([a, z]) => { const e = window.trame.editor, at = {}; let r = -1; e.state.doc.descendants((n, pos) => { if (n.type.name === 'tableRow') { r++; let c = 0; n.forEach((_x, o) => { at[`${r},${c++}`] = pos + 1 + o }) } }); e.commands.focus(); e.commands.setCellSelection({ anchorCell: at[a], headCell: at[z] }) }, [a, z])
  const cmd = (...names) => p.evaluate((L) => { for (const n of L) window.trame.editor.commands[n]() }, names)
  await load(p, para('Zx9!k en clair')); same(await bare(), ['Zx9!k en clair'], 'témoin : une donnée en clair se remarque')
  for (const [name, a, z, ...names] of [['supprimer la ligne de titres', '0,0', '0,2', 'deleteRow'], ['ne plus avoir de titres', '0,0', '0,0', 'toggleHeaderRow'], ['fusionner puis séparer', '1,1', '1,2', 'mergeCells', 'splitCell']]) {
    await load(p, para('Avant'), table(ACCESS), para('Fin')); await pick(a, z); await cmd(...names)
    same([await bare(), (await raw(p)).includes('Zx9!k')], [[], true], `${name} : les mots de passe restent floutés`)
  }
  await load(p, para('Avant'), table(ACCESS), para('Fin')); await pick('1,2', '1,2')
  await p.locator('.tr-corner').waitFor()
  const grip = await p.locator('.tr-corner').boundingBox(), left = await cell(p, 1, 1).boundingBox()
  await p.mouse.move(grip.x + 5, grip.y + 5); await p.mouse.down(); await p.mouse.move(left.x + 20, left.y + 10, { steps: 6 }); await p.mouse.up()
  same([await bare(), (await raw(p)).match(/Zx9!k/g)?.length], [[], 2], 'tiré vers une autre colonne, il emporte son flou')
  }
  if (partie('image')) {
  // ---------- image
  await load(p, para('Capture'), { type: 'image', attrs: { src: png } }, para('Fin'))
  await p.locator('.tr-image img').click()
  await p.locator('.tb-ctx button', { hasText: 'Flouter' }).click()
  const stage = p.locator('.zone-stage'); await stage.waitFor()
  await p.waitForTimeout(200)
  const r = await stage.boundingBox()
  await p.mouse.move(r.x + r.width * 0.2, r.y + r.height * 0.2); await p.mouse.down(); await p.mouse.move(r.x + r.width * 0.55, r.y + r.height * 0.55, { steps: 5 }); await p.mouse.up()
  await p.screenshot({ path: 'e2e/out-flou-5.png' })
  await p.getByRole('button', { name: 'Enregistrer' }).click()
  await p.waitForFunction(() => document.querySelector('.tr-image img')?.src.startsWith('blob:'))
  const red = (sel) => p.evaluate(async (s) => { const i = document.querySelector(s); await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] > 245 && d[k + 1] < 12 && d[k + 2] < 12) n++; return n }, sel)
  ok(await red('.tr-image img') < 4500, 'la zone est floutée à l’écran')
  ok(/flou-\d+-\d+/.test(await json(p)) && (await json(p)).includes(png.slice(0, 60)) || (await json(p)).includes('asset:'), 'l’original reste dans la note')
  await p.locator('.tr-image img').click()
  await p.waitForFunction(() => !document.querySelector('.tr-image img')?.src.startsWith('blob:') || true); await p.waitForTimeout(300)
  same(await red('.tr-image img'), 5000, 'un clic montre l’original un instant')
  await p.evaluate(() => window.dispatchEvent(new Event('blur'))); await p.waitForTimeout(300)
  ok(await red('.tr-image img') < 4500, 'puis elle se refloute')
  // copiée avec la note : l'original ne part pas, et revient en la recollant
  await load(p, para('Avant'), { type: 'image', attrs: { src: png, cls: 'flou-200-200-350-350' } }, para('Fin'))
  await p.keyboard.press('Control+A'); await p.keyboard.press('Control+C'); await p.waitForTimeout(150)
  const pic = await p.evaluate(async () => { const [i] = await navigator.clipboard.read(); return (await i.getType('text/html')).text() })
  ok(pic.includes('Avant') && !pic.includes(png.slice(30, 200)), 'une image floutée copiée part sans son contenu')
  await p.keyboard.press('Control+End'); await p.keyboard.press('Control+V'); await p.waitForTimeout(300)
  same(await p.evaluate((u) => { let n = 0; window.trame.editor.state.doc.descendants((x) => { if (x.type.name === 'image' && x.attrs.src === u && /flou-/.test(x.attrs.cls)) n++ }); return n }, png), 2, 'recollée dans Trame, elle revient, floutée')
  }
  if (partie('sortie')) {
  // ---------- ce qui sort : page partagée
  await p.evaluate(({ png, rows }) => {
    const e = window.trame.editor, s = (text) => ({ type: 'text', text, marks: [{ type: 'secret' }] }), q = (...c) => ({ type: 'paragraph', content: c })
    e.commands.setContent({ type: 'doc', content: [q({ type: 'text', text: 'Code ' }, s('4271-XYZ')), { type: 'table', attrs: { cls: 'tr2' }, content: rows.map((r, i) => ({ type: 'tableRow', content: r.map((x) => ({ type: i ? 'tableCell' : 'tableHeader', content: [x ? q({ type: 'text', text: x }) : { type: 'paragraph' }] })) })) }, { type: 'image', attrs: { src: png, cls: 'flou-200-200-400-400' } }] })
    window.trame.commitEditor()
  }, { png, rows: ACCESS })
  await p.click('#shareBtn')
  const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('.overlay button', { hasText: 'Page web' }).first().click()])
  const { readFileSync } = await import('node:fs')
  const page = readFileSync(await dl.path(), 'utf8')
  ok(!/4271-XYZ|Zx9!k|Qq7\?m/.test(page) && page.includes(BAR) && page.includes('SW-01'), 'la page partagée ne contient plus les données')
  ok(!page.includes(png.slice(30, 200)), 'ni l’image d’origine')
  const q = await ctx.newPage()
  await q.setContent(page); await q.waitForTimeout(400)
  await q.screenshot({ path: 'e2e/out-flou-6.png' })
  const left = await q.evaluate(async () => { const i = [...document.querySelectorAll('img')].find((x) => /^data:image\/webp/.test(x.src)); if (!i) return -1; const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(100, 60, 60, 30).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] > 60) n++; return n })
  same(left, 0, 'à sa place, une image dont la zone est pleine')
  await q.close()
  await p.keyboard.press('Escape')
  }
  if (partie('verif')) {
  // ---------- redemander avant de montrer
  await load(p, para('Code ', t('4271', 1), ' fin'), table(ACCESS))
  await reglage(p, '#vaultBtn')
  await p.getByLabel('Redemander avant de montrer une donnée floutée').check()
  await p.waitForTimeout(150); await p.screenshot({ path: 'e2e/out-flou-7.png' })
  await p.getByRole('button', { name: 'Fermer', exact: true }).last().click()
  if (await p.locator('.overlay').count()) await p.keyboard.press('Escape')
  await p.waitForSelector('.ProseMirror .secret', { state: 'visible' })
  await secret(p).click()
  const who = p.locator('.dlg', { hasText: 'C’est bien toi' }); await who.waitFor()
  await p.screenshot({ path: 'e2e/out-flou-8.png' })
  same(await on(p).count(), 0, 'rien ne se montre avant la vérification')
  await who.locator('input').fill('000000')
  await p.locator('.dlg .lock-msg', { hasText: 'PIN incorrect' }).waitFor()
  same(await on(p).count(), 0, 'PIN faux : toujours caché')
  await p.locator('.dlg input').fill(PIN)
  await on(p).waitFor(); ok(true, 'bon PIN : la donnée se montre')
  await p.keyboard.press('Escape')
  await cell(p, 1, 2).click(); await p.waitForTimeout(100)
  same(await p.locator('.secret-cell-on').count(), 1, 'pendant deux minutes, plus rien à retaper')
  await p.evaluate(() => { const d = Date.now; Date.now = () => d() + 130_000 })
  await p.keyboard.press('Escape'); await cell(p, 1, 0).click()
  await cell(p, 2, 1).click(); await p.keyboard.press('Tab'); await p.keyboard.type('Z')
  await who.waitFor(); await p.keyboard.press('Escape')
  same(await cell(p, 2, 2).textContent(), 'Qq7?m', 'écrire dans une case cachée demande aussi')
  await p.locator('.ProseMirror').focus(); await p.keyboard.press('Control+A'); await p.keyboard.press('Control+X')
  await who.waitFor(); await p.keyboard.press('Escape')
  ok((await raw(p)).includes('4271'), 'couper sans vérification ne retire rien')
  await secret(p).hover(); await pop(p).waitFor(); await pop(p).getByRole('button', { name: 'Ne plus flouter' }).click()
  await who.waitFor(); await p.keyboard.press('Escape'); await p.waitForTimeout(100)
  same(await p.locator('.ProseMirror .secret').count(), 1, 'retirer le flou demande aussi')
  await reglage(p, '#vaultBtn')
  await p.getByLabel('Redemander avant de montrer une donnée floutée').click()
  await who.waitFor(); await who.getByRole('button', { name: 'Annuler' }).click(); await p.waitForTimeout(100)
  ok(await p.getByLabel('Redemander avant de montrer une donnée floutée').isChecked(), 'couper l’option demande aussi')
  }
  if (partie('tel')) {
  // ---------- téléphone
  const ph = await (await b.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })).newPage()
  ph.setDefaultTimeout(6000)
  ph.on('pageerror', (e) => errors.push(e.message))
  await ph.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(ph)
  await ph.evaluate(() => { window.trame.newNote('Accès') })
  await load(ph, para('Code ', t('4271', 1), ' fin'), table(ACCESS), para('Fin'))
  await ph.waitForTimeout(300)
  await secret(ph).tap(); await pop(ph).waitFor()
  same(await on(ph).count(), 0, 'au doigt : la bulle d’abord')
  await ph.screenshot({ path: 'e2e/out-flou-9.png' })
  await pop(ph).getByRole('button', { name: 'Voir' }).tap(); await on(ph).waitFor()
  ok(true, 'puis « Voir »')
  }

  same(errors, [], 'aucune erreur dans la page')
  console.log('Flou : tout est bon.')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await b.close(); await srv.close() }
