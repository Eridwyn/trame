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

/** Une copie de secours de dessin est-elle en base ? */
const brouillonEnBase = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open('trame'); r.onsuccess = () => { const g = r.result.transaction('meta').objectStore('meta').get('ink:brouillon'); g.onsuccess = () => { res(!!g.result); r.result.close() } } }))
const terminer = async () => {
  await ink().locator('#inkOv [data-a="done"], #inkOv button:has-text("Terminer")').first().click()
  await page.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached', timeout: 10000 })
}
const toasts = () => page.evaluate(() => window.__toasts || [])
const suivreToasts = () => page.evaluate(() => {
  window.__toasts = []
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.textContent) window.__toasts.push(n.textContent) })
    .observe(document.body, { childList: true, subtree: true })
})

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
  const mine = await f.evaluate(() => document.getElementById('inkList')?.textContent || '')
  ok(mine.includes('Icône e2e'), '« Mes icônes » affichées au dessin')
  ok(!mine.includes('Ma bibliothèque'), 'bibliothèque illisible : affichée vide, sans erreur')
  // retirer l'icône enregistre « Mes icônes »… mais pas la bibliothèque, qui n'a pas pu être lue
  // audit 0.3.8 v5 (données M1) : une icône arrivée par la synchro pendant que le dessin est ouvert n'est pas effacée
  const venue = { id: 'e2e2', name: 'Venue de la synchro', src: 'data:image/png;base64,iVBORw0KGgo=', ar: 1 }
  await f.evaluate((v) => DB.metaSet('inkIcons', v), [icone, venue])
  await f.evaluate(() => document.querySelector('#inkList [data-del="e2e1"]').click())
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
  // audit 0.3.8 v6 (code-perfs M1) : « Terminer » d'abord ; la copie de secours (lourde) n'est faite que s'il échoue
  await f5.evaluate(() => { const snap = window.TrameInk.snapshot; window.TrameInk.snapshot = () => { parent.sessionStorage.setItem('e2eSnaps', String(Number(parent.sessionStorage.getItem('e2eSnaps') || 0) + 1)); return snap() } })
  await page.evaluate(() => document.getElementById('lockBtn').click())
  await page.waitForSelector('#lockScreen', { timeout: 10000 })
  await ouvrirCoffre(page, { reprendre: false })
  ok(await dessinsEnBase(id) === avantVerrou + 1, '🔒 avec un dessin ouvert : le dessin est versé dans la note avant le verrouillage')
  ok(await page.evaluate(() => sessionStorage.getItem('e2eSnaps')) === null, 'pas de copie de secours faite (puis jetée) quand « Terminer » aboutit au verrouillage')
  await page.waitForTimeout(1200)
  ok(!(await page.$('#inkDraft')) && !(await brouillonEnBase()), 'au déverrouillage : aucun dessin non terminé proposé, aucune copie restée')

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
  await page.evaluate(() => { const t = window.trame, r = t.restoreDrafts.bind(t); t.restoreDrafts = (l) => { window.__drafts = l; return r(l) } })
  await page.click('#inkDraft button:has-text("Le remettre dans la note")')
  await page.waitForFunction(() => !document.getElementById('inkDraft'))
  await page.waitForTimeout(500)
  ok(await dessinsEnBase(id) === avantVerrou + 2, 'copie de secours remise dans la note')
  ok(await page.evaluate(async () => !(await window.trame.store.flush().then(() => new Promise((res) => { const r = indexedDB.open('trame'); r.onsuccess = () => { const g = r.result.transaction('meta').objectStore('meta').get('ink:brouillon'); g.onsuccess = () => { res(g.result); r.result.close() } } })))), 'copie de secours oubliée une fois reprise')
  // audit 0.3.8 v6 (code-perfs M3, M1) : la même copie remise une deuxième fois (pas pu être oubliée, ou dessin déjà
  // versé juste avant une fermeture) : pas de doublon
  await page.evaluate(() => window.trame.restoreDrafts(window.__drafts))
  await page.waitForTimeout(300)
  ok(await dessinsEnBase(id) === avantVerrou + 2, 'copie déjà dans sa note remise une 2e fois : pas de doublon')

  // 7. audit 0.3.8 v5 (cible M1) : « Terminer » pendant que la copie de secours s'écrit : pas de copie orpheline
  await suivreToasts()
  await page.evaluate((x) => window.trame.open(x), id)
  await page.waitForSelector('.ProseMirror[contenteditable="true"]')
  await page.click('.ProseMirror')
  await page.click('button[title^="Dessin / schéma"]')
  const f7 = await tracer(360, 300)
  // la copie part (page masquée), « Terminer » dans la foulée
  await f7.evaluate(() => { parent.dispatchEvent(new parent.Event('pagehide')); window.TrameInk.finish() })
  await page.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached', timeout: 10000 })
  await page.waitForTimeout(1500)
  ok(await dessinsEnBase(id) === avantVerrou + 3, '« Terminer » pendant la copie de secours : dessin dans la note')
  ok(!(await brouillonEnBase()), '« Terminer » pendant la copie de secours : pas de copie orpheline')

  // 8. audit 0.3.8 v6 (données M1) : note d'une version plus récente de Trame : le dessin ne s'ouvre pas (il serait perdu)
  await page.evaluate(() => { window.trame.newer = true })
  await page.locator('.ProseMirror img').first().dblclick()
  await page.waitForTimeout(800)
  ok(await page.evaluate(() => !document.querySelector('iframe.ink-frame:not([hidden])')), 'note plus récente : le dessin ne s’ouvre pas')
  ok((await toasts()).some((x) => /version plus récente/.test(x)), 'note plus récente : la raison est dite')
  await page.evaluate(() => { window.trame.newer = false })

  // 8 bis. audit 0.3.8 v6 (cible M4) : double-clic sur un dessin dans l'aperçu « Versions » : pas ouvert (« Terminer »
  //    viserait l'aperçu détruit et les traits seraient perdus), la raison est dite
  await page.evaluate(async (x) => { const t = window.trame; t.commitEditor(); await t.store.flush(); await t.store.snapshot(x, 'e2e'); await t.store.flush() }, id)
  await page.click('#versionsBtn')
  await page.waitForSelector('.ver-preview img')
  await page.locator('.ver-preview img').first().dblclick()
  await page.waitForTimeout(800)
  ok(await page.evaluate(() => !document.querySelector('iframe.ink-frame:not([hidden])')), 'aperçu « Versions » : le dessin ne s’ouvre pas')
  ok((await toasts()).some((x) => /restaure d’abord cette version/.test(x)), 'aperçu « Versions » : « restaure d’abord cette version » est dit')
  await page.click('.dlg.ver button:has-text("Fermer")')
  await page.waitForSelector('.dlg.ver', { state: 'detached' })

  // 9. audit 0.3.8 v6 (données M3, code-perfs M3) : photo annotée, copie de secours gardée, puis note relue de la base
  //    (photo sortie dans le magasin de fichiers) : « Le remettre » remplace la photo, sans l'ajouter à la fin ;
  //    et « Jeter » qui échoue le dit
  const pid = await page.evaluate(async () => { const n = window.trame.store.create('Général', 'Photo e2e'); await window.trame.store.flush(); return n.id })
  await page.evaluate((x) => window.trame.open(x), pid)
  await page.waitForSelector('.ProseMirror[contenteditable="true"]')
  await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 120; c.height = 90; const g = c.getContext('2d')
    for (let i = 0; i < 400; i++) { g.fillStyle = `hsl(${i * 37 % 360},70%,50%)`; g.fillRect((i * 13) % 120, (i * 7) % 90, 6, 6) }
    window.trame.editor.commands.insertContent({ type: 'image', attrs: { src: c.toDataURL('image/png'), caption: 'Légende e2e', width: '50%', align: 'center' } })
  })
  await page.evaluate(async () => { window.trame.commitEditor(); await window.trame.store.flush() })
  await page.locator('.ProseMirror img').first().dblclick()
  const f9 = await tracer(420, 300)
  await f9.evaluate(() => { window.TrameInk.finish = () => false })
  await page.evaluate(() => document.getElementById('lockBtn').click())
  await page.waitForSelector('#lockScreen', { timeout: 10000 })
  await ouvrirCoffre(page, { reprendre: false })
  await suivreToasts()
  await page.waitForSelector('#inkDraft', { timeout: 5000 })
  // audit 0.3.8 v6 (interface m2) : « Jeter » propose « Annuler » ; la copie n'est effacée qu'après quelques secondes
  await page.click('#inkDraft button:has-text("Jeter")')
  await page.waitForSelector('#toast.on .toast-act:has-text("Annuler")', { timeout: 3000 })
  await page.waitForTimeout(500)
  ok(await brouillonEnBase(), '« Jeter » : la copie reste le temps de pouvoir annuler (Trame fermée avant : elle reste)')
  await page.click('#toast .toast-act:has-text("Annuler")')
  await page.waitForSelector('#inkDraft', { timeout: 5000 })
  ok(await brouillonEnBase(), '« Annuler » : le dessin non terminé est reproposé, copie toujours là')
  await page.evaluate(() => { window.trame.draftDropMs = 200 })
  await page.evaluate(() => {
    const k = 'ink:brouillon', put = IDBObjectStore.prototype.put, del = IDBObjectStore.prototype.delete
    window.__idb = { put, del }
    IDBObjectStore.prototype.put = function (v, key) { if (key === k) throw new DOMException('plein', 'QuotaExceededError'); return put.call(this, v, key) }
    IDBObjectStore.prototype.delete = function (key) { if (key === k) throw new DOMException('plein', 'QuotaExceededError'); return del.call(this, key) }
  })
  await page.click('#inkDraft button:has-text("Jeter")')
  await page.waitForTimeout(600)
  ok((await toasts()).some((x) => /Pas pu jeter le dessin/.test(x)), '« Jeter » qui échoue : c’est dit')
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.__idb.put; IDBObjectStore.prototype.delete = window.__idb.del })
  ok(await brouillonEnBase(), 'copie toujours là après l’échec')
  await page.evaluate(() => window.trame.offerDrafts())
  await page.waitForSelector('#inkDraft', { timeout: 5000 })
  await page.click('#inkDraft button:has-text("Le remettre dans la note")')
  await page.waitForFunction(() => !document.getElementById('inkDraft'))
  await page.waitForTimeout(800)
  const photo = await page.evaluate(async (x) => { const t = window.trame; await t.store.flush(); await t.store.load(); const k = { image: 0, drawing: 0 }; const w = (n) => { if (n?.type in k) k[n.type]++; (n?.content || []).forEach(w) }; w(t.store.get(x).doc); return k }, pid)
  ok(photo.drawing === 1 && photo.image === 0, `photo annotée remise à sa place, pas en plus à la fin (${JSON.stringify(photo)})`)
  // audit 0.3.8 v6 (cible M6) : légende, largeur et alignement gardés
  const pattrs = await page.evaluate((x) => { let a = null; const w = (n) => { if (n?.type === 'drawing') a = n.attrs; (n?.content || []).forEach(w) }; w(window.trame.store.get(x).doc); return a }, pid)
  ok(pattrs?.caption === 'Légende e2e' && pattrs.width === '50%' && pattrs.align === 'center', `photo annotée remise : légende, largeur et alignement gardés (${JSON.stringify(pattrs && { caption: pattrs.caption, width: pattrs.width, align: pattrs.align })})`)
  await page.evaluate(() => { window.trame.draftDropMs = 8000 })

  // 10. audit 0.3.8 v6 (données M2) : note mise à la corbeille ailleurs pendant qu'on dessine : le dessin va dans
  //     « Dessin récupéré » au lieu d'être perdu
  await page.evaluate((x) => window.trame.open(x), pid)
  await page.waitForSelector('.ProseMirror[contenteditable="true"]')
  await page.locator('.ProseMirror img').first().dblclick()
  await tracer(380, 340)
  await page.evaluate(async (x) => { const t = window.trame; t.store.update(x, { trashed: Date.now() }); await t.store.flush(); await t.refreshAfterSync([x]) }, pid)
  await terminer()
  await page.waitForTimeout(800)
  const recup = await page.evaluate(async () => { const t = window.trame; await t.store.flush(); await t.store.load(); const n = t.store.active.filter((x) => x.title === 'Dessin récupéré'); let k = 0; const w = (d) => { if (d?.type === 'drawing') k++; (d?.content || []).forEach(w) }; n.forEach((x) => w(x.doc)); return { notes: n.length, dessins: k } })
  ok(recup.notes === 1 && recup.dessins === 1, `note mise à la corbeille pendant le dessin : dessin rangé dans « Dessin récupéré » (${JSON.stringify(recup)})`)
  ok((await toasts()).some((x) => /Dessin récupéré/.test(x)), 'et c’est dit')
  ok(!(await brouillonEnBase()), 'copie de secours oubliée une fois le dessin rangé')

  // 11. schéma neuf, « Ajouter le tableau d'adressage » avant « Terminer » : le tableau remplaçait le schéma
  const blocs = () => page.evaluate(async () => {
    const t = window.trame; t.commitEditor(); await t.store.flush(); await t.store.load()
    return t.store.get(t.current.id).doc.content.map((n) => n.type).filter((x) => x === 'drawing' || x === 'table')
  })
  for (const [nom, ouvrir] of [
    ['bouton ✏️', () => page.click('button[title^="Dessin / schéma"]')],
    ['Alt+D', () => page.keyboard.press('Alt+d')],
    ['commande /dessin', async () => { await page.fill('#q', '/dessin'); await page.keyboard.press('Enter') }],
  ]) {
    await page.click('#newNote')
    await page.waitForSelector('.ProseMirror[contenteditable="true"]')
    await page.click('.ProseMirror')
    await page.keyboard.type('Texte avant.')
    await page.keyboard.press('Enter')
    await ouvrir()
    await page.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 })
    const f11 = page.frames().find((fr) => /legacy\/dessin\.html/.test(fr.url()))
    await f11.waitForSelector('#inkOv.open', { timeout: 10000 })
    await f11.click('#inkMode [data-m=s]')
    await f11.click('[data-e=m]') // un petit réseau tout fait
    await page.waitForTimeout(600)
    await f11.click('#inkMore')
    await f11.click('#inkMoreM button:has-text("Ajouter le tableau")')
    await terminer()
    await page.waitForTimeout(500)
    const b = await blocs()
    ok(b.join() === 'drawing,table', `schéma neuf et tableau d’adressage (${nom}) : le schéma, puis le tableau (${b.join()})`)
    await page.keyboard.type('suite')
    const fin = await page.evaluate(() => window.trame.editor.getJSON().content.filter((n) => n.content || n.type === 'drawing').map((n) => (n.type === 'drawing' || n.type === 'table' ? n.type : (n.content || []).map((c) => c.text).join(''))))
    ok(fin.at(-1) === 'suite' && fin.at(-2) === 'table' && fin.filter((x) => /suite/.test(x)).length === 1, `ce qu’on tape ensuite va sous le tableau, pas dans son titre (${fin.join(' | ')})`)
  }

  // 12. écrire juste après avoir refermé l'outil : le dessin, resté sélectionné, était remplacé par le texte
  const suite = () => page.evaluate(async () => {
    const t = window.trame; t.commitEditor(); await t.store.flush(); await t.store.load()
    return t.store.get(t.current.id).doc.content.map((n) => (n.type === 'paragraph' ? (n.content || []).map((c) => c.text).join('') : n.type)).filter(Boolean).join(' | ')
  })
  const noteNeuve = async () => { await page.click('#newNote'); await page.waitForSelector('.ProseMirror[contenteditable="true"]'); await page.click('.ProseMirror'); await page.keyboard.type('Avant'); await page.keyboard.press('Enter') }
  const ouvert = async () => { await page.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 }); const q = page.frames().find((fr) => /legacy\/dessin\.html/.test(fr.url())); await q.waitForSelector('#inkOv.open'); await page.waitForTimeout(400); return q }
  for (const reseau of [true, false]) {
    const quoi = reseau ? 'schéma' : 'dessin simple'
    await noteNeuve()
    await page.keyboard.press('Alt+d')
    const f12 = await ouvert()
    await f12.click(`#inkMode [data-m=${reseau ? 's' : 'c'}]`)
    if (reseau) { await f12.click('[data-e=m]'); await page.waitForTimeout(600) } else await tracer(400, 300)
    await terminer()
    await page.keyboard.type('suite')
    ok(await suite() === 'Avant | drawing | suite', `${quoi} neuf, puis on écrit : le texte vient dessous (${await suite()})`)
    await page.locator('.tr-drawing img').first().dblclick()
    await tracer(620, 430)
    await terminer()
    await page.keyboard.type('X')
    ok(await suite() === 'Avant | drawing | Xsuite', `${quoi} rouvert et modifié, puis on écrit : toujours là (${await suite()})`)
    await page.locator('.tr-drawing img').first().dblclick()
    await ouvert()
    await ink().locator('#inkOv [data-a="cancel"]').first().click()
    await page.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' })
    await page.waitForTimeout(200)
    await page.keyboard.type('Y')
    ok(await suite() === 'Avant | drawing | YXsuite', `${quoi} refermé par « Annuler », puis on écrit : toujours là (${await suite()})`)
  }
  // appareil lent (l'image suivante se fait attendre) : les premières lettres tapées se perdaient
  await noteNeuve()
  await page.keyboard.press('Alt+d')
  await (await ouvert()).click('#inkMode [data-m=c]')
  await tracer(400, 300)
  await page.evaluate(() => { const r = window.requestAnimationFrame.bind(window); window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = (f) => setTimeout(() => r(f), 400) })
  await terminer()
  await page.keyboard.type('suite')
  await page.waitForTimeout(600) // les images en retard passent avant la suite
  await page.evaluate(() => { window.requestAnimationFrame = window.__raf })
  ok(await suite() === 'Avant | drawing | suite', `appareil lent : ce qu’on tape dès la fermeture n’est pas perdu (${await suite()})`)
  await noteNeuve()
  await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; c.getContext('2d').fillRect(20, 20, 90, 90); window.trame.editor.commands.insertContent({ type: 'image', attrs: { src: c.toDataURL('image/png') } }) })
  await page.locator('.tr-image img').first().dblclick()
  await tracer(620, 430)
  await terminer()
  await page.keyboard.type('suite')
  ok(await suite() === 'Avant | drawing | suite', `photo annotée, puis on écrit : toujours là (${await suite()})`)
  // 13. PDF : dans un grand tableau d'adressage, aucune adresse n'est coupée, feuille en hauteur ou en largeur
  await noteNeuve()
  await page.evaluate(() => {
    const T = (cls, R) => ({ type: 'table', attrs: { cls }, content: R.map((r, i) => ({ type: 'tableRow', content: r.map((t) => ({ type: i ? 'tableCell' : 'tableHeader', content: [{ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] }] })) })) })
    const H = ['Équipement', 'Type', 'Interface', 'Adresse IP', 'Masque', 'VLAN', 'DNS', 'Relié à', 'Interface distante', 'Liaison', 'Passerelle', 'Système / modèle', 'Rôle / services', 'Routes', 'Wi-Fi', 'Zone']
    const R = Array.from({ length: 8 }, (_, i) => [`PC-DIRECTION-0${i + 1}`, 'PC', '', `192.168.110.10${i}`, '/24', '10', '192.168.130.111, 192.168.130.112', 'SW-COEUR-01', `Gi1/0/${i + 1}`, 'Ethernet (RJ45 cuivre)', '192.168.110.254', 'Windows 11', 'Bureautique', '192.168.200.0/24 via 10.255.255.2', '', 'VLAN 10 Direction'])
    window.trame.editor.chain().focus('end').insertContent([T('inkplan', [H, ...R]), { type: 'paragraph' }, T(null, [['VLAN', 'L', 'M', 'M', 'J', 'V', 'S', 'D', 'Total'], ['10', '1', '0', '2', '1', '3', '0', '0', '7']])]).run()
  })
  await page.context().addInitScript(() => { window.print = () => {} })
  await page.click('button:has-text("Partager")')
  const [papier] = await Promise.all([page.context().waitForEvent('page'), page.click('.sh-out:has-text("PDF")')])
  await papier.waitForSelector('.editor table[data-fl]')
  await papier.emulateMedia({ media: 'print' })
  for (const [sens, width, height] of [['hauteur', 718, 1040], ['largeur', 1047, 718]]) {
    await papier.setViewportSize({ width, height })
    const r = await papier.evaluate(() => {
      const [plan, moi] = document.querySelectorAll('.editor table'), w = document.createTreeWalker(plan, 4), coupes = []
      for (let n; (n = w.nextNode());) for (const m of n.data.matchAll(/(?:\d+\.){3}\d+/g)) { const q = document.createRange(); q.setStart(n, m.index); q.setEnd(n, m.index + m[0].length); if (new Set([...q.getClientRects()].map((x) => Math.round(x.top))).size > 1) coupes.push(m[0]) }
      return { coupes: coupes.length, deborde: plan.offsetWidth - document.documentElement.clientWidth, police: getComputedStyle(plan).fontSize, moi: parseFloat(getComputedStyle(moi).fontSize) }
    })
    ok(!r.coupes && r.deborde <= 0 && r.moi > 12, `PDF, feuille en ${sens} : aucune adresse coupée, le tableau tient, un petit tableau garde sa taille ${JSON.stringify(r)}`)
  }
  await papier.close()
  ok(!csp.length, 'aucune violation de CSP ' + csp.join(' | '))
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) { console.error(e); console.error(errors, csp); await page.screenshot({ path: 'e2e/out-dessin-appli-ERREUR.png' }); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
