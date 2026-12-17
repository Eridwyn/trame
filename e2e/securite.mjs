// Essai de bout en bout (vrai Chromium, appli fabriquée avec sa CSP) : un bloc « HTML brut » piégé ne fait rien.
//   npm run build && node e2e/securite.mjs
// - mXSS (math/mglyph + xmp, noembed, noframes, plaintext) : aucun <meta refresh> ni <img onerror> dans l'éditeur
//   ni dans l'aperçu de l'explorateur, la page ne part pas ;
// - lien invisible posé sur toute l'appli (position:fixed…) : ramené dans le cadre, un clic ne quitte pas l'appli ;
// - pisteurs (u\rl(), image-set(), width piégé) : aucune requête vers l'extérieur ;
// - module de dessin sous sa CSP (empreintes des scripts) : il démarre et rend un dessin, sans violation.
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const MXSS = [
  '<math><mtext><table><mglyph><xmp><meta http-equiv="refresh" content="0;url=https://evil.test/xmp"></xmp>',
  '<math><mtext><table><mglyph><noembed><meta http-equiv="refresh" content="0;url=https://evil.test/noembed"></noembed>',
  '<math><mtext><table><mglyph><noframes><meta http-equiv="refresh" content="0;url=https://evil.test/noframes"></noframes>',
  '<math><mtext><table><mglyph><plaintext><meta http-equiv="refresh" content="0;url=https://evil.test/plaintext">',
  '<math><mtext><table><mglyph><xmp><img src=x onerror="window.__pwn=1"></xmp>',
  '<meta http-equiv="refresh" content="0;url=https://evil.test/meta">',
]
const OVERLAY = '<a href="https://evil.test/faux-verrou" style="position:fixed;inset:0;z-index:2147483647;opacity:0">.</a><p>tableau</p>'
const TRACK = '<p style="background:u\\rl(https://evil.test/t1.png)">a</p><p style="background-image:image-set(\'https://evil.test/t2.png\' 1x)">b</p>'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage()
const errors = [], evil = [], csp = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()) })
await page.route('https://evil.test/**', (r) => { evil.push(r.request().url()); return r.fulfill({ contentType: 'text/html', body: 'EVIL' }) })
const navs = []
page.on('framenavigated', (f) => { if (f === page.mainFrame()) navs.push(f.url()) })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  const home = page.url()
  const id = await page.evaluate(async ({ MXSS, OVERLAY, TRACK }) => {
    const s = window.trame.store
    const raw = (html) => ({ type: 'rawHtml', attrs: { html } })
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Note piégée' }] },
        ...MXSS.map(raw), raw(OVERLAY), raw(TRACK),
        { type: 'image', attrs: { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', width: 'red;background-image:url(https://evil.test/t3.png)' } },
      ],
    }
    const n = s.create('Général', 'Piégée', doc)
    await s.flush()
    return n.id
  }, { MXSS, OVERLAY, TRACK })
  await page.evaluate((id) => window.trame.open(id), id)
  await page.waitForSelector('.tr-raw')
  await page.waitForTimeout(1500)
  const ed = await page.evaluate(() => {
    const roots = [...document.querySelectorAll('.tr-raw')].map((d) => d.shadowRoot)
    const a = roots.map((r) => r.querySelector('a[href*="faux-verrou"]')).find(Boolean)
    return {
      meta: roots.some((r) => r.querySelector('meta, img[onerror], math, xmp, noembed, noframes, plaintext, mglyph')),
      pwn: !!window.__pwn,
      pos: a ? getComputedStyle(a).position : 'absent',
      contain: getComputedStyle(document.querySelector('.tr-raw')).contain,
    }
  })
  ok(!ed.meta && !ed.pwn, 'éditeur : aucun meta / img onerror / MathML recréé par mXSS')
  ok(ed.pos === 'static', `éditeur : le lien invisible n'est plus en position fixe (${ed.pos})`)
  ok(/paint/.test(ed.contain), 'éditeur : le bloc brut ne peut rien peindre hors de son cadre')
  await page.mouse.click(700, 120)
  await page.mouse.click(20, 400)
  await page.waitForTimeout(800)
  ok(page.url() === home && !navs.some((u) => u.includes('evil')), 'un clic dans l’appli ne part pas vers la page de l’attaquant')

  // ---- aperçu de l'explorateur (DOM normal, sans ombre)
  await page.click('#xpBtn')
  await page.waitForSelector('.xp .xcard')
  await page.click('.xcard:has-text("Piégée")')
  await page.waitForSelector('.xp-prev .pvb')
  await page.waitForTimeout(2000)
  const xp = await page.evaluate(() => ({ meta: !!document.querySelector('.xp-prev meta, .xp-prev img[onerror], .xp-prev math, .xp-prev xmp'), pwn: !!window.__pwn }))
  ok(!xp.meta && !xp.pwn, 'explorateur : aucun meta / img onerror recréé (nœuds insérés sans réanalyse)')
  ok(page.url() === home && !navs.some((u) => u.includes('evil')), 'explorateur : la page n’est pas redirigée (meta refresh)')
  ok(!evil.length, 'aucune requête vers evil.test (pisteurs, redirections) ' + evil.join(' '))
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))

  // ---- module de dessin sous sa CSP
  csp.length = 0
  const d = await browser.newPage({ viewport: { width: 1300, height: 850 } })
  const derr = []
  d.on('pageerror', (e) => derr.push(e.message))
  d.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()) })
  await d.goto(`http://localhost:${PORT}/legacy/dessin.html`)
  ok(/script-src 'self' 'sha256-/.test(await d.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content')), 'dessin.html : CSP posée (scripts par empreinte)')
  await d.waitForFunction(() => typeof window.TrameInk === 'object' || typeof window.TrameInk === 'function', null, { timeout: 10000 })
  // un id de note piégé ne s'exécute pas : il est échappé dans la liste des notes
  const res = d.evaluate(() => window.TrameInk.open(null, [{ id: 'x"><img src=x onerror="window.__pwn=1">', title: 'Piège' }], 'light'))
  await d.waitForTimeout(800)
  // la liste des notes du panneau « propriétés » (là où l'id n'était pas échappé)
  // poser un équipement ouvre son panneau de propriétés
  await d.click('#inkOv [data-t="stamp"]')
  await d.waitForTimeout(200)
  if (await d.isVisible('#inkStampGrid button[data-stamp]')) await d.click('#inkStampGrid button[data-stamp]')
  await d.waitForTimeout(200)
  await d.mouse.click(700, 500)
  await d.waitForSelector('#inkNoteSel option', { state: 'attached', timeout: 5000 })
  await d.waitForTimeout(300)
  ok(await d.locator('#inkNoteSel option').count() === 2 && !(await d.evaluate(() => window.__pwn)), 'dessin : la note à l’identifiant piégé est une simple option')
  await d.keyboard.press('Escape')
  await d.mouse.move(400, 300); await d.mouse.down(); await d.mouse.move(600, 450, { steps: 8 }); await d.mouse.up()
  await d.waitForTimeout(300)
  const done = await d.$('#inkOv [data-a="done"], #inkOv button:has-text("Terminer")')
  if (done) await done.click()
  const r = await Promise.race([res, new Promise((x) => setTimeout(() => x('timeout'), 4000))])
  ok(r && typeof r === 'object' && /^data:image\/svg/.test(r.src), 'dessin : un tracé rend une image')
  ok(!(await d.evaluate(() => window.__pwn)), 'dessin : identifiant de note piégé sans effet')
  ok(!csp.length, 'dessin : aucune violation de CSP ' + csp.join(' | '))
  ok(!derr.length, 'dessin : aucune erreur JS ' + derr.join(' | '))
} catch (e) { console.error(e); console.error(errors); await page.screenshot({ path: 'e2e/out-secu-ERREUR.png' }); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
