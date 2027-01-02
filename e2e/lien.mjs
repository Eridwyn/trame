// Essai : lecture d'un partage par lien chiffré (lire.html). node e2e/lien.mjs
import { createServer } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

process.env.VITE_PUBLIC_URL = `http://localhost:${PORT}/`
const srv = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, hmr: false, watch: null }, logLevel: 'error' })
await srv.listen()
const browser = await launch()
const bctx = await browser.newContext({ viewport: { width: 1200, height: 800 } })
const page = await bctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const shot = (n) => page.screenshot({ path: `e2e/out-lien-${n}.png` })
try {
  await page.goto(`http://localhost:${PORT}/lire.html`)
  // fabrique une page partagée (2 notes liées) et la scelle, dans le navigateur
  const { link, data, bad } = await page.evaluate(async () => {
    const L = await import('/src/share/link.ts')
    const R = await import('/src/share/render.ts')
    const n = (id, title, content) => ({ id, title, folder: 'Réseau', doc: { type: 'doc', content }, created: 1, updated: 2, pinned: false })
    const html = R.buildPage([
      n('a', 'VLAN', [{ type: 'paragraph', content: [{ type: 'text', text: 'voir ' }, { type: 'noteLink', attrs: { id: 'b', title: 'Trunk' } }, { type: 'text', text: ' · ' }, { type: 'text', text: 'site', marks: [{ type: 'link', attrs: { href: 'https://example.org' } }] }] }]),
      n('b', 'Trunk', [{ type: 'paragraph', content: [{ type: 'text', text: 'Tag 802.1Q' }] }, { type: 'image', attrs: { src: 'https://ailleurs.exemple/photo.png', alt: 'Baie' } }, { type: 'rawHtml', attrs: { html: '<p>x<img src="https://ailleurs.exemple/brut.png"></p>' } }]),
    ], { title: 'Cours réseau' })
    const s = await L.sealPage(html)
    const link = L.makeLink(location.href, { kind: 'url', url: 'https://stockage.exemple/partage.bin' }, s.key)
    const bad = L.makeLink(location.href, { kind: 'url', url: 'https://stockage.exemple/partage.bin' }, s.key.slice(0, -2) + (s.key.endsWith('AA') ? 'BB' : 'AA'))
    return { link, bad, data: Array.from(s.data) }
  })
  ok(!new TextDecoder().decode(new Uint8Array(data)).includes('Trunk'), 'fichier déposé : chiffré')
  const u = new URL(link)
  ok(u.pathname.endsWith('/lire.html') && u.hash.length > 50, 'lien : ' + link.slice(0, 60) + '…')
  await page.route('https://stockage.exemple/**', (r) => r.fulfill({ status: 200, body: Buffer.from(data), headers: { 'access-control-allow-origin': '*' } }))
  const asked = []
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  await bctx.route('https://ailleurs.exemple/**', (r) => { asked.push(r.request().headers().referer ?? 'sans referer'); return r.fulfill({ status: 200, body: PNG, headers: { 'content-type': 'image/png' } }) })
  await page.goto(link)
  const fr = page.frameLocator('iframe')
  await fr.locator('section h1').first().waitFor()
  // images gardées sur un autre site : rien n'est demandé avant le clic du lecteur
  await page.waitForTimeout(600)
  ok(asked.length === 0 && await fr.locator('.web-img').count() === 2, 'images du web : aucune demande à l’autre site à l’ouverture')
  ok(/^🖼 Baie : image gardée sur ailleurs\.exemple/.test(await fr.locator('.web-img').first().textContent()), 'une carte dit où est l’image')
  await fr.locator('a.notelink').click()
  await fr.locator('.web-img').first().waitFor()
  await shot('0-images-retenues')
  await page.click('.bar button:has-text("Images du web (2)")')
  await fr.locator('img[src="https://ailleurs.exemple/photo.png"]').waitFor()
  ok(await fr.locator('section:target h1').textContent() === 'Trunk', 'la note ouverte le reste')
  await fr.locator('img[src="https://ailleurs.exemple/photo.png"]').evaluate((i) => i.complete || new Promise((r) => { i.onload = i.onerror = r }))
  ok(await fr.locator('img[src^="https://ailleurs"]').evaluateAll((l) => l.length === 2 && l.every((i) => i.naturalWidth === 1)), 'au clic, les images s’affichent')
  ok(asked.length === 2 && asked.every((x) => x === 'sans referer') && !await page.isVisible('.bar button:has-text("Images du web")'), 'sans dire d’où vient le lecteur, et le bouton disparaît')
  await page.goto('about:blank'); await page.goto(link); await fr.locator('section h1').first().waitFor()
  ok((await fr.locator('section:first-of-type h1').textContent()) === 'VLAN', 'la page s’affiche, déchiffrée')
  ok((await page.title()) === 'Cours réseau', 'titre de l’onglet')
  ok(await page.isVisible('.bar button:has-text("PDF")'), 'PDF autorisé : bouton 📄 PDF dans la barre')
  ok((await page.getAttribute('iframe', 'sandbox')).includes('allow-modals'), 'PDF autorisé : l’impression du cadre est permise')
  await shot('1-page')
  await fr.locator('a.notelink').click()
  await page.waitForTimeout(200)
  ok((await fr.locator('section:target h1').textContent()) === 'Trunk', 'lien [[ ]] cliquable dans le lien partagé')
  const sandbox = await page.getAttribute('iframe', 'sandbox')
  ok(!sandbox.includes('allow-scripts'), 'contenu isolé : aucun script')
  await page.goto('about:blank'); await page.goto(`http://localhost:${PORT}/lire.html#1.xx`); await page.waitForSelector('h1')
  ok((await page.textContent('h1')) === 'Lien incomplet', 'lien abîmé : message clair')
  await page.goto('about:blank'); await page.goto(bad)
  await page.waitForSelector('h1:has-text("Lien incorrect")')
  ok(true, 'mauvaise clé : refusé')
  await page.unroute('https://stockage.exemple/**')
  await page.route('https://stockage.exemple/**', (r) => r.fulfill({ status: 404, body: '' }))
  await page.goto('about:blank'); await page.goto(link)
  await page.waitForSelector('h1:has-text("introuvable")')
  ok(true, 'partage retiré : message clair')
  await shot('2-retire')

  // ---------- depuis l'appli : faux stockage, durée, liste, révocation, expiration
  await page.unroute('https://stockage.exemple/**')
  const store = new Map()
  const handler = async (r) => {
    const u = new URL(r.request().url()), m = r.request().method()
    if (m === 'PUT') { store.set(u.pathname, r.request().postDataBuffer()); return r.fulfill({ status: 200, body: '', headers: { 'access-control-allow-origin': '*' } }) }
    if (m === 'DELETE') { store.delete(u.pathname); return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } }) }
    if (m === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT,DELETE' } })
    const b = store.get(u.pathname)
    return b ? r.fulfill({ status: 200, body: b, headers: { 'access-control-allow-origin': '*' } }) : r.fulfill({ status: 404, body: '' })
  }
  await page.context().route('https://stockage.exemple/**', handler)
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  await page.waitForSelector('#shareBtn', { state: 'attached' })
  await page.evaluate(async () => {
    const L = await import('/src/share/link.ts')
    let n = 0
    L.linkHosts.push({ id: 'faux', name: 'Faux Drive', ready: () => true,
      upload: async (data) => { const url = 'https://stockage.exemple/f' + (++n); await fetch(url, { method: 'PUT', body: data }); return { kind: 'url', url } },
      update: async (src, data) => { await fetch(src.url, { method: 'PUT', body: data }) },
      remove: async (src) => { await fetch(src.url, { method: 'DELETE' }) } })
  })
  await page.click('#newNote'); await page.fill('#title', 'Note partagée'); await page.click('.editor'); await page.keyboard.type('Contenu secret du lien')
  await page.waitForTimeout(500)
  await page.click('#shareBtn')
  await page.click('.sh-out:has-text("Lien à envoyer")')
  const D = '.dlg:has-text("Créer un lien")'
  await page.waitForSelector(D)
  ok((await page.$eval(`${D} select >> nth=0`, (s) => s.selectedOptions[0].textContent)) === '7 jours', 'durée par défaut : 7 jours')
  ok((await page.textContent(D)).includes('éteint') && (await page.textContent(D)).toLowerCase().includes('révocation'), 'les limites du partage direct sont expliquées')
  await page.selectOption(`${D} select >> nth=0`, { label: '24 heures' })
  // ancien mode, toujours proposé quand un Drive est branché : fichier chiffré déposé dessus
  await page.selectOption(`${D} select >> nth=1`, 'drive')
  ok(await page.isHidden(`${D} label:has-text("Protéger par un mot de passe")`), 'Drive : pas d’option mot de passe (elle ne protégerait rien)')
  ok((await page.textContent(D)).includes('Pas de mot de passe possible'), 'Drive : la fenêtre dit pourquoi')
  await page.click(`${D} .btn.primary`)
  await page.waitForSelector('.dlg:has-text("Lien prêt")')
  const url2 = await page.inputValue('.dlg:has-text("Lien prêt") input')
  ok(url2.startsWith(`http://localhost:${PORT}/lire.html#1.u`), 'lien créé depuis l’appli')
  ok(![...store.values()].some((b) => b.toString('latin1').includes('secret')), 'fichier déposé : chiffré')
  await page.click('.dlg:has-text("Lien prêt") .btn.primary')
  await page.waitForTimeout(300)
  ok((await page.textContent('.sh-links')).includes('1 actif'), 'liste « Mes liens de partage » : 1 actif')
  await shot('3-mes-liens')
  const rctx = await browser.newContext() // horloge à part (l'horloge simulée vaut pour tout un contexte)
  await rctx.route('https://stockage.exemple/**', handler)
  const reader = await rctx.newPage()
  await reader.goto(url2)
  await reader.frameLocator('iframe').locator('section h1').first().waitFor()
  ok((await reader.textContent('.bar')).includes('valable jusqu’au'), 'la page de lecture affiche la date limite')
  ok(!(await reader.$('.bar button:has-text("PDF")')), 'PDF non autorisé : pas de bouton PDF')
  ok(!!(await reader.$('.bar button:has-text("Actualiser")')), 'bouton « Actualiser » sur la page de lecture')
  // « toujours à jour » : une modification de la note est redéposée sur le stockage, au même lien
  await page.keyboard.press('Escape')
  await page.click('.editor'); await page.keyboard.press('Control+End'); await page.keyboard.type(' et ajout OSPF')
  await page.waitForFunction(async () => true)
  let seen = false
  for (let i = 0; i < 20 && !seen; i++) {
    await page.waitForTimeout(500)
    // ↻ Actualiser : la nouvelle version arrive sans recharger la page
    await reader.click('.bar button:has-text("Actualiser")')
    await reader.waitForFunction(() => !/Actualisation…/.test(document.querySelector('.bar')?.textContent ?? ''))
    await reader.waitForTimeout(200)
    await reader.frameLocator('iframe').locator('section h1').first().waitFor()
    seen = ((await reader.frameLocator('iframe').locator('section').first().textContent()) ?? '').includes('ajout OSPF')
  }
  ok(seen, 'toujours à jour : la modification arrive dans le lien Drive (même lien), par ↻ Actualiser')
  await reader.clock.install({ time: new Date(Date.now() + 2 * 864e5) })
  await reader.reload()
  await reader.waitForSelector('h1:has-text("expiré")')
  ok(true, 'après la date limite : « Partage expiré », même si le fichier existe encore')
  await rctx.close()
  // la fenêtre de partage a été fermée pour modifier la note : on la rouvre
  if (!(await page.$('.sh-links'))) { await page.click('#shareBtn'); await page.waitForSelector('.sh-link') }
  await page.click('.sh-link button:has-text("Révoquer")')
  await page.click('.dlg:has-text("Révoquer ce lien") .btn.primary')
  await page.waitForTimeout(400)
  ok(store.size === 0, 'révoquer : fichier supprimé du stockage')
  ok((await page.textContent('.sh-links')).includes('0 actif') && (await page.textContent('.sh-links')).includes('révoqué'), 'liste : lien marqué révoqué')
  const r2 = await page.context().newPage(); await r2.goto(url2)
  await r2.waitForSelector('h1:has-text("introuvable")'); ok(true, 'lien révoqué : ne s’ouvre plus'); await r2.close()
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST OK')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await browser.close(); await srv.close() }
