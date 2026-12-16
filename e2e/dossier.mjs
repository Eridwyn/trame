// Import d'un dossier entier (arborescence, PDF, Word, .md avec [[liens]], images, .zip) : node e2e/dossier.mjs (après build)
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ouvrirCoffre } from './coffre-ui.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHUlEQVR4nGP8z8DAwMDAxMDAwMDAwMDAwMDAwAAAPZEBEYkUYiwAAAAASUVORK5CYII=', 'base64')
const root = join(mkdtempSync(join(tmpdir(), 'trame-dossier-')), 'Formation TSSR')
for (const d of ['Linux', 'Reseau/TP', '.obsidian']) mkdirSync(join(root, d), { recursive: true })
writeFileSync(join(root, 'Linux/Commandes.md'), '# Commandes Linux\n\nVoir [[Cours VLAN]] et ![[arbo.png]]\n\n```bash\nls -la\n```\n')
writeFileSync(join(root, 'Linux/arbo.png'), PNG)
writeFileSync(join(root, 'Linux/capture.png'), PNG)
copyFileSync('/home/user/trame/e2e/test.pdf', join(root, 'Reseau/Cours VLAN.pdf'))
copyFileSync('/home/user/trame/e2e/test.docx', join(root, 'Reseau/TP/TP routage.docx'))
writeFileSync(join(root, 'files.zip'), 'PK\x03\x04 faux zip')
writeFileSync(join(root, 'script.ps1'), 'Get-NetIPAddress')
writeFileSync(join(root, '.obsidian/workspace.json'), '{}')

const srv = await preview({ root: '/home/user/trame', preview: { port: 4177, strictPort: true } })
const b = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const p = await b.newPage({ viewport: { width: 1400, height: 900 } })
const errs = []; p.on('pageerror', (e) => errs.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const importer = async () => {
  await p.click('#clipBtn')
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.clipper button:has-text("dossier entier")')])
  await fc.setFiles(root)
  await p.waitForSelector('.dlg h3:has-text("Importer un dossier")')
}
try {
  await p.goto('http://localhost:4177/')
  await ouvrirCoffre(p)
  await importer()
  const resume = await p.textContent('.dlg')
  console.log('RÉSUMÉ:', resume.replace(/\s+/g, ' ').slice(0, 600))
  ok(/7 fichier/.test(resume) && !/obsidian/.test(resume), 'résumé : 7 fichiers, .obsidian ignoré')
  await p.screenshot({ path: 'e2e/out-dossier-1.png' })
  await p.click('.dlg .btn.primary')
  await p.waitForSelector('.imp-float', { state: 'detached', timeout: 30000 })
  await p.waitForTimeout(500)
  await p.screenshot({ path: 'e2e/out-dossier-2.png' })
  const folders = await p.$$eval('#folders .folder .fname', (a) => a.map((x) => x.textContent))
  console.log('DOSSIERS:', folders)
  ok(folders.includes('📁 Formation TSSR'), 'dossier racine créé')
  const all = await p.evaluate(async () => {
    const req = indexedDB.open('trame'); await new Promise((r) => (req.onsuccess = r))
    return null
  }).catch(() => null)
  // déplie et vérifie les sous-dossiers
  await p.click('#folders .folder:has-text("Formation TSSR") .ftwist')
  const sub = await p.$$eval('#folders .folder .fname', (a) => a.map((x) => x.textContent))
  ok(sub.includes('📁 Linux') && sub.includes('📁 Reseau'), 'sous-dossiers affichés sous la racine')
  const titles = await p.$$eval('.note-item .t', (a) => a.map((x) => x.textContent))
  console.log('NOTES racine:', titles)
  ok(titles.some((t) => /Fichiers/.test(t)) && titles.includes('script'), 'note Fichiers + script à la racine')
  await p.click('#folders .folder:has-text("Linux")')
  const lin = await p.$$eval('.note-item .t', (a) => a.map((x) => x.textContent))
  console.log('NOTES Linux:', lin)
  ok(lin.includes('Commandes') && lin.includes('capture') && lin.length === 2, 'Linux : Commandes + note image (arbo.png montrée dans le .md)')
  await p.click('.note-item:has-text("Commandes")')
  await p.waitForTimeout(600)
  ok(await p.$('.editor a.notelink') !== null, 'lien [[Cours VLAN]] devenu lien entre notes')
  ok(await p.$('.editor img') !== null && await p.$('.editor pre') !== null, 'image et bloc de code dans la note .md')
  await p.click('.editor a.notelink')
  await p.waitForTimeout(800)
  ok((await p.inputValue('#title')) === 'Cours VLAN', 'le lien ouvre la note du PDF')
  const pages = await p.$$eval('.editor img', (a) => a.length)
  ok(pages >= 1, `PDF en pages annotables (${pages} page(s))`)
  await p.screenshot({ path: 'e2e/out-dossier-3.png' })
  await p.click('#folders .folder:has-text("Reseau") .ftwist')
  await p.click('#folders .folder:has-text("TP")')
  ok((await p.$$eval('.note-item .t', (a) => a.map((x) => x.textContent))).includes('TP routage'), 'Word importé dans Réseau / TP')
  // réimport : rien de neuf
  await importer()
  const again = await p.textContent('.dlg')
  ok(/déjà importé/.test(again), 'réimport : tout est déjà importé (pas de doublon)')
} catch (e) { console.log('ECHEC', e.message); await p.screenshot({ path: 'e2e/out-dossier-err.png' }); process.exitCode = 1 }
finally { console.log('ERR', errs); await b.close(); await srv.close() }
