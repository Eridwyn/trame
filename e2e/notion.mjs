// Import d'un export Notion (.zip « Markdown et CSV ») : node e2e/notion.mjs (après build)
// NOTION_ZIP=chemin.zip : essaie aussi un vrai export (il n'est pas gardé dans le dépôt).
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { ouvrirCoffre } from './coffre-ui.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHUlEQVR4nGP8z8DAwMDAxMDAwMDAwMDAwMDAwAAAPZEBEYkUYiwAAAAASUVORK5CYII=', 'base64')
const R = 'Export-9d383c70-5c85-41c0-8bfb-7fb1794241e7'
const ACC = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d', SUB = 'aaaabbbbccccddddeeeeffff00001111', DB = 'd3ddd37d044c82dfb0d8014512d331ec', ROW = 'd97dd37d044c8347b128016d215cd003'
const zip = join(mkdtempSync(join(tmpdir(), 'trame-notion-')), `0339_${R}.zip`)
writeFileSync(zip, zipSync({
  [`${R}/Accueil ${ACC}.md`]: strToU8(`# Accueil\n\nVoir [Sous page](Accueil%20${ACC}/Sous%20page%20${SUB}.md).\n\n[People](People%20${DB}_all.csv)\n\n![capture.png](Accueil%20${ACC}/capture.png)\n`),
  [`${R}/Accueil ${ACC}/Sous page ${SUB}.md`]: strToU8('# Sous page\n\nTexte'),
  [`${R}/Accueil ${ACC}/capture.png`]: PNG,
  [`${R}/People ${DB}.md`]: strToU8(`# People\n\n[People](People%20${DB}_all.csv)\n\nfilters: \nMembership Type\nsort: \nName: ascending`),
  [`${R}/People ${DB}_all.csv`]: strToU8('﻿Name,About,Membership Type,Person\r\nDylan Rodriguez,,Workspace owner,\n'),
  [`${R}/People/Dylan Rodriguez ${ROW}.md`]: strToU8('# Dylan Rodriguez\n\nMembership Type: Workspace owner\nPerson: Dylan Rodriguez'),
}))

const srv = await preview({ root: '/home/user/trame', preview: { port: 4178, strictPort: true } })
const b = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const p = await b.newPage({ viewport: { width: 1400, height: 900 } })
const errs = []; p.on('pageerror', (e) => errs.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const importer = async (file) => {
  await p.click('#clipBtn')
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.clipper button:has-text(".zip")')])
  await fc.setFiles(file)
  await p.waitForSelector('.dlg h3:has-text("Importer")')
}
const notes = () => p.$$eval('.note-item .t', (a) => a.map((x) => x.textContent))
try {
  await p.goto('http://localhost:4178/')
  await ouvrirCoffre(p)
  await importer(zip)
  const resume = await p.textContent('.dlg')
  console.log('RÉSUMÉ:', resume.replace(/\s+/g, ' ').slice(0, 500))
  ok(/Export Notion reconnu/.test(resume) && /2 base|1 base/.test(resume), 'export Notion reconnu dans le résumé')
  await p.screenshot({ path: 'e2e/out-notion-1.png' })
  await p.click('.dlg .btn.primary')
  await p.waitForSelector('.imp-float', { state: 'detached', timeout: 30000 })
  await p.waitForTimeout(500)
  const folders = await p.$$eval('#folders .folder .fname', (a) => a.map((x) => x.textContent))
  ok(folders.includes('📁 Notion') && !folders.some((f) => /Export-|[0-9a-f]{32}/.test(f)), 'dossier « Notion », sans identifiants')
  const racine = await notes()
  console.log('NOTES Notion:', racine)
  ok(racine.includes('Accueil') && racine.includes('People') && racine.length === 2, 'Accueil + People, un seul « People » (pas de doublon _all)')
  await p.click('.note-item:has-text("People")')
  await p.waitForTimeout(600)
  ok(await p.$('.editor table') !== null, 'base People = vrai tableau')
  ok(!/filters|ascending|_all/.test(await p.textContent('.editor')), 'description de la vue retirée')
  await p.screenshot({ path: 'e2e/out-notion-2.png' })
  await p.click('.editor table a.notelink')
  await p.waitForTimeout(700)
  ok((await p.inputValue('#title')) === 'Dylan Rodriguez', 'la ligne du tableau ouvre la note de la personne')
  await p.screenshot({ path: 'e2e/out-notion-3.png' })
  await p.click('#folders .folder:has-text("Notion") .ftwist').catch(() => {})
  await p.click('#folders .folder .fname:text-is("📁 Notion")')
  await p.click('.note-item:has-text("Accueil")')
  await p.waitForTimeout(600)
  ok(await p.$('.editor table') !== null && await p.$('.editor img') !== null, 'Accueil : base en tableau + image')
  await p.click('.editor p a.notelink:has-text("Sous page")')
  await p.waitForTimeout(700)
  ok((await p.inputValue('#title')) === 'Sous page', 'lien vers la sous-page')
  await importer(zip)
  ok(/déjà importé/.test(await p.textContent('.dlg')), 'réimport : pas de doublon')
  await p.keyboard.press('Escape')
  if (process.env.NOTION_ZIP) {
    await p.click('.dlg .btn').catch(() => {})
    await importer(process.env.NOTION_ZIP)
    console.log('VRAI EXPORT:', (await p.textContent('.dlg')).replace(/\s+/g, ' ').slice(0, 500))
    await p.screenshot({ path: 'e2e/out-notion-vrai-1.png' })
  }
} catch (e) { console.log('ECHEC', e.message); await p.screenshot({ path: 'e2e/out-notion-err.png' }); process.exitCode = 1 }
finally { console.log('ERR', errs); await b.close(); await srv.close() }
