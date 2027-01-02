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
  await p.click('.tb-ctx button[title^="Tout ce que ce tableau"]')
  await p.locator('.ctxmenu button', { hasText: 'Centrer le tableau dans la page' }).click()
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
  // c'est l'utilisateur qui choisit : décocher {nom}, le choix est retenu dans la note
  await p.click('.dlg .cm-picks-wrap summary')
  await p.uncheck('.dlg .cm-pick:has-text("{nom}") input')
  ok((await p.$$('.dlg .cm-form input')).length === 2, '{nom} décochée : plus que 2 champs')
  ok((await p.textContent('.dlg .cm-out')).includes('description {nom}'), '{nom} gardée telle quelle')
  await p.check('.dlg .cm-pick:has-text("{nom}") input')
  await p.fill('.dlg .cm-form label:has-text("nom") input', 'Téléphones')
  await p.click('.dlg .dlg-btns .primary')
  await p.waitForSelector('#toast.on')
  ok(/copiée|Copie impossible/.test(await p.textContent('#toast')), 'copie demandée')
  // « { } Variable » : un mot choisi dans le bloc devient une variable
  await p.dblclick('.ProseMirror .codeblock code >> text=switchport', { position: { x: 20, y: 5 } })
  await p.hover('.ProseMirror .codeblock')
  await p.click('.cb-var')
  await p.waitForSelector('.dlg:has-text("Nouvelle variable")')
  await p.fill('.dlg .dlg-in', 'mode')
  await p.click('.dlg .dlg-btns .primary')
  await p.hover('.ProseMirror .codeblock')
  await p.click('.cb-gen')
  await p.waitForSelector('.dlg:has-text("Générer la commande")')
  ok((await p.$$('.dlg .cm-form input')).length === 4, 'le mot choisi est devenu un 4e champ')
  await p.click('.dlg .cm-picks-wrap summary')
  await p.screenshot({ path: `${SHOTS}/out-v0310-2b-generer-choix.png` })
  ok(await p.evaluate(() => window.trame.editor.getHTML().includes('data-vars')), 'choix gardé dans la note')
  await p.click('.dlg .dlg-btns .btn:not(.primary)')

  // ---------- apparence : thèmes tout prêts, zone par zone, mes thèmes
  const bgOf = (sel) => p.$eval(sel, (x) => getComputedStyle(x).backgroundColor)
  await reglage(p, '#themeBtn')
  await p.waitForSelector('.ap-grid').catch(async (e) => { await p.screenshot({ path: `${SHOTS}/out-v0310-erreur.png` }); throw e })
  await p.click('.ap-th[title="Thème Forêt"]')
  ok(await bgOf('.side') === 'rgb(31, 43, 37)', 'thème « Forêt » : barre de gauche sombre')
  ok(await p.$eval('.side', (x) => getComputedStyle(x).color) === 'rgb(238, 240, 247)', 'texte lisible sur la barre sombre')
  await p.click('.dlg .ap-t[title="Fond des notes : quadrillage"]')
  ok((await p.$eval('#scroll', (x) => getComputedStyle(x).backgroundImage)).includes('gradient'), 'texture « Quadrillage » sur les notes, depuis la fenêtre')
  await p.screenshot({ path: `${SHOTS}/out-v0310-3-apparence.png` })
  await p.click('.dlg .ap-t[title="Fond des notes : courbes de niveau"]')
  const bg1 = await p.$eval('#scroll', (x) => getComputedStyle(x).backgroundSize)
  await p.$eval('.dlg .ap-tune input[aria-label="Taille du motif des notes"]', (r) => { r.value = '200'; r.dispatchEvent(new Event('input')) })
  const bg2 = await p.$eval('#scroll', (x) => getComputedStyle(x).backgroundSize)
  ok((await p.$eval('#scroll', (x) => getComputedStyle(x).backgroundImage)).includes('url(') && bg1 !== bg2, 'texture « Courbes de niveau » + curseur Taille')
  await p.click('.dlg .ap-t[title="Fond des notes : uni"]')
  await p.click('.ap-actions button:has-text("Régler zone par zone")')
  await p.waitForSelector('.ze')
  await p.click('.side', { position: { x: 150, y: 600 } })
  ok(await p.textContent('.ze h3') === 'Barre de gauche', 'clic dans la barre de gauche : zone choisie')
  await p.click('.ze button[title="Fond : Couleur"]')
  await p.click('.ze button[title="Sable"]')
  ok(await bgOf('.side') === 'rgb(235, 227, 211)', 'barre de gauche en « Sable »')
  await p.click('.topbar', { position: { x: 500, y: 20 } })
  ok(await p.textContent('.ze h3') === 'Barre du haut', 'clic dans la barre du haut : zone choisie (sans rien déclencher)')
  await p.click('.ze button[title="Fond : Comme à gauche"]')
  ok(await bgOf('.topbar') === 'rgb(235, 227, 211)', 'barre du haut assortie à la barre de gauche')
  await p.click('.ze-zones button:has-text("Fenêtres et menus")')
  await p.click('.ze button[title="Fond : Couleur"]')
  await p.click('.ze button[title="Coquille"]')
  await p.click('.ze button[title="Couleur du texte : Choisir"]')
  await p.click('.ze button[title="Gris clair"]')
  ok(await p.isVisible('.ze .ze-bad'), 'alerte « peu lisible »')
  await p.click('.ze button[title="Couleur du texte : Automatique"]')
  await p.screenshot({ path: `${SHOTS}/out-v0310-3b-zones.png` })
  await p.click('.ze-foot button:has-text("Enregistrer comme thème")')
  await p.fill('.dlg:has-text("Enregistrer comme thème") .dlg-in', 'Sable et forêt')
  await p.click('.dlg:has-text("Enregistrer comme thème") .dlg-btns .primary')
  await p.click('.ze-foot button:has-text("Terminé")')
  ok(!(await p.$('.ze')), 'panneau fermé')
  await reglage(p, '#themeBtn')
  await p.waitForSelector('.ap-mine')
  await p.click('.ap-actions button:has-text("Revenir au thème")')
  await p.click('.dlg:has-text("Revenir au thème d’origine ?") .dlg-btns .primary')
  await p.waitForTimeout(150)
  ok(await bgOf('.side') !== 'rgb(235, 227, 211)', 'thème d’origine remis')
  await p.click('.ap-th[title="Remettre « Sable et forêt »"]')
  ok(await bgOf('.side') === 'rgb(235, 227, 211)', 'mon thème remis en un clic')
  await p.screenshot({ path: `${SHOTS}/out-v0310-3c-mes-themes.png` })
  await p.click('.dlg .dlg-btns .btn')
  await p.screenshot({ path: `${SHOTS}/out-v0310-3d-appli.png` })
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
  // 0.3.20 : pendant ce temps, aucun raccourci ne crée ni ne modifie de note. Le raccourci part de la page dès que la
  // fenêtre d'avancement apparaît : envoyé d'ici, il arrivait parfois après la fin (petit coffre), où il est permis
  await p.evaluate(() => {
    window.__rk = 0; window.__touche = null
    new MutationObserver(() => {
      if (!document.querySelector('.rk-prog .rk-step')) return
      if (!window.__rk++) {
        const e = new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', ctrlKey: true, altKey: true, bubbles: true, cancelable: true })
        const avant = window.trame.store.notes.size
        document.activeElement.dispatchEvent(e)
        window.__touche = { retenue: e.defaultPrevented, creees: window.trame.store.notes.size - avant }
      }
    }).observe(document.body, { childList: true, subtree: true })
  })
  const count = await p.evaluate(() => window.trame.store.notes.size)
  await p.click('.dlg .dlg-btns .primary')
  await p.waitForSelector('.dlg code.recovery', { timeout: 60000 })
  const touche = await p.evaluate(() => window.__touche)
  ok(touche?.retenue && touche.creees === 0, 'le raccourci est parti pendant le changement des clés, et il est retenu')
  ok((await p.evaluate(() => window.trame.store.notes.size)) === count, 'Ctrl+Alt+N ne fait rien pendant le changement des clés')
  ok(await p.evaluate(() => window.__rk > 0), 'fenêtre d’avancement pendant le changement des clés')
  await p.screenshot({ path: `${SHOTS}/out-v0310-6-cles-ok.png` })
  ok(await p.$eval('.dlg .dlg-btns .primary', (b) => b.disabled), '« Je l’ai rangée » inactif tant que la case n’est pas cochée')
  ok(await p.$$eval('.dlg .rk-box button', (bs) => bs.map((b) => b.textContent).join()).then((t) => /Copier/.test(t) && /Imprimer/.test(t) && /Enregistrer/.test(t)), 'Copier, Imprimer, Enregistrer près de la clé')
  const groups = await p.$$eval('.dlg code.recovery .rg', (gs) => gs.map((g) => g.getBoundingClientRect()).every((r) => r.height < 40))
  ok(groups, 'clé jamais coupée au milieu d’un groupe')
  await p.click('.dlg .lock-check input')
  await p.click('.dlg .dlg-btns .primary')
  const after = await p.evaluate(async () => (await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => { const g = q.result.transaction('meta').objectStore('meta').get('vault'); g.onsuccess = () => r(g.result) } })))
  ok(after.id !== before && after.from === before, 'nouveau coffre (nouvel identifiant, ancien noté)')
  const pending = await p.evaluate(async () => (await new Promise((r) => { const q = indexedDB.open('trame'); q.onsuccess = () => { const g = q.result.transaction('meta').objectStore('meta').get('rec:pending'); g.onsuccess = () => r(g.result) } })))
  ok(pending === undefined, 'clé de secours montrée puis oubliée')
  await p.reload()
  await ouvrirCoffre(p)
  await p.click('.side >> text=Switch du 2e étage')
  await p.waitForTimeout(400)
  ok((await p.textContent('.editor')).includes('192.168.10.0/24'), 'rouvert avec le même mot de passe, note intacte')
  ok(!errors.length, 'aucune erreur JavaScript ' + errors.join(' | '))
} finally {
  await b.close(); srv.httpServer.close()
}
