// Polices et tailles du texte : réglage général (appareil) et menu « Aa » (passage, enregistré dans la note).
// node e2e/polices.mjs (après la fabrication e2e)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const p = await b.newPage({ viewport: { width: 1400, height: 900 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const size = (sel) => p.$eval(sel, (n) => parseFloat(getComputedStyle(n).fontSize))
const paste = (html) => p.evaluate((html) => {
  const dt = new DataTransfer(); dt.setData('text/html', html); dt.setData('text/plain', 'x')
  document.querySelector('.editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, html)
try {
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.click('#newNote')
  await p.fill('#title', 'Essai polices')
  await p.click('.editor')
  await p.keyboard.type('Un mot important ici.')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Deuxième ligne.')
  ok(await size('.editor p') === 15.5, 'taille d’origine : 15,5 px')

  // menu Aa sur une sélection
  await p.evaluate(() => { const ed = window.trame.editor; ed.commands.setTextSelection({ from: 4, to: 13 }) })
  await p.click('.tb-aa > button')
  ok(await p.isVisible('.aa-menu'), 'menu Aa ouvert')
  await p.click('.aa-menu .aa-i:text-is("Grand")')
  ok(await p.isHidden('.aa-menu'), 'menu refermé après le choix')
  ok(await p.$eval('.editor p span[style*="font-size"]', (s) => s.textContent + '|' + s.style.fontSize) === 'mot impor|1.25em', 'passage en « Grand » (1,25 em)')
  await p.click('.tb-aa > button')
  ok(await p.isVisible('.aa-menu .aa-i.on:text-is("Grand")'), 'la taille du passage est cochée')
  await p.screenshot({ path: 'e2e/out-polices-menu.png' })
  await p.click('.aa-menu .aa-i:text-is("Livre")')
  ok(await p.$eval('.editor p span[data-font]', (s) => s.dataset.font + '|' + getComputedStyle(s).fontFamily.split(',')[0]) === 'livre|Georgia', 'passage en police « Livre »')
  const json = await p.evaluate(() => JSON.stringify(window.trame.editor.getJSON()))
  ok(json.includes('"font":"livre"') && json.includes('"fontSize":"1.25em"'), 'enregistré dans la note')
  // annuler la mise en forme
  await p.click('.tb-row button[title="Effacer la mise en forme"]')
  ok(!(await p.$('.editor p span[data-font]')), '« Effacer la mise en forme » enlève police et taille')
  await p.keyboard.press('Control+z')
  ok(!!(await p.$('.editor p span[data-font]')), 'Ctrl+Z les remet')

  // collage : une police venue d'une page web n'entre pas ; celle de Trame (copier-coller entre notes) oui
  await p.evaluate(() => { const ed = window.trame.editor; ed.commands.setTextSelection(ed.state.doc.content.size - 1) })
  await paste('<p><span style="font-family: Comic Sans MS; color: red">web</span> et <span data-font="fixe">trame</span> et <span data-font="pirate">x</span></p>')
  await p.waitForTimeout(200)
  const doc = await p.evaluate(() => JSON.stringify(window.trame.editor.getJSON()))
  ok(!/Comic/.test(doc), 'police d’une page web collée : ignorée')
  ok(doc.includes('"font":"fixe"') && !doc.includes('pirate'), 'police de Trame collée : gardée (nom inconnu ignoré)')

  // réglage général
  await p.evaluate(() => window.trame.run('theme'))
  await p.click('.dlg .ap-fold summary')
  await p.waitForSelector('.dlg .tp-fs')
  await p.click('.dlg .tp-fs button:has-text("Très grande")')
  ok(Math.abs(await size('.editor p') - 15.5 * 1.25) < 0.1, 'taille générale « Très grande » : texte agrandi')
  ok(Math.abs(await size('.editor h1, .title') - 30 * 1.25) < 0.2, 'le titre de la note suit')
  ok(Math.abs(await p.$eval('.editor p span[style*="font-size"]', (s) => parseFloat(getComputedStyle(s).fontSize)) - 15.5 * 1.25 * 1.25) < 0.2, 'le passage « Grand » suit (relatif)')
  await p.click('.dlg .tp-ff button:has-text("Très lisible")')
  await p.screenshot({ path: 'e2e/out-polices-reglage.png' })
  ok((await p.$eval('.editor', (n) => getComputedStyle(n).fontFamily)).startsWith('Verdana'), 'police générale « Très lisible »')
  await p.click('.dlg .dlg-btns .btn')
  await p.reload(); await ouvrirCoffre(p)
  await p.waitForSelector('.editor p')
  ok(Math.abs(await size('.editor p') - 15.5 * 1.25) < 0.1, 'réglage gardé après rechargement')
  ok(await p.evaluate(() => localStorage.getItem('trame-fsize')) === 'tres-grande', 'réglage sur l’appareil (pas dans la note)')
  // téléphone
  await p.setViewportSize({ width: 390, height: 800 })
  await p.waitForTimeout(200)
  ok(Math.abs(await size('.editor p') - 17 * 1.25) < 0.1, 'téléphone : 17 px × réglage')
  ok(!errors.length, 'aucune erreur ' + errors.join(' | '))
} catch (e) { console.log('ECHEC', e.message); await p.screenshot({ path: 'e2e/out-polices-echec.png' }); process.exitCode = 1 }
finally { await b.close(); await srv.close() }
