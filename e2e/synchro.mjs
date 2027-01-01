// Synchro par dossier dans Chromium : node e2e/synchro.mjs (après npm run build)
// Le « dossier » est simulé par le stockage privé du navigateur (OPFS), qui a la même interface.
// Deux appareils = deux origines (ports) ; on recopie les fichiers de l'un à l'autre comme le ferait SynologyDrive.
import { preview } from 'vite'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const s1 = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const s2 = await preview({ root: ROOT, preview: { port: PORT + 1, strictPort: true } })
const browser = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const shim = () => {
  window.showDirectoryPicker = async () => {
    const root = await navigator.storage.getDirectory()
    const d = await root.getDirectoryHandle('SynologyDrive', { create: true })
    d.queryPermission ??= async () => 'granted'
    d.requestPermission ??= async () => 'granted'
    return d
  }
}
async function device(port) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 } })
  await ctx.addInitScript(shim)
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(port + ': ' + e.message))
  await p.goto(`http://localhost:${port}/`)
  return p
}
const dump = (p) => p.evaluate(async () => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('SynologyDrive', { create: true })
  const out = {}
  const walk = async (d, pre) => { for await (const h of d.values()) { if (h.kind === 'directory') await walk(h, pre + h.name + '/'); else out[pre + h.name] = [...new Uint8Array(await (await h.getFile()).arrayBuffer())] } }
  await walk(root, '')
  return out
})
const load = (p, files) => p.evaluate(async (files) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('SynologyDrive', { create: true })
  for (const [name, bytes] of Object.entries(files)) {
    const parts = name.split('/'); let d = root
    for (const s of parts.slice(0, -1)) d = await d.getDirectoryHandle(s, { create: true })
    const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable(); await w.write(new Uint8Array(bytes)); await w.close()
  }
}, files)
const syncAndWait = async (p) => { await p.evaluate(() => window.trame.sync.syncNow()); return p.evaluate(() => window.trame.sync.status) }

try {
  // ---- PC 1 : coffre + une note + choix du dossier
  const A = await device(PORT)
  await ouvrirCoffre(A)
  await A.click('#newNote'); await A.fill('#title', 'Cours VLAN'); await A.click('.editor'); await A.keyboard.type('trunk 802.1Q natif 99')
  await A.waitForTimeout(1000)
  await A.click('#syncBtn'); await A.waitForSelector('.vault-settings')
  await A.screenshot({ path: 'e2e/out-synchro-1-panneau.png' })
  await A.click('.vault-settings .btn.primary')
  await A.waitForFunction(() => window.trame.sync.status.kind === 'ok')
  let files = await dump(A)
  const names = Object.keys(files)
  ok(names.includes('coffre.json') && names.some((n) => n.startsWith('n/')), `dossier rempli (${names.length} fichiers)`)
  ok(!JSON.stringify(Object.values(files).map((b) => String.fromCharCode(...b.slice(0, 4000)))).includes('802.1Q'), 'rien de lisible dans le dossier')

  // ---- PC 2 : premier lancement, « j'ai déjà un coffre dans un dossier »
  const B = await device(PORT + 1)
  await load(B, files)
  await B.waitForSelector('#lockScreen')
  await B.click('#lockScreen button:has-text("Un dossier")') // accueil : retrouver ses notes d'abord
  await B.waitForSelector('.dlg input[type=password]')
  await B.fill('.dlg input[type=password]', 'faux'); await B.click('.dlg .btn.primary')
  await B.waitForSelector('.dlg input[placeholder*="Incorrect"]')
  await B.fill('.dlg input[type=password]', MDP); await B.click('.dlg .btn.primary')
  await B.waitForSelector('#lockScreen input.pin', { timeout: 60000 })
  await B.click('#lockScreen .btn:not(.primary)')
  await B.waitForSelector('.note-item:has-text("Cours VLAN")', { timeout: 20000 })
  ok(true, 'PC 2 : coffre du dossier ouvert avec le mot de passe, note reçue')

  // ---- modif sur PC 2, retour sur PC 1
  await B.click('.note-item:has-text("Cours VLAN")')
  await B.click('.editor'); await B.keyboard.press('Control+End'); await B.keyboard.type(' + VLAN 10 voix')
  await B.waitForTimeout(800)
  ok((await syncAndWait(B)).kind === 'ok', 'PC 2 synchronisé')
  await load(A, await dump(B))
  ok((await syncAndWait(A)).kind === 'ok', 'PC 1 synchronisé')
  await A.waitForFunction(() => document.querySelector('.editor')?.textContent.includes('VLAN 10 voix'))
  ok(true, 'la note affichée sur PC 1 montre la modif de PC 2')

  // ---- conflit : modif des deux côtés
  await A.click('.editor'); await A.keyboard.press('Control+End'); await A.keyboard.type(' [A]'); await A.waitForTimeout(800)
  await syncAndWait(A)
  await B.waitForTimeout(50)
  await B.click('.editor'); await B.keyboard.press('Control+End'); await B.keyboard.type(' [B]'); await B.waitForTimeout(800)
  await syncAndWait(B)
  await load(B, await dump(A))
  await syncAndWait(B)
  await B.waitForSelector('#toast.on:has-text("autre appareil")')
  await B.screenshot({ path: 'e2e/out-synchro-2-conflit.png' })
  await B.click('#toast .toast-act'); await B.waitForSelector('.both')
  ok((await B.textContent('.both')).includes('Écrit sur l’autre appareil'), 'PC 2, dont le texte est gardé : les deux versions en un clic')
  await B.click('.both .btn.primary')
  const txt = await B.textContent('.editor')
  ok(txt.includes('[B]') && !txt.includes('[A]'), 'conflit : la plus récente (B) gagne')
  await B.click('#versionsBtn'); await B.waitForTimeout(500)
  await B.screenshot({ path: 'e2e/out-synchro-3-versions.png' })
  ok((await B.textContent('body')).includes('Conflit de synchro'), 'la version de A est dans l’historique')
  // 0.4.0 : sur A, où le texte perdant a été écrit, un bandeau le dit et montre les deux
  await B.keyboard.press('Escape')
  await syncAndWait(B); await load(A, await dump(B)); await syncAndWait(A)
  await A.bringToFront(); await A.waitForSelector('#lostText')
  ok((await A.textContent('#lostText')).includes('a changé sur deux appareils'), 'PC 1, dont le texte a été remplacé : prévenu')
  await syncAndWait(A); await A.reload(); await A.waitForSelector('#lockScreen input, #lostText')
  if (await A.$('#lockScreen input')) { await A.fill('#lockScreen input', MDP); await A.keyboard.press('Enter') }
  await A.waitForSelector('#lostText', { timeout: 20000 })
  ok(true, 'encore là après un redémarrage')
  await A.screenshot({ path: 'e2e/out-synchro-4-prevenu.png' })
  await A.click('#lostText button'); await A.waitForSelector('.both')
  const deux = await A.$$eval('.both .editor', (l) => l.map((x) => x.textContent))
  ok(deux[0].includes('[B]') && deux[1].includes('[A]') && await A.locator('.both .differs').count() === 2, 'les deux textes côte à côte, la différence marquée')
  await A.screenshot({ path: 'e2e/out-synchro-5-deux.png' })
  await A.setViewportSize({ width: 390, height: 780 }); await A.screenshot({ path: 'e2e/out-synchro-6-deux-tel.png' })
  await A.click('.both .btn.primary'); await A.screenshot({ path: 'e2e/out-synchro-7-tel.png' })
  await A.setViewportSize({ width: 1300, height: 850 })
  ok(!await A.$('#lostText'), 'vu : le bandeau s’en va')
  await syncAndWait(A); ok(!await A.$('#lostText'), 'et ne revient pas')
  await A.click('.note-item:has-text("Cours VLAN")'); await A.waitForSelector('#title:visible')
  const ecrire = async (p, t) => { await p.bringToFront(); await p.click('.editor'); await p.keyboard.press('Control+End'); await p.keyboard.type(t); await p.waitForTimeout(800) }
  await ecrire(A, ' [A2]'); await syncAndWait(A); await ecrire(B, ' [B2]'); await syncAndWait(B)
  await load(B, await dump(A)); await syncAndWait(B); await syncAndWait(B)
  await load(A, await dump(B)); await syncAndWait(A)
  await A.bringToFront(); await A.click('#lostText button'); await A.click('.both .btn:not(.primary)')
  await A.waitForFunction(() => document.querySelector('.editor')?.textContent.includes('[A2]') && !document.querySelector('.both, #lostText'))
  await syncAndWait(A); await load(B, await dump(A)); await syncAndWait(B); await B.bringToFront()
  await B.waitForFunction(() => document.querySelector('.editor').textContent.includes('[A2]'))
  ok(!await B.$('#lostText'), 'texte repris sur PC 1, arrivé sur PC 2, sans nouvelle alerte')
  // 0.3.11 : fermeture de Trame.exe. Rien d'écrit depuis le dernier passage réussi : rien à envoyer, fermeture immédiate
  await syncAndWait(B)
  ok(await B.evaluate(() => window.trame.sync.closeSync()) === 'a-jour', 'fermeture sans rien de neuf : pas de synchro (fenêtre fermée tout de suite)')
  await B.keyboard.press('Escape'); await B.keyboard.press('Escape') // fenêtre de l'historique laissée ouverte plus haut
  await B.click('.editor'); await B.keyboard.press('Control+End'); await B.keyboard.type(' fin')
  // sans attendre : le passage régulier (10 s) partirait parfois avant la fermeture
  ok(await B.evaluate(async () => { window.trame.commitEditor(); await window.trame.store.flush(); return window.trame.sync.closeSync() }) === 'envoye', 'fermeture après une modif : la modif part')
  ok(await B.evaluate(() => window.trame.sync.closeSync()) === 'a-jour', 'puis plus rien à envoyer')

  // ---- 0.3.22 : synchro arrêtée sur PC 1 puis reprise dans le même dossier, titre changé entre-temps, texte sur PC 2
  await load(A, await dump(B)); await syncAndWait(A)
  await A.bringToFront()
  await A.click('#syncBtn'); await A.waitForSelector('.vault-settings')
  await A.evaluate(() => document.querySelectorAll('.vault-settings details').forEach((d) => { d.open = true }))
  await A.click('button:has-text("Arrêter la synchro")')
  await A.waitForFunction(() => window.trame.sync.status.kind === 'off')
  await A.fill('#title', 'Titre du PC 1'); await A.waitForTimeout(800)
  await B.bringToFront(); await B.waitForTimeout(50)
  await B.click('.editor'); await B.keyboard.press('Control+End'); await B.keyboard.type(' texte du PC 2'); await B.waitForTimeout(800)
  await syncAndWait(B)
  await load(A, await dump(B))
  await A.bringToFront()
  await A.click('#syncBtn'); await A.waitForSelector('.vault-settings')
  await A.click('.vault-settings button:has-text("Dossier…")')
  await A.waitForFunction(() => window.trame.sync.status.kind === 'ok')
  await A.waitForFunction(() => document.querySelector('.editor').textContent.includes('texte du PC 2'), null, { timeout: 8000 })
  ok(await A.inputValue('#title') === 'Titre du PC 1', 'synchro reprise dans le même dossier : titre d’ici et texte de l’autre PC gardés')

  // titre reçu dans la base alors qu'on tape le texte : gardé, et montré
  await A.fill('#title', 'Titre reçu'); await A.waitForTimeout(800); await syncAndWait(A)
  await load(B, await dump(A))
  await B.bringToFront()
  await B.evaluate(() => {
    const t = window.trame, vrai = t.refreshAfterSync
    t.refreshAfterSync = async (...a) => { t.refreshAfterSync = vrai; t.editor.commands.insertContentAt(t.editor.state.doc.content.size, 'tapé pendant'); return vrai.apply(t, a) }
  })
  await syncAndWait(B); await B.waitForTimeout(1000)
  ok(await B.inputValue('#title') === 'Titre reçu' && (await B.textContent('.editor')).includes('tapé pendant'), 'titre reçu pendant la frappe : les deux à l’écran')
  await syncAndWait(B); await load(A, await dump(B)); await syncAndWait(A); await A.waitForTimeout(500)
  ok(await A.inputValue('#title') === 'Titre reçu' && (await A.textContent('.editor')).includes('tapé pendant'), 'et les deux sur l’autre PC')

  // ---- schéma ouvert sur PC 1 pendant que la même note change sur PC 2 : « Terminer » le jetait sans rien dire
  const cadre = async () => {
    await A.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 })
    const f = A.frames().find((x) => /legacy\/dessin\.html/.test(x.url()))
    await f.waitForSelector('#inkOv.open'); await A.waitForTimeout(400)
    return f
  }
  const terminer = async (f) => { await f.click('#inkOv [data-a="done"]'); await A.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' }); await A.waitForTimeout(400) }
  const tracer = async (x, y) => { await A.keyboard.press('r'); await A.mouse.move(x, y); await A.mouse.down(); await A.mouse.move(x + 180, y + 120, { steps: 8 }); await A.mouse.up(); await A.waitForTimeout(300) }
  /** la note relue de la base : ses textes, et le nombre de traits de chaque dessin */
  const relue = (p, id) => p.evaluate(async (x) => {
    const t = window.trame; t.commitEditor(); await t.store.flush(); await t.store.load()
    return t.store.get(x).doc.content.filter((n) => n.type !== 'paragraph' || n.content).map((n) => {
      if (n.type !== 'drawing') return n.type === 'paragraph' ? n.content.map((c) => c.text).join('') : n.type
      const xml = new DOMParser().parseFromString(decodeURIComponent(n.attrs.src.slice(n.attrs.src.indexOf(',') + 1)), 'image/svg+xml')
      return 'dessin:' + JSON.parse(xml.querySelector('metadata').textContent).els.length
    })
  }, id)
  const envoyer = async (de, a) => { await de.waitForTimeout(800); await syncAndWait(de); await load(a, await dump(de)); await syncAndWait(a) }
  await A.bringToFront()
  await syncAndWait(A)
  await A.click('#newNote'); await A.fill('#title', 'Schéma partagé'); await A.click('.ProseMirror'); await A.keyboard.type('Intro'); await A.keyboard.press('Enter')
  await A.keyboard.press('Alt+d')
  let f = await cadre()
  await tracer(400, 300)
  await terminer(f)
  // une ligne vide sous le schéma, et une autre ajoutée avant lui : l'éditeur les confond au retour de la synchro et
  // recrée le bloc du schéma, qui perdait sa place
  await A.evaluate(() => { const e = window.trame.editor; e.commands.insertContentAt(e.state.doc.content.size, { type: 'paragraph' }) })
  const sid = await A.evaluate(() => window.trame.current.id)
  ok((await relue(A, sid)).join() === 'Intro,dessin:1', 'schéma dans la note sur PC 1')
  await envoyer(A, B)
  await B.bringToFront()
  await B.evaluate((x) => window.trame.open(x), sid)
  await B.waitForSelector('.ProseMirror .tr-drawing')

  // un paragraphe ajouté avant
  await A.bringToFront()
  await A.evaluate((x) => window.trame.open(x), sid) // note relue, comme au quotidien
  await A.waitForTimeout(300)
  await A.locator('.tr-drawing img').first().dblclick()
  f = await cadre()
  await tracer(650, 420)
  await B.bringToFront()
  await B.click('.ProseMirror p >> nth=0'); await B.keyboard.press('End'); await B.keyboard.type(' (ajout de B)'); await B.keyboard.press('Enter')
  await envoyer(B, A)
  await A.bringToFront()
  ok(await f.evaluate(() => window.TrameInk.pending()) && (await A.textContent('.ProseMirror')).includes('ajout de B'), 'la modif de PC 2 est arrivée sous le schéma encore ouvert')
  await terminer(f)
  let r = await relue(A, sid)
  ok(r.join() === 'Intro (ajout de B),dessin:2', `paragraphe ajouté ailleurs : « Terminer » garde le schéma et l’ajout (${r.join()})`)

  // le schéma supprimé
  await envoyer(A, B)
  await A.bringToFront()
  await A.locator('.tr-drawing img').first().dblclick()
  f = await cadre()
  await tracer(420, 480)
  await B.bringToFront()
  await B.evaluate(() => { const e = window.trame.editor; let d = null; e.state.doc.descendants((n, p) => { if (n.type.name === 'drawing') d = { from: p, to: p + n.nodeSize } }); e.commands.deleteRange(d) })
  await envoyer(B, A)
  await A.bringToFront()
  ok(!(await A.$('.ProseMirror .tr-drawing')), 'schéma supprimé sur PC 2, encore ouvert sur PC 1')
  await terminer(f)
  ok(await A.waitForSelector('#toast.on:has-text("ajoutée à la fin")', { timeout: 3000 }).then(() => true), 'schéma supprimé ailleurs : c’est dit')
  r = await relue(A, sid)
  ok(r.join() === 'Intro (ajout de B),dessin:3', `schéma supprimé ailleurs : « Terminer » le garde dans la note (${r.join()})`)
  // ---- la note commence par un schéma, le curseur est tout en bas : après la synchro il y reste, et le schéma n'est pas
  // sélectionné hors de l'écran (la touche d'effacement suivante le supprimait sur les deux appareils)
  await A.evaluate(({ sid }) => {
    const t = window.trame, d = t.store.get(sid).doc.content.find((n) => n.type === 'drawing'), P = (x) => ({ type: 'paragraph', content: [{ type: 'text', text: x }] })
    t.open(t.store.create('Général', 'Schéma en tête', { type: 'doc', content: [d, ...Array.from({ length: 40 }, (_, i) => P('ligne ' + i)), P('Fin')] }).id)
  }, { sid })
  const tete = await A.evaluate(() => window.trame.current.id)
  await envoyer(A, B)
  await B.bringToFront(); await B.evaluate((x) => window.trame.open(x), tete); await B.waitForTimeout(300)
  await B.locator('.ProseMirror > p').nth(3).click(); await B.keyboard.press('End'); await B.keyboard.type(' (B)'); await B.waitForTimeout(800); await syncAndWait(B)
  await A.bringToFront(); await A.locator('.ProseMirror > p').last().click(); await A.keyboard.press('End')
  await load(A, await dump(B)); await syncAndWait(A)
  ok((await A.textContent('.ProseMirror')).includes('ligne 3 (B)'), 'note qui commence par un schéma, curseur en bas : la modif de PC 2 arrive')
  await A.keyboard.press('Backspace'); await A.keyboard.type('X')
  r = await relue(A, tete)
  ok(r[0].startsWith('dessin') && r.at(-1) === 'FiX', `Retour arrière après la synchro : le schéma reste, on écrit là où on était (${r[0]} … ${r.at(-1)})`)
  // ---- deux endroits changés sur PC 2 (la légende du schéma du haut et la dernière ligne), le curseur de PC 1 entre les deux
  await envoyer(A, B)
  await A.bringToFront(); await A.locator('.ProseMirror > p', { hasText: 'ligne 25' }).click(); await A.keyboard.press('End')
  const modifB = (legende, bas) => B.evaluate(({ tete, legende, bas }) => {
    const t = window.trame, d = structuredClone(t.store.get(tete).doc)
    d.content.find((n) => n.type === 'drawing').attrs.caption = legende
    d.content.push({ type: 'paragraph', content: [{ type: 'text', text: bas }] })
    t.store.update(tete, { doc: d })
  }, { tete, legende, bas })
  await modifB('Baie', 'ajout en bas')
  await B.waitForTimeout(800); await syncAndWait(B); await load(A, await dump(B)); await syncAndWait(A)
  ok((await A.textContent('.ProseMirror')).includes('ajout en bas'), 'deux endroits changés ailleurs : ils arrivent')
  await A.keyboard.press('Backspace'); await A.keyboard.press('Backspace'); await A.keyboard.type('X')
  r = await relue(A, tete)
  ok(r[0].startsWith('dessin') && r.includes('ligne X'), `le curseur est resté sur sa ligne, le schéma aussi (${r[0]})`)

  // ---- curseur dans une légende pendant que la note est rechargée : on continue de l'écrire
  await envoyer(A, B)
  await A.bringToFront(); await A.locator('.tr-cap').first().click(); await A.keyboard.press('End')
  await B.evaluate((x) => { const t = window.trame, d = structuredClone(t.store.get(x).doc); d.content.push({ type: 'paragraph', content: [{ type: 'text', text: 'encore' }] }); t.store.update(x, { doc: d }) }, tete)
  await B.waitForTimeout(800); await syncAndWait(B); await load(A, await dump(B)); await syncAndWait(A)
  ok((await A.textContent('.ProseMirror')).includes('encore'), 'curseur dans une légende : la modif de PC 2 arrive')
  await A.keyboard.type(' nord'); await A.keyboard.press('Enter'); await A.waitForTimeout(400)
  const legende = await A.evaluate((x) => window.trame.store.get(x).doc.content.find((n) => n.type === 'drawing').attrs.caption, tete)
  ok(legende === 'Baie nord', `et la suite de la légende n'est pas perdue (${legende})`)
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) {
  console.error(e); console.error(errors); process.exitCode = 1
} finally { await browser.close(); s1.httpServer.close(); s2.httpServer.close() }
