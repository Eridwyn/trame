// Clics très rapprochés : une seule fenêtre s'ouvre, une seule page web se télécharge.
// node e2e/clics.mjs (après build)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
try {
  for (const tel of [false, true]) {
    const nom = tel ? 'téléphone' : 'ordinateur'
    const ctx = await b.newContext({ viewport: tel ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: tel, hasTouch: tel, acceptDownloads: true })
    const p = await ctx.newPage()
    let dl = 0
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('download', () => dl++)
    await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
    await p.evaluate(() => {
      const n = window.trame.store.create('Général', 'Clics', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'un mot' }] }] })
      window.trame.open(n.id)
    })
    await p.waitForTimeout(300)
    /** six clics au même endroit, comme un doigt impatient */
    const six = async (el) => {
      await el.scrollIntoViewIfNeeded()
      const r = await el.boundingBox()
      for (let i = 0; i < 6; i++) { await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await p.waitForTimeout(25) }
      await p.waitForTimeout(900)
    }
    const titles = () => p.$$eval('.overlay', (L) => L.map((o) => o.querySelector('h1,h2,h3')?.textContent || o.className))
    const single = async (m) => { const T = await titles(); ok(new Set(T).size === T.length, `${nom}, ${m} : aucune fenêtre en double (${T.join(', ') || 'aucune'})`) }
    const close = async () => { for (let i = 0; i < 5 && (await p.$('.overlay')); i++) { await p.keyboard.press('Escape'); await p.waitForTimeout(100) } ok(!(await p.$('.overlay')), `${nom} : tout se referme`) }
    /** ouvre d'un seul appel, puis clique six fois sur le bouton dit */
    const inside = async (open, text) => {
      await p.evaluate(open)
      const el = p.locator('.overlay button', { hasText: text }).first()
      await el.waitFor()
      await six(el)
      await single(text)
    }
    const share = () => [...document.querySelectorAll('button')].find((x) => /Partager/.test(x.textContent + x.title))?.click()

    await inside(share, 'Page web')
    ok(dl === 1, `${nom} : une seule page web téléchargée (${dl})`)
    await p.locator('.overlay button', { hasText: 'Page web' }).click()
    await p.waitForTimeout(500)
    ok(dl === 2, `${nom} : un nouveau clic, plus tard, retélécharge`)
    await close()
    await inside(share, 'Lien à envoyer'); await close()
    await inside(() => document.querySelector('#syncBtn').click(), 'Choisir un endroit'); await close()
    await p.evaluate(() => document.querySelector('#settingsBtn').click())
    await p.waitForSelector('#vaultBtn', { state: 'attached' })
    await inside(() => document.querySelector('#vaultBtn').click(), 'Changer…'); await close()
    for (const id of ['#syncBtn', '#settingsBtn', '#shareBtn']) {
      const el = await p.$(id)
      if (!el || !(await el.isVisible())) continue
      await six(el); await single(id); await close()
    }
    await ctx.close()
  }
  ok(!errors.length, 'aucune erreur ' + errors.join(' ; '))
} finally { await b.close(); srv.httpServer.close() }
process.exit(0)
