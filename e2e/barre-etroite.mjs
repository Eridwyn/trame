// Barre latérale étroite : rien ne déborde en haut ni en bas : node e2e/barre-etroite.mjs (après build)
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
const srv = await preview({ root: '/home/user/trame', preview: { port: 4181, strictPort: true } })
const b = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const p = await b.newPage({ viewport: { width: 1200, height: 800 } })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
try {
  await p.goto('http://localhost:4181/'); await ouvrirCoffre(p)
  for (const w of [400, 360, 340, 300, 260, 230, 220]) {
    await p.evaluate((w) => document.documentElement.style.setProperty('--sidew', w + 'px'), w)
    await p.waitForTimeout(100)
    const bad = await p.evaluate(() => {
      const side = document.querySelector('.side').getBoundingClientRect()
      const out = []
      for (const el of document.querySelectorAll('.brand *, .newrow *, .side-foot *, .search input')) {
        const r = el.getBoundingClientRect()
        if (!r.width || getComputedStyle(el).display === 'none') continue
        if (r.right > side.right + 0.5 || r.left < side.left - 0.5) out.push(el.id || el.className || el.tagName)
      }
      for (const el of document.querySelectorAll('.newrow .newbtn, .side-foot button')) if (el.getBoundingClientRect().height > 48) out.push('haut:' + (el.id || el.className))
      return out
    })
    await p.screenshot({ path: `e2e/out-barre-${w}.png`, clip: { x: 0, y: 0, width: w + 20, height: 800 } })
    ok(!bad.length, `largeur ${w}px : rien ne déborde ${bad.join(', ')}`)
  }
} catch (e) { console.log('ECHEC', e.message); process.exitCode = 1 }
finally { await b.close(); await srv.close() }
