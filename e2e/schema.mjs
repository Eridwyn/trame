// L'outil schéma dans une note, du début à la fin : node e2e/schema.mjs
// - écrire un réseau, simuler, revenir ; fiche au survol, couches, « Simuler » et « Dossier » depuis la note ;
// - page web : fiche sans script, remarques et données modifiables absentes, détails décochés absents du fichier ;
// - ancien schéma : ouvert et refermé sans rien changer, aspect gardé, puis nouveau style annulable et sans perte.
/* global InkEngine, Atelier, TrameInk */
import { createServer } from 'vite'
import { readFileSync } from 'node:fs'
import { ROOT, PORT, launch } from './env.mjs'
import { ouvrirCoffre } from './coffre-ui.mjs'

const srv = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, hmr: false, watch: null }, logLevel: 'error' })
await srv.listen()
const b = await launch()
const errs = []
let ko = 0
const ok = (c, m) => { if (c) console.log('✓', m); else { ko++; console.error('ÉCHEC :', m) } }
const suivre = (p) => p.on('pageerror', (e) => errs.push(e.message))
const texte = (src) => decodeURIComponent(src.slice(src.indexOf(',') + 1))
const donnees = (src) => JSON.parse(/<metadata[^>]*>([\s\S]*?)<\/metadata>/.exec(texte(src))[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
const NET = `vlan 10 Compta 192.168.10.0/24
vlan 30 Serveurs 192.168.30.0/24
Internet > R1
R1 > SW1 trunk
PC-01..03 > SW1 vlan 10
SRV-01 > SW1 vlan 30`

try {
  const p = await (await b.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true })).newPage()
  suivre(p)
  await p.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(p)
  await p.click('#newNote')
  await p.waitForSelector('.ProseMirror')
  await p.click('.ProseMirror')
  await p.keyboard.press('Alt+d')
  const cadre = async () => {
    await p.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 })
    const f = p.frames().find((x) => /legacy\/dessin\.html/.test(x.url()))
    await f.waitForSelector('#inkOv.open')
    await p.waitForTimeout(300)
    return f
  }
  const fini = async (f) => { await f.click('[data-a=done]'); await p.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' }) }
  let f = await cadre()
  await f.click('[data-e=k]')
  await f.fill('#kbT', NET)
  await p.waitForTimeout(600)
  const boites = await f.evaluate(() => { const E = InkEngine; return E.doc.els.filter((e) => e.t === 'stamp').map((e) => { const q = E.bbox(e); return [e.p.name, q.x, q.y, q.X, q.Y] }) })
  ok(boites.length === 7, `le texte donne ses équipements (${boites.map((x) => x[0]).join(', ')})`)
  ok(!boites.some((x, i) => boites.some((y, j) => j > i && x[1] < y[3] && y[1] < x[3] && x[2] < y[4] && y[2] < x[4])), 'aucun équipement n’en recouvre un autre')
  // une remarque, pour vérifier qu'elle ne part pas
  await f.evaluate(() => { const n = InkEngine.doc.els.find((e) => e.p?.name === 'SRV-01'); Atelier.change(() => { n.p = { ...n.p, note: 'REMARQUE-PRIVEE', role: 'ROLE-ADDS' } }) })
  await fini(f)
  await p.waitForSelector('.tr-drawing img')
  const dansNote = () => p.evaluate(() => { let s = ''; const w = (n) => { if (n?.type === 'drawing') s = n.attrs.src; (n?.content || []).forEach(w) }; w(window.trame.editor.getJSON()); return s })
  const src0 = await dansNote()
  ok(/REMARQUE-PRIVEE/.test(texte(src0)), 'la note garde la remarque')

  // ---- dans la note
  const survol = async (nom) => {
    const [l, t] = await p.evaluate(async ({ src, nom }) => { const m = await import('/src/drawing/bridge.ts'), g = await m.figureOf(src, { ip: true, port: true, role: true, note: true }), n = g.nodes.find((x) => x.f.name === nom); return [n.x + n.w / 2, n.y + n.h / 2] }, { src: await dansNote(), nom })
    const r = await p.locator('.tr-drawing img').boundingBox()
    await p.mouse.move(r.x + 2, r.y + 2)
    await p.waitForTimeout(300)
    await p.mouse.move(r.x + r.width * l / 100, r.y + r.height * t / 100, { steps: 4 })
    await p.waitForTimeout(150)
  }
  await survol('SRV-01')
  const carte = await p.evaluate(() => document.querySelector('.netcard:not([hidden])')?.textContent || '')
  ok(/SRV-01/.test(carte) && /192\.168\.30\.11\/24/.test(carte) && /ROLE-ADDS/.test(carte) && /REMARQUE/.test(carte), 'fiche au survol dans la note')
  await p.screenshot({ path: 'e2e/out-schema-note.png' })
  const img = () => p.evaluate(() => document.querySelector('.tr-drawing img').src)
  const tout = await img()
  await p.click('.tr-net .seg button:nth-child(3)')
  await p.waitForFunction((x) => document.querySelector('.tr-drawing img').src !== x, tout)
  ok((await dansNote()) === src0, 'regarder une couche ne modifie pas la note')
  await p.click('.tr-net .seg button:nth-child(1)')
  await p.click('.tr-net button:has-text("Simuler")')
  f = await cadre()
  ok(await f.evaluate(() => Atelier.mode === 'v' && Atelier.toolId === 'way'), '« Simuler » arrive sur la simulation')
  await f.click('[data-a=done]')
  await p.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' })
  ok((await dansNote()) === src0, 'simuler ne modifie pas la note')
  await p.click('.tr-net button:has-text("Dossier")')
  f = await cadre()
  ok(await f.evaluate(() => !!document.querySelector('.inkdlg')), '« Dossier » arrive sur le dossier')
  await f.click('[data-a=done]', { force: true }).catch(() => {})
  await f.evaluate(() => { document.querySelector('.inkdlg')?.remove(); document.querySelector('#inkOv [data-a=done]').click() })
  await p.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' })

  // ---- l'aide éclaire le vrai bouton sous le schéma
  for (const [id, bouton] of [['simuler', 'Simuler'], ['dossier-technique', 'Dossier'], ['ancien-schema', 'Modifier']]) {
    await p.evaluate((x) => { location.hash = '#guide=' + x }, id)
    const vu = await p.waitForFunction((x) => document.querySelector('.g-bul')?.textContent.includes(x), bouton, { timeout: 8000 }).then(() => true, () => false)
    ok(vu, `aide « ${id} » : le guide montre « ${bouton} »`)
    await p.keyboard.press('Escape')
    await p.waitForSelector('.g-bul', { state: 'detached' })
  }

  // ---- page web
  const page = async (coche) => {
    await p.evaluate(() => document.getElementById('shareBtn')?.click())
    await p.waitForSelector('.share .sh-net')
    for (const [nom, v] of Object.entries(coche)) await p.setChecked(`.sh-net label:has-text("${nom}") input`, v)
    if (!Object.keys(coche).length) await p.screenshot({ path: 'e2e/out-schema-partage.png' })
    const [d] = await Promise.all([p.waitForEvent('download'), p.click('.sh-out:has-text("Page web")')])
    const html = readFileSync(await d.path(), 'utf8')
    await p.click('.share .dlg-btns .btn')
    return html
  }
  const clair = (h) => h.replace(/data:image\/svg\+xml[^"']*/g, (s) => { try { return decodeURIComponent(s) } catch { return s } })
  const web = clair(await page({}))
  ok(!/REMARQUE-PRIVEE/.test(web) && !/inkdata/.test(web), 'page web : ni remarque, ni données modifiables')
  ok(/ROLE-ADDS/.test(web) && /class="spot/.test(web) && !/<script/i.test(web), 'page web : fiches présentes, sans script')
  const sans = clair(await page({ Adresses: false, 'Ports et câbles': false, 'Rôles': false }))
  ok(!/192\.168\./.test(sans) && !/Gi0\//.test(sans) && !/ROLE-ADDS/.test(sans) && /SRV-01/.test(sans), 'page web : adresses, ports et rôles décochés sont absents du fichier')
  const avec = await page({ 'Tes remarques': true })
  ok(/REMARQUE-PRIVEE/.test(avec), 'page web : remarque présente quand on la coche')
  const w = await (await b.newContext({ viewport: { width: 1200, height: 900 } })).newPage()
  suivre(w)
  await w.setContent(avec)
  await w.hover('.spot[style]:has(b:text-is("SRV-01"))')
  await w.waitForTimeout(150)
  ok(await w.locator('.fc:visible').count() === 1, 'page web : la fiche s’ouvre au survol')
  await w.screenshot({ path: 'e2e/out-schema-web.png' })
  await w.emulateMedia({ media: 'print' })
  ok(await w.locator('table.nettab').isVisible() && !(await w.locator('.spot').first().isVisible()), 'PDF : un tableau sous le schéma, pas de fiche flottante')
  await w.screenshot({ path: 'e2e/out-schema-pdf.png', fullPage: true })

  // ---- passer d'un mode à l'autre, dans tous les sens, au clic et au clavier, quoi qu'on soit en train de faire
  for (const [nom, vue] of [['PC', { width: 1400, height: 900 }], ['téléphone', { width: 390, height: 800 }]]) {
    const c = await b.newContext({ viewport: vue, hasTouch: nom !== 'PC' }), m = await c.newPage()
    suivre(m)
    await m.goto(`http://localhost:${PORT}/legacy/dessin.html`)
    await m.waitForFunction(() => window.Atelier && window.TrameInk)
    await m.evaluate((x) => { TrameInk.open(x, [], 'light') }, src0)
    await m.waitForSelector('#inkOv.open')
    await m.waitForTimeout(400)
    const OUTILS = { s: ['select', 'link', 'zone', 'text'], c: ['select', 'pen', 'hl', 'arrow', 'line', 'rect', 'ell', 'dia', 'text', 'eraser'], v: ['chk', 'way', 'cut'] }
    const vers = async (x, clavier) => {
      if (clavier) await m.keyboard.press(String('scv'.indexOf(x) + 1)); else await m.click(`#inkMode [data-m=${x}]`)
      await m.waitForTimeout(60)
      return m.evaluate((x) => Atelier.mode === x && document.querySelector('#inkMode [aria-pressed=true]').dataset.m === x && !!document.querySelector(`#inkTools [data-t=${{ s: 'zone', c: 'pen', v: 'cut' }[x]}]`), x)
    }
    const rates = []
    let n = 0
    for (const de of 'scv') for (const a of 'scv') if (a !== de) for (const t of OUTILS[de]) for (const cl of [false, true]) {
      await vers(de)
      await m.evaluate((t) => InkEngine.setTool(t), t)
      n++
      if (!await vers(a, cl)) rates.push(`${de}>${a} ${t}${cl ? ' clavier' : ''}`)
    }
    ok(!rates.length, `${nom} : ${n} passages d’un mode à l’autre, avec chaque outil ${rates.join(', ')}`)
    // un équipement sélectionné, puis un trait ; un texte à moitié écrit
    const gardes = []
    for (const de of 'sc') for (const a of 'scv') if (a !== de) {
      await vers(de)
      await m.evaluate((de) => { const E = InkEngine; E.setTool('select'); E.sel = [E.doc.els.find((e) => e.t === (de === 's' ? 'stamp' : 'rect'))]; E.render() }, de)
      if (!await vers(a)) gardes.push(`${de}>${a} sélection`)
      await vers(de)
      await m.evaluate(() => InkEngine.setTool('text'))
      const r = await m.locator('#inkStage').boundingBox(), avant = await m.evaluate(() => InkEngine.doc.els.filter((e) => e.t === 'text').length)
      await m.mouse.click(r.x + r.width / 2, r.y + r.height * .3)
      await m.waitForTimeout(80)
      await m.keyboard.type('essai')
      if (!await vers(a)) gardes.push(`${de}>${a} texte en cours`)
      if (await m.evaluate(() => InkEngine.doc.els.filter((e) => e.t === 'text' && e.s === 'essai').length) === 0) gardes.push(`${de}>${a} texte perdu`)
      await m.evaluate((k) => { while (InkEngine.doc.els.filter((e) => e.t === 'text').length > k) InkEngine.doc.els.pop() }, avant)
    }
    ok(!gardes.length, `${nom} : pareil avec une sélection ou un texte en cours, rien n’est perdu ${gardes.join(', ')}`)
    await c.close()
  }

  // ---- ancien schéma (0.3.14)
  const vieux = readFileSync(new URL('./ancien-schema.txt', import.meta.url), 'utf8').trim()
  const o = await b.newPage({ viewport: { width: 1400, height: 900 } })
  suivre(o)
  await o.goto(`http://localhost:${PORT}/legacy/dessin.html`)
  await o.waitForFunction(() => window.Atelier && window.TrameInk)
  const ouvrir = (s) => o.evaluate((x) => { window.fin = 'non'; TrameInk.open(x, [], 'light').then((r) => { window.fin = r }) }, s).then(() => o.waitForSelector('#inkOv.open')).then(() => o.waitForTimeout(400))
  const terminer = async () => { await o.click('[data-a=done]'); await o.waitForFunction(() => window.fin !== 'non'); return o.evaluate(() => window.fin && window.fin.src) }
  await ouvrir(vieux)
  ok(await o.isVisible('#inkOld') && await o.evaluate(() => !InkEngine.NL), 'ancien schéma : aspect d’origine gardé')
  for (const m of ['c', 'v', 's']) await o.click(`#inkMode [data-m=${m}]`)
  ok(await terminer() === null, 'ancien schéma : ouvert puis refermé, rien n’est réécrit')
  await ouvrir(vieux)
  const avant = await o.evaluate(() => JSON.stringify(InkEngine.doc.els))
  await o.click('#inkOldGo')
  await o.waitForTimeout(600)
  ok(await o.evaluate(() => !!InkEngine.NL), 'ancien schéma : passé au nouveau style')
  await o.keyboard.press('Control+z')
  ok(await o.evaluate(() => JSON.stringify(InkEngine.doc.els)) === avant, 'ancien schéma : Annuler rend exactement l’ancien')
  await o.keyboard.press('Control+y')
  await o.waitForTimeout(500)
  const neuf = donnees(await terminer()), a = donnees(vieux)
  const cle = (d) => d.els.filter((e) => e.t === 'stamp').map((e) => [e.id, e.k, e.p?.name, e.p?.gw, (e.ifs || []).map((i) => [i.name, i.ip, i.mask, i.vlan, i.trunk])]).sort()
  const cab = (d) => d.els.filter((e) => e.a1).map((e) => [e.a1, e.a2, e.i1, e.i2, e.cb]).sort()
  ok(JSON.stringify(cle(neuf)) === JSON.stringify(cle(a)) && JSON.stringify(cab(neuf)) === JSON.stringify(cab(a)), 'ancien schéma : mêmes équipements, interfaces et câbles au nouveau style')
} catch (e) { ko++; console.error('ÉCHEC :', e) } finally {
  console.log('ERREURS:', errs.length ? errs.join(' | ') : 'aucune')
  if (errs.length || ko) process.exitCode = 1
  await b.close(); await srv.close()
}
