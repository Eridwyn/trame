// Nouveautés 0.3.10 dans l'appli construite : poubelle rouge + Ctrl+Maj+Suppr (annulable), tableau centré,
// « ▶ Générer » sur un bloc de commande, fond et couleur du texte, « Changer toutes les clés » (puis réouverture
// avec le même mot de passe). node e2e/v0310.mjs (après build)
import { preview } from 'vite'
import { ouvrirCoffre, MDP, reglage } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const SHOTS = process.env.SHOTS ?? 'e2e'
const html = '<h2>Adressage</h2><table><tbody><tr><th><p>VLAN</p></th><th><p>Réseau</p></th></tr><tr><td><p>10</p></td><td><p>192.168.10.0/24</p></td></tr></tbody></table>' +
  '<pre><code>interface {interface=Gi0/1}\n switchport access vlan {vlan}\n description {nom}</code></pre><p>fin</p>'
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.click('#newNote')
  await p.fill('#title', 'Switch du 2e étage')
  await p.click('.editor')
  await p.evaluate((html) => {
    const dt = new DataTransfer(); dt.setData('text/html', html); dt.setData('text/plain', 'x')
    document.querySelector('.editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, html)
  await p.waitForSelector('.ProseMirror table')

  // ---------- poubelle rouge
  const red = await p.$eval('#delBtn', (x) => ({ bg: getComputedStyle(x).backgroundColor, text: x.textContent }))
  ok(red.bg === 'rgb(198, 40, 40)' && red.text.includes('Supprimer'), `bouton Supprimer rouge (${red.bg})`)

  // ---------- tableau centré
  await p.click('.ProseMirror td >> text=192.168.10.0/24')
  await p.click('.tb-ctx button:has-text("Centrer")')
  await p.waitForTimeout(200)
  const pos = await p.evaluate(() => {
    const t = document.querySelector('.ProseMirror table').getBoundingClientRect(), w = document.querySelector('.ProseMirror .tableWrapper').getBoundingClientRect()
    return { left: Math.round(t.left - w.left), right: Math.round(w.right - t.right), align: document.querySelector('.ProseMirror table').dataset.align }
  })
  ok(pos.align === 'center' && pos.left > 50 && Math.abs(pos.left - pos.right) <= 2, `tableau centré (${pos.left} px / ${pos.right} px)`)
  await p.screenshot({ path: `${SHOTS}/out-v0310-1-poubelle-tableau.png` })

  // ---------- ▶ Générer
  await p.hover('.ProseMirror .codeblock')
  ok(await p.isVisible('.cb-gen'), 'bouton « ▶ Générer » sur le bloc à variables')
  await p.click('.cb-gen')
  await p.waitForSelector('.dlg:has-text("Générer la commande")')
  const fields = await p.$$('.dlg .cm-form input')
  ok(fields.length === 3, '3 champs : interface, vlan, nom')
  await fields[1].fill('20'); await fields[2].fill('Téléphones')
  const out = await p.textContent('.dlg .cm-out')
  ok(out === 'interface Gi0/1\n switchport access vlan 20\n description Téléphones', 'commande complète en direct')
  await p.screenshot({ path: `${SHOTS}/out-v0310-2-generer.png` })
  await p.click('.dlg .dlg-btns .primary')
  await p.waitForSelector('#toast.on')
  ok(/copiée|Copie impossible/.test(await p.textContent('#toast')), 'copie demandée')

  // ---------- fond et couleur du texte
  await reglage(p, '#themeBtn')
  await p.waitForSelector('.bd-pick').catch(async (e) => { await p.screenshot({ path: `${SHOTS}/out-v0310-erreur.png` }); throw e })
  await p.click('.bd-pick button:has-text("Dégradé")')
  await p.click('.bd-pick button[title="Dégradé Lagon"]')
  const bg = await p.$eval('#scroll', (x) => getComputedStyle(x).backgroundImage)
  ok(bg.includes('linear-gradient'), 'fond en dégradé sur la zone des notes')
  await p.screenshot({ path: `${SHOTS}/out-v0310-3-fond.png` })
  await p.click('.bd-pick button:has-text("Texture")')
  await p.click('.bd-pick button[title="Texture : Quadrillage"]')
  await p.screenshot({ path: `${SHOTS}/out-v0310-3b-texture.png` })
  // barre de gauche en « Sapin », texte clair automatique ; barre du haut assortie
  await p.click('.bd-zones button:has-text("Barre de gauche")')
  await p.click('.bd-pick button[title="Barre de gauche : couleur"]')
  await p.click('.bd-pick button[title="Sapin"]')
  const side = await p.$eval('.side', (x) => ({ bg: getComputedStyle(x).backgroundColor, text: getComputedStyle(x).color }))
  ok(side.bg === 'rgb(29, 107, 58)' && side.text === 'rgb(238, 240, 247)', `barre de gauche colorée, texte lisible (${side.bg} / ${side.text})`)
  await p.click('.bd-zones button:has-text("Barre du haut")')
  await p.click('.bd-pick button[title="Barre du haut : comme à gauche"]')
  ok(await p.$eval('.topbar', (x) => getComputedStyle(x).backgroundColor) === 'rgb(29, 107, 58)', 'barre du haut assortie à la barre de gauche')
  // fenêtres : couleur, et alerte si le texte choisi se lit mal
  await p.click('.bd-zones button:has-text("Fenêtres et menus")')
  await p.click('.bd-pick button[title="Fenêtres et menus : couleur"]')
  await p.click('.bd-pick button[title="Crème"]')
  await p.click('.bd-pick button[title="Gris clair"]')
  ok(await p.isVisible('.bd-pick .warn-text'), 'alerte « texte peu lisible »')
  await p.click('.bd-pick button[title^="Couleur du thème, ou la plus lisible"]')
  await p.screenshot({ path: `${SHOTS}/out-v0310-3d-zones.png` })
  // Mes thèmes : enregistrer, revenir à l'origine, remettre
  await p.click('.mt-pick button:has-text("Enregistrer ce mélange")')
  await p.fill('.dlg:has-text("Enregistrer ce thème") .dlg-in', 'Forêt')
  await p.click('.dlg:has-text("Enregistrer ce thème") .dlg-btns .primary')
  await p.waitForSelector('.mt-item button:has-text("Forêt")')
  await p.click('.mt-pick button:has-text("Revenir au thème")')
  await p.click('.dlg:has-text("Revenir au thème d’origine ?") .dlg-btns .primary')
  await p.waitForTimeout(150)
  ok(await p.$eval('.side', (x) => getComputedStyle(x).backgroundColor) !== 'rgb(29, 107, 58)', 'thème d’origine remis')
  await p.click('.mt-item button:has-text("Forêt")')
  ok(await p.$eval('.side', (x) => getComputedStyle(x).backgroundColor) === 'rgb(29, 107, 58)', 'thème « Forêt » remis en un clic')
  await p.screenshot({ path: `${SHOTS}/out-v0310-3e-mes-themes.png` })
  await p.click('.dlg .dlg-btns .btn')
  await p.screenshot({ path: `${SHOTS}/out-v0310-3c-note-texture.png` })
  await p.screenshot({ path: `${SHOTS}/out-v0310-3f-appli.png` })
  await p.evaluate(() => { localStorage.removeItem('trame-look'); localStorage.removeItem('trame-fond') })

  // ---------- Ctrl+Maj+Suppr, confirmation, puis annulation
  await p.click('.ProseMirror p >> text=fin')
  await p.keyboard.press('Control+Shift+Delete')
  await p.waitForSelector('.dlg:has-text("Supprimer cette note")')
  await p.screenshot({ path: `${SHOTS}/out-v0310-4-supprimer.png` })
  await p.click('.dlg .dlg-btns .danger')
  await p.waitForSelector('#toast.on:has-text("corbeille")')
  await p.click('#toast .toast-act')
  await p.waitForTimeout(300)
  ok((await p.inputValue('#title')) === 'Switch du 2e étage', 'note supprimée au clavier puis restaurée')

  // ---------- Changer toutes les clés
  const before = await p.evaluate(async () => (await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => { const g = q.result.transaction('meta').objectStore('meta').get('vault'); g.onsuccess = () => r(g.result.id) } })))
  await reglage(p, '#vaultBtn')
  await p.click('.dlg button:has-text("Changer toutes les clés")')
  await p.waitForSelector('.dlg:has-text("rechiffre tout ton coffre")')
  await p.fill('.dlg .rotate-keys input[type=password]', MDP)
  await p.screenshot({ path: `${SHOTS}/out-v0310-5-cles.png` })
  await p.click('.dlg .dlg-btns .primary')
  await p.waitForSelector('.dlg code.recovery', { timeout: 60000 })
  await p.screenshot({ path: `${SHOTS}/out-v0310-6-cles-ok.png` })
  await p.click('.dlg .dlg-btns .primary')
  const after = await p.evaluate(async () => (await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => { const g = q.result.transaction('meta').objectStore('meta').get('vault'); g.onsuccess = () => r(g.result) } })))
  ok(after.id !== before && after.from === before, 'nouveau coffre (nouvel identifiant, ancien noté)')
  await p.reload()
  await ouvrirCoffre(p)
  await p.click('.side >> text=Switch du 2e étage')
  await p.waitForTimeout(400)
  ok((await p.textContent('.editor')).includes('192.168.10.0/24'), 'rouvert avec le même mot de passe, note intacte')
  ok(!errors.length, 'aucune erreur JavaScript ' + errors.join(' | '))
} finally {
  await b.close(); srv.httpServer.close()
}
