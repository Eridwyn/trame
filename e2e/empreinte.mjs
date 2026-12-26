// Essai de bout en bout : déverrouillage par passkey (WebAuthn PRF) avec un authentificateur virtuel de Chromium,
// et phrase de passe proposée. node e2e/run.mjs empreinte
import { preview } from 'vite'
import { ouvrirCoffre, MDP, reglage } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
try {
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('WebAuthn.enable', { enableUI: false })
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
  })
  await page.goto(`http://localhost:${PORT}/`)
  await page.waitForSelector('#lockScreen')
  // phrase de passe proposée à la création
  if ((await page.textContent('#lockScreen h2')).includes('Bienvenue')) await page.click('#lockScreen button:has-text("Créer mon coffre")')
  await page.waitForSelector('#lockScreen h2:has-text("Protège")')
  await page.click('#lockScreen button:has-text("Proposer une phrase de passe")')
  const ph = await page.textContent('#lockScreen .dice-out code')
  ok(/^[a-z]+(-[a-z]+){5}$/.test(ph), 'phrase de 6 mots proposée : ' + ph)
  const [a, b] = await page.$$('#lockScreen .lock-field input')
  ok((await a.inputValue()) === ph && (await b.inputValue()) === ph, 'les deux champs sont remplis')
  // on garde le mot de passe des essais pour la suite
  await page.evaluate(() => document.querySelectorAll('#lockScreen .lock-field input').forEach((i) => { i.type = 'password' }))
  await a.fill(MDP); await b.fill(MDP)
  await ouvrirCoffre(page)

  // activation
  await reglage(page, '#vaultBtn')
  await page.click('.dlg .sx-row:has-text("Empreinte") button:has-text("Activer")')
  await page.waitForSelector('.dlg:has-text("Créer la passkey")')
  // le mot de passe est redemandé (une session ouverte ne suffit pas) : faux d'abord, puis le bon
  await page.fill('.dlg input[type=password]', 'pas le bon')
  await page.click('.dlg .dlg-btns .btn.primary')
  await page.waitForSelector('.dlg .lock-msg:has-text("incorrect")')
  ok(true, 'mot de passe faux : passkey refusée')
  await page.fill('.dlg input[type=password]', MDP)
  await page.click('.dlg .dlg-btns .btn.primary')
  const res = await page.waitForSelector('#toast:has-text("passkey activée"), .dlg:has-text("Empreinte non activée")', { timeout: 15000 })
  ok((await res.textContent()).includes('activée ✅'), 'passkey créée et vérifiée (PRF) : ' + (await res.textContent()))
  const meta = await page.evaluate(async () => {
    const d = await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => r(q.result) })
    return new Promise((r) => { const q = d.transaction('meta').objectStore('meta').get('bio'); q.onsuccess = () => r(q.result) })
  })
  ok(meta && meta.cred && meta.w && !('secret' in meta), 'seule la clé enveloppée est rangée (pas le secret)')

  // verrouiller → personne devant l'écran : rien ne part ; au retour (souris), l'empreinte est demandée et ouvre le coffre
  await page.evaluate(() => window.trame.run('verrouiller'))
  await page.waitForSelector('#lockScreen button:has-text("Déverrouiller")', { timeout: 30000 })
  await page.waitForTimeout(2500)
  ok(await page.isVisible('#lockScreen') && !(await page.textContent('#lockScreen .lock-msg')), 'après verrouillage : Windows Hello attend le retour (aucune erreur)')
  await page.mouse.move(200, 200); await page.mouse.move(260, 240); await page.mouse.move(420, 320)
  await page.waitForSelector('#homeBtn', { timeout: 30000 })
  ok(true, 'au retour, rouvert par la passkey sans mot de passe')

  // passkey disparue (autre PC, supprimée du gestionnaire) : message clair, le mot de passe reste possible
  await cdp.send('WebAuthn.clearCredentials', { authenticatorId })
  await page.evaluate(() => window.trame.run('verrouiller'))
  await page.waitForSelector('#lockScreen button:has-text("Déverrouiller")', { timeout: 30000 })
  await page.waitForTimeout(1500)
  await page.keyboard.press('Enter')
  await page.waitForSelector('#lockScreen .lock-msg:not(:empty)', { timeout: 30000 })
  ok(await page.$eval('#lockScreen .lock-msg', (m) => m.classList.contains('soft')) && (await page.isVisible('#lockScreen button:has-text("Réessayer")')), 'sans réponse de la passkey : indication discrète (pas d’erreur rouge) + Réessayer : ' + (await page.textContent('#lockScreen .lock-msg')))
  await page.click('#lockScreen button:has-text("Utiliser le mot de passe")')
  await page.fill('#lockScreen input[type=password]', MDP)
  await page.click('#lockScreen .btn.primary')
  await page.waitForSelector('#homeBtn', { timeout: 30000 })
  ok(true, 'le mot de passe ouvre toujours')

  // retrait
  await reglage(page, '#vaultBtn')
  await page.click('.dlg .sx-row:has-text("Empreinte") button:has-text("Retirer")')
  await page.waitForTimeout(300)
  const gone = await page.evaluate(async () => {
    const d = await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => r(q.result) })
    return new Promise((r) => { const q = d.transaction('meta').objectStore('meta').get('bio'); q.onsuccess = () => r(q.result === undefined) })
  })
  ok(gone, 'empreinte retirée')

  // gestionnaire sans PRF (Bitwarden sur Android) : le secret est dans la passkey, plus une clé de ce navigateur
  await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId })
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: false, automaticPresenceSimulation: true },
  })
  // première relecture sans réponse, comme un gestionnaire verrouillé ; on note aussi ce qui est demandé
  await page.evaluate(() => {
    const c = navigator.credentials, get = c.get.bind(c), create = c.create.bind(c)
    window.__lu = []; window.__cree = 0
    c.create = (o) => { window.__cree++; return create(o) }
    c.get = (o) => { window.__lu.push(o.publicKey.allowCredentials[0].transports ?? null); return window.__lu.length === 1 ? Promise.reject(new DOMException('x', 'NotReadableError')) : get(o) }
  })
  await reglage(page, '#vaultBtn')
  await page.click('.dlg .sx-row:has-text("Empreinte") button:has-text("Activer")')
  await page.fill('.dlg input[type=password]', MDP)
  await page.click('.dlg .dlg-btns .btn.primary')
  await page.click('.dlg:has-text("Encore une étape") button:has-text("Réessayer")', { timeout: 30000 })
  const res2 = await page.waitForSelector('#toast:has-text("passkey activée"), .dlg:has-text("Empreinte non activée")', { timeout: 30000 })
  ok((await res2.textContent()).includes('activée ✅'), 'sans PRF : activée quand même')
  const vu = await page.evaluate(async () => {
    const d = await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => r(q.result) })
    const m = await new Promise((r) => { const q = d.transaction('meta').objectStore('meta').get('bio'); q.onsuccess = () => r(q.result) })
    return { how: m.how, ext: m.dev.extractable, lu: window.__lu, cree: window.__cree }
  })
  ok(vu.how === 'handle' && vu.ext === false, 'sans PRF : clé du navigateur non exportable en plus')
  ok(vu.cree === 1 && vu.lu.every((t) => t && t.includes('internal')), 'une seule passkey créée, relue en disant où elle se trouve')
  await page.evaluate(() => window.trame.run('verrouiller'))
  await page.waitForSelector('#lockScreen button:has-text("Déverrouiller")', { timeout: 30000 })
  await page.waitForTimeout(1500)
  await page.keyboard.press('Enter')
  await page.waitForSelector('#homeBtn', { timeout: 30000 })
  ok(true, 'sans PRF : rouvert par la passkey sans mot de passe')
  ok(errors.length === 0, 'aucune erreur JS : ' + errors.join(' | '))
} catch (e) {
  await page.screenshot({ path: 'e2e/out-empreinte-erreur.png' })
  console.error(e)
  process.exitCode = 1
} finally {
  await browser.close()
  await srv.close()
}
