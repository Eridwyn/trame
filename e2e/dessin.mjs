// Vérifie que le module de dessin extrait démarre sans erreur et rend un dessin : node e2e/dessin.mjs
import { createServer } from 'vite'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, hmr: false, watch: null } }); await srv.listen()
const b = await launch()
const p = await b.newPage({ viewport: { width: 1300, height: 850 } })
const errs = []
p.on('pageerror', (e) => errs.push(e.message))
try {
  await p.goto(`http://localhost:${PORT}/legacy/dessin.html`)
  await p.waitForTimeout(800)
  console.log('API:', await p.evaluate(() => typeof window.TrameInk))
  const res = p.evaluate(() => window.TrameInk.open(null, [], 'light'))
  await p.waitForTimeout(800)
  await p.screenshot({ path: 'e2e/out-dessin-1.png' })
  // trace un rectangle à la souris
  await p.keyboard.press('r').catch(() => {})
  await p.mouse.move(400, 300); await p.mouse.down(); await p.mouse.move(600, 450, { steps: 8 }); await p.mouse.up()
  await p.waitForTimeout(300)
  await p.screenshot({ path: 'e2e/out-dessin-2.png' })
  const doneBtn = await p.$('#inkOv [data-a="done"], #inkOv button:has-text("Terminer")')
  console.log('BOUTON TERMINER:', !!doneBtn)
  if (doneBtn) await doneBtn.click()
  const r = await Promise.race([res, new Promise((x) => setTimeout(() => x('timeout'), 3000))])
  console.log('RESULTAT:', r && typeof r === 'object' ? { src: r.src.slice(0, 60) + '… (' + r.src.length + ')', plan: !!r.plan } : r)
  if (!r || typeof r !== 'object' || !/^data:image\/svg/.test(r.src)) { console.error('ÉCHEC : « Terminer » ne rend pas le dessin'); process.exitCode = 1 }

  // audit 0.3.8 v5 (interface I3) : chaque menu de la barre s'ouvre dans la fenêtre, à toutes les largeurs
  // [ouvrir, menu, mode] : « Plus » et la recherche, dans les trois modes (24/12 : « Plus » sortait de l'écran au téléphone)
  const MENUS = ['s', 'c', 'v'].flatMap((m) => [['#inkMore', 'inkMoreM', m], ['#inkFind', 'inkRes', m]])
  const hors = []
  for (const [W, H] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
    await p.setViewportSize({ width: W, height: H })
    void p.evaluate(() => window.TrameInk.open(null, [], 'light'))
    await p.waitForSelector('#inkOv.open')
    await p.waitForTimeout(300)
    for (const [btn, id, mode] of MENUS) {
      const m = await p.evaluate(async ([btn, id, mode]) => {
        const tick = (n = 60) => new Promise((r) => setTimeout(r, n))
        document.querySelector(`#inkMode [data-m="${mode}"]`).click()
        await tick()
        if (btn === '#inkFind') { window.Atelier.search(); await tick(); const f = document.querySelector(btn); f.value = 'r'; f.dispatchEvent(new Event('input')) }
        const b = document.querySelector(btn)
        if (!b || !b.offsetParent) return { absent: true }
        if (btn !== '#inkFind') b.click()
        await tick() // le recalage suit l'ouverture (avant l'affichage)
        const el = document.getElementById(id), r = el.getBoundingClientRect(), q = b.getBoundingClientRect(), open = !el.hidden
        // le contenu doit être atteignable : soit il tient, soit le menu défile
        const scroll = el.scrollHeight > el.clientHeight + 1 ? getComputedStyle(el).overflowY : ''
        const f = document.querySelector('#inkFind'); f.value = ''; f.blur(); window.Atelier.closeMenus()
        return { open, l: Math.round(Math.min(r.left, q.left)), r: Math.round(Math.max(r.right, q.right)), t: Math.round(r.top), b: Math.round(r.bottom), scroll }
      }, [btn, id, mode])
      if (m.absent) { hors.push(`${W} px : bouton de ${id} introuvable (mode ${mode})`); continue }
      const bad = !m.open || m.l < 0 || m.r > W || m.b > H || (m.scroll && !/auto|scroll/.test(m.scroll))
      console.log(`${bad ? '✗' : '✓'} ${W} px ${mode} ${id} ${m.l}…${m.r} × ${m.t}…${m.b}`)
      if (bad) hors.push(`${W} px : ${id} ${m.l}…${m.r} × ${m.t}…${m.b}${m.open ? '' : ' (pas ouvert)'}`)
    }
    await p.evaluate(() => document.querySelector('#inkOv [data-a="cancel"]').click())
    await p.waitForTimeout(150)
    await p.evaluate(() => { const b = document.querySelector('#dlg.open [data-b="1"]'); if (b) b.click() })
  }
  if (hors.length) { console.error('ÉCHEC : menus hors de la fenêtre : ' + hors.join(' | ')); process.exitCode = 1 } else console.log('✓ tous les menus du dessin tiennent dans la fenêtre (375, 768, 1024, 1440 px)')
} finally {
  console.log('ERREURS:', errs.length ? errs.join(' | ') : 'aucune')
  if (errs.length) process.exitCode = 1
  await b.close(); await srv.close()
}
