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
  const MENUS = [['[data-a="link"]', 'inkLink'], ['[data-t="stamp"]', 'inkStamps'], ['[data-a="fillm"]', 'inkFillM'], ['[data-a="grow"]', 'inkGrow'],
    ['[data-a="layers"]', 'inkLay'], ['[data-a="chk"]', 'inkChk'], ['[data-a="exp"]', 'inkExp'], ['[data-a="more"]', 'inkMore']]
  const hors = []
  for (const [W, H] of [[375, 812], [768, 1024], [1024, 768], [1440, 900]]) {
    await p.setViewportSize({ width: W, height: H })
    void p.evaluate(() => window.TrameInk.open(null, [], 'light'))
    await p.waitForSelector('#inkOv.open')
    await p.waitForTimeout(300)
    for (const [btn, id] of MENUS) {
      const m = await p.evaluate(async ([btn, id]) => {
        const b = document.querySelector('#inkBar ' + btn)
        if (!b || !b.offsetParent) return { absent: true }
        b.click()
        await new Promise((r) => setTimeout(r, 0)) // le recalage suit l'ouverture (avant l'affichage)
        const el = document.getElementById(id)
        const r = el.getBoundingClientRect(), open = el.classList.contains('open')
        // le contenu doit être atteignable : soit il tient, soit le menu défile
        const scroll = el.scrollHeight > el.clientHeight + 1 ? getComputedStyle(el).overflowY : ''
        document.querySelectorAll('.inkmenu.open').forEach((x) => x.classList.remove('open'))
        return { open, l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), scroll }
      }, [btn, id])
      if (m.absent) { hors.push(`${W} px : bouton de ${id} introuvable`); continue }
      const bad = !m.open || m.l < 0 || m.r > W || m.b > H || (m.scroll && !/auto|scroll/.test(m.scroll))
      console.log(`${bad ? '✗' : '✓'} ${W} px ${id} ${m.l}…${m.r} × ${m.t}…${m.b}`)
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
