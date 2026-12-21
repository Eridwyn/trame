// Plier / déplier façon Notion : titres, bloc dépliant, images. node e2e/pliage.mjs (après la fabrication e2e)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const p = await b.newPage({ viewport: { width: 1500, height: 900 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const visible = (txt) => p.evaluate((t) => { const n = [...document.querySelectorAll('.editor > *')].find((x) => x.textContent.includes(t)); return !!n && n.getBoundingClientRect().height > 0 }, txt)
const json = () => p.evaluate(() => window.trame.editor.getJSON())
const find = (doc, pred) => { const out = []; const w = (n) => { if (pred(n)) out.push(n); (n.content || []).forEach(w) }; w(doc); return out }
try {
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.click('#newNote')
  await p.fill('#title', 'Essai pliage')
  const png = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#c85'; g.fillRect(0, 0, 600, 400); return c.toDataURL('image/png') })
  await p.evaluate((png) => window.trame.editor.commands.setContent(
    `<h2>Partie A</h2><p>texte A1</p><img src="${png}" alt="capture A"><h3>Sous-partie A</h3><p>texte A2</p><h2>Partie B</h2><p>texte B1</p><p>texte B2</p>`, { emitUpdate: true }), png)
  await p.waitForTimeout(400)

  // titre : flèche au survol, plie jusqu'au titre suivant de même niveau
  await p.hover('.editor h2 >> nth=0')
  ok(await p.isVisible('.editor h2 >> nth=0 >> .fold-btn'), 'flèche visible au survol du titre')
  await p.click('.editor h2 >> nth=0 >> .fold-btn')
  ok(!(await visible('texte A1')) && !(await visible('Sous-partie A')) && !(await visible('texte A2')), 'partie A pliée (texte, image, sous-titre)')
  ok(await visible('Partie B') && await visible('texte B1'), 'partie B toujours visible')
  ok(find(await json(), (n) => n.type === 'heading' && n.attrs.folded).length === 1, 'pliage enregistré dans la note')
  ok((await p.evaluate(() => window.trame.editor.getHTML())).includes('texte A2'), 'le contenu plié reste dans la note (export, PDF)')
  await p.screenshot({ path: 'e2e/out-pliage-titre.png' })

  // on change de note et on revient : toujours plié
  const id = await p.evaluate(() => window.trame.current.id)
  await p.click('#newNote')
  await p.waitForTimeout(300)
  await p.evaluate((i) => window.trame.open(i), id)
  await p.waitForTimeout(400)
  ok(!(await visible('texte A1')), 'toujours plié après être revenu sur la note')

  // sommaire : un titre caché se déplie quand on clique dessus
  await p.click('#toc .toc-a:text-is("Sous-partie A")')
  await p.waitForTimeout(800)
  ok(await visible('Sous-partie A') && await visible('texte A1'), 'clic dans le sommaire sur un titre caché : la partie se déplie')

  // le curseur qui entre dans une partie pliée la déplie (pas d'écriture à l'aveugle)
  await p.click('.editor h2 >> nth=1 >> .fold-btn', { force: true })
  ok(!(await visible('texte B2')), 'partie B pliée')
  await p.evaluate(() => { const ed = window.trame.editor; let at = 0; ed.state.doc.descendants((n, pos) => { if (n.isText && n.text === 'texte B2') at = pos + 2 }); ed.commands.setTextSelection(at) })
  await p.waitForTimeout(100)
  ok(await visible('texte B2'), 'curseur dans la partie pliée : elle se déplie')

  // image repliée : une ligne, cliquer pour la réafficher
  await p.hover('.editor .tr-media')
  await p.click('.editor .tr-media .tr-fold')
  ok(await p.isVisible('.editor .tr-media .tr-folded-bar'), 'image repliée : une ligne')
  ok((await p.textContent('.editor .tr-media .tr-folded-bar')).includes('capture A'), 'la ligne montre la légende ou le texte de l’image')
  ok(await p.$eval('.editor .tr-media img', (i) => i.getBoundingClientRect().height === 0), 'l’image est cachée')
  ok(find(await json(), (n) => n.type === 'image' && n.attrs.folded).length === 1, 'image repliée enregistrée dans la note')
  await p.click('.editor .tr-media .tr-folded-bar')
  ok(await p.$eval('.editor .tr-media img', (i) => i.getBoundingClientRect().height > 50), 'clic sur la ligne : l’image revient')

  // une image repliée n'est pas chargée
  await p.evaluate((png) => window.trame.editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'avant' }] }, { type: 'image', attrs: { src: png, folded: true } }] }), png)
  await p.waitForTimeout(400)
  ok(await p.$eval('.editor .tr-media img', (i) => !i.getAttribute('src')), 'image repliée : pas chargée')
  await p.click('.editor .tr-media .tr-folded-bar')
  await p.waitForTimeout(300)
  ok(await p.$eval('.editor .tr-media img', (i) => !!i.getAttribute('src')), 'dépliée : chargée')

  // bloc dépliant depuis la barre
  await p.evaluate(() => window.trame.editor.commands.setContent('<p>Titre du bloc</p><p>Contenu caché</p><p>après</p>'))
  await p.evaluate(() => window.trame.editor.commands.setTextSelection({ from: 2, to: 20 }))
  await p.click('.toolbar button[title^="Bloc dépliant"]')
  ok(await p.isVisible('.editor .tr-toggle'), 'bloc dépliant créé autour de la sélection')
  ok(find(await json(), (n) => n.type === 'foldBlock').length === 1, 'bloc enregistré dans la note')
  await p.click('.editor .tr-toggle-btn')
  ok(!(await p.isVisible('.editor .tr-toggle p:text-is("Contenu caché")')) && await p.isVisible('.editor .tr-toggle p:text-is("Titre du bloc")'), 'replié : la première ligne reste, le reste se cache')
  ok(find(await json(), (n) => n.type === 'foldBlock' && n.attrs.open === false).length === 1, 'bloc fermé enregistré')
  await p.screenshot({ path: 'e2e/out-pliage-bloc.png' })
  await p.click('.editor .tr-toggle-btn')
  ok(await p.isVisible('.editor .tr-toggle p:text-is("Contenu caché")'), 'déplié : le contenu revient')

  // Ctrl+K : tout replier / tout déplier
  await p.evaluate(() => window.trame.editor.commands.setContent('<h2>Un</h2><p>u</p><h2>Deux</h2><p>d</p><div class="tr-toggle"><p>t</p><p>caché</p></div>'))
  await p.evaluate(() => window.trame.run('tout-replier'))
  ok(!(await visible('u')) && !(await visible('d')), 'tout replier : titres pliés')
  await p.evaluate(() => window.trame.run('tout-deplier'))
  ok(await visible('u') && await visible('d'), 'tout déplier')
  // annuler
  await p.evaluate(() => window.trame.run('tout-replier'))
  await p.click('.editor h2 >> nth=0')
  await p.keyboard.press('Control+z')
  ok(await visible('u'), 'Ctrl+Z annule le pliage')
  ok(!errors.length, 'aucune erreur ' + errors.join(' | '))
} catch (e) { console.log('ECHEC', e.message); await p.screenshot({ path: 'e2e/out-pliage-echec.png' }); process.exitCode = 1 }
finally { await b.close(); await srv.close() }
