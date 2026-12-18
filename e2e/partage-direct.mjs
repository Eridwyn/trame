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
const srv = await createServer({ root: ROOT, server: { port: PORT, strictPort: true }, logLevel: 'error' })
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
      n('b', 'Trunk', [{ type: 'paragraph', content: [{ type: 'text', text: 'Tag 802.1Q sur le lien montant.' }] }]),
    ]
    const r = await C.createP2PLink(notes, { title: 'Cours réseau', expires: Date.now() + 864e5, live: false, pdf: false, base: location.origin + '/lire.html' })
    return { url: r.url, chars: r.chars, id: r.link.id }
  })
  ok(made.url.includes('/lire.html#2.'), `lien créé (${made.chars} caractères)`)
  ok(!decodeURIComponent(made.url).includes('VLAN 10'), 'le texte voyage chiffré dans le lien')
  await auteur.waitForFunction(async () => (await import('/src/share/p2p/service.ts')).sharingStatus().state === 'online', null, { timeout: 15000 })
  ok(true, 'l’appareil de l’auteur est joignable (rendez-vous)')

  // ---------- le lecteur ouvre le lien : allégée, puis complète en direct
  const lecteur = await lecteurCtx.newPage()
  await lecteur.goto(made.url)
  const fr = lecteur.frameLocator('iframe')
    await fr.locator('text=Le VLAN 10 porte la voix.').first().waitFor({ timeout: 10000 })
  ok(true, 'version allégée affichée tout de suite')
  await pill(lecteur).filter({ hasText: 'Version complète' }).waitFor({ timeout: 30000 })
  ok(true, 'version complète reçue en direct : ' + await pill(lecteur).textContent())
  ok(await fr.locator('img[src^="data:image/png"]').count() === 1, 'image d’origine dans la version complète')
  ok(await fr.locator('text=Tag 802.1Q').count() >= 1, 'deuxième note présente')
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
  await pill(lecteur).filter({ hasText: 'Plus servi' }).waitFor({ timeout: 30000 })
  await fr.locator('text=Le VLAN 10 porte la voix.').first().waitFor()
  ok(true, 'lien révoqué : ' + await pill(lecteur).textContent() + ', la version allégée reste lisible')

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
  await auteur2.click('.editor'); await auteur2.keyboard.press('End'); await auteur2.keyboard.type(' puis version deux')
  await auteur2.waitForTimeout(6000) // enregistrement + entretien 3 s après la dernière modification
  await lecteur.goto('about:blank'); await lecteur.goto(vivant)
  await fr.locator('text=Version un').first().waitFor()
  await pill(lecteur).filter({ hasText: 'Version complète' }).waitFor({ timeout: 30000 })
  await fr.locator('text=puis version deux').first().waitFor({ timeout: 5000 })
  ok(await lecteur.locator('button', { hasText: 'Actualiser' }).isVisible(), '« toujours à jour » : la modification est servie, bouton ↻ Actualiser')

  // ---------- lien abîmé
  await lecteur.goto(`http://localhost:${PORT}/lire.html#2.abc`)
  await lecteur.reload()
  await lecteur.waitForSelector('h1:has-text("Lien incomplet")')
  ok(true, 'lien abîmé : message clair')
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
