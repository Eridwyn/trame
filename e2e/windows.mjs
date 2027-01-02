// Le VRAI Trame.exe, sous Windows, piloté comme par quelqu'un : gros coffre importé d'un dossier, « Sauvegarder » avec la
// fenêtre « Enregistrer sous » de Windows, « Restaurer » dans un coffre neuf (arrêté puis relancé), PDF par la fenêtre
// d'impression. À la fin, les deux coffres sont comparés (e2e/windows-comparer.test.ts).
//   node e2e/windows.mjs <dossier contenant Trame.exe>      (machine Windows seulement ; données fabriquées)
import { chromium } from '@playwright/test'
import { spawn, execFileSync, execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync, copyFileSync, readFileSync, existsSync, statSync, rmSync, readdirSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'
import { randomBytes } from 'node:crypto'
import { join, resolve, dirname } from 'node:path'
import { ouvrirCoffre, reglage, MDP } from './coffre-ui.mjs'
import { ROOT } from './env.mjs'

const EXE = join(resolve(process.argv[2]), 'Trame.exe'), MO = Number(process.env.VRAI_MO ?? 300), NOTES = Number(process.env.VRAI_NOTES ?? 1000)
const tmp = join(process.env.RUNNER_TEMP ?? process.env.TEMP, 'essai-windows')
rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true })
const PS = join(ROOT, 'e2e', 'windows-fenetre.ps1')
const psArgs = (...a) => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS, ...a]
const ps = (...a) => new Promise((ok, no) => execFile('powershell', psArgs(...a), { encoding: 'utf8', timeout: 60000 }, (e, out, err) => (e ? no(new Error(err || e.message)) : ok(out))))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const errors = []

/** Photo de l'écran dans le journal (le dépôt n'a plus de place pour les fichiers joints) : base64 entre deux repères. */
async function photo(name) {
  const f = join(tmp, name + '.jpg')
  try { await ps('voir', f); console.log(`[photo ${name}]${readFileSync(f).toString('base64')}[/photo]`) } catch (e) { console.log('photo impossible :', e.message) }
}

// ---------- mémoire et blocages
const memFile = join(tmp, 'memoire.txt'); writeFileSync(memFile, '')
const memory = spawn('powershell', psArgs('memoire', memFile), { stdio: 'ignore' })
const peak = (from) => { const l = readFileSync(memFile, 'utf8').trim().split('\n').slice(from).map((x) => x.split(' ').map(Number)); return [Math.max(0, ...l.map((x) => x[0])), Math.max(0, ...l.map((x) => x[1]))] }
const lines = () => readFileSync(memFile, 'utf8').trim().split('\n').length
async function step(x, label, fn) {
  await x.p.evaluate(() => { window.__fige = 0; if (!window.__suivi) { let last = performance.now(); window.__suivi = setInterval(() => { const t = performance.now(); window.__fige = Math.max(window.__fige, t - last - 50); last = t }, 50) } })
  const from = lines(), t0 = Date.now()
  await fn()
  const frozen = Math.round(await x.p.evaluate(() => window.__fige)), [page, exe] = peak(Math.max(0, from - 1))
  console.log(`     ${label} : ${((Date.now() - t0) / 1000).toFixed(1)} s, figée au pire ${frozen} ms, mémoire au plus : page ${page} Mo, Trame.exe ${exe} Mo`)
  ok(frozen < 2500, `${label} : l’appli répond tout du long`)
}

let running = null
/** Branche (ou rebranche) le robot sur la fenêtre de Trame. */
async function attach(x) {
  let b = null
  for (let i = 0; i < 60 && !b; i++) { await wait(1000); b = await chromium.connectOverCDP(`http://127.0.0.1:${x.port}`).catch(() => null) }
  if (!b) {
    console.log(execFileSync('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Where-Object CommandLine -NotLike '*--type=*').CommandLine"], { encoding: 'utf8' }))
    throw new Error('ÉCHEC : Trame.exe ne s’est pas laissé piloter')
  }
  // le port répond parfois avant que la fenêtre ait sa page
  let p = null
  for (let i = 0; i < 60 && !p; i++) { p = b.contexts()[0]?.pages()[0] ?? null; if (!p) await wait(1000) }
  if (!p) throw new Error('ÉCHEC : la fenêtre de Trame.exe est restée sans page pendant une minute')
  p.setDefaultTimeout(60000)
  p.on('pageerror', (e) => errors.push(`${x.name} : ${e.message}`))
  x.b = b; x.p = p
}
/**
 * Débranche le robot, puis attend que `test` (une expression) soit vrai dans la page, par une simple question de temps en
 * temps. Branché, il recopie tout ce que la page lit et envoie : à 300 Mo il s'étouffe et perd le contact.
 */
async function alone(x, test, timeout) {
  await x.b.close()
  const t0 = Date.now()
  for (;;) {
    const page = (await fetch(`http://127.0.0.1:${x.port}/json/list`).then((r) => r.json()).catch(() => [])).find((t) => t.type === 'page')
    const yes = page && await new Promise((done) => {
      const ws = new WebSocket(page.webSocketDebuggerUrl), end = (v) => { clearTimeout(late); ws.close(); done(v) }
      const late = setTimeout(() => end(false), 10000)
      ws.onerror = () => end(false)
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `Boolean(${test})`, returnByValue: true } }))
      ws.onmessage = (m) => end(JSON.parse(m.data).result?.result?.value === true)
    })
    if (yes) break
    if (Date.now() - t0 > timeout) throw new Error(`ÉCHEC : toujours pas « ${test} » après ${timeout / 1000} s`)
    await wait(500)
  }
  await attach(x)
}
const sizeOf = (d) => readdirSync(d, { withFileTypes: true }).reduce((n, f) => n + (f.isDirectory() ? sizeOf(join(d, f.name)) : statSync(join(d, f.name)).size), 0)
/** Après un import ou une restauration, Trame range tout le coffre chiffré à côté de Trame.exe : on attend qu'elle ait fini. */
async function settled(x) {
  const store = join(x.dir, 'Coffre'), mo = () => { try { return Math.round(sizeOf(store) / 1048576) } catch { return 0 } } // un fichier peut changer de nom pendant le compte
  await step(x, 'rangement du coffre à côté de Trame.exe', async () => {
    await x.p.evaluate(() => {
      window.__occupe = performance.now()
      window.__rangement ??= setInterval(() => { if (!document.querySelector('#syncBtn .ic[data-ic="cloud"]')) window.__occupe = performance.now() }, 50)
    })
    await x.b.close()
    // sans rien modifier, le passage suivant part dans la minute
    for (const t0 = Date.now(); mo() < MO * 0.95 && Date.now() - t0 < 300000;) await wait(1000)
    await alone(x, "document.querySelector('#syncBtn').title.includes('Synchronisé avec') && performance.now() - window.__occupe > 5000", 300000)
  })
  ok(mo() > MO * 0.95, `coffre rangé en entier à côté de Trame.exe (${mo()} Mo)`)
}
/** Trame.exe portable dans son propre dossier, comme sur une clé USB. */
async function launch(name, port) {
  const dir = join(tmp, name); mkdirSync(dir, { recursive: true })
  if (!existsSync(join(dir, 'Trame.exe'))) copyFileSync(EXE, join(dir, 'Trame.exe'))
  // réglage de CE PC, pas de l'exe : elle est essayée telle que tout le monde la reçoit
  for (const root of ['HKLM', 'HKCU']) execFileSync('reg', ['add', `${root}\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments`, '/v', 'Trame.exe', '/t', 'REG_SZ', '/d', `--remote-debugging-port=${port}`, '/f'], { stdio: 'ignore' })
  const proc = spawn(join(dir, 'Trame.exe'), [], { cwd: dir, stdio: 'ignore' })
  running = proc
  const x = { name, port, dir, proc }
  await attach(x)
  await ouvrirCoffre(x.p)
  return x
}
/** Ferme par la croix : Trame doit finir ses enregistrements et s'arrêter d'elle-même. */
async function close(x) {
  const ended = new Promise((r) => x.proc.once('exit', () => r(true)))
  execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${x.proc.pid}).CloseMainWindow()`])
  ok(await Promise.race([ended, wait(60000).then(() => false)]), 'fermée par la croix, sans aide')
  await x.b.close().catch(() => undefined)
}
/** Choisit un fichier ou un dossier de ce PC, quelle que soit sa taille. */
async function choose(p, click, path) {
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('Page.enable'); await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true })
  const asked = new Promise((r) => cdp.once('Page.fileChooserOpened', r))
  await click()
  await cdp.send('DOM.setFileInputFiles', { files: [path], backendNodeId: (await asked).backendNodeId })
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: false }); await cdp.detach()
}
const counted = (p) => p.evaluate(() => document.querySelector('#folders .folder')?.textContent ?? '')
/**
 * « Sauvegarder », le robot DÉBRANCHÉ : branché, il recopie tout ce que la page envoie à l'exe, ce qui l'étouffe à 300 Mo et
 * fausse la mémoire. La page note elle-même ce qu'elle affiche ; on se rebranche une fois le fichier sur le disque.
 */
const save = async (x, file) => {
  if (!(await x.p.isVisible('#exportBtn'))) { await x.p.click('#settingsBtn'); await x.p.waitForSelector('#exportBtn', { state: 'visible' }) }
  await x.p.evaluate(() => {
    const t0 = performance.now(), seen = window.__vu = [], note = (t) => seen.push([Math.round(performance.now() - t0), t])
    if (!window.__ecoute) { window.__ecoute = true; addEventListener('error', (e) => window.__vu.push([-1, 'ERREUR ' + e.message])); addEventListener('unhandledrejection', (e) => window.__vu.push([-1, 'ERREUR ' + e.reason])) }
    clearInterval(window.__regard)
    window.__regard = setInterval(() => {
      const on = [...document.querySelectorAll('#toast.on, .cl-ov .cl-now, .cl-ov .cl-det, .dlg')].map((e) => e.textContent.slice(0, 160)).join(' / ')
      if (on !== seen.at(-1)?.[1]) note(on)
    }, 50)
    // quelqu'un qui insiste : des clics sans arrêt, avant « Enregistrer sous » et pendant l'écriture (une seule sauvegarde doit partir)
    const b = document.querySelector('#exportBtn')
    setTimeout(() => {
      window.__clics = 0
      const again = setInterval(() => { if (document.querySelector('.cl-ov .cl-done, #toast.on')) clearInterval(again); else { window.__clics++; b.click() } }, 100)
    }, 2000)
  })
  await x.b.close()
  await wait(5000)
  const open = Number(await ps('compter', 'Enregistrer la sauvegarde'))
  ok(open === 1, `clics répétés : une seule fenêtre « Enregistrer sous » (${open})`)
  console.log('     fenêtre de Windows :', (await ps('enregistrer', 'Enregistrer la sauvegarde', file)).trim())
  const t0 = Date.now()
  while (!existsSync(file) && Date.now() - t0 < 180000) await wait(100)
  const took = Date.now() - t0
  await wait(2000)
  await attach(x)
  const seen = await x.p.evaluate(() => { clearInterval(window.__regard); return window.__vu })
  const left = Number(await ps('compter', 'Enregistrer la sauvegarde')), clicks = await x.p.evaluate(() => window.__clics)
  ok(clicks > 20 && left === 0, `${clicks} clics pendant la sauvegarde, tous ignorés`)
  const said = seen.some(([, t]) => t.includes('Sauvegarde chiffrée enregistrée')), failed = seen.filter(([, t]) => t.startsWith('ERREUR'))
  if (!existsSync(file) || !said || failed.length) {
    console.log('     vu à l’écran :\n' + (seen.length > 30 ? [...seen.slice(0, 15), ...seen.slice(-15)] : seen).map(([t, m]) => `       ${t} ms : ${m || '(rien)'}`).join('\n'))
    console.log('     sur le disque :', readdirSync(dirname(file)).map((f) => `${f} ${statSync(join(dirname(file), f)).size}`).join(' ; '))
  }
  ok(existsSync(file) && said && !failed.length, `sauvegarde écrite en moins de ${(took / 1000 + 1).toFixed(0)} s, et l’appli le dit`)
}

/** Le PDF rangé par Windows : textes présents, fond de chaque bulle à la bonne couleur, images à la même hauteur. */
async function checkPdf(file, colors) {
  const data = readFileSync(file)
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await getDocument({ data: new Uint8Array(data), verbosity: 0 }).promise
  let text = ''
  const fills = new Set(), pictures = []
  for (let n = 1; n <= doc.numPages; n++) {
    const pg = await doc.getPage(n)
    text += (await pg.getTextContent()).items.map((x) => x.str).join('')
    const ops = await pg.getOperatorList()
    let m = [1, 0, 0, 1, 0, 0]
    const stack = []
    ops.fnArray.forEach((f, i) => {
      const a = ops.argsArray[i]
      if (f === OPS.save) stack.push(m)
      else if (f === OPS.restore) m = stack.pop() ?? m
      else if (f === OPS.transform) m = [m[0] * a[0] + m[2] * a[1], m[1] * a[0] + m[3] * a[1], m[0] * a[2] + m[2] * a[3], m[1] * a[2] + m[3] * a[3], m[0] * a[4] + m[2] * a[5] + m[4], m[1] * a[4] + m[3] * a[5] + m[5]]
      else if (f === OPS.setFillRGBColor) fills.add(a.length === 1 ? String(a[0]) : '#' + [...a].map((v) => v.toString(16).padStart(2, '0')).join(''))
      else if (f === OPS.paintImageXObject) pictures.push(`${n}:${Math.round(m[5])}:${Math.round(m[4])}`)
    })
  }
  for (const t of ['Avant les bulles', 'Bulle info', 'Bulle attention', 'Bulle ok', 'Après les images']) ok(text.replace(/\s+/g, '').includes(t.replace(/\s+/g, '')), `PDF : « ${t} » y est`)
  const hex = (c) => '#' + c.match(/\d+/g).slice(0, 3).map((v) => Number(v).toString(16).padStart(2, '0')).join('')
  ok(colors.every((c) => fills.has(hex(c))), `PDF : les 3 bulles ont leur couleur (${colors.map(hex).join(', ')} ; trouvées : ${[...fills].join(', ')})`)
  const [a, b] = pictures.map((x) => x.split(':'))
  ok(pictures.length === 2 && a[0] === b[0] && a[1] === b[1] && a[2] !== b[2], `PDF : les 2 images sont côte à côte (${pictures.join(' et ')})`)
}

// ---------- un dossier de 1 000 notes et de vraies images
function png(w, h) {
  const raw = randomBytes((w * 3 + 1) * h); for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(d.length + 12); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(crc32(b), d.length + 8); return o }
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))])
}
const big = join(tmp, 'Gros coffre')
let left = MO * 1048576, images = 0
for (let i = 0; i < NOTES; i++) {
  const d = join(big, `Dossier ${1 + i % 20}`); mkdirSync(d, { recursive: true })
  let md = `# Note ${i}\n\n` + Array.from({ length: 40 }, (_, j) => `Ligne ${j} de la note ${i} : interface Gi0/${j}, vlan ${i}`).join('\n\n') + '\n'
  if (left > 0) { const img = png(640, 640); left -= img.length; images++; writeFileSync(join(d, `photo ${i}.png`), img); md += `\n![[photo ${i}.png]]\n` }
  writeFileSync(join(d, `Note ${i}.md`), md)
}
console.log(`dossier fabriqué : ${NOTES} notes, ${images} images, ${MO} Mo`)

try {
  // ---------- 1. gros coffre
  const A = await launch('pc', 9331)
  let p = A.p
  ok(true, `Trame.exe ouverte (${await p.evaluate(() => navigator.userAgent.match(/Edg\/[\d.]+/)?.[0])}), coffre créé`)
  await step(A, 'import du dossier', async () => {
    await p.click('#clipBtn')
    await choose(p, () => p.click('.clipper button:has-text("dossier entier")'), big)
    await p.waitForSelector('.dlg h3:has-text("Importer un dossier")')
    await p.click('.dlg .btn.primary')
    await p.waitForSelector('.imp-float')
    await alone(A, "!document.querySelector('.imp-float')", 600000)
  })
  await settled(A)
  p = A.p
  console.log('     liste :', await counted(p))

  // ---------- 2. l'outil schéma, dans l'exe : il a sa propre page et ses propres règles de sécurité ; la note part ensuite dans la
  // sauvegarde comparée à la fin
  await p.click('#newNote'); await p.fill('#title', 'Schéma réseau'); await p.click('.editor')
  const tool = async () => {
    await p.waitForSelector('iframe.ink-frame:not([hidden])')
    const f = p.frames().find((x) => /dessin\.html/.test(x.url()))
    await f.waitForSelector('#inkOv.open')
    return f
  }
  const done = async (f) => { await f.click('[data-a=done]'); await p.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' }) }
  await step(A, 'outil schéma', async () => {
    await p.keyboard.press('Alt+d')
    let f = await tool()
    await f.click('[data-e=k]')
    await f.fill('#kbT', 'vlan 10 Compta 192.168.10.0/24\nvlan 30 Serveurs 192.168.30.0/24\nR1 Gi0/1.10 192.168.10.254/24\nR1 Gi0/1.30 192.168.30.254/24\nR1 Gi0/1 > SW1 Gi0/1 trunk 10,30\nPC-01..03 > SW1 vlan 10\nSRV-01 > SW1 vlan 30')
    await f.waitForFunction(() => window.InkEngine.doc.els.filter((e) => e.t === 'stamp').length === 6)
    await f.click('#inkMode [data-m=v]'); await f.click('#inkTools [data-t=way]')
    await f.selectOption('#pf-qa', { label: 'PC-01' }); await f.selectOption('#pf-qb', { label: 'SRV-01' })
    ok(/Oui, ça passe/.test(await f.textContent('#inkProp')), 'schéma : écrit au clavier, PC-01 joint SRV-01')
    await done(f)
    await p.waitForFunction(() => (document.querySelector('.tr-drawing img')?.naturalWidth ?? 0) > 100)
    await p.click('.tr-net button:has-text("Modifier")')
    f = await tool()
    ok(await f.evaluate(() => window.InkEngine.doc.els.some((e) => e.p?.name === 'SRV-01' && e.ifs?.[0]?.ip)), 'schéma : dans la note, puis rouvert avec ses adresses')
    const modes = []
    for (const m of 'scsvcvs') { await f.click(`#inkMode [data-m=${m}]`); modes.push(await f.evaluate(() => window.InkEngine.mode)) }
    ok(modes.join('') === 'scsvcvs', `schéma : les trois modes répondent dans tous les sens (${modes.join('')})`)
    await done(f)
  })
  await photo('schema')

  // ---------- 3. la note à exporter : bulles et images côte à côte
  await p.click('#newNote'); await p.fill('#title', 'Bulles et images'); await p.click('.editor')
  await p.evaluate(() => {
    const img = (c) => { const k = document.createElement('canvas'); k.width = 300; k.height = 180; const g = k.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 300, 180); return k.toDataURL() }
    const html = '<p>Avant les bulles</p><div class="callout info"><p>Bulle info</p></div><div class="callout warn"><p>Bulle attention</p></div><div class="callout ok"><p>Bulle ok</p></div>'
      + `<div class="imgrow"><img src="${img('#d62828')}"><img src="${img('#2a9d3a')}"></div><p>Après les images</p>`
    const dt = new DataTransfer(); dt.setData('text/html', html)
    document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await p.waitForFunction(() => document.querySelectorAll('.editor .callout').length === 3 && document.querySelectorAll('.editor .imgrow img').length === 2)
  await wait(1500)

  // ---------- 4. « Sauvegarder », avec la fenêtre « Enregistrer sous » de Windows
  const zip = join(tmp, 'sauvegarde.zip')
  await step(A, '« Sauvegarder »', () => save(A, zip))
  p = A.p
  ok(statSync(zip).size > MO * 0.95 * 1048576 && !existsSync(zip + '.partiel'), `sauvegarde de ${Math.round(statSync(zip).size / 1048576)} Mo sur le disque`)

  // ---------- 5. PDF, par la fenêtre d'impression
  const wanted = await p.evaluate(() => [...document.querySelectorAll('.editor .callout')].map((e) => getComputedStyle(e).backgroundColor))
  await ps('agrandir')
  await p.click('#shareBtn'); await p.waitForSelector('.dlg.share')
  // robot débranché : branché, il détourne les fichiers enregistrés vers un autre nom
  await p.evaluate(() => { setTimeout(() => [...document.querySelectorAll('.sh-out')].find((b) => b.textContent.includes('PDF')).click(), 1500) })
  await A.b.close()
  await wait(4500)
  const pdf = join(tmp, 'note.pdf')
  try { await ps('imprimer') } catch (e) { await photo('impression'); console.log(await ps('arbre', 'Trame')); throw e }
  console.log('     PDF :', (await ps('enregistrer', 'Save', pdf)).trim())
  for (let i = 0; i < 40 && !(existsSync(pdf) && statSync(pdf).size); i++) await wait(500)
  await checkPdf(pdf, wanted)
  await attach(A)
  await close(A)

  // ---------- 6. « Restaurer » dans un coffre neuf, arrêté en route puis relancé
  const B = await launch('neuf', 9332), q = B.p
  const restore = async () => {
    await choose(q, () => reglage(q, '#importBtn'), zip)
    await q.waitForSelector('.dlg:has-text("Sauvegarde d’un autre coffre")')
    await q.fill('.dlg input[type=password]', MDP); await q.click('.dlg .btn.primary')
    await q.waitForSelector('.dlg:has-text("note(s)"):has-text("Restaurer une sauvegarde")')
    await q.click('.dlg .btn.primary')
    await q.waitForSelector('.cl-ov .cl-logo')
  }
  await step(B, '« Restaurer », arrêté en route', async () => {
    await restore()
    await q.waitForFunction(() => parseInt(document.querySelector('.cl-ov .cl-det')?.textContent) >= 20, null, { timeout: 300000, polling: 20 })
    await q.click('.cl-ov .cl-skip')
    await q.waitForSelector('#toast.on:has-text("Restauration arrêtée")')
  })
  await step(B, '« Restaurer » jusqu’au bout', async () => {
    await restore()
    await q.waitForSelector('#toast.on:has-text("Sauvegarde restaurée")', { timeout: 300000 })
  })
  const again = join(tmp, 'sauvegarde-du-coffre-restaure.zip')
  await settled(B)
  await step(B, '« Sauvegarder » le coffre restauré', () => save(B, again))
  // un second Trame.exe rend la main au premier, et un lien part dans le navigateur (jamais un fichier)
  const twin = spawn(join(B.dir, 'Trame.exe'), [], { cwd: B.dir, stdio: 'ignore' })
  const code = await Promise.race([new Promise((r) => twin.once('exit', r)), wait(30000).then(() => 'toujours ouvert')])
  if (code !== 0) twin.kill()
  ok(code === 0 && B.proc.exitCode === null, `second Trame.exe : il se ferme de lui-même, le premier reste (${code})`)
  const link = (url) => B.p.evaluate((url) => window.__TAURI_INTERNALS__.invoke('lien_ouvrir', { url }).then(() => 'ouvert', (e) => String(e)), url)
  ok(/refusée/.test(await link('file:///C:/Windows/System32/calc.exe')), 'un lien vers un programme est refusé')
  let seen = () => undefined
  const visit = new Promise((r) => { seen = r }), web = createServer((_, res) => { res.end('ok'); seen(true) })
  await new Promise((r) => web.listen(9340, '127.0.0.1', r))
  const said = await link('http://127.0.0.1:9340/lien')
  ok(said === 'ouvert', `un lien web part vers le navigateur (${said})`)
  console.log('     page demandée par le navigateur :', await Promise.race([visit, wait(20000).then(() => false)]) ? 'oui' : 'non, pas de navigateur prêt sur cette machine')
  web.close()
  await close(B)
  ok(!errors.length, 'aucune erreur ' + errors.join(' | '))

  // ---------- 7. les deux coffres, ouverts et comparés note par note, image par image
  execFileSync(process.execPath, [join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', 'e2e/windows-comparer.test.ts'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, E2E: '1', ZIP_AVANT: zip, ZIP_APRES: again, ZIP_MDP: MDP } })
} catch (e) {
  console.log(e.message); if (errors.length) console.log('Erreurs :', errors.join(' | '))
  await photo('echec')
  console.log(await ps('arbre', 'Enregistrer').catch((x) => x.message))
  process.exitCode = 1
} finally {
  memory.kill(); running?.kill()
}
process.exit(process.exitCode ?? 0)
