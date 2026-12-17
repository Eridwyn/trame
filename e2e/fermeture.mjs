// Fermeture (test anti-perte) : node e2e/fermeture.mjs (après une fabrication e2e, voir e2e/run.mjs)
// On tape dans une note puis on ferme, 0 à 700 ms plus tard. À la réouverture, le texte tapé doit être là :
// enregistré à temps, ou rejoué depuis le journal de secours. Profil Chromium persistant (sinon IndexedDB
// disparaît avec le contexte). Deux façons de fermer :
//
//  1. FERMETURE de l'onglet ou de la fenêtre (page.close avec « beforeunload » accepté) : le navigateur prévient
//     la page (pagehide), Trame écrit alors le journal de secours chiffré SANS attendre. Le texte doit être
//     retrouvé à TOUS les délais, même 0 ms. (Trame.exe : même chose, la fenêtre attend l'enregistrement.)
//  2. MISE EN ARRIÈRE-PLAN puis arrêt (téléphone : on change d'appli, le système tue le navigateur ensuite) :
//     la page reçoit seulement « visibilitychange », et n'a pas le temps d'attendre quoi que ce soit. Le journal
//     chiffré écrit sans attendre doit suffire : texte retrouvé à TOUS les délais.
//  3. ARRÊT BRUTAL (contexte tué sans prévenir la page : plantage, coupure de courant, processus tué). La page
//     ne peut rien faire : seul ce qui est déjà écrit survit. Il n'y a volontairement PAS de journal écrit à
//     chaque frappe (choix du 17/12 : trop lourd) ; l'enregistrement suit la frappe d'environ une demi-seconde
//     (lecture de l'éditeur toutes les 200 ms + SAVE_DELAY 250 ms). Exigé : texte retrouvé à partir de
//     BRUTAL_GARANTI ms ; en dessous, le résultat est affiché pour information, sans faire échouer l'essai.
//
// Avant le 17/12, l'essai ne faisait que l'arrêt brutal et exigeait 0 ms : impossible sans journal à chaque frappe.
import { preview } from 'vite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, CHROMIUM } from './env.mjs'

const DELAIS = process.env.DELAIS ? process.env.DELAIS.split(',').map(Number) : [0, 100, 300, 700]
const BRUTAL_GARANTI = 700
const URL_APPLI = `http://localhost:${PORT}/`

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const ouvrir = (dir) =>
  chromium.launchPersistentContext(dir, {
    ...(process.env.CHROME ? { channel: 'chrome' } : CHROMIUM ? { executablePath: CHROMIUM } : {}),
    viewport: { width: 1300, height: 850 },
  })

/** Tape, ferme (`normale` : onglet fermé, sinon arrêt brutal), rouvre : le texte est-il là ? */
async function essai(mode, ms) {
  const dir = mkdtempSync(join(tmpdir(), 'trame-fermeture-'))
  const titre = `Fermeture ${mode} ${ms} ms`
  const texte = `tape juste avant la fermeture ${mode} ${ms}`
  try {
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
    if (mode === 'cachee') {
      // l'onglet passe en arrière-plan, puis il est tué aussitôt (rien d'asynchrone n'a le temps de finir)
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
    }
    if (mode === 'normale') {
      // comme un clic sur la croix de l'onglet : « quitter la page ? » accepté
      page.on('dialog', (d) => void d.accept().catch(() => {}))
      await page.close({ runBeforeUnload: true })
      await page.waitForEvent('close', { timeout: 5000 }).catch(() => {})
    }
    await ctx.close() // arrêt brutal : les pages sont tuées sans « beforeunload » ni « pagehide »

    ctx = await ouvrir(dir)
    page = ctx.pages()[0] ?? (await ctx.newPage())
    await page.goto(URL_APPLI)
    await ouvrirCoffre(page)
    await page.click(`.note-item:has-text("${titre}")`)
    const present = await page
      .waitForFunction((t) => document.querySelector('.editor')?.textContent.includes(t), texte, { timeout: 5000 })
      .then(() => true, () => false)
    const contenu = present ? '' : (await page.textContent('.editor'))?.slice(0, 80)
    await ctx.close()
    return { present, contenu }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const echecs = []
try {
  for (const ms of DELAIS) {
    const r = await essai('normale', ms)
    if (r.present) console.log(`✓ fermeture de l'onglet à ${ms} ms : texte retrouvé`)
    else { console.log(`✗ fermeture de l'onglet à ${ms} ms : texte perdu (note : « ${r.contenu} »)`); echecs.push(`onglet ${ms} ms`) }
  }
  for (const ms of DELAIS) {
    const r = await essai('cachee', ms)
    if (r.present) console.log(`✓ arrière-plan puis arrêt à ${ms} ms : texte retrouvé`)
    else { console.log(`✗ arrière-plan puis arrêt à ${ms} ms : texte perdu (note : « ${r.contenu} »)`); echecs.push(`arrière-plan ${ms} ms`) }
  }
  for (const ms of DELAIS) {
    const r = await essai('brutale', ms)
    const exige = ms >= BRUTAL_GARANTI
    if (r.present) console.log(`✓ arrêt brutal à ${ms} ms : texte retrouvé${exige ? '' : ' (non garanti à ce délai)'}`)
    else if (exige) { console.log(`✗ arrêt brutal à ${ms} ms : texte perdu (note : « ${r.contenu} »)`); echecs.push(`arrêt brutal ${ms} ms`) }
    else console.log(`· arrêt brutal à ${ms} ms : texte pas encore enregistré (attendu : pas de journal à chaque frappe, garanti à partir de ${BRUTAL_GARANTI} ms)`)
  }
  if (echecs.length) {
    console.error(`ÉCHEC : texte perdu (${echecs.join(', ')})`)
    process.exitCode = 1
  }
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await srv.close()
}
