// Essai : lecture d'un partage par lien chiffré (lire.html). node e2e/lien.mjs
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const srv = await createServer({ root: '/home/user/trame', server: { port: 5199, strictPort: true }, logLevel: 'error' })
await srv.listen()
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const shot = (n) => page.screenshot({ path: `e2e/out-lien-${n}.png` })
try {
  await page.goto('http://localhost:5199/lire.html')
  // fabrique une page partagée (2 notes liées) et la scelle, dans le navigateur
  const { link, data, bad } = await page.evaluate(async () => {
    const L = await import('/src/share/link.ts')
    const R = await import('/src/share/render.ts')
    const n = (id, title, content) => ({ id, title, folder: 'Réseau', doc: { type: 'doc', content }, created: 1, updated: 2, pinned: false })
    const html = R.buildPage([
      n('a', 'VLAN', [{ type: 'paragraph', content: [{ type: 'text', text: 'voir ' }, { type: 'noteLink', attrs: { id: 'b', title: 'Trunk' } }, { type: 'text', text: ' · ' }, { type: 'text', text: 'site', marks: [{ type: 'link', attrs: { href: 'https://example.org' } }] }] }]),
      n('b', 'Trunk', [{ type: 'paragraph', content: [{ type: 'text', text: 'Tag 802.1Q' }] }]),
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
  await page.goto(link)
  const fr = page.frameLocator('iframe')
  await fr.locator('section h1').first().waitFor()
  ok((await fr.locator('section:first-of-type h1').textContent()) === 'VLAN', 'la page s’affiche, déchiffrée')
  ok((await page.title()) === 'Cours réseau', 'titre de l’onglet')
  await shot('1-page')
  await fr.locator('a.notelink').click()
  await page.waitForTimeout(200)
  ok((await fr.locator('section:target h1').textContent()) === 'Trunk', 'lien [[ ]] cliquable dans le lien partagé')
  const sandbox = await page.getAttribute('iframe', 'sandbox')
  ok(!sandbox.includes('allow-scripts'), 'contenu isolé : aucun script')
  await page.goto('http://localhost:5199/lire.html#1.xx'); await page.reload()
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
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('TOUT EST OK')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await browser.close(); await srv.close() }
