// Stockage plein (test anti-perte) : node e2e/plein.mjs (après une fabrication e2e, voir e2e/run.mjs)
//  1. Estimation du navigateur à 99 % : bandeau « stockage plein », note en lecture seule, une frappe affiche la
//     fenêtre « Stockage plein » (avec les solutions) et ne change rien à la note.
//  2. La place revient + « Réessayer » : la note redevient modifiable.
//  3. Écriture REFUSÉE par IndexedDB (QuotaExceededError) pendant la frappe : lecture seule tout de suite, le texte
//     tapé reste affiché ; la place revient → il est enregistré, et retrouvé après rechargement.
//  4. « Alléger l'historique » affiche la place gagnée avant de valider.
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const errors = []
try {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 } })
  // place simulée, réglable depuis l'essai (window.__usage)
  await ctx.addInitScript(() => {
    window.__usage = 0.2
    navigator.storage.estimate = async () => ({ usage: window.__usage * 5e9, quota: 5e9 })
  })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(p)
  await p.click('#newNote')
  await p.fill('#title', 'Note avant le plein')
  await p.click('.editor')
  await p.keyboard.type('texte déjà enregistré')
  await p.waitForFunction(() => document.querySelector('#status')?.textContent.includes('Enregistré'), null, { timeout: 10000 })
  // quelques versions pour « Alléger »
  for (let i = 0; i < 8; i++) await p.evaluate((i) => window.trame.store.snapshot(window.trame.current.id, 'Avant modification ' + i), i)

  // 1. presque plein puis plein
  await p.evaluate(async () => { window.__usage = 0.92; await window.trame.space.check() })
  await p.waitForSelector('#storageFull.banner.warn')
  ok((await p.textContent('#storageFull')).includes('presque plein'), 'alerte « presque plein » visible à 92 %')
  ok(await p.evaluate(() => document.querySelector('.editor')?.getAttribute('contenteditable') === 'true'), 'à 92 % on écrit encore')
  await p.evaluate(async () => { window.__usage = 0.99; await window.trame.space.check() })
  await p.waitForSelector('#storageFull.banner.error')
  ok((await p.textContent('#storageFull')).includes('lecture seule'), 'bandeau « stockage plein » : lecture seule')
  ok(await p.evaluate(() => document.querySelector('.editor')?.getAttribute('contenteditable') === 'false'), 'note en lecture seule')
  await p.click('.editor')
  await p.keyboard.type('x')
  await p.waitForSelector('.dlg:has-text("Stockage plein")')
  const dlg = await p.textContent('.dlg:has-text("Stockage plein")')
  ok(dlg.includes('Alléger') && dlg.includes('Notes les plus lourdes') && dlg.includes('Trame.exe'), 'une frappe explique pourquoi, avec les 3 solutions')
  ok(!(await p.textContent('.editor')).includes('x') || (await p.textContent('.editor')) === 'texte déjà enregistré', 'la frappe n’a rien changé')
  await p.waitForFunction(() => /gagnés|Rien à retirer/.test(document.querySelector('.space-dlg')?.textContent ?? ''), null, { timeout: 10000 })
  const gain = await p.textContent('.space-dlg p.muted.small')
  ok(/gagnés/.test(gain), 'place gagnée calculée avant de valider : ' + gain)
  ok(await p.isVisible('.space-dlg button:has-text("Alléger (gagner")'), 'le bouton dit la place gagnée')
  await p.screenshot({ path: 'e2e/out-plein-1.png' })

  // 2. la place revient
  await p.evaluate(() => { window.__usage = 0.5 })
  await p.click('.space-dlg button:has-text("Réessayer")')
  await p.waitForFunction(() => document.querySelector('.editor')?.getAttribute('contenteditable') === 'true', null, { timeout: 10000 })
  ok(!(await p.$('#storageFull')), 'place revenue : bandeau retiré, note modifiable')
  await p.keyboard.press('Escape').catch(() => {})

  // 3. écriture refusée faute de place pendant la frappe
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    window.__restorePut = () => { IDBObjectStore.prototype.put = put }
    IDBObjectStore.prototype.put = function () { throw new DOMException('plus de place', 'QuotaExceededError') }
  })
  await p.click('.editor')
  await p.keyboard.press('End')
  await p.keyboard.type(' puis texte tapé pendant le refus')
  await p.waitForSelector('#storageFull.banner.error', { timeout: 10000 })
  ok(true, 'écriture refusée : lecture seule tout de suite')
  ok((await p.textContent('.editor')).includes('pendant le refus'), 'le texte tapé reste affiché')
  ok(await p.evaluate(() => window.trame.store.isDirty()), 'gardé en mémoire (et dans le journal)')
  await p.evaluate(() => window.__restorePut())
  await p.click('#storageFull button')
  await p.waitForSelector('.space-dlg')
  await p.click('.space-dlg button:has-text("Réessayer")')
  await p.waitForFunction(() => !window.trame.store.isDirty() && window.trame.store.state.kind === 'saved', null, { timeout: 10000 })
  ok(true, 'place revenue : enregistré')
  await p.reload()
  await ouvrirCoffre(p)
  await p.click('.note-item:has-text("Note avant le plein")')
  await p.waitForFunction(() => document.querySelector('.editor')?.textContent.includes('pendant le refus'), null, { timeout: 5000 })
  ok(true, 'rien de perdu après rechargement')
  ok(errors.length === 0, 'aucune erreur JS ' + errors.join(' | '))
} finally { await browser.close(); srv.httpServer.close() }
