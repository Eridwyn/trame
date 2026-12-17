// Dessin depuis l'appli fabriquée (sa CSP comprise), comme dans Trame.exe : node e2e/dessin-appli.mjs
// (après une fabrication e2e). Insérer un dessin dans une note, puis le rouvrir par double-clic et le modifier.
// En CI, legacy/dessin.html est d'abord passé en fins de ligne Windows (CRLF), comme lors de la fabrication de
// Trame.exe : c'est ce qui bloquait les scripts du dessin en 0.2.18-0.2.21 (« Dessin indisponible … 'open' »).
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

  const t = await page.evaluate(() => window.__toasts.filter((x) => /Dessin indisponible/.test(x)))
  ok(!t.length, 'aucun « Dessin indisponible » ' + t.join(' | '))
  ok(!csp.length, 'aucune violation de CSP ' + csp.join(' | '))
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) { console.error(e); console.error(errors, csp); await page.screenshot({ path: 'e2e/out-dessin-appli-ERREUR.png' }); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
