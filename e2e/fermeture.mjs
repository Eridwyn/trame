// Fermeture brutale (test anti-perte) : node e2e/fermeture.mjs (après une fabrication e2e, voir e2e/run.mjs)
// On tape dans une note puis on ferme brutalement le navigateur (sans « beforeunload ») 0, 100, 300 et
// 700 ms plus tard. À la réouverture, le texte tapé doit être dans la note : enregistré à temps, ou
// rejoué depuis le journal de secours. Profil Chromium persistant (sinon IndexedDB disparaît avec le contexte).
import { preview } from 'vite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, CHROMIUM } from './env.mjs'

const DELAIS = process.env.DELAIS ? process.env.DELAIS.split(',').map(Number) : [0, 100, 300, 700]
const URL_APPLI = `http://localhost:${PORT}/`

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const ouvrir = (dir) =>
  chromium.launchPersistentContext(dir, {
    ...(process.env.CHROME ? { channel: 'chrome' } : CHROMIUM ? { executablePath: CHROMIUM } : {}),
    viewport: { width: 1300, height: 850 },
  })

const echecs = []
try {
  for (const ms of DELAIS) {
    const dir = mkdtempSync(join(tmpdir(), 'trame-fermeture-'))
    const titre = `Fermeture ${ms} ms`
    const texte = `tape juste avant la fermeture ${ms}`
    try {
      // 1. on tape, puis fermeture brutale
      let ctx = await ouvrir(dir)
      let page = ctx.pages()[0] ?? (await ctx.newPage())
      await page.goto(URL_APPLI)
      await ouvrirCoffre(page)
      await page.click('#newNote')
      await page.fill('#title', titre)
      await page.click('.editor')
      // la note (vide) est enregistrée : seul le texte tapé ensuite est en jeu
      await page.waitForFunction((t) => [...document.querySelectorAll('.note-item')].some((e) => e.textContent.includes(t)), titre)
      await page.waitForTimeout(1500)
      await page.keyboard.type(texte)
      if (ms) await page.waitForTimeout(ms)
      await ctx.close() // les pages sont fermées sans « beforeunload »

      // 2. réouverture : le texte est-il là ?
      ctx = await ouvrir(dir)
      page = ctx.pages()[0] ?? (await ctx.newPage())
      await page.goto(URL_APPLI)
      await ouvrirCoffre(page)
      await page.click(`.note-item:has-text("${titre}")`)
      const present = await page
        .waitForFunction((t) => document.querySelector('.editor')?.textContent.includes(t), texte, { timeout: 5000 })
        .then(() => true, () => false)
      if (present) console.log(`✓ fermeture à ${ms} ms : texte retrouvé`)
      else {
        console.log(`✗ fermeture à ${ms} ms : texte perdu (note : « ${(await page.textContent('.editor'))?.slice(0, 80)} »)`)
        echecs.push(ms)
      }
      await ctx.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  if (echecs.length) {
    console.error(`ÉCHEC : texte perdu après une fermeture brutale à ${echecs.join(', ')} ms`)
    process.exitCode = 1
  }
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await srv.close()
}
