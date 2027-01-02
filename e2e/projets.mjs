// Essai de bout en bout : l'organisation par projet, sur ordinateur et au téléphone, dans un vrai coffre.
// node e2e/run.mjs projets
import { preview } from 'vite'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const SHOT = process.env.CAPTURES
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const relock = async (page) => { await page.reload(); await page.fill('#lockScreen input[type=password]', MDP); await page.click('#lockScreen .btn.primary'); await page.waitForFunction(() => window.trame?.editor, null, { timeout: 60000 }) }
const fill = (page) => page.evaluate(async () => {
  const s = window.trame.store, L = (...t) => ({ type: 'doc', content: t.map((x) => ({ type: 'paragraph', content: [{ type: 'text', text: x }] })) })
  const cell = (t, type = 'tableCell') => ({ type, content: [{ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] }] })
  const table = (rows) => ({ type: 'doc', content: [{ type: 'table', attrs: { cls: 'tr2' }, content: rows.map((r, i) => ({ type: 'tableRow', content: r.map((c) => cell(c, i ? 'tableCell' : 'tableHeader')) })) }] })
  await s.setFolders(['Général', 'Boulot', 'Boulot / Nantes', 'Boulot / Brest'])
  s.create('Boulot / Nantes', 'Machines', table([['Nom', 'Adresse IP'], ['SRV1', '192.168.10.5'], ['NAS-NANTES', '192.168.10.9']]))
  s.create('Boulot / Nantes', 'Sauvegardes', L('NAS-NANTES reçoit SRV1 (192.168.10.5) la nuit'))
  s.create('Boulot / Nantes', 'Visite', L('SRV1 et NAS-NANTES dépoussiérés'))
  s.create('Boulot / Brest', 'Machines', L('SRV1 192.168.20.5', 'SW-BREST 192.168.20.2'))
  s.create('Boulot / Brest', 'Baie', L('SW-BREST port 4, SRV1'))
  s.create('Boulot / Brest', 'Imprimante', L('IMP-BREST 192.168.20.40, SW-BREST'))
  s.create('Général', 'truc', L('NAS-NANTES ne répond plus depuis ce matin'))
  s.create('Général', 'Courses', L('du pain'))
  await s.flush()
})
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 }, colorScheme: 'dark' })).newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  await fill(page)
  const cur = () => page.evaluate(() => { const n = window.trame.current; return n && { folder: n.folder, title: window.trame.store.get(n.id).title } })
  const get = (t) => page.evaluate((x) => { const n = window.trame.store.active.find((y) => y.title === x); return n && { id: n.id, folder: n.folder } }, t)

  // ---- sans projet, rien ne change
  ok(await page.evaluate(() => !document.querySelector('#projets').children.length), 'sans projet : la barre latérale ne change pas')
  await page.click('.note-item:has-text("Courses")')
  ok(!(await page.isVisible('.pj-where')), 'sans projet : rien sous le titre')
  await page.click('#newNote')
  ok((await cur()).folder === 'Général' && await page.evaluate(() => document.activeElement?.id === 'title'), 'sans projet : une nouvelle note va dans le dossier de la note ouverte, curseur dans le titre')
  await page.waitForTimeout(1500)
  ok(!(await page.isVisible('.pj-offer')), 'sans projet : aucun bandeau')
  await page.evaluate(() => window.trame.store.purge(window.trame.current.id))

  // ---- un dossier devient un projet
  await page.evaluate(() => window.trame.showSort('anciennes'))
  await page.waitForSelector('.pj-sec:has-text("Ça ressemble à un projet")')
  ok(await page.locator('.pj-line:has-text("En faire un projet")').count() === 2, 'Trame repère les deux clients dans les anciens dossiers')
  if (SHOT) await page.screenshot({ path: SHOT + '/tri-debut.png' })
  await page.click('.pj-line:has-text("Nantes") .btn')
  await page.waitForSelector('.pj-head h1:has-text("Nantes")')
  await page.waitForSelector('.pj-clues:has-text("NAS-NANTES")')
  if (SHOT) await page.screenshot({ path: SHOT + '/projet.png' })
  ok(true, 'la page du projet dit ce qui le fait reconnaître')
  await page.evaluate(() => window.trame.makeProject('Boulot / Brest'))
  await page.evaluate(() => window.trame.showHome())
  ok(await page.locator('#projets .folder').count() === 3, 'barre latérale : À ranger, Brest, Nantes')
  ok(await page.isVisible('.w-projets'), 'les projets sont sur l’accueil')

  // ---- une note vite écrite
  await page.click('#newNote')
  ok((await cur()).folder === 'À ranger', 'la nouvelle note va dans « À ranger »')
  await page.keyboard.type('NAS-NANTES ne démarre plus, disque HS')
  await page.waitForSelector('.pj-offer:has-text("On dirait Nantes")')
  if (SHOT) await page.screenshot({ path: SHOT + '/bandeau.png' })
  await page.click('.pj-offer .btn:has-text("Pourquoi")'); await page.waitForSelector('.pj-panel .pj-proof'); await page.click('.pj-panel .pj-close')
  await page.click('.pj-offer .btn.primary')
  await page.waitForFunction(() => window.trame.current.folder === 'Boulot / Nantes')
  ok((await cur()).title === 'Panne disque sur NAS-NANTES', 'rangée d’un clic, avec un titre clair')
  // hésiter, écarter, et s'en souvenir
  await page.click('#projets .up')
  await page.evaluate(() => window.trame.showHome())
  await page.click('#newNote'); await page.keyboard.type('SRV1 rame depuis la mise à jour')
  await page.waitForSelector('.pj-offer:has-text("C’est pour qui ?")')
  ok(true, 'SRV1 existe chez les deux : Trame demande')
  await page.evaluate(() => window.trame.showHome())
  await page.click('#newNote'); await page.keyboard.type('voir NAS-NANTES')
  await page.click('.pj-offer .btn:has-text("Pourquoi")'); await page.click('.pj-panel .btn:has-text("Pas là")')
  await page.waitForSelector('.pj-offer:has-text("rien dedans")')
  const left = (await cur(), await page.evaluate(() => window.trame.current.id))
  await page.waitForTimeout(700)

  // ---- trier, fermer Trame, annuler
  await page.evaluate(() => window.trame.showSort('anciennes'))
  await page.waitForSelector('.pj-line:has-text("NAS-NANTES") ins')
  if (SHOT) await page.screenshot({ path: SHOT + '/tri.png' })
  await page.click('.pj-sec:has(h2:has-text("Nantes")) .btn.primary')
  await page.waitForFunction(() => !window.trame.store.active.some((n) => n.title === 'truc'))
  ok((await get('Panne sur NAS-NANTES'))?.folder === 'Boulot / Nantes', 'l’ancienne note « truc » est rangée et porte un titre clair')
  await page.waitForTimeout(500)
  await relock(page)
  ok(await page.locator('#projets .folder').count() === 3, 'Trame rouverte : les projets sont dans le coffre')
  await page.evaluate((id) => window.trame.open(id), left)
  await page.waitForSelector('.pj-offer:has-text("rien dedans")')
  ok(true, 'Trame rouverte : « Pas là » est retenu')
  await page.evaluate(() => window.trame.showSort('anciennes'))
  await page.click('.pj-see:has-text("Annuler ce rangement")')
  await page.waitForFunction(() => window.trame.store.active.some((n) => n.title === 'truc' && n.folder === 'Général'))
  ok(true, 'Trame rouverte : le rangement se défait')

  // ---- le fil reste dans le projet
  await page.evaluate(() => { const a = window.trame; a.open(a.store.active.find((x) => x.title === 'Machines' && x.folder.endsWith('Nantes')).id) })
  await page.click('.editor td:has-text("SRV1")')
  await page.click('.fil-pill')
  await page.waitForSelector('.fil-panel .fil-row')
  if (SHOT) await page.screenshot({ path: SHOT + '/fil.png' })
  const panel = await page.textContent('.fil-panel')
  ok(!/Brest(?! \()/.test(panel.replace('Lier Brest', '')) && panel.includes('existe aussi chez Brest'), 'le fil dit que SRV1 existe chez Brest, et n’y touche pas')
  await page.click('.fil-aside .btn')
  await page.waitForSelector('.fil-panel .fil-tie:has-text("Brest, projet lié")')
  ok(await page.evaluate(() => [...document.querySelectorAll('.fil-panel .fil-row')].some((r) => r.textContent.includes('Une autre machine') && !r.querySelector('input').checked)), 'projets liés : l’autre SRV1 (autre adresse) est décoché')
  await page.keyboard.press('Escape')

  // ---- chercher : mêmes résultats, ceux du projet d'abord
  await page.fill('#q', 'SRV1'); await page.waitForSelector('.pj-grp h4:has-text("Dans Nantes")')
  ok(await page.isVisible('.pj-grp h4:has-text("Projets liés")'), 'recherche : le projet d’abord, puis les projets liés')
  await page.fill('#q', '')
  // renommer : le projet et ses liens suivent
  await page.evaluate(async () => { await window.trame.relocateFolder('Boulot / Nantes', 'Boulot / Mairie') })
  await page.waitForSelector('#projets .folder:has-text("Mairie")')
  ok(await page.isVisible('.pj-sidelinks:has-text("Brest")'), 'dossier renommé : le projet et ses liens suivent')

  // ---- téléphone
  const tel = await (await browser.newContext({ viewport: { width: 393, height: 760 }, isMobile: true, hasTouch: true, colorScheme: 'dark' })).newPage()
  tel.on('pageerror', (e) => errors.push('tél : ' + e.message))
  await tel.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(tel); await fill(tel)
  await tel.evaluate(async () => { const a = window.trame; await a.makeProject('Boulot / Nantes'); await a.makeProject('Boulot / Brest'); a.showSort('anciennes') })
  await tel.waitForSelector('.pj-line ins')
  if (SHOT) await tel.screenshot({ path: SHOT + '/tel-tri.png' })
  const wide = () => tel.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
  ok(!(await wide()), 'téléphone : le tri tient dans l’écran')
  await tel.evaluate(() => { window.trame.showHome(); window.trame.newNote() })
  await tel.waitForFunction(() => document.activeElement?.closest('.editor, .ProseMirror'))
  await tel.keyboard.type('SW-BREST en erreur')
  await tel.waitForSelector('.pj-offer:has-text("On dirait Brest")')
  if (SHOT) await tel.screenshot({ path: SHOT + '/tel-bandeau.png' })
  ok(!(await wide()), 'téléphone : le bandeau tient dans l’écran')
  await tel.tap('.pj-offer .btn.primary')
  await tel.waitForFunction(() => window.trame.current.folder === 'Boulot / Brest')
  ok(true, 'téléphone : rangée d’un toucher')

  // ---- douze clients : la liste des notes garde sa place, sur ordinateur comme au téléphone
  for (const [q, name] of [[page, 'ordinateur'], [tel, 'téléphone']]) {
    await q.evaluate(async () => {
      const a = window.trame, L = Array.from({ length: 12 }, (_, i) => `Clients / Client ${i + 1}`)
      await a.store.setFolders([...a.store.folders, ...L, ...L.map((f) => f + ' / Interventions')])
      for (const f of L) { a.store.create(f + ' / Interventions', 'Visite chez ' + f, { type: 'doc', content: [{ type: 'paragraph' }] }); await a.makeProject(f) }
      a.enter(null)
    })
    if (name === 'téléphone') { await q.evaluate(() => { document.body.dataset.view = 'list' }); await q.waitForSelector('#notes .note-item') }
    for (const height of name === 'ordinateur' ? [860, 812, 600] : [760, 780, 560]) {
      await q.setViewportSize({ width: q.viewportSize().width, height })
      const m = await q.evaluate(() => { const H = (s) => Math.round(document.querySelector(s).clientHeight); return { projets: H('#projets'), dossiers: H('#folders'), notes: H('#notes') } })
      ok(m.notes >= height * 0.2 && m.projets > 100 && m.dossiers > 60, `${name}, ${height} px de haut, 12 projets : chaque liste reste lisible ${JSON.stringify(m)}`)
    }
    await q.locator('#notes .note-item').first().click()
    ok(await q.evaluate(() => !!window.trame.current && !window.trame.atHome), name + ' : une note s’ouvre depuis la liste')
  }
  await page.setViewportSize({ width: 1400, height: 860 })
  await page.evaluate(() => window.trame.enter('Clients / Client 1'))
  ok((await page.locator('#folders .fname').allTextContents()).includes('📁 Interventions'), 'dans un projet, un sous-dossier est montré par son nom, pas par tout son chemin')
  ok(!errors.length, 'aucune erreur de page ' + errors.join(' | '))
  console.log('\nPROJETS OK')
} catch (e) { console.error(e); process.exitCode = 1; if (SHOT) for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: SHOT + '/echec.png' }).catch(() => {}) } finally { await browser.close(); await srv.close() }
process.exit(process.exitCode ?? 0)
