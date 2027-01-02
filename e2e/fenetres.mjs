// Fenêtres séparées (0.3.12) : node e2e/fenetres.mjs (après une fabrication e2e, voir e2e/run.mjs)
// Dans Trame.exe ce sont des fenêtres de l'exe ; ici, de vraies fenêtres du navigateur (platform/windows.ts), avec
// le même code des deux côtés : clé prêtée, enregistrement par la fenêtre principale, verrouillage commun.
import { preview } from 'vite'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } })
const errors = []
ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(`${p.url()} : ${e.message}`)))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const texte = (p) => p.evaluate(() => document.querySelector('.ProseMirror')?.textContent ?? '')
const a = await ctx.newPage()
const item = (t) => a.locator('.note-item', { hasText: t })
const enBase = (id) => a.evaluate(async (x) => { const t = window.trame; await t.store.reload([x]); return JSON.stringify(t.store.get(x).doc) }, id)
const pret = (p) => p.waitForSelector('body.solo .ProseMirror', { timeout: 15000 })
async function detacher(titre) {
  const [w] = await Promise.all([ctx.waitForEvent('page'), (async () => {
    await item(titre).click({ button: 'right' })
    await a.click('.ctxmenu button:has-text("Ouvrir dans une nouvelle fenêtre")')
  })()])
  await pret(w)
  await w.waitForFunction((t) => document.querySelector('#title')?.value === t, titre)
  return w
}
try {
  await a.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(a)
  const ids = await a.evaluate(async () => {
    const t = window.trame, out = {}
    for (const n of ['Plan VLAN', 'Commandes', 'Troisième']) out[n] = t.store.create('Général', n, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Texte de ' + n }] }] }).id
    await t.store.flush(); t.open(out['Plan VLAN'])
    return out
  })

  // ---- ouvrir : bouton ⧉ de la note ouverte, puis clic droit
  const [w1] = await Promise.all([ctx.waitForEvent('page'), a.click('#detachBtn')])
  await pret(w1)
  ok((await texte(w1)).includes('Texte de Plan VLAN'), 'le bouton ⧉ ouvre la note dans sa fenêtre')
  ok(await w1.title() === 'Plan VLAN · Trame', 'le titre de la fenêtre est celui de la note')
  ok(!(await w1.isVisible('.side')) && await w1.isVisible('#toolbar') && await w1.isVisible('#backBtnMain'), 'la note et sa barre d’outils, sans la liste')
  ok(await a.evaluate(() => window.trame.current === null), 'la note n’est plus ouverte dans la fenêtre principale')
  await item('Plan VLAN').locator('.win-mark').waitFor()
  ok(true, 'la liste marque la note ouverte à part')
  const w2 = await detacher('Commandes')
  ok(true, 'le clic droit ouvre une deuxième note')

  // ---- une seule fois : la redemander ramène sa fenêtre
  const avant = ctx.pages().length
  await item('Plan VLAN').click()
  await a.evaluate((id) => window.trame.windows.detach(id), ids['Plan VLAN'])
  await a.waitForTimeout(300)
  ok(ctx.pages().length === avant && await a.evaluate(() => window.trame.current === null), 'redemander la note n’en ouvre pas une deuxième')

  // ---- écrire : enregistré par la fenêtre principale, visible partout, curseur gardé
  await w1.bringToFront()
  await w1.click('.ProseMirror p'); await w1.keyboard.press('End')
  await w1.keyboard.type(' et la suite', { delay: 30 })
  await w1.waitForFunction(() => !window.trame.store.isDirty() && document.querySelector('#status').textContent.includes('Enregistré'))
  await w1.waitForTimeout(500) // l'écho de l'enregistrement est passé
  await w1.keyboard.type(' sans saut')
  await w1.waitForFunction(() => document.querySelector('.ProseMirror').textContent.endsWith('et la suite sans saut'))
  await w1.waitForFunction(() => !window.trame.editTimer && !window.trame.store.isDirty())
  ok((await enBase(ids['Plan VLAN'])).includes('et la suite sans saut'), 'le texte est rangé, et le curseur n’a pas bougé')
  ok(await a.evaluate((id) => window.trame.store.versions(id).then((v) => v.length), ids['Plan VLAN']) === 1, 'une seule version (avant modification)')
  await w1.fill('#title', 'Plan VLAN du siège')
  await item('Plan VLAN du siège').waitFor()
  ok(await w1.title() === 'Plan VLAN du siège · Trame', 'le nouveau titre arrive dans la liste et sur la fenêtre')

  // une modification faite dans la principale (épingle) arrive dans la fenêtre sans toucher au texte
  await item('Plan VLAN du siège').click({ button: 'right' }); await a.click('.ctxmenu button:has-text("Épingler")')
  await w1.waitForFunction((id) => window.trame.store.get(id).pinned, ids['Plan VLAN'])
  ok((await texte(w1)).endsWith('sans saut'), 'épingler depuis la liste ne touche pas au texte')

  // image collée : rangée dans le magasin de fichiers par la fenêtre principale
  await w2.evaluate(() => {
    const c = document.createElement('canvas'); c.width = c.height = 300; const g = c.getContext('2d')
    const d = g.createImageData(300, 300); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : Math.random() * 255
    g.putImageData(d, 0, 0)
    window.trame.editor.commands.insertContent({ type: 'image', attrs: { src: c.toDataURL('image/png') } })
  })
  await w2.waitForFunction(() => !window.trame.editTimer && !window.trame.store.isDirty())
  const doc2 = await enBase(ids.Commandes)
  ok(!doc2.includes('data:image') && /"src":"asset:/.test(doc2), 'une image est rangée à part, pas dans le texte')

  // ---- fenêtre étroite : toujours la présentation d'ordinateur
  await w1.setViewportSize({ width: 520, height: 600 })
  ok(await w1.isVisible('#toolbar') && await w1.isVisible('#noteFolder') && await w1.isVisible('#shareBtn') && await w1.isVisible('#backBtnMain'), 'à 520 px : barre d’outils et boutons toujours là')
  ok(await w1.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'rien ne déborde à 520 px')
  await w1.setViewportSize({ width: 860, height: 800 })

  // ---- verrouillage : tout se verrouille, ce qui vient d'être tapé est rangé, un seul déverrouillage
  // une pause après le clic : l'éditeur repose le curseur 20 ms après avoir reçu le focus, « Début » pressé avant serait annulé
  await w2.click('.ProseMirror p'); await w2.waitForTimeout(150); await w2.keyboard.press('Home'); await w2.keyboard.type('Juste avant : ')
  await w2.keyboard.press('Control+l')
  await a.waitForSelector('#lockScreen'); 
  for (const w of [w1, w2]) await w.waitForSelector('#lockScreen h2:has-text("Trame est verrouillée")')
  ok(true, 'verrouiller depuis une note verrouille toutes les fenêtres')
  for (const w of [w1, w2]) ok(await w.title() === 'Trame' && !(await w.content()).includes('Plan VLAN'), 'fenêtre verrouillée : ni titre ni texte de note')
  await a.fill('#lockScreen input[type=password]', MDP); await a.click('#lockScreen .btn.primary')
  for (const w of [w1, w2]) { await pret(w); await w.waitForFunction(() => window.trame.current) }
  ok((await texte(w2)).includes('Juste avant : Texte de Commandes') && await w1.inputValue('#title') === 'Plan VLAN du siège', 'un seul déverrouillage : chaque note revient dans sa fenêtre, rien de perdu')
  await a.waitForSelector('.win-mark')
  ok(await a.locator('.win-mark').count() === 2, 'la liste les marque toujours')

  // ---- la fenêtre principale ne répond plus : rien n'est perdu, renvoyé dès qu'elle revient
  await a.evaluate(() => { window.trame.windows.loaded = false })
  await w1.click('.ProseMirror p'); await w1.keyboard.press('End'); await w1.keyboard.type(' coupure')
  await w1.waitForSelector('#status.error', { timeout: 5000 })
  await a.evaluate(() => { window.trame.windows.loaded = true })
  await w1.waitForFunction(() => !window.trame.store.isDirty(), null, { timeout: 8000 })
  ok((await enBase(ids['Plan VLAN'])).includes('coupure'), 'enregistrement refusé : signalé, puis renvoyé tout seul')

  // ---- autre note depuis une fenêtre : ouverte dans la principale
  await w1.evaluate((id) => window.trame.open(id), ids['Troisième'])
  await a.waitForFunction((id) => window.trame.current?.id === id, ids['Troisième'])
  ok(await w1.evaluate((id) => window.trame.current.id === id, ids['Plan VLAN']), 'un lien vers une autre note l’ouvre dans la fenêtre principale')

  // ---- partager : la fenêtre de partage s'ouvre dans la principale, sur la bonne note
  await w1.click('#shareBtn')
  await a.waitForSelector('.dlg'); ok((await a.textContent('.dlg')).includes('Plan VLAN du siège'), 'partager se fait dans la fenêtre principale')
  await a.keyboard.press('Escape'); await a.waitForSelector('.dlg', { state: 'detached' })

  // ---- ramener, fermer, corbeille
  await w1.click('.ProseMirror p'); await w1.keyboard.press('End'); await w1.keyboard.type(' fin')
  await Promise.all([w1.waitForEvent('close'), w1.click('#backBtnMain')])
  await a.waitForFunction((id) => window.trame.current?.id === id, ids['Plan VLAN'])
  ok((await texte(a)).endsWith('coupure fin'), '« Ramener dans Trame » ferme la fenêtre et rouvre la note, à jour')
  await Promise.all([w2.waitForEvent('close'), (async () => { await item('Commandes').click({ button: 'right' }); await a.click('.ctxmenu button:has-text("corbeille")') })()])
  ok(await a.evaluate((id) => !!window.trame.store.get(id).trashed && window.trame.current?.id !== id, ids.Commandes), 'mettre la note à la corbeille ferme sa fenêtre')
  await a.click('#toast .toast-act')
  await a.waitForFunction((id) => !window.trame.store.get(id).trashed, ids.Commandes)
  ok(true, '« Annuler » la remet')
  const w3 = await detacher('Troisième')
  await w3.close()
  await a.waitForFunction(() => !document.querySelector('.win-mark'))
  await item('Troisième').click()
  ok(await a.evaluate((id) => window.trame.current?.id === id, ids['Troisième']), 'fenêtre fermée : la note se rouvre dans la liste')

  // ---- tout fermer (quitter, mise à jour) enregistre d'abord ; rien ne revient au lancement suivant
  const w4 = await detacher('Commandes')
  await w4.click('.ProseMirror p'); await w4.keyboard.press('End'); await w4.keyboard.type(' dernier mot')
  await Promise.all([w4.waitForEvent('close'), a.evaluate(() => window.trame.closeWindows())])
  ok((await enBase(ids.Commandes)).includes('dernier mot'), 'fermer toutes les fenêtres enregistre d’abord')
  const n = ctx.pages().length
  await a.reload(); await ouvrirCoffre(a)
  ok(ctx.pages().length === n && await a.evaluate(() => window.trame.windows.size === 0), 'au lancement suivant, aucune fenêtre ne revient toute seule')
  if (errors.length) throw new Error('Erreurs de page :\n' + errors.join('\n'))
  console.log('Fenêtres séparées : tout est bon')
} catch (e) {
  console.error(e); if (errors.length) console.error(errors)
  process.exitCode = 1
} finally {
  await browser.close(); await new Promise((r) => srv.httpServer.close(r)); process.exit()
}
