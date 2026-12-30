// Comme un vrai utilisateur, sur un GROS coffre : 1 000 notes et des centaines de Mo d'images, synchronisés avec un
// dossier ; une longue journée d'écriture au clavier ; le ménage de l'historique le surlendemain (aucune fausse alerte de
// synchro) ; « Sauvegarder » ; puis « Restaurer » dans un coffre neuf, arrêté en route et relancé. À la fin, tout est
// comparé, et l'appli ne doit JAMAIS être restée figée.   node e2e/vrai-usage.mjs (après build VITE_E2E=1)
// VRAI_MO : poids des images (300 Mo par défaut ; 1000 avant une publication qui touche au stockage).
//
// UN BLOCAGE, UN PLANTAGE OU UNE PERTE N'EST JAMAIS « MINEUR » : si cet essai échoue, la version ne sort pas.
import { preview } from 'vite'
import { chromium } from '@playwright/test'
import { mkdtempSync, rmSync, statSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ouvrirCoffre, reglage, MDP } from './coffre-ui.mjs'
import { ROOT, PORT, CHROMIUM } from './env.mjs'

const MO = Number(process.env.VRAI_MO ?? 300), NOTES = 1000, FROZEN = Number(process.env.VRAI_FIGE_MS ?? 2500)
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const tmp = mkdtempSync(join(tmpdir(), 'trame-vrai-'))
const errors = [], opened = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }

/** Un appareil : profil sur le disque (une fenêtre privée garderait tout le coffre en mémoire). */
async function device(name) {
  const ctx = await chromium.launchPersistentContext(join(tmp, name), { ...(CHROMIUM ? { executablePath: CHROMIUM } : {}), viewport: { width: 1300, height: 850 }, acceptDownloads: true })
  opened.push(ctx)
  await ctx.addInitScript(() => {
    // le dossier synchronisé et « Enregistrer sous » : le stockage privé du navigateur, qui a la même interface
    const dir = async (n) => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle(n, { create: true }); d.queryPermission ??= async () => 'granted'; d.requestPermission ??= async () => 'granted'; return d }
    window.showDirectoryPicker = () => dir('Synchro')
    window.showSaveFilePicker = async (o) => (await dir('Sauvegardes')).getFileHandle(o.suggestedName, { create: true })
    // le plus long moment où l'appli n'a répondu à rien
    window.__fige = 0
    let last = performance.now()
    setInterval(() => { const t = performance.now(); window.__fige = Math.max(window.__fige, t - last - 50); last = t }, 50)
  })
  const p = ctx.pages()[0] ?? await ctx.newPage()
  p.setDefaultTimeout(60000)
  p.on('pageerror', (e) => errors.push(`${name} : ${e.message}`))
  p.on('crash', () => errors.push(`${name} : la page a planté`))
  await p.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(p)
  return p
}

/** Mémoire de la page, en Mo (Linux ; 0 ailleurs) : le plus gros processus de page né du navigateur de ce profil. */
function memory(name) {
  if (process.platform !== 'linux') return 0
  const all = new Map()
  for (const pid of readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    try {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8')
      all.set(pid, { cmd: readFileSync(`/proc/${pid}/cmdline`, 'utf8'), parent: /PPid:\s+(\d+)/.exec(status)[1], mo: Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0) / 1024 })
    } catch { /* terminé entre-temps */ }
  }
  const mine = (x) => { for (; x; x = all.get(x.parent)) if (x.cmd.includes(join(tmp, name))) return true; return false }
  return Math.round(Math.max(0, ...[...all.values()].filter((x) => x.cmd.includes('--type=renderer') && mine(x)).map((x) => x.mo)))
}

/**
 * Fait une étape en vérifiant que l'appli répond pendant tout ce temps. `held` : on ne veut compter que la mémoire
 * vraiment retenue. Le navigateur jette quand il veut ce qui a déjà servi (parfois après 600 Mo), donc on lui demande
 * de le faire avant et pendant.
 */
async function step(p, name, label, fn, held = false) {
  const cdp = held ? await p.context().newCDPSession(p) : null, tidy = () => cdp?.send('HeapProfiler.collectGarbage').catch(() => {})
  await tidy()
  await p.evaluate(() => { window.__fige = 0 })
  const before = memory(name), t0 = Date.now()
  if (process.platform === 'linux' && !before) throw new Error('ÉCHEC : la mémoire de la page n’est pas mesurée')
  let peak = before
  let turn = 0
  const watch = setInterval(() => { peak = Math.max(peak, memory(name)); if (++turn % 3 === 0) void tidy() }, 250)
  try { await fn() } finally { clearInterval(watch) }
  await cdp?.detach()
  await p.waitForTimeout(120)
  const frozen = Math.round(await p.evaluate(() => window.__fige))
  console.log(`     ${label} : ${((Date.now() - t0) / 1000).toFixed(1)} s, figée au pire ${frozen} ms, mémoire ${before} → ${peak} Mo`)
  ok(frozen < FROZEN, `${label} : l’appli répond tout du long`)
  return peak - before
}
const synced = async (p, why) => {
  await p.evaluate(() => window.trame.sync.syncNow())
  await p.waitForFunction(() => window.trame.sync.status.kind !== 'syncing', null, { timeout: 300000 })
  const s = await p.evaluate(() => ({ kind: window.trame.sync.status.kind, banners: document.querySelector('#banners')?.textContent ?? '' }))
  ok(s.kind === 'ok' && !/supprimer \d+ fichiers/.test(s.banners), `${why} : synchro terminée, sans fausse alerte`)
}
const inFolder = (p, sub) => p.evaluate(async (sub) => {
  let n = 0
  const walk = async (d) => { for await (const h of d.values()) if (h.kind === 'directory') await walk(h); else n++ }
  try { await walk(await (await (await navigator.storage.getDirectory()).getDirectoryHandle('Synchro')).getDirectoryHandle(sub)) } catch { /* pas de dossier */ }
  return n
}, sub)
/** Tout le contenu : notes (texte exact), versions, dossiers, fichiers joints. */
const content = (p) => p.evaluate(async () => {
  const s = window.trame.store
  await s.flush()
  const sha = async (x) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(x)))].map((b) => b.toString(16).padStart(2, '0')).join('')
  // les clés d'un objet peuvent changer d'ordre, pas leur contenu
  const flat = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))
  const notes = {}, versions = {}
  for (const n of s.notes.values()) {
    notes[n.id] = await sha(flat([n.title, n.folder, n.updated, n.trashed ?? 0, n.pinned, n.doc]))
    versions[n.id] = await sha(flat((await s.versions(n.id)).map((v) => [v.t, v.title, v.doc]).sort((a, b) => a[0] - b[0])))
  }
  const d = await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => r(q.result) })
  const assets = await new Promise((r) => { const q = d.transaction('assets').objectStore('assets').getAllKeys(); q.onsuccess = () => r(q.result) })
  d.close()
  return { notes, versions, folders: [...s.folders].sort(), assets: assets.map(String).sort() }
})

try {
  // ---------- un gros coffre
  const A = await device('pc')
  await A.evaluate(async ([MO, NOTES]) => {
    const store = window.trame.store
    const text = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
    const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
    // de vraies images, impossibles à compresser (des photos), d'environ 1,2 Mo
    const c = document.createElement('canvas'); c.width = 720; c.height = 580
    const g = c.getContext('2d'), px = g.createImageData(c.width, c.height)
    const photo = async () => {
      for (let o = 0; o < px.data.length; o += 65536) crypto.getRandomValues(px.data.subarray(o, Math.min(px.data.length, o + 65536)))
      for (let i = 3; i < px.data.length; i += 4) px.data[i] = 255
      g.putImageData(px, 0, 0)
      const data = await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer()
      return { id: hex(await crypto.subtle.digest('SHA-256', data)), type: 'image/png', size: data.byteLength, data, created: Date.now() }
    }
    const old = Date.now() - 40 * 864e5, folders = Array.from({ length: 20 }, (_, i) => `Dossier ${i + 1}`)
    let left = MO * 1048576
    for (let from = 0; from < NOTES; from += 50) {
      const notes = [], versions = [], assets = []
      for (let i = from; i < Math.min(NOTES, from + 50); i++) {
        const images = []
        if (left > 0) for (let k = 0; k < Math.ceil(MO / NOTES * 2); k++) { const a = await photo(); left -= a.size; assets.push(a); images.push({ type: 'image', attrs: { src: 'asset:' + a.id, width: '300px' } }) }
        const body = Array.from({ length: 40 }, (_, j) => text(`Ligne ${j} de la note ${i} : interface Gi0/${j}, vlan ${i % 4000}, 10.${i % 250}.${j}.1`))
        const note = { id: 'gros' + i, title: `Note ${i}`, folder: folders[i % 20], created: old, updated: old + i, pinned: i % 100 === 0, doc: { type: 'doc', content: [...body, ...images] } }
        notes.push(note)
        for (let k = 1; k <= 3; k++) versions.push({ noteId: note.id, t: old - k * 864e5, saved: Date.now() - k * 36e5, title: note.title, doc: { type: 'doc', content: body.slice(k) } })
      }
      await store.importMany(notes, versions, folders, assets)
    }
  }, [MO, NOTES])
  await A.reload(); await ouvrirCoffre(A)
  ok(await A.evaluate(() => window.trame.store.active.length) >= NOTES, `coffre de ${NOTES} notes et ${MO} Mo d’images rouvert`)

  // ---------- synchronisé avec un dossier
  await A.click('#syncBtn'); await A.waitForSelector('.vault-settings')
  await step(A, 'pc', 'première synchro', async () => {
    await A.click('.vault-settings .btn.primary')
    await A.waitForFunction(() => window.trame.sync.status.kind === 'ok', null, { timeout: 300000 })
  })
  await A.keyboard.press('Escape')
  ok(await inFolder(A, 'n') >= NOTES, 'toutes les notes sont dans le dossier')

  // ---------- une longue journée d'écriture (7 heures, une phrase toutes les 6 minutes)
  let now = Date.now()
  await A.clock.setFixedTime(now)
  await A.click('#newNote'); await A.fill('#title', 'Journal de la journée'); await A.click('.editor')
  const day = 70
  const journal = await A.evaluate(() => window.trame.current.id)
  await step(A, 'pc', 'longue journée d’écriture', async () => {
    for (let i = 0; i < day; i++) {
      now += 6 * 60_000; await A.clock.setFixedTime(now)
      await A.keyboard.type(`Phrase ${i} du jour. `)
      // enregistrée (et une version de plus) avant que l'horloge avance : sinon deux phrases tombent dans la même
const saved = await A.evaluate(async ([id, n]) => {
        const store = window.trame.store
        for (let k = 0; k < 200; k++) { if ((await store.versions(id)).length >= n && !store.isDirty(id)) return true; await new Promise((r) => setTimeout(r, 50)) }
        return false
      }, [journal, i + 1])
      if (!saved) throw new Error(`ÉCHEC : la phrase ${i} n’a pas été enregistrée en 10 s`)
      if (i % 20 === 19) await A.evaluate(() => window.trame.sync.syncNow())
    }
  })
  // une grosse capture collée dans la note
  await step(A, 'pc', 'grosse capture collée', async () => {
    await A.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 3840; c.height = 2160
      const g = c.getContext('2d'); for (let i = 0; i < 4000; i++) { g.fillStyle = `hsl(${i % 360} 70% 60%)`; g.fillRect((i * 97) % 3840, (i * 53) % 2160, 120, 40) }
      const f = new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'capture.png', { type: 'image/png' })
      const dt = new DataTransfer(); dt.items.add(f)
      document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })
    await A.waitForFunction(() => { const i = document.querySelector('.editor .tr-media img'); return i && i.naturalWidth === 3840 }, null, { timeout: 60000 })
  })
  const id = await A.evaluate(() => window.trame.current.id)
  await A.waitForTimeout(500)
  await synced(A, 'le soir')
  const count = () => A.evaluate(async (id) => (await window.trame.store.versions(id)).length, id)
  const many = await count(), filesBefore = await inFolder(A, 'v')
  ok(many >= day - 5, `la journée a laissé ${many} versions`)

  // ---------- le surlendemain : l'historique s'éclaircit, la synchro ne crie pas au loup
  now += 48 * 3600_000; await A.clock.setFixedTime(now)
  await A.click('.editor p'); await A.keyboard.press('Control+Home'); await A.keyboard.type('Surlendemain. ')
  await A.waitForTimeout(1500)
  const few = await count()
  ok(few < 10, `historique éclairci : ${many} → ${few} versions`)
  await synced(A, 'le surlendemain')
  ok(filesBefore - await inFolder(A, 'v') > 50, 'les anciennes versions sont parties du dossier aussi')
  const typed = await A.evaluate((id) => window.trame.store.get(id).doc.content.map((n) => (n.content ?? []).map((x) => x.text ?? '').join('')).join('\n'), id)
  ok(typed.includes('Surlendemain.') && Array.from({ length: day }, (_, i) => `Phrase ${i} du jour.`).every((s) => typed.includes(s)), 'pas une phrase ne manque')

  // ---------- 💾 Sauvegarder
  const saving = await step(A, 'pc', '« Sauvegarder »', async () => {
    await reglage(A, '#exportBtn')
    await A.waitForSelector('.cl-ov .cl-logo')
    await A.waitForSelector('#toast.on:has-text("Sauvegarde chiffrée enregistrée")', { timeout: 300000 })
  }, true)
  const [dl] = await Promise.all([A.waitForEvent('download'), A.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Sauvegardes')
    for await (const h of d.values()) { const a = document.createElement('a'); a.href = URL.createObjectURL(await h.getFile()); a.download = 'sauvegarde.zip'; a.click() }
  })])
  const zip = join(tmp, 'sauvegarde.zip'); await dl.saveAs(zip)
  const size = statSync(zip).size / 1048576
  ok(size > MO * 0.95, `sauvegarde de ${Math.round(size)} Mo`)
  const want = await content(A)

  // ---------- Restaurer dans un coffre neuf : arrêté en route, puis relancé
  const B = await device('neuf')
  await B.clock.setFixedTime(now)
  const choose = async () => {
    const [fc] = await Promise.all([B.waitForEvent('filechooser'), reglage(B, '#importBtn')])
    await fc.setFiles(zip)
    await B.waitForSelector('.dlg:has-text("Sauvegarde d’un autre coffre")')
    await B.fill('.dlg input[type=password]', MDP); await B.click('.dlg .btn.primary')
    await B.waitForSelector(`.dlg:has-text("note(s)"):has-text("Restaurer une sauvegarde")`)
    await B.click('.dlg .btn.primary')
    await B.waitForSelector('.cl-ov .cl-logo')
  }
  await step(B, 'neuf', '« Restaurer », arrêté en route', async () => {
    await choose()
    await B.waitForFunction(() => parseInt(document.querySelector('.cl-ov .cl-det')?.textContent) >= 15, null, { timeout: 300000, polling: 20 })
    await B.click('.cl-ov .cl-skip')
    await B.waitForSelector('#toast.on:has-text("Restauration arrêtée")')
  })
  const part = await content(B)
  ok(part.assets.length < want.assets.length, `arrêtée avant la fin (${part.assets.length} fichiers sur ${want.assets.length})`)
  const restoring = await step(B, 'neuf', '« Restaurer » jusqu’au bout', async () => {
    await choose()
    await B.waitForSelector('#toast.on:has-text("Sauvegarde restaurée")', { timeout: 300000 })
  }, true)
  const got = await content(B)
  for (const [k, name] of [['notes', 'notes'], ['versions', 'historiques']]) {
    const bad = Object.keys(want[k]).filter((x) => got[k][x] !== want[k][x])
    ok(!bad.length, `${Object.keys(want[k]).length} ${name} identiques${bad.length ? ` ; différents ou absents : ${bad.slice(0, 5).join(', ')} (${bad.length})` : ''}`)
  }
  ok(Object.keys(got.notes).length === Object.keys(want.notes).length, 'aucune note en double après deux restaurations')
  ok(want.assets.every((a) => got.assets.includes(a)), `${want.assets.length} fichiers joints retrouvés`)
  ok(want.folders.every((f) => got.folders.includes(f)), 'dossiers retrouvés')
  await B.evaluate((id) => window.trame.open(id), id)
  await B.waitForFunction(() => document.querySelector('.editor .tr-media img')?.naturalWidth === 3840)
  await B.evaluate(() => window.trame.open('gros0'))
  await B.waitForFunction(() => { const i = [...document.querySelectorAll('.editor .tr-media img')]; i.at(-1)?.scrollIntoView(); return i.length && i.every((x) => x.naturalWidth === 720) }) // chargées en approchant
  ok(true, 'les images s’affichent dans le coffre restauré')
  // ---------- « Changer toutes les clés » sur le gros coffre, encore synchronisé
  await reglage(A, '#vaultBtn')
  await A.click('.dlg button:has-text("Changer toutes les clés")')
  await A.fill('.dlg .rotate-keys input[type=password]', MDP)
  await step(A, 'pc', '« Changer toutes les clés »', async () => {
    await A.click('.dlg .dlg-btns .primary')
    await A.waitForSelector('.dlg code.recovery', { timeout: 300000 })
  })
  await A.click('.dlg .lock-check input'); await A.click('.dlg .dlg-btns .primary')
  await synced(A, 'après le changement des clés')
  await A.reload(); await ouvrirCoffre(A)
  const after = await content(A)
  ok(Object.keys(want.notes).every((x) => after.notes[x] === want.notes[x] && after.versions[x] === want.versions[x]) && want.assets.every((a) => after.assets.includes(a)), 'clés changées : coffre identique, rouvert avec le mot de passe')

  // lu ou écrit d'un bloc, comme avant la 0.3.13, le coffre prenait 2 à 3 fois son poids en mémoire ; à 1 Go, la mesure
  // est plus nette (la mémoire en attente de nettoyage par le navigateur compte moins)
  const limit = size * (MO >= 1000 ? 0.5 : 1.2)
  if (MO >= 300) for (const [what, more] of [['« Sauvegarder »', saving], ['« Restaurer »', restoring]]) ok(more < limit, `${what} : ${more} Mo de mémoire en plus pour ${Math.round(size)} Mo de sauvegarde`)
  ok(!errors.length, 'aucune erreur ' + errors.join(' | '))
} catch (e) {
  console.log(e.message); if (errors.length) console.log('Erreurs :', errors.join(' | '))
  for (const [i, c] of opened.entries()) await c.pages()[0]?.screenshot({ path: `e2e/out-vrai-usage-${i}.png` }).catch(() => undefined)
  process.exitCode = 1
} finally {
  for (const c of opened) await c.close().catch(() => undefined)
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
  await srv.close()
}
process.exit(process.exitCode ?? 0)
