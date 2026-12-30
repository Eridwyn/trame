// Encadrés (💡 ⚠️ ✅) dans la page web et le PDF : même aspect que dans la note. node e2e/bulles.mjs (après npm run build)
import { preview } from 'vite'
import { readFileSync } from 'node:fs'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true, colorScheme: 'light' })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const LONG = 'Vérifie le câble, puis le VLAN du port, puis la passerelle, avant de toucher à la configuration du routeur. '.repeat(5)
const NOTE = `<p>Avant les encadrés.</p>
<div class="callout info"><p>Info courte</p></div>
<div class="callout warn"><p>${LONG}</p></div>
<div class="callout ok"><p>Trois points :</p><ul><li><p>un</p></li><li><p>deux avec <code>ip a</code></p></li></ul></div>
<div class="callout info"><p>Du code :</p><pre><code>show vlan brief\nshow ip route</code></pre></div>
<div class="callout warn">${'<p>Ligne d’un très long encadré, plus haut qu’une page.</p>'.repeat(50)}</div>
<div class="callout info"><p>💡 Un emoji déjà là</p></div>
<p>Après.</p>`
/** Ce qui fait l'encadré : fond, trait de gauche, coins, marges, texte, et espace au-dessus du premier paragraphe. */
const look = (p, root) => p.$$eval(`${root} .callout`, (a) => a.map((e) => {
  const s = getComputedStyle(e)
  return [e.className, s.backgroundColor, s.borderLeftWidth, s.borderLeftStyle, s.borderLeftColor, s.borderRadius, s.padding, s.margin, s.color, getComputedStyle(e.firstElementChild).marginTop, getComputedStyle(e, '::before').content, getComputedStyle(e, '::before').clipPath, e.lastElementChild.tagName === 'P' ? getComputedStyle(e.lastElementChild).marginBottom : ''].join(' | ')
}))
try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  await page.click('#newNote'); await page.fill('#title', 'Encadrés'); await page.click('.editor')
  await page.evaluate((html) => { const dt = new DataTransfer(); dt.setData('text/html', html); document.querySelector('.editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) }, NOTE)
  await page.waitForTimeout(800)
  ok(await page.locator('.editor .callout').count() === 6, 'six encadrés dans la note')
  await page.screenshot({ path: 'e2e/out-bulles-note.png' })
  const light = await look(page, '.editor')
  const icon = () => page.evaluate(() => { const e = [...document.querySelectorAll('.editor .callout')].at(-1); return getComputedStyle(e, '::before').content !== 'none' })
  ok(!(await icon()) && /path/.test(light[0]), 'icône brodée, sauf si l’encadré commence déjà par un emoji')
  await page.evaluate(() => { const ed = window.trame.editor; let at = 0; ed.state.doc.descendants((n, pos) => { if (n.isText && n.text.startsWith('💡')) at = pos }); ed.commands.deleteRange({ from: at, to: at + 3 }) })
  ok(await icon(), 'emoji effacé : l’icône brodée arrive')
  await page.evaluate(() => window.trame.editor.commands.undo())
  ok(!(await icon()), 'emoji remis : elle repart')
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  const dark = await look(page, '.editor')
  await page.screenshot({ path: 'e2e/out-bulles-note-sombre.png' })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })

  await page.click('#shareBtn'); await page.waitForSelector('.dlg.share')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.sh-out:has-text("Page web")')])
  const html = readFileSync(await dl.path(), 'utf8')
  const view = await ctx.newPage()
  await view.setContent(html)
  for (const [name, scheme, want] of [['clair', 'light', light], ['sombre', 'dark', dark]]) {
    await view.emulateMedia({ colorScheme: scheme })
    await view.screenshot({ path: `e2e/out-bulles-web-${name}.png` })
    const got = await look(view, '.editor')
    if (got.join() !== want.join()) console.log('note :\n' + want.join('\n') + '\npage :\n' + got.join('\n'))
    ok(got.join() === want.join(), `page web, thème ${name} : encadrés identiques à la note`)
  }
  // PDF tel qu'il sort de la fenêtre d'impression : « Graphiques d'arrière-plan » décoché par défaut
  await view.emulateMedia({ colorScheme: 'light', media: 'print' })
  await view.pdf({ path: 'e2e/out-bulles.pdf', format: 'A4', printBackground: false })
  const adjust = await view.$$eval('.editor .callout', (a) => a.map((e) => getComputedStyle(e).printColorAdjust))
  ok(adjust.every((x) => x === 'exact'), 'PDF : la couleur des encadrés est imprimée même sans « Graphiques d’arrière-plan »')
  // ordinateur en thème sombre : le PDF reste clair
  await view.emulateMedia({ colorScheme: 'dark', media: 'print' })
  const printed = await look(view, '.editor')
  ok(printed.join() === light.join(), 'PDF depuis un appareil en thème sombre : encadrés clairs')
  await view.pdf({ path: 'e2e/out-bulles-sombre.pdf', format: 'A4', printBackground: false })
} catch (e) { console.log(e.message); process.exitCode = 1; await page.screenshot({ path: 'e2e/out-bulles-err.png' }) }
finally { console.log('ERR', errors); if (errors.length) process.exitCode = 1; await browser.close(); await srv.close() }
