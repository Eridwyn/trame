// Images et fonds de dessins chargés à la demande, dans Chrome, sur une vraie sauvegarde :
// npm run build && REAL=chemin node e2e/images-ui.mjs
import { chromium } from '@playwright/test'
import { preview } from 'vite'
const srv = await preview({ root: '/home/user/trame', preview: { port: 4178, strictPort: true } })
const b = await chromium.launch({ channel: 'chrome', headless: true })
const p = await b.newPage({ viewport: { width: 1400, height: 900 } })
const errs = []; p.on('pageerror', (e) => errs.push(e.message))
let ok = true
try {
  await p.goto('http://localhost:4178/')
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#importBtn')])
  await fc.setFiles(process.env.REAL)
  await p.waitForSelector('.dlg.wide', { timeout: 120000 })
  await p.click('.dlg.wide .btn.primary')
  await p.waitForSelector('.dlg.wide', { state: 'detached', timeout: 120000 })
  await p.waitForTimeout(500)
  const size = await p.evaluate(async () => {
    const d = await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => r(q.result) })
    const all = (s) => new Promise((r) => { const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result) })
    const notes = await all('notes')
    const txt = JSON.stringify(notes.map((n) => n.doc))
    return { notes: notes.length, texte: (txt.length / 1e6).toFixed(2) + ' Mo', inline: (txt.match(/base64/g) || []).length }
  })
  console.log('base :', size)
  if (size.inline) ok = false
  // notes avec le plus de dessins : on fait défiler, et chaque image doit finir par s'afficher
  const ids = await p.evaluate(() => window.trame.store.active.map((n) => [n.id, n.title]))
  let drawn = 0, imgs = 0, broken = []
  for (const [id, t] of ids) {
    await p.evaluate((i) => window.trame.open(i), id)
    await p.waitForTimeout(80)
    const n = await p.$$eval('#editorHost .tr-media img', (a) => a.length)
    if (!n) continue
    const before = await p.$$eval('#editorHost .tr-media img', (a) => a.filter((i) => i.src).length)
    for (let y = 0; y < 60; y++) { const end = await p.evaluate(() => { const s = document.querySelector('#scroll'); s.scrollTop += 700; return s.scrollTop + s.clientHeight >= s.scrollHeight - 2 }); await p.waitForTimeout(40); if (end) break }
    await p.waitForTimeout(400)
    const st = await p.$$eval('#editorHost .tr-media img', (a) => a.map((i) => ({ d: i.closest('.tr-drawing') ? 1 : 0, ok: i.complete && i.naturalWidth > 0 })))
    drawn += st.filter((s) => s.d && s.ok).length; imgs += st.filter((s) => !s.d && s.ok).length
    const bad = st.filter((s) => !s.ok).length
    if (bad) broken.push(`${t}: ${bad}/${st.length}`)
    if (n > 8 && before === n) console.log(`(${t} : tout chargé dès l'ouverture, ${n} objets)`)
  }
  console.log(`affichés : dessins=${drawn} images=${imgs} ; non affichés : ${broken.length ? broken.join(' ; ') : 'aucun'}`)
  if (broken.length) ok = false
  // un dessin à fond : ouvert dans le module de dessin, le fond doit être là
  const [tid, t] = await p.evaluate(() => {
    for (const n of window.trame.store.active) if (JSON.stringify(n.doc).includes('asset:') && JSON.stringify(n.doc).includes('inkbg')) return [n.id, n.title]
    return [null, null]
  })
  if (tid) {
    await p.evaluate((i) => window.trame.open(i), tid)
    await p.waitForTimeout(300)
    const img = p.locator('#editorHost .tr-drawing img').first()
    await img.scrollIntoViewIfNeeded(); await p.waitForTimeout(300)
    await img.dblclick()
    const f = p.frameLocator('iframe.ink-frame')
    await p.waitForTimeout(1500)
    const bg = await p.frames().find((fr) => fr.url().includes('dessin'))?.evaluate(() => { const i = [...document.querySelectorAll('image, img')].find((x) => (x.getAttribute('href') || x.src || '').startsWith('data:image/') && (x.getAttribute('href') || x.src).length > 2000); return i ? (i.getAttribute('href') || i.src).length : 0 })
    console.log(`dessin « ${t} » ouvert : fond présent dans l'éditeur de dessin = ${bg > 0} (${bg} car.)`)
    await p.screenshot({ path: 'e2e/out-dessin-fond.png' })
    if (!bg) ok = false
    void f
  }
} catch (e) { ok = false; console.log('ECHEC', e.message) }
finally { console.log('ERR', errs.slice(0, 5)); console.log(ok ? 'OK' : 'PROBLÈME'); await b.close(); await srv.close() }
