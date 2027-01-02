// Essai : partage direct entre appareils (0.3.7). node e2e/partage-direct.mjs
// L'appareil de l'auteur (onglet Trame, coffre ouvert) crée un lien ; un autre navigateur l'ouvre :
// version allégée tout de suite (rangée dans le lien), puis version complète en direct (WebRTC).
// Auteur absent : la version allégée reste, avec un message clair. Lien révoqué : « plus servi ».
import { createServer } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
import { startRdv } from './rdv-local.mjs'

const RDV_PORT = PORT + 1
process.env.VITE_PUBLIC_URL = `http://localhost:${PORT}/`
process.env.VITE_RDV_URL = `http://localhost:${RDV_PORT}`
// hmr et surveillance coupées : un fichier modifié pendant l'essai rechargeait la page (coffre reverrouillé, essai en échec)
const srv = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, hmr: false, watch: null }, logLevel: 'error' })
await srv.listen()
const rdv = await startRdv(RDV_PORT, srv)
// adresses locales visibles (comme Trame.exe) : sinon WebRTC cache les adresses derrière un nom .local
const browser = await launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] })
const auteur = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage()
const lecteurCtx = await browser.newContext({ viewport: { width: 1100, height: 760 } })
const errors = []
auteur.on('pageerror', (e) => errors.push('auteur : ' + e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const pill = (p) => p.locator('.lp-pill')
try {
  await auteur.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(auteur)
  await auteur.waitForSelector('#shareBtn', { state: 'attached' })
  const made = await auteur.evaluate(async () => {
    const C = await import('/src/share/p2p/create.ts')
    // petite image (PNG 2×2) : dans la version allégée, elle devient un aperçu
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg=='
    const n = (id, title, content) => ({ id, title, folder: 'Réseau', doc: { type: 'doc', content }, created: 1, updated: 2, pinned: false })
    const notes = [
      n('a', 'VLAN', [{ type: 'paragraph', content: [{ type: 'text', text: 'Le VLAN 10 porte la voix.' }] }, { type: 'image', attrs: { src: png } }]),
      n('b', 'Trunk', [{ type: 'paragraph', content: [{ type: 'text', text: 'Tag 802.1Q sur le lien montant.' }] },
        // audit 0.3.8 : des tâches, pour vérifier qu'elles n'ont qu'une case, sur la même ligne que leur texte
        { type: 'taskList', content: [
          { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Brancher le trunk' }] }] },
          { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Noter les VLAN' }] }] },
        ] },
        { type: 'rawHtml', attrs: { html: '<p>x<img src="https://ailleurs.exemple/brut.png"></p>' } }]),
    ]
    const r = await C.createP2PLink(notes, { title: 'Cours réseau', expires: Date.now() + 864e5, live: false, pdf: false, base: location.origin + '/lire.html' })
    return { url: r.url, chars: r.chars, id: r.link.id }
  })
  ok(made.url.includes('/lire.html#2.'), `lien créé (${made.chars} caractères)`)
  ok(!decodeURIComponent(made.url).includes('VLAN 10'), 'le texte voyage chiffré dans le lien')
  await auteur.waitForFunction(async () => (await import('/src/share/p2p/service.ts')).sharingStatus().state === 'online', null, { timeout: 15000 })
  ok(true, 'l’appareil de l’auteur est joignable (rendez-vous)')

  // ---------- le lecteur ouvre le lien : allégée, puis complète en direct
  const asked = []
  await lecteurCtx.route('https://ailleurs.exemple/**', (q) => { asked.push(q.request().url()); return q.fulfill({ status: 200, body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), headers: { 'content-type': 'image/png' } }) })
  const lecteur = await lecteurCtx.newPage()
  await lecteur.goto(made.url)
  const fr = lecteur.frameLocator('iframe')
  // d'abord la preuve de travail (pow.ts) : durée tirée au hasard, 1 à 3 s en moyenne mais parfois plus de 10 s
  await fr.locator('text=Le VLAN 10 porte la voix.').first().waitFor({ timeout: 40000 })
    .catch(async (e) => { console.log('page du lecteur :', await lecteur.locator('body').innerText()); throw e })
  ok(true, 'version allégée affichée')
  await pill(lecteur).filter({ hasText: 'Version complète' }).waitFor({ timeout: 30000 })
  ok(true, 'version complète reçue en direct : ' + await pill(lecteur).textContent())
  await fr.locator('nav a', { hasText: 'Trunk' }).click()
  await fr.locator('.web-img').waitFor()
  ok(asked.length === 0, 'image du web : rien n’est demandé à l’autre site avant le clic')
  await lecteur.click('.lp-btn:has-text("Images du web (1)")')
  await fr.locator('img[src="https://ailleurs.exemple/brut.png"]').waitFor()
  ok(asked.length === 1 && await lecteur.isHidden('.lp-btn:has-text("Images du web")'), 'au clic, elle s’affiche et le bouton disparaît')
  ok(await fr.locator('img[src^="data:image/png"]').count() === 1, 'image d’origine dans la version complète')
  ok(await fr.locator('text=Tag 802.1Q').count() >= 1, 'deuxième note présente')
  // audit 0.3.8 : une seule case par tâche (pas de ☐ ajouté en plus), en lecture seule, texte sur la même ligne
  await fr.locator('nav a', { hasText: 'Trunk' }).click()
  await fr.locator('text=Brancher le trunk').waitFor()
  const taches = await fr.locator('li[data-checked]').evaluateAll((lis) => lis.map((li) => {
    const box = li.querySelector('input[type=checkbox]'), txt = li.querySelector(':scope > div')
    const before = getComputedStyle(li, '::before').content
    const b = box?.getBoundingClientRect(), t = txt?.getBoundingClientRect()
    return { cases: li.querySelectorAll('input[type=checkbox]').length, before, off: !!box?.disabled, ligne: !!b && !!t && Math.abs(b.top - t.top) < 12 && t.left > b.right }
  }))
  ok(taches.length === 2 && taches.every((t) => t.cases === 1 && (t.before === 'none' || t.before === 'normal') && t.off && t.ligne), 'tâches : une seule case, en lecture seule, texte sur la même ligne ' + JSON.stringify(taches))
  await lecteur.screenshot({ path: 'e2e/out-partage-direct-1.png' })

  // ---------- auteur absent : la version allégée reste, message clair
  const ctxAuteur = auteur.context()
  await auteur.close()
  await new Promise((r) => setTimeout(r, 500))
  await lecteur.reload()
  await fr.locator('text=Le VLAN 10 porte la voix.').first().waitFor()
  await pill(lecteur).filter({ hasText: 'Auteur hors ligne' }).waitFor({ timeout: 30000 })
  ok(await lecteur.locator('.lp-info', { hasText: 'éteint' }).isVisible(), 'auteur absent : version allégée + explication')
  ok(await lecteur.locator('button', { hasText: 'Réessayer' }).isVisible(), 'bouton Réessayer proposé')
  await lecteur.screenshot({ path: 'e2e/out-partage-direct-2.png' })

  // ---------- l'auteur revient (même navigateur), révoque : « plus servi »
  const auteur2 = await ctxAuteur.newPage()
  await auteur2.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(auteur2)
  await auteur2.waitForFunction(async () => (await import('/src/share/p2p/service.ts')).sharingStatus().state === 'online', null, { timeout: 15000 })
  ok(true, 'au retour de l’auteur, le partage est de nouveau servi (même coffre fermé avant)')
  await lecteur.locator('button', { hasText: 'Réessayer' }).click()
  await pill(lecteur).filter({ hasText: 'Version complète' }).waitFor({ timeout: 30000 })
  ok(true, '« Réessayer » : version complète reçue')
  // un autre lien reste partagé : l'appareil reste en ligne et répond « plus servi » pour le lien révoqué
  await auteur2.evaluate(async (id) => {
    const C = await import('/src/share/p2p/create.ts')
    const L = await import('/src/share/links.ts')
    const note = { id: 'c', title: 'Autre', folder: '', doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }] }, created: 1, updated: 2, pinned: false }
    await C.createP2PLink([note], { title: 'Autre', expires: null, live: true, pdf: true, base: location.origin + '/lire.html' })
    await L.revoke(id, [])
  }, made.id)
  await lecteur.reload()
  await lecteur.waitForSelector('h1:has-text("Partage retiré")', { timeout: 30000 })
  ok(!(await lecteur.content()).includes('VLAN 10'), 'lien révoqué : « Partage retiré », la version allégée ne se lit plus non plus')

  // ---------- lien court (QR code) protégé par mot de passe : vérifié par l'appareil de l'auteur
  const court = await auteur2.evaluate(async () => {
    const C = await import('/src/share/p2p/create.ts')
    const note = { id: 'd', title: 'Secrète', folder: '', doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Mot de passe du switch' }] }] }, created: 1, updated: 2, pinned: false }
    const r = await C.createP2PLink([note], { title: 'Secrète', expires: null, live: false, pdf: false, password: 'cheval-bleu-42', base: location.origin + '/lire.html' })
    return { short: r.short, url: r.url }
  })
  // lien long protégé : la version allégée s'ouvre avec le mot de passe, dans le navigateur du lecteur
  await lecteur.goto('about:blank'); await lecteur.goto(court.url)
  await lecteur.fill('input[type=password]', 'cheval-bleu-42')
  await lecteur.keyboard.press('Enter')
  await fr.locator('text=Mot de passe du switch').first().waitFor({ timeout: 40000 })
  ok(true, 'lien long protégé : ouvert avec le mot de passe')
  ok(court.short.length < 300, 'lien court : ' + court.short.length + ' caractères')
  await lecteur.goto('about:blank'); await lecteur.goto(court.short)
  await lecteur.fill('input[type=password]', 'mauvais-mdp')
  await lecteur.keyboard.press('Enter')
  await lecteur.waitForSelector('text=Mot de passe incorrect.', { timeout: 40000 })
  ok(true, 'lien court, mauvais mot de passe : redemandé')
  await lecteur.fill('input[type=password]', 'cheval-bleu-42')
  await lecteur.keyboard.press('Enter')
  await fr.locator('text=Mot de passe du switch').first().waitFor({ timeout: 40000 })
  ok(true, 'lien court, bon mot de passe : version complète')

  // ---------- « toujours à jour » : une note modifiée est servie à jour (Actualiser ou rechargement)
  await auteur2.click('#newNote'); await auteur2.fill('#title', 'Fiche vivante'); await auteur2.click('.editor'); await auteur2.keyboard.type('Version un')
  await auteur2.waitForTimeout(1500)
  const vivant = await auteur2.evaluate(async () => {
    const C = await import('/src/share/p2p/create.ts')
    const n = [...window.trame.store.notes.values()].find((x) => x.title === 'Fiche vivante')
    return (await C.createP2PLink([n], { title: 'Fiche vivante', expires: null, live: true, pdf: false, base: location.origin + '/lire.html' })).url
  })
  // le lecteur ouvre la page AVANT la modification, puis clique ↻ Actualiser quelques secondes après
  await lecteur.goto('about:blank'); await lecteur.goto(vivant)
  await pill(lecteur).filter({ hasText: 'Version complète' }).waitFor({ timeout: 30000 })
  await fr.locator('text=Version un').first().waitFor()
  // copie de la version servie AVANT la modification : un « vieil appareil » de l'auteur la servira
  const stale = await auteur2.evaluate(async (url) => {
    const F = await import('/src/share/p2p/format.ts')
    const S = await import('/src/share/p2p/served.ts')
    const H = await import('/src/share/p2p/create.ts')
    const l = F.decodeLink(url.slice(url.indexOf('#')))
    const r = await S.getServed(F.hexOf(l.share))
    const { secret } = await H.hostSecret()
    return { share: r.share, host: r.host, secret, auth: [...r.auth], sealed: [...r.sealed], v: r.v }
  }, vivant)
  await auteur2.click('.editor'); await auteur2.keyboard.press('End'); await auteur2.keyboard.type(' puis version deux')
  await auteur2.waitForTimeout(3500) // enregistrement (≤ 1,5 s) + entretien 1 s après
  await lecteur.locator('button', { hasText: 'Actualiser' }).click()
  await fr.locator('text=puis version deux').first().waitFor({ timeout: 30000 })
  ok(await lecteur.locator('.lp-info', { hasText: 'Nouvelle version reçue' }).isVisible(), '« toujours à jour » : modifiée il y a 3 s, ↻ Actualiser montre la nouvelle version')
  await lecteur.locator('button', { hasText: 'Actualiser' }).click()
  await lecteur.locator('.lp-info', { hasText: 'Déjà à jour' }).waitFor({ timeout: 30000 })
  ok(true, 'Actualiser sans modification : « Déjà à jour »')

  // ---------- un autre appareil de l'auteur, resté sur l'ancienne version (coffre verrouillé) : la plus récente gagne
  const vieux = await (await browser.newContext()).newPage()
  await vieux.goto(`http://localhost:${PORT}/lire.html`)
  await vieux.evaluate(async (o) => {
    const H = await import('/src/share/p2p/host.ts')
    const { RDV } = await import('/src/share/p2p/config.ts')
    window.revoques = []
    const h = new H.ShareHost({
      rdv: RDV, hostId: o.host, secret: o.secret,
      lookup: async (s) => s === o.share && !window.revoques.includes(s) ? { auth: Uint8Array.from(o.auth), expires: null, v: o.v, sealed: async () => Uint8Array.from(o.sealed) } : null,
      onRevoked: (l) => window.revoques.push(...l),
    })
    h.start()
    await new Promise((r) => { const t = setInterval(() => { if (h.state === 'online') { clearInterval(t); r() } }, 100) })
  }, stale)
  for (let i = 0; i < 3; i++) {
    await lecteur.goto('about:blank'); await lecteur.goto(vivant)
    await pill(lecteur).filter({ hasText: 'Version complète' }).waitFor({ timeout: 30000 })
    await fr.locator('text=puis version deux').first().waitFor({ timeout: 5000 })
  }
  ok(true, 'deux appareils de l’auteur, dont un en retard : la version la plus récente est servie (3 fois sur 3)')

  // ---------- révoqué sur un appareil : l'appareil en retard ne le sert plus, la page déjà ouverte le retire
  await auteur2.evaluate(async () => {
    const L = await import('/src/share/links.ts')
    const l = (await L.loadLinks()).list.find((x) => x.title === 'Fiche vivante')
    await L.revoke(l.id, [])
  })
  await vieux.waitForFunction(() => window.revoques.length > 0, null, { timeout: 15000 })
  ok(true, 'la révocation arrive à l’autre appareil de l’auteur (même verrouillé)')
  await lecteur.locator('button', { hasText: 'Actualiser' }).click()
  await lecteur.waitForSelector('h1:has-text("Partage retiré")', { timeout: 30000 })
  ok(await lecteur.locator('iframe').count() === 0, 'page déjà ouverte : Actualiser après révocation, tout disparaît (« Partage retiré »)')
  await vieux.context().close()

  // ---------- horloge du lecteur décalée : corrigée toute seule
  rdv.skew.ms = 10 * 60_000
  const montre = await auteur2.evaluate(async () => {
    const C = await import('/src/share/p2p/create.ts')
    const note = { id: 'e', title: 'Horloge', folder: '', doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Heure juste' }] }] }, created: 1, updated: 2, pinned: false }
    return (await C.createP2PLink([note], { title: 'Horloge', expires: null, live: false, pdf: false, base: location.origin + '/lire.html' })).url
  })
  await lecteur.goto('about:blank'); await lecteur.goto(montre)
  await pill(lecteur).filter({ hasText: 'Version complète' }).waitFor({ timeout: 40000 })
  ok(true, 'horloge du lecteur décalée de 10 min : recalculée à l’heure du point de rendez-vous')
  rdv.skew.ms = 0

  // ---------- lien abîmé
  // collé dans la même page (seul le « # » change) : la page repart de zéro
  await lecteur.evaluate(() => { location.hash = '#2.abc' })
  await lecteur.waitForSelector('h1:has-text("Lien incomplet")')
  ok(true, 'lien abîmé : message clair')
  // ---------- 0.3.14 : le guide « Envoyer un lien direct » de l'aide, avec un vrai lien au bout
  await auteur2.evaluate(() => { window.trame.newNote('Guidée'); window.trame.editor.commands.setContent('<p>Bonjour</p>'); window.trame.commitEditor(); location.hash = '#guide=envoyer-lien' })
  for (let i = 0; i < 12 && !(await auteur2.locator('.g-tx').filter({ hasText: 'Voilà' }).count()); i++) {
    await auteur2.waitForTimeout(1200)
    await auteur2.evaluate(() => { const b = document.querySelector('.g-spot:not([hidden])') && [...document.querySelectorAll('.g-ba button')].pop(); if (b && !/Voilà/.test(document.querySelector('.g-tx').textContent)) b.click() })
  }
  ok(/Voilà/.test(await auteur2.textContent('.g-tx')) && await auteur2.isVisible('.dlg:has-text("Copier le lien")'), 'guide de l’aide : le lien est créé et copié')

  ok(!errors.length, 'aucune erreur de page' + (errors.length ? ' : ' + errors.join(' | ') : ''))
  console.log('\nPARTAGE DIRECT OK')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await browser.close()
  rdv.close()
  await srv.close()
}
