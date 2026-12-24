// Essai des interfaces réseau dans le dessin (fiche, liaisons, vérifications, plan, config) : node e2e/interfaces.mjs
import { createServer } from 'vite'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, hmr: false, watch: null }, logLevel: 'error' }); await srv.listen()
const b = await launch()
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
  await p.goto(`http://localhost:${PORT}/legacy/dessin.html`)
  await p.waitForFunction(() => window.TrameNet && window.TrameInk)
  const res = p.evaluate((s) => window.TrameInk.open(s, [], 'light'), src); res.catch(() => {})
  await p.waitForTimeout(600)
  const d0 = await p.evaluate(() => JSON.parse(JSON.stringify(window.__inkTest.doc().els)))
  const r1 = d0.find((e) => e.id === 'r1')
  ok(r1.ifs?.length === 1 && r1.ifs[0].ip === '192.168.1.254' && r1.ifs[0].name === 'Gi0/0', 'migration : IP de R1 + étiquette Gi0/0 = une interface')
  ok(d0.find((e) => e.id === 'pc1').lb === 'PC1 192.168.1.10', 'migration : étiquette de PC1 inchangée')
  const issues = await p.evaluate(() => [...window.__inkTest.checkNet().values()].flat())
  ok(issues.some((m) => /PC2.*pas dans le même sous-réseau|pas dans le même sous-réseau.*PC2/.test(m)), 'vérif : PC2 (192.168.2.x) sur le même switch que R1 (192.168.1.x) signalé')
  const at = async (id) => p.evaluate((id) => { const e = window.__inkTest.doc().els.find((x) => x.id === id); const [x, y] = window.__inkTest.toScr(e.x + e.s / 2, e.y + e.s / 2); const r = document.getElementById('inkStage').getBoundingClientRect(); return [r.left + x, r.top + y] }, id)
  const [x, y] = await at('r1')
  await p.mouse.click(x, y)
  const P = '#inkProp '
  await p.waitForSelector(P + '.ifr')
  ok(await p.locator(P + '.ifr').count() === 1, 'fiche : une ligne d’interface')
  const nomR1 = () => p.evaluate(() => window.__inkTest.doc().els.find((q) => q.id === 'r1').p.name)
  await p.fill(P + '[data-f=name]', 'XXX'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
  ok(await nomR1() === 'XXX', 'fiche : le nom change tout de suite')
  await p.click('#inkUndo'); await p.waitForTimeout(200)
  ok(await nomR1() === 'R1', 'fiche : Annuler rend l’ancien nom')
  if (!(await p.locator(P + '.ifr').count())) { await p.mouse.click(x, y); await p.waitForSelector(P + '.ifr') }
  await p.click(P + '[data-ifadd]')
  await p.waitForTimeout(200)
  const row = p.locator(P + '.ifr').nth(1)
  await row.locator('[data-f=in]').fill('Gi0/2'); await p.keyboard.press('Tab'); await p.waitForTimeout(150)
  await row.locator('[data-f=iv]').fill('192.168.2.254/24'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
  await p.screenshot({ path: 'e2e/out-interfaces-fiche.png' })
  await p.click(P + '[data-cfg]')
  const cfg = await p.inputValue('.inkcfg textarea')
  ok(cfg.includes('interface Gi0/2') && cfg.includes('ip address 192.168.2.254 255.255.255.0'), 'config Cisco générée depuis la fiche')
  await p.click('.inkcfg [data-c=close]')
  const r1b = await p.evaluate(() => JSON.parse(JSON.stringify(window.__inkTest.doc().els.find((x) => x.id === 'r1'))))
  ok(r1b.ifs.length === 2 && r1b.ifs[1].mask === '/24', 'fiche : 2e interface enregistrée')
  ok(r1b.lb === 'R1\nGi0/0 192.168.1.254/24\nGi0/2 192.168.2.254/24', 'étiquette : une ligne par interface')
  // liaison SW–PC2 : on rattache eth0 côté PC2 et Fa0/2 côté switch
  await p.evaluate(() => { const E = window.InkEngine; E.sel = [E.doc.els.find((e) => e.a1 === 'sw' && e.a2 === 'pc2')]; E.render() })
  await p.waitForSelector(P + '[data-f=pa]')
  await p.fill(P + '[data-f=pa]', 'Fa0/2'); await p.keyboard.press('Tab'); await p.waitForTimeout(150)
  await p.fill(P + '[data-f=pb]', 'eth0'); await p.keyboard.press('Enter'); await p.waitForTimeout(200)
  await p.screenshot({ path: 'e2e/out-interfaces-liaison.png' })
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
