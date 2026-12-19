// Dessin depuis l'appli fabriquée (sa CSP comprise), comme dans Trame.exe : node e2e/dessin-appli.mjs
// (après une fabrication e2e). Insérer un dessin dans une note, puis le rouvrir par double-clic et le modifier.
// En CI, legacy/dessin.html est d'abord passé en fins de ligne Windows (CRLF), comme lors de la fabrication de
// Trame.exe : c'est ce qui bloquait les scripts du dessin en 0.2.18-0.2.21 (« Dessin indisponible … 'open' »).
/* global DB */ // réglages du dessin (legacy/dessin.html), lus dans le cadre par frame.evaluate
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage()
const errors = [], csp = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()) })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const ink = () => page.frameLocator('iframe.ink-frame')

/** Trace un rectangle dans le dessin ouvert (sans « Terminer »). */
async function tracer(x, y) {
  await page.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 })
  const f = page.frames().find((fr) => /legacy\/dessin\.html/.test(fr.url()))
  await f.waitForSelector('#inkOv.open', { timeout: 10000 })
  await page.waitForTimeout(400)
  await page.keyboard.press('r').catch(() => {})
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 180, y + 120, { steps: 8 }); await page.mouse.up()
  await page.waitForTimeout(300)
  return f
}
/** Dessins de la note telle qu'elle est enregistrée (relue de la base). */
const dessinsEnBase = (id) => page.evaluate(async (x) => { const t = window.trame; await t.store.load(); const out = []; const walk = (n) => { if (n?.type === 'drawing') out.push(n.attrs.src); (n?.content || []).forEach(walk) }; walk(t.store.get(x).doc); return out.length }, id)

/** Trace un rectangle dans le dessin ouvert puis clique « Terminer ». */
async function tracerEtTerminer(x, y) {
  await page.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 })
  const f = page.frames().find((fr) => /legacy\/dessin\.html/.test(fr.url()))
  await f.waitForSelector('#inkOv.open', { timeout: 10000 })
  await page.waitForTimeout(400)
  await page.keyboard.press('r').catch(() => {})
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 180, y + 120, { steps: 8 }); await page.mouse.up()
  await page.waitForTimeout(300)
  await ink().locator('#inkOv [data-a="done"], #inkOv button:has-text("Terminer")').first().click()
  await page.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached', timeout: 10000 })
}

try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  // les messages éphémères (« Dessin indisponible : … »)
  await page.evaluate(() => {
    window.__toasts = []
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.textContent) window.__toasts.push(n.textContent) })
      .observe(document.body, { childList: true, subtree: true })
  })
  const id = await page.evaluate(async () => { const n = window.trame.store.create('Général', 'Schéma'); await window.trame.store.flush(); return n.id })
  await page.evaluate((id) => window.trame.open(id), id)
  await page.waitForSelector('.ProseMirror[contenteditable="true"]')
  await page.click('.ProseMirror')

  // 1. insérer un dessin (bouton de la barre d'outils)
  await page.click('button[title^="Dessin / schéma"]')
  await tracerEtTerminer(400, 300)
  await page.waitForSelector('.ProseMirror img[src^="data:image/svg"], .ProseMirror img.ink, .ProseMirror [data-type="drawing"] img', { timeout: 5000 })
  const srcs = () => page.evaluate(() => { const out = []; const walk = (n) => { if (n?.type === 'drawing') out.push(n.attrs.src); (n?.content || []).forEach(walk) }; walk(window.trame.editor?.getJSON?.()); return out })
  const s1 = await srcs()
  ok(s1.length === 1, 'un dessin inséré dans la note')

  // 2. le rouvrir (double-clic) et le modifier
  const img = page.locator('.ProseMirror img').first()
  await img.dblclick()
  await tracerEtTerminer(650, 420)
  await page.waitForTimeout(300)
  const s2 = await srcs()
  ok(s2.length === 1 && s2[0] !== s1[0], 'dessin rouvert et modifié (même bloc, contenu changé)')

  // 3. audit 0.3.8 v4 (données I1) : les réglages du dessin passent par l'appli (chiffrés), et une valeur
  //    illisible ne casse rien et n'est jamais réécrite
  const f = page.frames().find((fr) => /legacy\/dessin\.html/.test(fr.url()))
  const icone = { id: 'e2e1', name: 'Icône e2e', src: 'data:image/png;base64,iVBORw0KGgo=', ar: 1 }
  await f.evaluate((v) => DB.metaSet('inkIcons', [v]), icone)
  const brut = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('trame'); r.onsuccess = () => { const g = r.result.transaction('meta').objectStore('meta').get('ink:inkIcons'); g.onsuccess = () => res(g.result && typeof g.result === 'object' && !Array.isArray(g.result) && '__trm' in g.result); r.result.close() } }))
  ok(brut === true, 'icône du dessin rangée chiffrée dans la base')
  ok(JSON.stringify(await f.evaluate(() => DB.metaGet('inkIcons'))) === JSON.stringify([icone]), 'relue par le dessin en clair (par l’appli)')
  // valeur illisible (comme l'enveloppe chiffrée que lisait l'ancien dessin sur un autre appareil)
  await f.evaluate(() => DB.metaSet('inkLib', { __trm: 'illisible' }))
  await page.keyboard.press('Escape').catch(() => {})
  await page.click('.ProseMirror')
  await page.click('button[title^="Dessin / schéma"]')
  await page.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 })
  await f.waitForSelector('#inkOv.open', { timeout: 10000 })
  await page.waitForTimeout(500)
  const mine = await f.evaluate(() => document.getElementById('inkMine')?.textContent || '')
  ok(mine.includes('Icône e2e'), '« Mes icônes » affichées au dessin')
  ok(mine.includes('Sélectionne des éléments'), 'bibliothèque illisible : affichée vide, sans erreur')
  // retirer l'icône enregistre « Mes icônes »… mais pas la bibliothèque, qui n'a pas pu être lue
  // audit 0.3.8 v5 (données M1) : une icône arrivée par la synchro pendant que le dessin est ouvert n'est pas effacée
  const venue = { id: 'e2e2', name: 'Venue de la synchro', src: 'data:image/png;base64,iVBORw0KGgo=', ar: 1 }
  await f.evaluate((v) => DB.metaSet('inkIcons', v), [icone, venue])
  await f.evaluate(() => document.querySelector('#inkMine [data-delic="e2e1"]').click())
  await page.waitForTimeout(400)
  ok(JSON.stringify(await f.evaluate(() => DB.metaGet('inkIcons'))) === JSON.stringify([venue]), 'icône retirée et enregistrée, celle venue de la synchro gardée')
  ok(JSON.stringify(await f.evaluate(() => DB.metaGet('inkLib'))) === JSON.stringify({ __trm: 'illisible' }), 'bibliothèque illisible jamais réécrite')

  // 4. audit 0.3.8 v4 (interface M2) : fermé par « Annuler », le focus revient à la note
  await ink().locator('#inkOv [data-a="cancel"]').first().click()
  await page.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached', timeout: 10000 })
  await page.waitForTimeout(200)
  ok(await page.evaluate(() => !!document.activeElement?.closest('.ProseMirror')), 'focus rendu à la note après « Annuler »')
  const avant = await page.evaluate(() => window.trame.editor.getText())
  await page.keyboard.type('xyz')
  ok((await page.evaluate(() => window.trame.editor.getText())).length === avant.length + 3, 'la frappe suivante va dans la note')

  const t = await page.evaluate(() => window.__toasts.filter((x) => /Dessin indisponible/.test(x)))
  ok(!t.length, 'aucun « Dessin indisponible » ' + t.join(' | '))

  // 5. audit 0.3.8 v5 (données C1, interface I1) : un dessin ouvert pas encore « Terminé »…
  const avantVerrou = await dessinsEnBase(id)
  await page.click('.ProseMirror')
  await page.click('button[title^="Dessin / schéma"]')
  const f5 = await tracer(420, 320)
  ok(await f5.evaluate(() => window.TrameInk.pending()), 'dessin ouvert avec des traits en attente')
  // …fermer l'onglet : le navigateur demande d'abord (on reste)
  const question = new Promise((res) => page.once('dialog', (d) => { res(d.type()); void d.dismiss().catch(() => {}) }))
  await page.close({ runBeforeUnload: true })
  ok(await Promise.race([question, new Promise((r) => setTimeout(() => r('aucune'), 3000))]) === 'beforeunload', 'fermer l’onglet avec un dessin en cours : le navigateur demande d’abord')
  ok(!page.isClosed() && await f5.evaluate(() => window.TrameInk.pending()), 'on reste : le dessin est toujours ouvert')
  // …🔒 (le bouton est sous le dessin plein écran : comme Ctrl+L ou le verrouillage automatique)
  await page.evaluate(() => document.getElementById('lockBtn').click())
  await page.waitForSelector('#lockScreen', { timeout: 10000 })
  await ouvrirCoffre(page, { reprendre: false })
  ok(await dessinsEnBase(id) === avantVerrou + 1, '🔒 avec un dessin ouvert : le dessin est versé dans la note avant le verrouillage')

  // 6. le dessin ne se termine pas (cadre bloqué) : copie de secours, proposée au déverrouillage
  await page.evaluate((x) => window.trame.open(x), id)
  await page.waitForSelector('.ProseMirror[contenteditable="true"]')
  await page.click('.ProseMirror')
  await page.click('button[title^="Dessin / schéma"]')
  const f6 = await tracer(380, 280)
  await f6.evaluate(() => { window.TrameInk.finish = () => false })
  await page.evaluate(() => document.getElementById('lockBtn').click())
  await page.waitForSelector('#lockScreen', { timeout: 10000 })
  await ouvrirCoffre(page, { reprendre: false })
  ok(await dessinsEnBase(id) === avantVerrou + 1, 'dessin pas versé (fin bloquée)')
  await page.waitForSelector('#inkDraft', { timeout: 5000 })
  ok((await page.textContent('#inkDraft')).includes('Schéma'), 'au déverrouillage : le dessin non terminé est proposé (' + (await page.textContent('#inkDraft')) + ')')
  await page.click('#inkDraft button:has-text("Le remettre dans la note")')
  await page.waitForFunction(() => !document.getElementById('inkDraft'))
  await page.waitForTimeout(500)
  ok(await dessinsEnBase(id) === avantVerrou + 2, 'copie de secours remise dans la note')
  ok(await page.evaluate(async () => !(await window.trame.store.flush().then(() => new Promise((res) => { const r = indexedDB.open('trame'); r.onsuccess = () => { const g = r.result.transaction('meta').objectStore('meta').get('ink:brouillon'); g.onsuccess = () => { res(g.result); r.result.close() } } })))), 'copie de secours oubliée une fois reprise')
  ok(!csp.length, 'aucune violation de CSP ' + csp.join(' | '))
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) { console.error(e); console.error(errors, csp); await page.screenshot({ path: 'e2e/out-dessin-appli-ERREUR.png' }); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
