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

/** Lance le navigateur des essais (options Playwright en plus si besoin). */
export function launch(options = {}) {
  if (process.env.CHROME) return chromium.launch({ channel: 'chrome', ...options })
  return chromium.launch(CHROMIUM ? { executablePath: CHROMIUM, ...options } : options)
}
