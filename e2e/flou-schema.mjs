/* global InkEngine, Atelier, __inkTest */
// Flouter dans l'outil dessin et les schémas : ce qui est caché à l'écran l'est aussi dans tout ce qui sort, et les
// vraies données restent dans la note : node e2e/flou-schema.mjs (après build VITE_E2E=1)
import { readFileSync } from 'node:fs'
import { preview } from 'vite'
import { ouvrirCoffre, reglage } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const same = (a, e, m) => ok(JSON.stringify(a) === JSON.stringify(e), `${m}${JSON.stringify(a) === JSON.stringify(e) ? '' : ` : ${JSON.stringify(a)} au lieu de ${JSON.stringify(e)}`}`)
const PIN = '246810'
const NET = `vlan 10 Compta 192.168.10.0/24
vlan 20 Serveurs 192.168.20.0/24
Internet > R1
R1 Gi0/1 192.168.10.254/24 > SW1 Gi0/1
SRV-01 192.168.20.11/24 > SW1 Fa0/3 vlan 20
PC-01 192.168.10.11/24 > SW1 Fa0/1 vlan 10
PC-02 192.168.10.12/24 > SW1 Fa0/2 vlan 10`
/** ce qui ne doit plus jamais sortir, une fois SRV-01 flouté et la zone posée sur PC-02 */
const LEAK = /192\.168\.20\.11|REMARQUE-PRIVEE|ROLE-ADDS|MODELE-X9|PC-02|192\.168\.10\.12(?!\d)|TEXTE-SECRET/
const text = (src) => (/;base64,/.test(src.slice(0, 80)) ? Buffer.from(src.slice(src.indexOf(',') + 1), 'base64').toString('utf8') : decodeURIComponent(src.slice(src.indexOf(',') + 1)))
const seen = (s) => LEAK.exec(s)?.[0] ?? ''

try {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 860 }, colorScheme: 'dark', acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] })
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p, { pin: PIN })
  await p.evaluate(() => { window.trame.newNote('Site de Lyon') })
  await p.click('.ProseMirror'); await p.keyboard.press('Alt+d')
  const tool = async () => {
    await p.waitForSelector('iframe.ink-frame:not([hidden])')
    const f = p.frames().find((x) => /legacy\/dessin\.html/.test(x.url()))
    await f.waitForSelector('#inkOv.open'); await p.waitForTimeout(300)
    return f
  }
  const done = async (f) => { await f.click('[data-a=done]'); await p.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' }); await p.waitForTimeout(400) }
  const place = (f, name, dy = 20) => f.evaluate(([n, dy]) => { const q = InkEngine.bbox(InkEngine.doc.els.find((e) => e.p?.name === n)), s = __inkTest.toScr((q.x + q.X) / 2, q.y + dy), c = document.querySelector('#inkOv canvas').getBoundingClientRect(); return [s[0] + c.x, s[1] + c.y] }, [name, dy])
  const face = (f) => f.evaluate(() => JSON.stringify(InkEngine.face().els, (k, v) => (k[0] === '_' ? undefined : v)))
  const drawing = () => p.evaluate(() => { let s = ''; window.trame.editor.state.doc.descendants((n) => { if (n.type.name === 'drawing') s = n.attrs.src }); return s })
  /** le dessin de la note, choisi */
  const pick = async () => { await p.locator('.tr-drawing').first().evaluate((e) => e.scrollIntoView()); await p.waitForFunction(() => document.querySelector('.tr-drawing img')?.naturalWidth); await p.locator('.tr-drawing img').first().click(); await p.waitForTimeout(150) }
  /** les images d'une page ou d'une copie, entières */
  const srcs = (h) => p.evaluate((x) => [...new DOMParser().parseFromString(x, 'text/html').querySelectorAll('img')].map((i) => i.getAttribute('src') || ''), h)
  const flat = async (h) => h + (await srcs(h)).map((x) => (/^data:image\/svg/.test(x) ? text(x) : '')).join('\n')
  const image = (s) => text(s).replace(/<metadata\b[\s\S]*?<\/metadata>/g, '')

  // ---------- un équipement
  let f = await tool()
  await f.click('[data-e=k]'); await f.fill('#kbT', NET); await p.waitForTimeout(600)
  await f.evaluate(() => { const n = InkEngine.doc.els.find((e) => e.p?.name === 'SRV-01'); Atelier.change(() => { n.p = { ...n.p, note: 'REMARQUE-PRIVEE', role: 'ROLE-ADDS', os: 'MODELE-X9' } }) })
  ok(await f.locator('#inkEye').isHidden(), 'rien de flouté : pas de bouton en plus')
  await p.mouse.click(...await place(f, 'SRV-01')); await p.waitForTimeout(150)
  await f.locator('[data-blur=data]').click(); await f.locator('[data-blur=note]').click(); await p.waitForTimeout(200)
  const side = await f.locator('#inkSide, .side').first().innerText().catch(() => f.locator('body').innerText())
  ok(!/192\.168\.20\.11|REMARQUE-PRIVEE|ROLE-ADDS|MODELE-X9/.test(side), 'le panneau ne montre plus les données')
  ok(await f.evaluate(() => document.querySelector('#inkOv [data-a=done]').getBoundingClientRect().top < 60), '« Terminer » reste sur la même ligne')
  ok(!/192\.168\.20\.11/.test(await face(f)) && (await face(f)).includes('SRV-01'), 'le nom reste, l’adresse part')
  await f.locator('#inkEye').click(); await p.waitForTimeout(200)
  ok(/192\.168\.20\.11/.test(await f.locator('body').evaluate(() => JSON.stringify(InkEngine.face().els, (k, v) => (k[0] === '_' ? undefined : v)))), '« Voir » montre tout')
  await f.locator('#inkEye').click()
  await f.evaluate(() => InkEngine.actBar('planIns')).catch(() => {})
  if (await p.locator('iframe.ink-frame:not([hidden])').count()) await done(f)
  await p.waitForTimeout(500)
  let src = await drawing()
  same(seen(image(src).replace(/PC-02|192\.168\.10\.12/g, '')), '', 'dans la note, l’image ne contient plus la donnée')
  ok(/REMARQUE-PRIVEE/.test(text(src)) && /192\.168\.20\.11/.test(text(src)), 'mais les vraies données y restent')
  const rows = await p.evaluate(() => [...document.querySelectorAll('.ProseMirror table.inkplan .secret, .ProseMirror table .secret')].map((x) => x.textContent))
  ok(rows.includes('192.168.20.11') && rows.includes('REMARQUE-PRIVEE') && !rows.includes('SRV-01') && !rows.includes('192.168.10.11'), `le tableau d’adressage est flouté aux mêmes endroits (${rows.join(', ')})`)

  // ---------- une zone, depuis la note
  await pick()
  await p.keyboard.press('Control+Shift+X')
  f = await tool()
  same(await f.evaluate(() => InkEngine.S.tool), 'mask', '« Flouter » sur un dessin ouvre l’outil prêt à cacher une zone')
  const [x, y] = await place(f, 'PC-02')
  await p.mouse.move(x - 40, y - 10); await p.mouse.down(); await p.mouse.move(x + 40, y + 40, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(250)
  same(seen(await face(f)), '', 'ce qui est sous la zone n’est plus dans le dessin montré')
  await p.keyboard.press('Control+z'); await p.waitForTimeout(150)
  ok(/PC-02/.test(await face(f)), 'Ctrl+Z le rend')
  await p.keyboard.press('Control+y'); await p.waitForTimeout(150)
  await f.evaluate(() => Atelier.change(() => { InkEngine.doc.els.push({ t: 'text', id: 'tx1', x: 30, y: 30, s: 'TEXTE-SECRET', fs: 14, c: '#111111', fl: 1 }) })); await p.waitForTimeout(150)

  // ---------- tout ce qui sort de l'outil
  const save = async (a) => { const [d] = await Promise.all([p.waitForEvent('download'), f.evaluate((k) => InkEngine.actBar(k), a)]); return readFileSync(await d.path(), 'utf8') }
  const svg = await save('expSvg'), dio = await save('drawio')
  same([seen(svg), svg.includes('SRV-01')], ['', true], 'fichier SVG : rien, données cachées comprises')
  same([seen(dio), dio.includes('SRV-01')], ['', true], 'fichier draw.io : rien')
  await f.evaluate(() => InkEngine.actBar('planCopy')); await p.waitForTimeout(300)
  const clip = () => p.evaluate(async () => { const [i] = await navigator.clipboard.read(); const out = []; for (const t of i.types) if (/^text/.test(t)) out.push(await (await i.getType(t)).text()); return out.join('\n') })
  const plan = await clip()
  same([seen(plan), plan.includes('SRV-01')], ['', true], 'tableau copié pour Word : rien')
  const file = await f.evaluate(() => { const d = Atelier.dossier; d.open(); return d.html() })
  await p.keyboard.press('Escape'); await p.waitForTimeout(150)
  same([seen(String(file)), String(file).includes('SRV-01')], ['', true], 'dossier technique : rien')
  const kept = await f.evaluate(() => JSON.stringify(InkEngine.doc.els, (k, v) => (k[0] === '_' ? undefined : v)))
  ok(['REMARQUE-PRIVEE', 'PC-02', 'TEXTE-SECRET', '192.168.20.11'].every((s) => kept.includes(s)), 'exporter n’a rien abîmé dans le dessin ouvert')
  await p.screenshot({ path: 'e2e/out-flou-schema-1.png' })
  await done(f)
  src = await drawing()
  same([seen(image(src)), ['REMARQUE-PRIVEE', 'PC-02', 'TEXTE-SECRET'].every((s) => text(src).includes(s))], ['', true], 'enregistré : l’image est propre, la note garde tout')
  const onScreen = await p.evaluate(async () => (await (await fetch(document.querySelector('.tr-drawing img').src)).text()))
  same([seen(onScreen), onScreen.includes('SRV-01')], ['', true], '« Enregistrer l’image » du navigateur : rien, données cachées comprises')
  const under = await p.evaluate(() => [...document.querySelectorAll('.ProseMirror table .secret')].map((x) => x.textContent))
  same(await p.evaluate(() => [...document.querySelectorAll('.ProseMirror table .secret')].filter((x) => /Compta|Serveurs/.test(x.textContent)).length), 0, 'sans flouter la zone, dont le nom reste lisible')
  ok(under.includes('PC-02') && under.includes('192.168.10.12') && !under.includes('PC-01'), 'le tableau déjà posé dessous suit')

  // ---------- la note : page web, copie, recherche
  await p.click('#shareBtn')
  const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('.overlay button', { hasText: 'Page web' }).first().click()])
  const page = readFileSync(await dl.path(), 'utf8'), whole = await flat(page)
  same([seen(whole), (whole.match(/SRV-01/g) || []).length > 1], ['', true], 'page web : rien')
  await p.keyboard.press('Escape')
  await p.locator('.ProseMirror').focus(); await p.keyboard.press('Control+A'); await p.keyboard.press('Control+C'); await p.waitForTimeout(200)
  const out = await clip(), inside = await flat(out)
  same(seen(inside), '', 'copie de la note : ni l’image, ni ses données')
  await p.keyboard.press('Control+End'); await p.keyboard.press('Control+V'); await p.waitForTimeout(400)
  same(await p.evaluate(() => { let n = 0; window.trame.editor.state.doc.descendants((x) => { if (x.type.name === 'drawing' && /REMARQUE-PRIVEE/.test(decodeURIComponent(x.attrs.src))) n++ }); return n }), 2, 'recollée dans Trame : le dessin garde ses données')
  await p.keyboard.press('Control+z'); await p.waitForTimeout(200)

  const net = src, site = await p.evaluate(() => window.trame.editor.getJSON())
  // ---------- redemander avant de montrer
  await reglage(p, '#vaultBtn'); await p.getByLabel('Redemander avant de montrer une donnée floutée').check()
  await p.waitForTimeout(150); await p.getByRole('button', { name: 'Fermer', exact: true }).last().click()
  if (await p.locator('.overlay').count()) await p.keyboard.press('Escape')
  await pick(); await p.keyboard.press('Control+Shift+X')
  f = await tool()
  await f.locator('#inkEye').click()
  const who = p.locator('.dlg', { hasText: 'C’est bien toi' }); await who.waitFor()
  await p.screenshot({ path: 'e2e/out-flou-schema-2.png' })
  same(await f.evaluate(() => InkEngine.shown), false, 'rien ne se montre avant la vérification')
  await p.keyboard.press('Escape'); await p.waitForTimeout(200)
  same(await f.evaluate(() => InkEngine.shown), false, 'refusé : toujours caché')
  await f.locator('#inkEye').click(); await who.waitFor(); await who.locator('input').fill(PIN); await f.waitForFunction(() => InkEngine.shown)
  same(await f.evaluate(() => InkEngine.shown), true, 'bon PIN : tout se montre')
  await done(f)
  same(seen(image(await drawing())), '', 'terminé pendant qu’on regardait : l’image enregistrée reste propre')

  // ---------- l'IA refait le schéma : elle n'a vu que des barres, et rien n'est perdu
  const back = await p.evaluate((s) => {
    const w = document.querySelector('iframe.ink-frame').contentWindow
    return w.InkBlur(s).then((o) => { const spec = w.InkAI.specOf(o), seen = JSON.stringify(spec), out = w.InkAI.build(spec, s); return { seen, out, was: w.InkAI.specOf(s).equipements, now: w.InkAI.specOf(out).equipements } })
  }, net)
  same([seen(back.seen), seen(image(back.out))], ['', ''], 'l’IA ne voit que des barres, et l’image refaite reste floutée')
  same(back.now, back.was, 'chaque équipement garde ses vraies données, masque compris')

  // ---------- une image dont une zone est floutée, puis annotée
  const png = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 200; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 200); g.fillStyle = '#f00'; g.fillRect(100, 50, 100, 50); return c.toDataURL() })
  /** points rouges d'une image, celles rangées dans un dessin comprises */
  const red = (s) => p.evaluate(async (u) => {
    const one = async (x) => { const i = new Image(); i.src = x; await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth || 400; c.height = i.naturalHeight || 200; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] > 180 && d[k + 1] < 90 && d[k + 2] < 90) n++; return n }
    let n = await one(u)
    const b = /^data:image\/svg/.test(u) ? decodeURIComponent(u.slice(u.indexOf(',') + 1)) : ''
    for (const m of b.matchAll(/data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/=]+/g)) n += await one(m[0])
    return n
  }, s)
  await p.evaluate(({ png }) => { const a = window.trame; a.newNote('Capture'); a.editor.commands.setContent({ type: 'doc', content: [{ type: 'paragraph' }, { type: 'image', attrs: { src: png, cls: 'flou-200-200-350-350' } }, { type: 'paragraph' }] }); a.commitEditor() }, { png })
  ok(await red(png) > 4000, 'témoin : l’image de départ a bien une donnée')
  const cls = await p.evaluate(() => { let c = ''; window.trame.editor.state.doc.descendants((n) => { if (n.type.name === 'image') c = n.attrs.cls }); return c })
  ok(/flou-/.test(cls), 'zone posée')
  await p.waitForFunction(() => document.querySelector('.tr-image img')?.naturalWidth); await p.locator('.tr-image img').click(); await p.waitForTimeout(200)
  await p.locator('.tb-ctx button', { hasText: 'Annoter' }).click()
  f = await tool()
  ok(await f.evaluate(() => InkEngine.doc.els.some((e) => e.fl === 2) && !InkEngine.shown), 'annoter garde la zone cachée')
  await p.screenshot({ path: 'e2e/out-flou-schema-3.png' })
  await f.evaluate(() => Atelier.change(() => { InkEngine.doc.els.push({ t: 'text', id: 'tx2', x: 20, y: 20, s: 'Ici', fs: 14, c: '#111111' }) }))
  await done(f)
  src = await drawing()
  const pic = 'data:image/svg+xml,' + encodeURIComponent(image(src))
  same([await red(pic), await red(src) > 4000], [0, true], 'l’image enregistrée est pleine à cet endroit, l’original reste dans la note')
  await p.click('#shareBtn')
  const [d2] = await Promise.all([p.waitForEvent('download'), p.locator('.overlay button', { hasText: 'Page web' }).first().click()])
  const page2 = readFileSync(await d2.path(), 'utf8'), pics = (await srcs(page2)).filter((x) => /^data:image\/svg/.test(x) && /image\/(png|webp|jpeg)/.test(text(x)))
  ok(pics.length > 0 && !page2.includes(png.slice(30, 200)) && !page2.includes(encodeURIComponent(png.slice(30, 200))), 'page web : l’original n’y est pas')
  for (const s of pics) same(await red(s), 0, 'et l’image envoyée est pleine à cet endroit')
  await p.keyboard.press('Escape')

  // ---------- le PDF et l'IA : la même note, avec tout ce qui peut porter un secret, puis sa jumelle où seuls les
  // secrets changent. Si rien ne sort, ce qui part est identique au point près ; un mot visible changé doit, lui, se voir
  const swap = (x, L) => L.reduce((a, [m, n]) => a.split(m).join(n), x)
  const OTHER = [['192.168.20.11', '192.168.20.87'], ['REMARQUE-PRIVEE', 'REMARQUE-AUTRUI'], ['ROLE-ADDS', 'ROLE-WXYZ'], ['MODELE-X9', 'MODELE-K4'], ['PC-02', 'ZK-77'], ['192.168.10.12', '192.168.10.47'], ['TEXTE-SECRET', 'PHRASE-AUTRE'], ['4271-XYZ', '9988-ABC'], ['Zx9!k', 'Qw7?p']]
  const body = JSON.stringify([
    ...site.content.filter((n) => n.type !== 'paragraph' || n.content),
    { type: 'paragraph', content: [{ type: 'text', text: 'Code ' }, { type: 'text', text: '4271-XYZ', marks: [{ type: 'secret' }] }, { type: 'text', text: ' du local' }] },
    { type: 'table', attrs: { cls: 'tr2' }, content: [['Compte', 'Mot de passe'], ['admin', 'Zx9!k']].map((r, i) => ({ type: 'tableRow', content: r.map((x) => ({ type: i ? 'tableCell' : 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: x }] }] })) })) },
    { type: 'drawing', attrs: { src } },
    { type: 'image', attrs: { src: png, cls: 'flou-200-200-350-350' } },
    { type: 'paragraph', content: [{ type: 'text', text: 'Dernière ligne' }] },
  ])
  const open = async (json) => { await p.evaluate((c) => { const a = window.trame; a.newNote('Sortie'); a.editor.commands.setContent({ type: 'doc', content: JSON.parse(c) }); a.commitEditor() }, json); await p.waitForTimeout(300) }
  const SECRET = /192\.168\.20\.11|REMARQUE-PRIVEE|ROLE-ADDS|MODELE-X9|PC-02|192\.168\.10\.12(?!\d)|TEXTE-SECRET|4271-XYZ|Zx9!k/
  const found = (x) => SECRET.exec(x)?.[0] ?? ''
  same(OTHER.filter(([m]) => !body.includes(m)).map(([m]) => m), [], 'témoin : la note contient bien tous ces secrets')

  // un vrai PDF, avec toutes les fiches d'équipement cochées : son texte copiable, puis la page entière
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  await ctx.addInitScript(() => { window.print = () => {} })
  const bare = (x) => x.replace(/[\s\p{Pd}\p{Co}\u00ad]+/gu, ''), inPdf = (w) => OTHER.map(([m]) => m).filter((m) => w.includes(bare(m)))
  const paper = async (json, name) => {
    await open(json); await p.click('#shareBtn')
    for (const c of await p.locator('.sh-net-ck input').all()) await c.check()
    const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('.sh-out:has-text("PDF")')])
    await pop.waitForSelector('section'); await pop.waitForTimeout(1200)
    const html = await pop.content(), data = await pop.pdf({ path: `e2e/${name}.pdf`, format: 'A4', printBackground: true })
    await pop.close(); await p.keyboard.press('Escape')
    const file = await getDocument({ data: new Uint8Array(data), verbosity: 0 }).promise
    let words = JSON.stringify(await file.getMetadata())
    for (let i = 1; i <= file.numPages; i++) { const g = await file.getPage(i); words += (await g.getTextContent()).items.map((x) => x.str).join('') + JSON.stringify(await g.getAnnotations()) }
    // le PDF coupe les mots et change ses tirets : on compare sans
    return { html, words: bare(words) }
  }
  const pdf = await paper(body, 'out-flou-schema'), pdf2 = await paper(swap(body, OTHER), 'out-flou-schema-2'), pdf3 = await paper(swap(body, [['PC-01', 'PC-09']]), 'out-flou-schema-3')
  same([inPdf(pdf.words), pdf.words.includes('SRV01'), pdf.words.includes('PC01'), pdf.words.includes('Dernièreligne')], [[], true, true, true], 'PDF : aucun secret dans le texte copiable')
  same(found(await flat(pdf.html)), '', 'PDF : ni dans la page imprimée, images comprises')
  const still = (h) => h.replace(/\d\d:\d\d(:\d\d)?/g, '').replace(/\bn-[\w-]+|id="[^"]*"|href="#[^"]*"/g, '')
  ok(still(pdf.html) === still(pdf2.html), 'PDF : secrets changés, la page imprimée est la même au caractère près')
  ok(still(pdf.html) !== still(pdf3.html), 'témoin : un nom visible changé se voit')

  // l'IA : ce qui part vraiment sur le réseau, texte et images
  const sent = []
  await p.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request(), H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: H })
    sent.push(JSON.parse(req.postData() || '{}'))
    const ev = (type, d) => `event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`
    await route.fulfill({ status: 200, headers: { ...H, 'content-type': 'text/event-stream' }, body: ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }) + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) + ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: '<p>ok</p>' } }) + ev('content_block_stop', { index: 0 }) + ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }) + ev('message_stop', {}) })
  })
  let ready = false
  const tell = async (json) => {
    await open(json)
    if (!ready) {
      ready = true
      await p.click('.editor p'); await p.keyboard.press('Alt+KeyI'); await p.waitForSelector('.ai-panel:not([hidden])')
      await p.waitForSelector('.ai-warn:has-text("clé Claude")', { state: 'visible' }); await p.click('.ai-warn button')
      await p.fill('.ai-set input[type=password]', 'sk-ant-test-123'); await p.click('.overlay .btn.primary'); await p.waitForSelector('.ai-warn', { state: 'hidden' })
    }
    await p.click('.ai-tab:has-text("Cette note")'); await p.click('.ai-chips button[data-a="tuto"]')
    await p.selectOption('.ai-scope', 'note'); await p.getByLabel(/Joindre les images/).check()
    const n = sent.length
    await p.click('.ai-go:has-text("Générer")')
    for (let i = 0; i < 80 && sent.length === n; i++) await p.waitForTimeout(100)
    await p.waitForTimeout(400)
    const c = sent.at(-1).messages.at(-1).content
    return { words: JSON.stringify(sent.slice(n), (k, v) => (k === 'data' ? '' : v)), pics: c.filter((x) => x.type === 'image').map((x) => `data:${x.source.media_type};base64,${x.source.data}`) }
  }
  const ai = await tell(body), ai2 = await tell(swap(body, OTHER)), ai3 = await tell(swap(body, [['PC-01', 'PC-09']]))
  same([found(ai.words), ai.pics.length, ai.words.includes('du local')], ['', 3, true], 'IA : aucun secret dans le texte, et trois images jointes')
  if (process.env.VOIR) { const { writeFileSync } = await import('node:fs'); ai.pics.forEach((x, i) => writeFileSync(`/tmp/ia-${i + 1}.jpg`, Buffer.from(x.split(',')[1], 'base64'))) }
  ok(ai.pics.every((x, i) => x === ai2.pics[i]), 'IA : secrets changés, les images envoyées sont les mêmes à l’octet près')
  ok(ai.pics[0] !== ai3.pics[0], 'témoin : un nom visible changé se voit dans l’image')
  for (const x of ai.pics.slice(1)) same(await red(x), 0, 'IA : la partie floutée d’une capture est pleine')
  await p.click('.ai-tab:has-text("Questions")')
  const before = sent.length, ask = p.locator('.ai-panel textarea:visible').last()
  await ask.fill('Quelle est l’adresse de SRV-01, et le code du local ?'); await ask.press('Enter')
  for (let i = 0; i < 80 && sent.length < before + 2; i++) await p.waitForTimeout(100)
  await p.waitForTimeout(500)
  const asked = JSON.stringify(sent.slice(before))
  same([found(asked), asked.includes('Sortie')], ['', true], 'IA, questions à mes notes : rien')

  // ---------- un dessin enregistré avec l'ancien rectangle noir, ou refait en clair par un ancien Trame
  const old = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text(net).replace(/(<\/metadata>)[\s\S]*$/, "$1<rect width='400' height='200' fill='#1c1f26'/><text y='20'>192.168.20.11</text></svg>"))
  await open(JSON.stringify([{ type: 'drawing', attrs: { src: old } }, { type: 'paragraph' }]))
  const shown = await p.waitForFunction(() => { const s = document.querySelector('.tr-drawing img')?.src ?? ''; return s && decodeURIComponent(s) }).then((h) => h.jsonValue())
  same([shown.includes('radialGradient'), found(shown)], [true, ''], 'un ancien dessin flouté s’affiche avec le nouveau flou, sans rien montrer')

  // ---------- au téléphone
  const ph = await (await b.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })).newPage()
  ph.setDefaultTimeout(8000); ph.on('pageerror', (e) => errors.push(e.message))
  await ph.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(ph)
  await ph.evaluate((s) => { const a = window.trame; a.newNote('Capture'); a.editor.commands.setContent({ type: 'doc', content: [{ type: 'drawing', attrs: { src: s } }, { type: 'paragraph' }] }); a.commitEditor() }, net)
  await ph.waitForFunction(() => document.querySelector('.tr-drawing img')?.naturalWidth); await ph.waitForTimeout(300)
  await ph.screenshot({ path: 'e2e/out-flou-schema-4.png' })
  await ph.locator('.tr-drawing').getByText('Modifier').tap()
  await ph.waitForSelector('iframe.ink-frame:not([hidden])'); await ph.waitForTimeout(700)
  await ph.screenshot({ path: 'e2e/out-flou-schema-5.png' })
  const g = ph.frames().find((x) => /legacy\/dessin\.html/.test(x.url())), box = await g.locator('#inkEye').boundingBox()
  ok(box && box.width >= 36 && box.x + box.width <= 390, 'téléphone : l’œil est à portée de doigt')
  await g.locator('#inkEye').tap(); await ph.waitForTimeout(200)
  same(await g.evaluate(() => InkEngine.shown), true, 'et il montre')

  same(errors, [], 'aucune erreur dans la page')
  console.log('Flou des schémas : tout est bon.')
} catch (e) { console.error(e); process.exitCode = 1; if (process.env.VOIR) await b.contexts()[0].pages()[0].screenshot({ path: '/tmp/echec.png' }) } finally { await b.close(); await srv.close() }
