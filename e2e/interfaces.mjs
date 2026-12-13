// Essai des interfaces réseau dans le dessin (fiche, liaisons, vérifications, plan, config) : node e2e/interfaces.mjs
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
const srv = await createServer({ root: '/home/user/trame', server: { port: 5181, strictPort: true }, logLevel: 'error' }); await srv.listen()
const b = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const p = await b.newPage({ viewport: { width: 1300, height: 850 } })
const errs = [], fails = []
const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails.push(m) }
p.on('pageerror', (e) => errs.push(e.message))
// ancien format : une IP par équipement, noms d'interfaces en texte sur les liaisons
const old = { W: 1000, H: 700, u: 1, bg: 'white', ix: 0, iy: 0, iw: 0, ih: 0, as: {}, els: [
  { t: 'stamp', id: 'r1', k: 'router', c: '#1d2033', x: 100, y: 80, s: 72, p: { name: 'R1', ip: '192.168.1.254', mask: '/24' }, pv: ['name', 'ip', 'mask'], lb: 'R1\n192.168.1.254/24' },
  { t: 'stamp', id: 'sw', k: 'switch', c: '#1d2033', x: 420, y: 80, s: 72, lb: 'SW1' },
  { t: 'stamp', id: 'pc1', k: 'pc', c: '#1d2033', x: 300, y: 380, s: 72, lb: 'PC1 192.168.1.10' },
  { t: 'stamp', id: 'pc2', k: 'pc', c: '#1d2033', x: 600, y: 380, s: 72, p: { name: 'PC2', ip: '192.168.2.20', mask: '/24' }, pv: ['name', 'ip'], lb: 'PC2\n192.168.2.20' },
  { t: 'line', c: '#1d2033', w: 2.5, a1: 'r1', a2: 'sw', l1: 'Gi0/0', l2: 'Gi0/1', x1: 172, y1: 116, x2: 420, y2: 116 },
  { t: 'line', c: '#1d2033', w: 2.5, a1: 'sw', a2: 'pc1', x1: 456, y1: 152, x2: 336, y2: 380 },
  { t: 'line', c: '#1d2033', w: 2.5, a1: 'sw', a2: 'pc2', x1: 456, y1: 152, x2: 636, y2: 380 },
] }
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='1000' height='700'><metadata id='inkdata'>${xml(JSON.stringify(old))}</metadata></svg>`
const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
try {
  await p.goto('http://localhost:5181/legacy/dessin.html')
  await p.waitForFunction(() => window.TrameNet && window.TrameInk)
  const res = p.evaluate((s) => window.TrameInk.open(s, [], 'light'), src); res.catch(() => {})
  await p.waitForTimeout(600)
  const d0 = await p.evaluate(() => JSON.parse(JSON.stringify(window.__inkTest.doc().els)))
  const r1 = d0.find((e) => e.id === 'r1')
  ok(r1.ifs?.length === 1 && r1.ifs[0].ip === '192.168.1.254' && r1.ifs[0].name === 'Gi0/0', 'migration : IP de R1 + étiquette Gi0/0 = une interface')
  ok(d0.find((e) => e.id === 'pc1').lb === 'PC1 192.168.1.10', 'migration : étiquette de PC1 inchangée')
  const issues = await p.evaluate(() => [...window.__inkTest.checkNet().values()].flat())
  ok(issues.some((m) => /PC2.*pas dans le même sous-réseau|pas dans le même sous-réseau.*PC2/.test(m)), 'vérif : PC2 (192.168.2.x) sur le même switch que R1 (192.168.1.x) signalé')
  // fiche de R1 : double-clic sur l'icône
  const at = async (id) => p.evaluate((id) => { const e = window.__inkTest.doc().els.find((x) => x.id === id); const [x, y] = window.__inkTest.toScr(e.x + e.s / 2, e.y + e.s / 2); const r = document.getElementById('inkStage').getBoundingClientRect(); return [r.left + x, r.top + y] }, id)
  await p.click('#inkOv [data-t="select"]')
  let [x, y] = await at('r1')
  await p.mouse.dblclick(x, y)
  await p.waitForSelector('.inkprops .ifr')
  ok(await p.locator('.inkprops .ifr').count() === 1, 'fiche : une ligne d’interface')
  // annuler ne change rien
  await p.fill('.inkprops [data-k=name]', 'XXX'); await p.keyboard.press('Escape')
  ok(await p.evaluate(() => window.__inkTest.doc().els.find((x) => x.id === 'r1').p.name) === 'R1', 'fiche : Échap annule')
  await p.mouse.dblclick(x, y)
  await p.waitForSelector('.inkprops .ifr')
  await p.click('.inkprops [data-pa=addif]')
  const row = p.locator('.inkprops .ifr').nth(1)
  await row.locator('[data-f=name]').fill('Gi0/2')
  await row.locator('[data-f=ip]').fill('192.168.2.254')
  await row.locator('[data-f=mask]').fill('24')
  await p.screenshot({ path: 'e2e/out-interfaces-fiche.png' })
  await p.click('.inkprops [data-pa=cfg]')
  const cfg = await p.inputValue('.inkcfg textarea')
  ok(cfg.includes('interface Gi0/2') && cfg.includes('ip address 192.168.2.254 255.255.255.0'), 'config Cisco générée depuis la fiche')
  await p.click('.inkcfg [data-c=close]')
  await p.click('.inkprops [data-pa=ok]')
  const r1b = await p.evaluate(() => JSON.parse(JSON.stringify(window.__inkTest.doc().els.find((x) => x.id === 'r1'))))
  ok(r1b.ifs.length === 2 && r1b.ifs[1].mask === '/24', 'fiche : 2e interface enregistrée (masque « 24 » → « /24 »)')
  ok(r1b.lb === 'R1\nGi0/0 192.168.1.254/24\nGi0/2 192.168.2.254/24', 'étiquette : une ligne par interface')
  // liaison SW–PC2 : on rattache eth0 côté PC2 et Fa0/2 côté switch
  await p.evaluate(() => { const T = window.__inkTest, c = T.doc().els.find((e) => e.a1 === 'sw' && e.a2 === 'pc2'); T.editEl(c) })
  await p.waitForSelector('#dlg.open')
  const inp = p.locator('#dlgBody input')
  await inp.nth(0).fill('Fa0/2'); await inp.nth(2).fill('eth0')
  await p.screenshot({ path: 'e2e/out-interfaces-liaison.png' })
  await p.click('#dlgFoot [data-b="1"]')
  await p.waitForTimeout(200)
  const d1 = await p.evaluate(() => JSON.parse(JSON.stringify(window.__inkTest.doc().els)))
  const c2 = d1.find((e) => e.a1 === 'sw' && e.a2 === 'pc2'), pc2 = d1.find((e) => e.id === 'pc2'), sw = d1.find((e) => e.id === 'sw')
  ok(pc2.ifs.length === 1 && pc2.ifs[0].name === 'eth0' && c2.i2 === pc2.ifs[0].id && c2.l2 === 'eth0', 'liaison : eth0 rattachée à l’interface de PC2 (pas de doublon)')
  ok(sw.ifs.some((f) => f.name === 'Fa0/2' && f.id === c2.i1), 'liaison : Fa0/2 créée sur le switch')
  const plan = await p.evaluate(() => window.__inkTest.planHTML())
  ok(/Gi0\/2/.test(plan) && /eth0/.test(plan), 'plan d’adressage : interfaces présentes')
  await p.screenshot({ path: 'e2e/out-interfaces-schema.png' })
  await p.click('#inkOv [data-a="done"]')
  const r = await Promise.race([res, new Promise((x) => setTimeout(() => x(null), 3000))])
  ok(!!r?.src, 'Terminer rend le dessin')
  const body = decodeURIComponent(r.src.slice(r.src.indexOf(',') + 1))
  const meta = JSON.parse(/<metadata id='inkdata'>([\s\S]*?)<\/metadata>/.exec(body)[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'))
  ok(meta.nv === 1 && meta.els.find((e) => e.id === 'r1').ifs.length === 2, 'SVG enregistré : interfaces dedans')
  // réouverture : rien ne change
  const res2 = p.evaluate((s) => window.TrameInk.open(s, [], 'light'), r.src); res2.catch(() => {})
  await p.waitForTimeout(500)
  const d2 = await p.evaluate(() => JSON.stringify(window.__inkTest.doc().els.map(({ _p, _h, _b, ...e }) => e)))
  ok(d2 === JSON.stringify(meta.els), 'réouverture : dessin identique (pas de 2e migration)')
  await p.keyboard.press('Escape'); void res2
} catch (e) { ok(false, 'exception : ' + e.message) } finally {
  ok(!errs.length, 'aucune erreur JS' + (errs.length ? ' : ' + errs.join(' | ') : ''))
  await b.close(); await srv.close()
  if (fails.length) process.exit(1)
}
