// atelier.js : la fenêtre à essayer de la page d'accueil (src/site/atelier.ts), avec le vrai code des schémas de Trame.
// Appelé par scripts/site.mjs et par e2e/aide.mjs.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bundle } from './aide.mjs'

export async function writeAtelier(root, dist) {
  writeFileSync(join(dist, 'atelier.js'), await bundle(root, 'src/site/atelier.ts', 'iife', 'atelier'))
}
