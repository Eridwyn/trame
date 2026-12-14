#!/usr/bin/env node
// Construit le kit « à essayer » : kit/Trame/{app/, serveur.mjs, Lancer-Trame.cmd, LISEZ-MOI.txt}
import { cpSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'kit', 'Trame')
rmSync(join(root, 'kit'), { recursive: true, force: true })
mkdirSync(out, { recursive: true })
cpSync(join(root, 'dist'), join(out, 'app'), { recursive: true })
cpSync(join(root, 'scripts', 'serveur.mjs'), join(out, 'serveur.mjs'))
cpSync(join(root, 'scripts', 'webdav-proxy.mjs'), join(out, 'webdav-proxy.mjs'))
cpSync(join(root, 'scripts', 'relais-nas.mjs'), join(out, 'Pour le NAS', 'relais-nas.mjs'))
cpSync(join(root, 'docs', 'telephone-nas.md'), join(out, 'Pour le NAS', 'LISEZ-MOI.md'))
writeFileSync(join(out, 'Lancer-Trame.cmd'), '@echo off\r\ncd /d "%~dp0"\r\ntitle Trame\r\nnode serveur.mjs\r\nif errorlevel 1 pause\r\n')
writeFileSync(join(out, 'LISEZ-MOI.txt'), [
  'TRAME (aperçu) — la nouvelle version du carnet',
  '',
  '1. Double-clique « Lancer-Trame.cmd » : Trame s\'ouvre dans ton navigateur (http://localhost:5317).',
  '   Il faut Node.js (déjà installé pour le kit Carnet-IA).',
  '2. Clique « ⇪ Importer » et choisis la sauvegarde JSON de ton ancien carnet.',
  '   Trame te montre un rapport de contrôle AVANT d\'importer. Ton ancien carnet n\'est jamais modifié.',
  '3. Une fois ouvert, tu peux l\'installer comme une appli (icône d\'installation dans la barre d\'adresse).',
  '',
  'Important : tes notes Trame sont rangées par le navigateur pour l\'adresse http://localhost:5317.',
  'Garde la même adresse et le même navigateur. « 💾 Sauvegarder » télécharge une copie complète.',
  '',
].join('\r\n'))
console.log('Kit prêt :', out)
