// Essai de bout en bout : barre latérale repliable / élargissable et explorateur pleine page.
// node e2e/explorateur.mjs (après npm run build)
import { preview } from 'vite'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  // quelques notes dans deux dossiers
  await page.evaluate(async () => {
    const s = window.trame.store
    await s.setFolders(['Général', 'Réseau', 'Système'])
    const p = (t) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })
    s.create('Réseau', 'VLAN et trunk', p('switchport mode trunk sur le port 24'))
    s.create('Réseau', 'OSPF', p('router ospf 1 area 0'))
    s.create('Système', 'Active Directory', p('création des comptes utilisateurs'))
    s.create('Général', 'Idées', p('liste de choses à voir'))
    await s.flush()
  })
  await page.waitForSelector('.note-item:has-text("OSPF")')

  // ---- barre latérale
  await page.click('#sideTog')
  ok(!(await page.isVisible('.side')) && await page.isVisible('#sideOpen'), '⟨⟨ masque la barre latérale, ⟩⟩ apparaît au bord')
  await page.reload()
  await page.fill('#lockScreen input[type=password]', MDP); await page.click('#lockScreen .btn.primary')
  await page.waitForSelector('#sideOpen', { state: 'visible', timeout: 60000 })
  ok(!(await page.isVisible('.side')), 'barre masquée retenue après rechargement')
  await page.click('#sideOpen')
  ok(await page.isVisible('.side'), '⟩⟩ la remet')
  await page.keyboard.press('Control+Backquote')
  ok(!(await page.isVisible('.side')), 'Ctrl+² masque')
  await page.keyboard.press('Control+Backquote')
  ok(await page.isVisible('.side'), 'Ctrl+² remet')
  const g = await page.locator('#sgrip').boundingBox()
  await page.mouse.move(g.x + 4, g.y + 300); await page.mouse.down(); await page.mouse.move(g.x + 204, g.y + 300, { steps: 5 }); await page.mouse.up()
  const w = (await page.locator('.side').boundingBox()).width
  ok(w > 450, `poignée : barre élargie (${Math.round(w)} px)`)

  // ---- explorateur
  await page.click('#xpBtn')
  await page.waitForSelector('.xp .xcard')
  ok(await page.locator('.xp .xcard').count() === 4 && await page.locator('.xp .xfold').count() === 3, '🗂 : 4 cartes et 3 dossiers en pleine page')
  await page.screenshot({ path: 'e2e/out-xp-1-cartes.png' })
  await page.fill('#xpQ', 'ospf')
  await page.waitForTimeout(150)
  ok(await page.locator('.xp .xcard').count() === 1, 'filtre : « ospf » → 1 note')
  await page.fill('#xpQ', '')
  await page.click('.xp-tree .xf:has-text("Réseau")')
  ok(await page.locator('.xp .xcard').count() === 2, 'dossier Réseau : 2 notes')
  await page.click('#xpList')
  ok(await page.locator('.xp-list tr.xr').count() === 2, 'vue en liste')
  await page.click('.xp-list tr.xr:has-text("OSPF")')
  await page.waitForSelector('.xp-prev .pvb:has-text("router ospf")')
  ok(true, 'clic : aperçu de la note')
  // glisser OSPF vers Système
  await page.dragAndDrop('.xp-list tr.xr:has-text("OSPF")', '.xp-tree .xf:has-text("Système")')
  await page.waitForFunction(() => [...window.trame.store.notes.values()].find((n) => n.title === 'OSPF')?.folder === 'Système')
  ok(true, 'glisser une note sur un dossier : déplacée')
  await page.click('.xp-tree .xf:has-text("Toutes")')
  await page.click('#xpGrid')
  await page.click('.xcard:has-text("VLAN")')
  await page.click('.xcard:has-text("Idées")', { modifiers: ['Control'] })
  ok(await page.isVisible('#xpSel:has-text("2 sélectionnées")'), 'Ctrl+clic : sélection multiple')
  await page.click('#xpSel [data-act="pin"]')
  await page.waitForFunction(() => [...window.trame.store.notes.values()].filter((n) => n.pinned).length === 2)
  ok(true, 'épingler la sélection')
  await page.screenshot({ path: 'e2e/out-xp-2-selection.png' })
  await page.click('.xcard:has-text("Active Directory")')
  await page.keyboard.press('Enter')
  ok(!(await page.isVisible('.xp')) && (await page.inputValue('#title')) === 'Active Directory', 'Entrée : la note s’ouvre, l’explorateur se ferme')
  await page.keyboard.press('Alt+KeyE')
  // l'explorateur se charge à la demande : on attend qu'il soit là (sous charge, il met plus d'un instant)
  ok(await page.waitForSelector('.xp', { timeout: 10000 }).then(() => true, () => false), 'Alt+E ouvre')
  await page.keyboard.press('Escape')
  ok(!(await page.isVisible('.xp')), 'Échap ferme')
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) { console.error(e); console.error(errors); await page.screenshot({ path: 'e2e/out-xp-ERREUR.png' }); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
