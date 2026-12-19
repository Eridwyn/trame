// Fermeture de Trame.exe avec un dessin pas encore « Terminé », sur un PC lent : node e2e/dessin-fermeture.mjs
// (après une fabrication e2e). Audit 0.3.8 v6 (code-perfs I1) : la copie de secours était effacée dès que le dessin
// était versé dans l'éditeur, avant que la note soit enregistrée ; la fenêtre, coupée au bout de 6 s, se fermait
// alors avec ni le dessin dans la note, ni la copie.
// On annote une photo de 8 Mo, processeur freiné (CPU, ×4 par défaut, par Emulation.setCPUThrottlingRate), puis on
// rejoue la fermeture de Trame.exe : la même fonction que main.ts passe à onClose (window.trameClose.save), coupée
// au même délai (window.trameClose.limit), puis la page est tuée sans prévenir (la fenêtre est détruite).
// Deuxième façon, sans dépendre de la vitesse de la machine : disque lent (chaque enregistrement de note attend LENT ms,
// 8 s par défaut, plus que les 6 s d'avant), processeur normal.
// À la relance (sans freinage) : le dessin doit être dans la note, ou proposé par le bandeau « dessin non terminé » ;
// et s'il est à la fois dans la note et proposé, « Le remettre » ne doit pas l'ajouter en double.
import { preview } from 'vite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, CHROMIUM } from './env.mjs'

const CPU = Number(process.env.CPU || 4)
const ESSAIS = Number(process.env.ESSAIS || 1)
const LENT = Number(process.env.LENT || 8000)
const W = Number(process.env.W || 4000), H = Number(process.env.H || 3000)
const URL_APPLI = `http://localhost:${PORT}/`
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const ouvrir = (dir) => chromium.launchPersistentContext(dir, {
  ...(process.env.CHROME ? { channel: 'chrome' } : CHROMIUM ? { executablePath: CHROMIUM } : {}),
  viewport: { width: 1400, height: 860 },
})
const dessins = (page, id) => page.evaluate((x) => { let k = 0; const w = (n) => { if (n?.type === 'drawing') k++; (n?.content || []).forEach(w) }; w(window.trame.store.get(x)?.doc); return k }, id)

async function essai(mode, n) {
  const dir = mkdtempSync(join(tmpdir(), 'trame-dessin-fermeture-'))
  try {
    let ctx = await ouvrir(dir)
    let page = ctx.pages()[0] ?? (await ctx.newPage())
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(URL_APPLI)
    await ouvrirCoffre(page)
    const id = await page.evaluate(() => window.trame.store.create('Général', 'Photo annotée').id)
    await page.evaluate((x) => window.trame.open(x), id)
    await page.waitForSelector('.ProseMirror[contenteditable="true"]')
    // photo de téléphone (JPEG bruité, ~8 Mo en data URL), enregistrée avec la note
    const len = await page.evaluate(({ W, H }) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d')
      const im = g.createImageData(W, H); let x = 1
      for (let i = 0; i < im.data.length; i += 4) { x = (x * 1103515245 + 12345) & 0x7fffffff; const v = (i / 4) % W; im.data[i] = (v + (x & 63)) & 255; im.data[i + 1] = ((i / 4 / W) + (x >> 8 & 63)) & 255; im.data[i + 2] = x >> 16 & 255; im.data[i + 3] = 255 }
      g.putImageData(im, 0, 0)
      const src = c.toDataURL('image/jpeg', 0.85)
      window.trame.editor.commands.insertContent({ type: 'image', attrs: { src } })
      return src.length
    }, { W, H })
    await page.evaluate(async () => { window.trame.commitEditor(); await window.trame.store.flush() })
    await page.waitForTimeout(800)
    // annoter la photo (double-clic), un trait, sans « Terminer »
    await page.locator('.ProseMirror img').first().dblclick()
    await page.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 30000 })
    const f = page.frames().find((fr) => /legacy\/dessin\.html/.test(fr.url()))
    await f.waitForSelector('#inkOv.open', { timeout: 30000 })
    await page.waitForTimeout(800)
    await page.keyboard.press('r').catch(() => {})
    await page.mouse.move(400, 300); await page.mouse.down(); await page.mouse.move(580, 420, { steps: 8 }); await page.mouse.up()
    await page.waitForTimeout(300)
    if (!(await f.evaluate(() => window.TrameInk.pending()))) throw new Error('le trait n’est pas en attente')
    // ATTENTE=35000 : la copie de secours des 30 s est faite avant la fermeture
    if (process.env.ATTENTE) await page.waitForTimeout(Number(process.env.ATTENTE))
    // PC lent, puis fermeture de la fenêtre de Trame.exe
    if (mode === 'cpu') {
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU })
    } else {
      await page.evaluate((ms) => {
        const s = window.trame.store, write = s.writeDirty.bind(s)
        s.writeDirty = async () => { if (s.isDirty()) await new Promise((r) => setTimeout(r, ms)); return write() }
      }, LENT)
    }
    const r = await page.evaluate(async () => {
      const c = window.trameClose, t0 = performance.now(), ms = c.limit()
      const fin = await Promise.race([c.save().then(() => 'enregistré', (e) => 'erreur ' + e), new Promise((res) => setTimeout(() => res('coupé'), ms))])
      return { fin, ms, t: Math.round(performance.now() - t0) }
    })
    await ctx.close() // la fenêtre est détruite : rien de ce qui reste en cours n'aboutit
    // relance (sans freinage)
    ctx = await ouvrir(dir)
    page = ctx.pages()[0] ?? (await ctx.newPage())
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(URL_APPLI)
    await ouvrirCoffre(page, { reprendre: false })
    const bandeau = await page.waitForSelector('#inkDraft', { timeout: 4000 }).then(() => true, () => false)
    const k = await dessins(page, id)
    // dans la note ET proposé (copie pas encore oubliée quand la fenêtre s'est fermée) : pas de doublon au « Le remettre »
    let apres = k
    if (bandeau && k === 1) {
      await page.click('#inkDraft button:has-text("Le remettre dans la note")')
      await page.waitForFunction(() => !document.getElementById('inkDraft'))
      await page.waitForTimeout(1500)
      apres = await dessins(page, id)
    }
    await ctx.close()
    const ok = (k === 1 || bandeau) && apres === 1 || (k === 0 && bandeau)
    const quoi = mode === 'cpu' ? `processeur ×${CPU}` : `disque lent (${LENT} ms)`
    console.log(`${ok ? '✓' : '✗'} ${quoi}, essai ${n} : photo ${(len / 1e6).toFixed(1)} Mo, fermeture ${r.fin} en ${r.t} ms (limite ${r.ms} ms) : ${k} dessin(s) dans la note, bandeau ${bandeau ? 'oui' : 'non'}${apres !== k ? ` ; après « Le remettre » : ${apres}` : ''}${errors.length ? ' ; erreurs : ' + errors.join(' | ') : ''}`)
    return ok
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

try {
  let perdus = 0
  const modes = process.env.MODE ? [process.env.MODE] : ['disque', 'cpu']
  for (const m of modes) for (let i = 1; i <= ESSAIS; i++) if (!(await essai(m, i))) perdus++
  if (perdus) { console.error(`ÉCHEC : dessin perdu (ou en double) à la fermeture (${perdus} essai(s))`); process.exitCode = 1 }
  else console.log('✓ dessin jamais perdu à la fermeture de Trame.exe')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await srv.close() }
