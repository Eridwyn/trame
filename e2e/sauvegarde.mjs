// « 💾 Sauvegarder » comme dans Trame.exe (commandes de l'exe imitées) : la fenêtre « Enregistrer sous » est demandée
// avant toute lecture du coffre, l'avancement se voit, Annuler ne laisse rien, le fichier se relit.
//   node e2e/sauvegarde.mjs (après build VITE_E2E=1)
import { preview } from 'vite'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const SHOTS = process.env.SHOTS
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.click('#newNote'); await p.fill('#title', 'Note à sauvegarder'); await p.waitForTimeout(900)
  await p.click('#homeBtn')
  // 40 Mo de fichiers joints déjà chiffrés (contenu quelconque : ils ne sont pas ouverts)
  await p.evaluate(async () => {
    const d = await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => r(q.result) })
    for (let i = 0; i < 40; i++) await new Promise((r) => { const t = d.transaction('assets', 'readwrite'); t.objectStore('assets').put({ id: 'essai' + i, __trm: new Uint8Array(1048576).fill(i) }); t.oncomplete = r })
    const S = (window.__s = { log: [], parts: [], octets: 0, lent: 500 })
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args, o) => {
        if (!cmd.startsWith('sauvegarde_')) return null
        if (S.log.at(-1) !== cmd) S.log.push(cmd)
        if (cmd === 'sauvegarde_ouvrir') { S.nom = args.nom; S.parts = []; return S.refus ? null : { id: 1, chemin: 'D:\\Sauvegardes\\' + args.nom } }
        if (cmd === 'sauvegarde_ecrire') { if (o.headers['x-id'] !== '1') throw 'mauvais numéro'; await new Promise((r) => setTimeout(r, S.lent)); if (S.plein) throw 'Espace insuffisant sur le disque'; S.parts.push(args.slice()) }
        if (cmd === 'sauvegarde_finir') S.octets = args.octets
        return null
      },
    }
  })
  const S = () => p.evaluate(() => ({ log: window.__s.log, nom: window.__s.nom, octets: window.__s.octets, recus: window.__s.parts.reduce((n, x) => n + x.length, 0) }))
  const etat = () => p.evaluate(() => [...document.querySelectorAll('.w-etat dt')].find((x) => x.textContent === 'Sauvegarde')?.nextElementSibling.textContent)
  const vide = () => p.evaluate(() => { window.__s.log = []; window.__s.parts = [] })

  // ---------- fenêtre « Enregistrer sous » refermée sans choisir
  await p.evaluate(() => { window.__s.refus = true })
  await p.click('#exportBtn'); await p.waitForTimeout(200)
  ok((await S()).log.join() === 'sauvegarde_ouvrir' && !(await p.$('.cl-ov')), 'refermée sans choisir : rien ne se passe')
  await p.evaluate(() => { window.__s.refus = false }); await vide()

  // ---------- annuler en route
  ok((await etat()).startsWith('jamais'), 'carte État : jamais sauvegardé')
  await p.click('#exportBtn')
  await p.waitForSelector('.cl-ov .cl-logo')
  await p.waitForFunction(() => /[1-9]\d* %/.test(document.querySelector('.cl-ov .cl-det')?.textContent ?? ''))
  if (SHOTS) { await p.waitForTimeout(400); await p.screenshot({ path: `${SHOTS}/sauvegarde-en-cours.png` }) }
  await p.keyboard.press('Escape'); await p.mouse.click(5, 5)
  ok(await p.isVisible('.cl-ov'), 'Échap et clic à côté n’arrêtent pas la sauvegarde')
  await p.click('.cl-ov button:has-text("Annuler")')
  await p.waitForSelector('.cl-ov', { state: 'detached' })
  let s = await S()
  ok(s.log.at(-1) === 'sauvegarde_abandonner' && !s.log.includes('sauvegarde_finir'), 'annulée : l’exe efface le fichier commencé')
  ok((await etat()).startsWith('jamais'), 'annulée : la carte État ne dit pas « sauvegardé »')
  await vide()

  // ---------- disque plein
  await p.evaluate(() => { window.__s.plein = true; window.__s.lent = 5 })
  await p.click('#exportBtn')
  await p.waitForSelector('.dlg:has-text("Sauvegarde non enregistrée")')
  ok((await p.textContent('.dlg')).includes('Espace insuffisant') && (await S()).log.at(-1) === 'sauvegarde_abandonner', 'disque plein : dit, et fichier commencé effacé')
  ok((await etat()).startsWith('jamais'), 'disque plein : la carte État ne dit pas « sauvegardé »')
  await p.click('.dlg .btn'); await p.evaluate(() => { window.__s.plein = false; window.__s.lent = 5 }); await vide()

  // ---------- jusqu'au bout
  await p.click('#exportBtn')
  await p.waitForSelector('#toast.on:has-text("Sauvegarde chiffrée enregistrée")')
  s = await S()
  ok(s.log.join() === 'sauvegarde_ouvrir,sauvegarde_ecrire,sauvegarde_finir', 'où ranger d’abord, puis les morceaux, puis la fin')
  ok(s.recus === s.octets && s.octets > 40 * 1048576, `tous les octets reçus (${(s.octets / 1048576).toFixed(1)} Mo)`)
  const j = new Date(); const attendu = `trame-sauvegarde-${j.getFullYear()}-${String(j.getMonth() + 1).padStart(2, '0')}-${String(j.getDate()).padStart(2, '0')}.zip`
  ok(s.nom === attendu, 'nom avec la date du jour ici')
  ok(!(await etat()).startsWith('jamais'), 'carte État mise à jour tout de suite')
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(window.__s.parts)); a.download = 'x.zip'; a.click() })])
  await dl.saveAs('e2e/out-sauvegarde.zip')
  ok(readFileSync('e2e/out-sauvegarde.zip').length === s.octets, 'fichier récupéré')
  let py = ''
  try { py = execFileSync('python3', ['--version']).toString() } catch { /* pas de python ici */ }
  if (py) ok(+execFileSync('python3', ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(len(z.namelist()))', 'e2e/out-sauvegarde.zip']) > 40, 'zip valide pour un outil standard')
  ok(!errors.length, 'aucune erreur ' + errors.join(' | '))
} finally { await b.close(); await srv.close?.() }
process.exit(0)
