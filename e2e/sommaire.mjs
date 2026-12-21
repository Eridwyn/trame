// Sommaire de la note (titres H1-H3) : node e2e/sommaire.mjs (après build)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const p = await b.newPage({ viewport: { width: 1500, height: 850 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const lorem = '<p>' + 'Texte de la section, assez long pour faire défiler la note. '.repeat(14) + '</p>'
const html = ['<h1>Réseau</h1>', lorem, '<h2>VLAN</h2>', lorem, lorem, '<h3>Ports</h3>', lorem, '<h2>Routage</h2>', lorem, lorem, '<h1>Linux</h1>', lorem, '<h2>Fin</h2>', '<p>court</p>'].join('')
const paste = (html) => p.evaluate((html) => {
  const dt = new DataTransfer(); dt.setData('text/html', html); dt.setData('text/plain', 'x')
  document.querySelector('.editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, html)
const items = (sel) => p.$$eval(sel + ' .toc-a', (a) => a.map((x) => x.textContent))
const active = (sel) => p.$eval(sel, (n) => n.querySelector('.toc-i.on .toc-a')?.textContent ?? null)
try {
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.click('#newNote')
  await p.fill('#title', 'Essai sommaire')
  await p.click('.editor')
  ok(await p.isHidden('#tocBtn'), 'pas de titre : pas de bouton sommaire')
  await paste(html)
  await p.waitForTimeout(400)
  ok((await items('#toc')).join('|') === 'Réseau|VLAN|Ports|Routage|Linux|Fin', 'les titres apparaissent dans le panneau')
  ok(await p.isVisible('#toc'), 'panneau visible à côté du texte')
  const ind = await p.$$eval('#toc .toc-i', (r) => r.map((x) => x.style.getPropertyValue('--d')))
  ok(ind.join(',') === '0,1,2,1,0,1', 'titres rangés en arbre ' + ind)
  await p.evaluate(() => { document.querySelector('#scroll').scrollTop = 0 })
  await p.waitForTimeout(250)
  ok(await active('#toc') === 'Réseau', 'en haut : « Réseau » surligné')
  await p.screenshot({ path: 'e2e/out-sommaire-1.png' })

  // clic : défile jusqu'au titre
  await p.click('#toc .toc-a:has-text("Routage")')
  await p.waitForTimeout(900)
  const y = await p.evaluate(() => { const s = document.querySelector('#scroll').getBoundingClientRect().top; const h = [...document.querySelectorAll('.editor h2')].find((x) => x.textContent === 'Routage'); return h.getBoundingClientRect().top - s })
  ok(y >= 0 && y < 60, 'clic : le titre « Routage » arrive en haut (' + Math.round(y) + ' px)')
  ok(await active('#toc') === 'Routage', 'titre cliqué surligné')
  ok(await p.evaluate(() => [...document.querySelectorAll('.editor h2')].find((x) => x.textContent === 'Routage').classList.contains('toc-flash')), 'le titre cliqué clignote')

  // défilement à la main : le surlignage suit
  await p.evaluate(() => { const h = [...document.querySelectorAll('.editor h3')].find((x) => x.textContent === 'Ports'); const s = document.querySelector('#scroll'); s.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 })); s.scrollTop += h.getBoundingClientRect().top - s.getBoundingClientRect().top - 20 })
  await p.waitForTimeout(250)
  ok(await active('#toc') === 'Ports', 'défilement : « Ports » surligné')
  await p.evaluate(() => { const s = document.querySelector('#scroll'); s.scrollTop = s.scrollHeight })
  await p.waitForTimeout(250)
  ok(await active('#toc') === 'Fin', 'tout en bas : le dernier titre est surligné')
  await p.screenshot({ path: 'e2e/out-sommaire-2.png' })

  // repli d'une branche
  await p.click('#toc .toc-i:has(.toc-a:text-is("Réseau")) .toc-tw')
  ok((await items('#toc')).join('|') === 'Réseau|Linux|Fin', 'branche « Réseau » repliée')
  await p.click('#toc .toc-i:has(.toc-a:text-is("Réseau")) .toc-tw')
  ok((await items('#toc')).length === 6, 'branche dépliée')

  // frappe : mise à jour en direct
  await p.evaluate(() => { document.querySelector('#scroll').scrollTop = 0 })
  await p.click('.editor h1 >> nth=0')
  await p.keyboard.press('End')
  await p.keyboard.type(' IP')
  await p.waitForTimeout(400)
  ok((await items('#toc'))[0] === 'Réseau IP', 'renommage d’un titre suivi en direct')

  // masquer : mémorisé
  await p.click('#toc .toc-x')
  ok(await p.isHidden('#toc'), 'panneau masqué')
  ok(await p.evaluate(() => localStorage.getItem('trame-toc')) === '0', 'choix mémorisé')
  await p.reload(); await ouvrirCoffre(p)
  await p.waitForSelector('#tocBtn:not([hidden])')
  ok(await p.isHidden('#toc'), 'toujours masqué après rechargement')
  await p.click('#tocBtn')
  ok(await p.isVisible('#toc'), 'bouton 📑 : panneau réaffiché')

  // écran étroit : menu par-dessus la note
  await p.setViewportSize({ width: 1000, height: 800 })
  await p.waitForTimeout(200)
  ok(await p.isHidden('#toc'), 'étroit : pas de panneau')
  await p.click('#tocBtn')
  ok(await p.isVisible('#tocPop'), 'étroit : le menu sommaire s’ouvre')
  await p.screenshot({ path: 'e2e/out-sommaire-3.png' })
  await p.click('#tocPop .toc-a:has-text("VLAN")')
  await p.waitForTimeout(900)
  ok(await p.isHidden('#tocPop'), 'menu refermé après le clic')
  const y2 = await p.evaluate(() => { const s = document.querySelector('#scroll').getBoundingClientRect().top; const h = [...document.querySelectorAll(".editor h2")].find((x) => x.textContent === "VLAN"); return h.getBoundingClientRect().top - s })
  ok(y2 >= 0 && y2 < 60, 'étroit : « VLAN » en haut')

  // barre latérale réduite : la place libérée suffit pour le panneau
  await p.setViewportSize({ width: 1340, height: 800 })
  await p.evaluate(() => document.documentElement.style.setProperty('--sidew', '220px'))
  await p.waitForTimeout(200)
  ok(await p.isVisible('#toc'), 'barre latérale étroite : panneau affiché')

  // téléphone
  await p.setViewportSize({ width: 390, height: 800 })
  await p.waitForTimeout(200)
  await p.click('#tocBtn')
  ok(await p.isVisible('#tocPop'), 'téléphone : menu sommaire')
  const w = await p.$eval('#tocPop', (n) => n.getBoundingClientRect().width)
  ok(w > 360, 'téléphone : menu sur toute la largeur')
  await p.screenshot({ path: 'e2e/out-sommaire-4.png' })
  await p.click('#tocPop .toc-a:has-text("Ports")')
  await p.waitForTimeout(900)
  ok(await p.isHidden('#tocPop'), 'téléphone : menu refermé')

  // note avec des captures (chargées à la demande) : elles se chargent en route et poussaient le titre vers le bas
  await p.setViewportSize({ width: 1600, height: 900 })
  await p.click('#newNote')
  await p.fill('#title', 'Sommaire et captures')
  const png = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 1200; c.height = 900; const g = c.getContext('2d'); g.fillStyle = '#58c'; g.fillRect(0, 0, 1200, 900); return c.toDataURL('image/png') })
  const sec = '<p>' + 'Texte de remplissage. '.repeat(40) + '</p>'
  let doc = ''
  for (let i = 1; i <= 12; i++) doc += `<h2>Partie ${i}</h2>${sec}<img src="${png}">${sec}`
  await p.evaluate((h) => window.trame.editor.commands.setContent(h, { emitUpdate: true }), doc)
  await p.waitForTimeout(500)
  await p.evaluate(() => { document.querySelector('#scroll').scrollTop = 0 })
  await p.waitForTimeout(400)
  const enAttente = await p.$$eval('.editor .tr-media img', (a) => a.filter((i) => !i.getAttribute('src')).length)
  ok(enAttente >= 8, 'captures loin de l’écran pas encore chargées (' + enAttente + ')')
  const ecart = (t) => p.evaluate((t) => { const s = document.querySelector('#scroll').getBoundingClientRect().top; const h = [...document.querySelectorAll('.editor h2')].find((x) => x.textContent === t); return Math.round(h.getBoundingClientRect().top - s) }, t)
  for (const n of [9, 3, 12, 6, 7]) {
    await p.click(`#toc .toc-a:text-is("Partie ${n}")`)
    await p.waitForTimeout(1200)
    const y = await ecart('Partie ' + n)
    ok(y >= 0 && y < 60, `captures : « Partie ${n} » arrive en haut (${y} px)`)
    ok(await active('#toc') === 'Partie ' + n, `captures : « Partie ${n} » surligné`)
  }
  // tout en bas : le titre cliqué reste surligné même s'il ne peut pas monter jusqu'en haut
  await p.evaluate(() => { const s = document.querySelector('#scroll'); s.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 })); s.scrollTop = s.scrollHeight })
  await p.waitForTimeout(300)
  await p.evaluate(() => window.trame.editor.commands.insertContentAt(window.trame.editor.state.doc.content.size, '<h2>Annexe</h2><p>court</p>'))
  await p.waitForTimeout(400)
  await p.click('#toc .toc-a:text-is("Partie 12")')
  await p.waitForTimeout(1200)
  ok(await active('#toc') === 'Partie 12', 'en bas de note : le titre cliqué reste surligné (pas « Annexe »)')
  ok(!errors.length, 'aucune erreur ' + errors.join(' | '))
} catch (e) { console.log('ECHEC', e.message); await p.screenshot({ path: 'e2e/out-sommaire-echec.png' }); process.exitCode = 1 }
finally { await b.close(); await srv.close() }
