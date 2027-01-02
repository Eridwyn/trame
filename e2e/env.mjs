// Réglages communs des essais e2e (plus de chemins en dur) :
//   ROOT     : racine du dépôt, déduite de l'emplacement de ce fichier
//   CHROMIUM : CHROMIUM_PATH, sinon /opt/pw-browsers/chromium s'il existe, sinon undefined (Chromium installé par Playwright)
//   PORT     : E2E_PORT, sinon 5317 ; les essais à plusieurs serveurs prennent PORT, PORT + 1, PORT + 2
// CHROME=1 lance le Chrome du système à la place.
import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')

const LOCAL_CHROMIUM = '/opt/pw-browsers/chromium'
export const CHROMIUM = process.env.CHROMIUM_PATH || (existsSync(LOCAL_CHROMIUM) ? LOCAL_CHROMIUM : undefined)

export const PORT = Number(process.env.E2E_PORT ?? 5317)

/**
 * Lance le navigateur des essais (options Playwright en plus si besoin). La barre d'écriture y est complète (tous les
 * boutons en haut) ; `barre: 'legere'` laisse celle de tout le monde (essai barre.mjs).
 */
export async function launch({ barre = process.env.BARRE ?? 'complete', ...options } = {}) {
  const b = await (process.env.CHROME ? chromium.launch({ channel: 'chrome', ...options }) : chromium.launch(CHROMIUM ? { executablePath: CHROMIUM, ...options } : options))
  if (barre !== 'complete') return b
  for (const f of ['newContext', 'newPage']) {
    const make = b[f].bind(b)
    b[f] = async (...a) => {
      const x = await make(...a)
      await x.addInitScript(() => { try { if (!localStorage.getItem('trame-barre')) localStorage.setItem('trame-barre', 'complete') } catch { /* page sans stockage */ } })
      return x
    }
  }
  return b
}
