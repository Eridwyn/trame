// Essai de bout en bout : fenêtres « Partager », « Capturer », « Mot de passe du partage » (clavier, focus),
// palettes de couleur (téléphone, clavier), bandeau d'arrêt de synchro, toast « Annuler », puis axe-core.
// node e2e/interface.mjs (après npm run build). axe-core : paquet installé, sinon AXE_PATH=…/axe.min.js
import { preview } from 'vite'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const require = createRequire(import.meta.url)
let AXE = process.env.AXE_PATH
try { AXE ||= require.resolve('axe-core/axe.min.js') } catch { /* pas installé */ }
if (AXE && !existsSync(AXE)) AXE = undefined

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, bypassCSP: true }) // bypassCSP : injecter axe-core
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const active = (p = page) => p.evaluate(() => { const a = document.activeElement; return a ? (a.id ? '#' + a.id : a.tagName + (a.textContent ? ' « ' + a.textContent.trim().slice(0, 30) + ' »' : '')) : '' })
const focusIn = (sel, p = page) => p.evaluate((s) => !!document.activeElement?.closest(s), sel)
const axeRes = []
async function axe(name, p = page, include) {
  if (!AXE) return
  if (!(await p.evaluate(() => !!window.axe))) await p.addScriptTag({ path: AXE })
  const r = await p.evaluate(async (inc) => {
    const res = await window.axe.run(inc ? { include: [inc] } : document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] })
    return res.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length}) : ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`)
  }, include)
  axeRes.push([name, r])
}
/** Tab n fois : le focus doit rester dans `sel`. */
async function tabsStayIn(sel, n, back = false) {
  for (let i = 0; i < n; i++) {
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab')
    if (!(await focusIn(sel))) return `sorti au Tab n° ${i + 1} : ${await active()}`
  }
  return ''
}

try {
  await page.goto(`http://localhost:${PORT}/`)
  await page.waitForSelector('#lockScreen')
  await axe('écran d’accueil du coffre')
  await ouvrirCoffre(page)
  // audit 0.3.8 v4 (interface M3) : à la souris et au clavier, le raccourci reste affiché
  ok((await page.evaluate(() => document.getElementById('paletteBtn').innerText)).includes('Ctrl+K'), 'grand écran, souris : bouton « ⌘ Ctrl+K »')
  await page.click('#newNote'); await page.fill('#title', 'Cours VLAN'); await page.click('.editor')
  await page.keyboard.type('Les VLAN séparent les réseaux.')
  await page.waitForTimeout(500)
  await axe('écran principal')

  // ---------------------------------------------------------------- Partager
  await page.focus('#shareBtn'); await page.keyboard.press('Enter')
  await page.waitForSelector('.dlg.share')
  const sh = await page.evaluate(() => { const b = document.querySelector('.dlg.share'); return { role: b.getAttribute('role'), modal: b.getAttribute('aria-modal'), name: document.getElementById(b.getAttribute('aria-labelledby') || '')?.textContent, label: document.querySelector('label[for=sh-title]')?.textContent } })
  ok(sh.role === 'dialog' && sh.modal === 'true' && sh.name?.includes('Partager'), 'Partager : role=dialog, aria-modal, nom « Partager »')
  ok(sh.label === 'Titre du partage', 'Partager : « Titre du partage » est un <label> relié au champ')
  ok(await focusIn('.dlg.share'), 'Partager : le focus est dans la fenêtre (' + await active() + ')')
  ok(!(await tabsStayIn('.dlg.share', 30)), 'Partager : 30 Tab, le focus reste dans la fenêtre')
  ok(!(await tabsStayIn('.dlg.share', 10, true)), 'Partager : Maj+Tab aussi')
  ok(await page.evaluate(() => document.querySelector('.app, #app, aside')?.closest('[inert]') !== null), 'Partager : le reste de la page est inerte')
  await page.focus('#sh-title'); await page.keyboard.press('Enter')
  ok(await page.isVisible('.dlg.share') && !(await page.$('.dlg:has-text("Mot de passe du partage")')), 'Partager : Entrée dans « Titre du partage » ne déclenche rien')
  await axe('fenêtre Partager', page, '.dlg.share')
  await page.keyboard.press('Escape')
  ok(!(await page.$('.dlg.share')), 'Partager : Échap ferme')
  ok(await active() === '#shareBtn', 'Partager : focus rendu au bouton 📤')

  // ---------------------------------------------------------------- moins de cadres, petites animations
  const look = () => page.evaluate(() => { const c = getComputedStyle(document.querySelector('.dlg.share .sh-out')), f = getComputedStyle(document.querySelector('#sh-title')); return { card: c.borderTopColor, back: c.backgroundColor, field: f.borderTopColor, move: getComputedStyle(document.querySelector('.dlg.share')).animationName } })
  const none = 'rgba(0, 0, 0, 0)'
  await page.click('#shareBtn'); await page.waitForSelector('.dlg.share')
  let l = await look()
  ok(l.card === none && l.back !== none && l.field !== none && l.move === 'mv-rise', 'Partager : choix sans contour mais avec un fond, champ encore entouré')
  await page.emulateMedia({ contrast: 'more', reducedMotion: 'reduce' }); l = await look()
  ok(l.card !== none && l.move === 'none', 'contraste renforcé : les contours reviennent ; animations réduites : rien ne bouge')
  await page.emulateMedia({ contrast: null, reducedMotion: null }); await page.keyboard.press('Escape')

  // ---------------------------------------------------------------- Mot de passe du partage
  let downloads = 0
  page.on('download', () => downloads++)
  const openPw = async () => {
    await page.click('#shareBtn'); await page.waitForSelector('.dlg.share')
    await page.click('.sh-out:has-text("Paquet chiffré")')
    await page.waitForSelector('.dlg:has-text("Mot de passe du partage")')
  }
  await openPw()
  const PW = '.dlg:not(.share)' // seule autre fenêtre ouverte : celle du mot de passe
  ok(await page.evaluate((s) => { const b = document.querySelector(s); return b.getAttribute('role') === 'dialog' && !!document.getElementById(b.getAttribute('aria-labelledby') || '') }, PW), 'Mot de passe : fenêtre nommée (role=dialog)')
  ok(await page.evaluate((s) => document.activeElement === document.querySelector(s + ' input'), PW), 'Mot de passe : focus sur le 1er champ')
  await axe('fenêtre Mot de passe du partage', page, PW)
  await page.fill(PW + ' input >> nth=0', 'motdepasse-solide'); await page.fill(PW + ' input >> nth=1', 'motdepasse-solide')
  await page.focus(PW + ' button:has-text("Annuler")'); await page.keyboard.press('Enter')
  await page.waitForTimeout(1500)
  ok(downloads === 0, 'Mot de passe : Entrée sur « Annuler » ne crée PAS le partage')
  ok(!(await page.$(PW)) && await page.isVisible('.dlg.share'), 'Mot de passe : « Annuler » referme seulement cette fenêtre')
  ok(await focusIn('.dlg.share'), 'Mot de passe : focus rendu dans « Partager » (' + await active() + ')')
  // Échap ferme la fenêtre du dessus seulement
  await page.click('.sh-out:has-text("Paquet chiffré")'); await page.waitForSelector(PW)
  await page.keyboard.press('Escape')
  ok(!(await page.$(PW)) && await page.isVisible('.dlg.share'), 'Mot de passe : Échap ferme cette fenêtre, pas « Partager »')
  ok(!(await tabsStayIn('.dlg.share', 25)), 'Partager : Tab reste dedans après la fenêtre du mot de passe')
  // Tab ne sort pas de la fenêtre du mot de passe ; Entrée dans le 2e champ = créer
  await page.click('.sh-out:has-text("Paquet chiffré")'); await page.waitForSelector(PW)
  ok(!(await tabsStayIn(PW, 8)), 'Mot de passe : Tab reste dans la fenêtre')
  await page.fill(PW + ' input >> nth=0', 'motdepasse-solide'); await page.fill(PW + ' input >> nth=1', 'motdepasse-solide')
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.press(PW + ' input >> nth=1', 'Enter')])
  ok(dl.suggestedFilename().endsWith('.trame'), 'Mot de passe : Entrée dans le champ crée le partage (' + dl.suggestedFilename() + ')')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  ok(!(await page.$('.dlg.share')), 'Partager : refermé')

  // ---------------------------------------------------------------- Capturer
  await page.focus('#clipBtn'); await page.keyboard.press('Enter')
  await page.waitForSelector('.dlg.clipper')
  ok(await page.evaluate(() => { const b = document.querySelector('.dlg.clipper'); return b.getAttribute('role') === 'dialog' && document.getElementById(b.getAttribute('aria-labelledby') || '')?.textContent.includes('Capturer') }), 'Capturer : fenêtre nommée')
  ok(await page.evaluate(() => document.activeElement?.matches('.dlg.clipper input[type=url]')), 'Capturer : focus sur l’adresse')
  ok(await page.getAttribute('.clip-paste', 'aria-label') === 'Coller une page', 'Capturer : aria-label de la zone de collage (attribut)')
  ok(!(await tabsStayIn('.dlg.clipper', 20)), 'Capturer : 20 Tab, le focus reste dans la fenêtre')
  await page.focus('.dlg.clipper input[type=url]'); await page.keyboard.press('Enter')
  ok(await page.isVisible('.dlg.clipper'), 'Capturer : Entrée sur une adresse vide ne ferme rien')
  await axe('fenêtre Capturer', page, '.dlg.clipper')
  await page.keyboard.press('Escape')
  ok(!(await page.$('.dlg.clipper')), 'Capturer : Échap ferme')
  ok(await active() === '#clipBtn', 'Capturer : focus rendu au bouton 📥')

  // ---------------------------------------------------------------- Versions
  await page.click('#versionsBtn'); await page.waitForSelector('.dlg.ver')
  await axe('fenêtre Versions', page, '.dlg.ver')
  await page.keyboard.press('Escape')

  // ---------------------------------------------------------------- palettes au clavier (bureau)
  await page.click('.editor'); await page.keyboard.press('Control+a')
  await page.focus('.hlpal > .pal-open'); await page.keyboard.press('Enter')
  ok(await page.isVisible('.hlpal .pal'), 'Surligner : s’ouvre au clavier')
  await page.keyboard.press('Tab')
  ok(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')) === 'Jaune', 'Surligner : pastille nommée « Jaune »')
  await page.keyboard.press('Enter')
  ok(await page.evaluate(() => !!document.querySelector('.editor mark')), 'Surligner : Entrée sur la pastille surligne la sélection')
  ok(!(await page.isVisible('.hlpal .pal')), 'Surligner : palette refermée')
  // un clic sur le bouton = dernière couleur choisie, sans rouvrir la palette ; lisible en thème sombre
  await page.click('.hlpal > .pal-open'); await page.click('.hlpal .pal button[title="Vert"]')
  await page.click('.editor'); await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await page.keyboard.type('neuf'); await page.keyboard.press('Shift+Home')
  await page.click('.hlpal > .pal-open'); await page.click('.hlpal .pal button[title="Aucune couleur"]')
  await page.click('.hlpal > button:not(.pal-open)')
  ok(await page.evaluate(() => [...document.querySelectorAll('.editor mark')].some((m) => m.textContent === 'neuf' && m.getAttribute('data-color') === '#bbf7d0')), 'Surligner : le bouton reprend la dernière couleur (vert) en un clic')
  const dark = await page.evaluate(() => { const t = document.documentElement.dataset.theme; document.documentElement.dataset.theme = 'dark'; const c = getComputedStyle(document.querySelector('.editor mark')).color; document.documentElement.dataset.theme = t; return c })
  ok(dark === 'rgb(26, 26, 26)', 'Surligné lisible en thème sombre (texte foncé) : ' + dark)
  await page.waitForTimeout(150) // l'éditeur reprend le focus à l'image suivante (Tiptap, requestAnimationFrame)
  await page.focus('.fgpal > .pal-open'); await page.keyboard.press('Enter'); await page.keyboard.press('Tab')
  await page.keyboard.press('Escape')
  ok(!(await page.isVisible('.fgpal .pal')) && await page.evaluate(() => document.activeElement === document.querySelector('.fgpal > .pal-open')), 'Couleur du texte : Échap referme et rend le focus au bouton')
  await page.keyboard.press('Enter')
  await axe('palette Couleur du texte', page, '.fgpal')
  await page.keyboard.press('Escape')

  // ---------------------------------------------------------------- toast « Annuler » au clavier
  await page.focus('#delBtn'); await page.keyboard.press('Enter')
  await page.waitForSelector('#toast.on .toast-act')
  ok((await page.textContent('#toast .toast-act')).includes('Ctrl+Z'), 'toast : raccourci annoncé')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  ok(await page.evaluate(() => [...document.querySelectorAll('#notes .note-item')].some((d) => d.textContent.includes('Cours VLAN'))), 'toast : Ctrl+Z remet la note')

  // ---------------------------------------------------------------- suppression définitive : bouton rouge lisible
  await page.click('#delBtn'); await page.waitForTimeout(200)
  await page.click('#folders .folder:has-text("Corbeille")'); await page.click('#notes .note-item:has-text("Cours VLAN")')
  await page.click('#delBtn'); await page.waitForSelector('.dlg:has-text("Supprimer définitivement")')
  ok(await active() === 'BUTTON « Annuler »', 'suppression définitive : focus sur Annuler')
  await axe('dialogue Supprimer définitivement', page, '.dlg')
  await page.keyboard.press('Escape')
  await page.click('#notes .note-item:has-text("Cours VLAN") button')  // ↺ restaurer
  await page.waitForTimeout(200)

  // ---------------------------------------------------------------- bandeau d'arrêt de synchro (comme safetyStop)
  const banner = async () => page.evaluate(() => {
    const b = window.trame.banner('', 'error', 'syncSafety')
    b.append('⚠ Synchro arrêtée par sécurité avec « NAS » : elle voudrait supprimer 120 fichiers (12 notes, 100 anciennes versions, 8 images ou fichiers joints) à cet endroit, parce qu’ils ne sont plus dans Trame sur cet appareil. Vérifie d’abord que tes notes sont toutes là ; s’il en manque, ne supprime rien. ')
    const mk = (t, c) => Object.assign(document.createElement('button'), { className: c, type: 'button', textContent: t })
    b.append(mk('Réessayer', 'btn small'), ' ', mk('Supprimer ces 120 fichiers', 'btn small danger'))
    const d = b.querySelector('.danger'), s = getComputedStyle(d)
    return { role: b.getAttribute('role'), color: s.color, bg: s.backgroundColor, h: b.offsetHeight, w: b.querySelector('.danger').getBoundingClientRect().right <= innerWidth }
  })
  const b1 = await banner()
  ok(b1.role === 'alert', 'bandeau d’arrêt : role=alert')
  ok(b1.color === 'rgb(255, 255, 255)' && b1.bg === 'rgb(198, 40, 40)', `bandeau d’arrêt : bouton blanc sur rouge foncé (${b1.color} / ${b1.bg})`)
  await axe('bandeau d’arrêt de synchro (bureau)', page, '#syncSafety')
  // dialogue de suppression définitive : bouton rouge
  await page.evaluate(() => document.getElementById('syncSafety')?.remove())

  // ---------------------------------------------------------------- téléphone
  const ph = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, bypassCSP: true })
  const pp = await ph.newPage()
  pp.on('pageerror', (e) => errors.push('pageerror (tél.) : ' + e.message))
  await pp.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(pp)
  await pp.waitForTimeout(400)
  ok(await pp.evaluate(() => [...document.querySelectorAll('main,[role=main]')].filter((e) => e.offsetParent !== null || getComputedStyle(e).display !== 'none').length) >= 1, 'téléphone, liste : un repère main visible')
  await axe('téléphone : liste', pp)
  await pp.click('#newNote'); await pp.fill('#title', 'Note tél.')
  await pp.waitForTimeout(300)
  if (!(await pp.evaluate(() => document.body.classList.contains('editing')))) await pp.click('#editBtn')
  await pp.click('.editor'); await pp.keyboard.type('Texte à surligner'); await pp.keyboard.press('Control+a')
  await pp.tap('.hlpal > .pal-open')
  const hit = await pp.evaluate(() => {
    const b = document.querySelector('.hlpal .pal button'), r = b.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return { same: at === b, r: [r.left, r.top, r.width, r.height].map(Math.round) }
  })
  ok(hit.same, 'téléphone : pastille de « Surligner » visible et touchable ' + JSON.stringify(hit.r))
  await pp.tap('.hlpal .pal button')
  ok(await pp.evaluate(() => !!document.querySelector('.editor mark')), 'téléphone : le toucher surligne')
  await axe('téléphone : note + barre d’outils', pp)
  const b2 = await pp.evaluate(() => {
    const b = window.trame.banner('', 'error', 'syncSafety')
    b.append('⚠ Synchro arrêtée par sécurité avec « NAS » : elle voudrait supprimer 120 fichiers (12 notes, 100 anciennes versions, 8 images ou fichiers joints) à cet endroit, parce qu’ils ne sont plus dans Trame sur cet appareil. Vérifie d’abord que tes notes sont toutes là ; s’il en manque, ne supprime rien. ')
    const mk = (t, c) => Object.assign(document.createElement('button'), { className: c, type: 'button', textContent: t })
    b.append(mk('Réessayer', 'btn small'), ' ', mk('Supprimer ces 120 fichiers', 'btn small danger'))
    const t = document.createRange(); t.selectNodeContents(b.firstChild)
    return { h: b.offsetHeight, textW: Math.round(t.getBoundingClientRect().width), bw: b.clientWidth, over: b.scrollWidth > b.clientWidth }
  })
  ok(b2.textW > b2.bw * 0.7 && !b2.over, `téléphone, bandeau d’arrêt : le texte prend la largeur (${b2.textW}/${b2.bw} px), boutons dessous, ${b2.h} px de haut`)
  await axe('téléphone : bandeau d’arrêt', pp, '#syncSafety')
  await pp.screenshot({ path: 'e2e/out-interface-tel-bandeau.png' })
  await ph.close()

  // ---------------------------------------------------------------- écran de verrouillage
  // audit 0.3.8 : une note ouverte et défilée ; après le déverrouillage, on y revient au même endroit
  const avant = await page.evaluate(() => {
    const t = window.trame, n = t.store.create(t.current?.folder ?? '', 'Note longue', { type: 'doc', content: Array.from({ length: 60 }, (_, i) => ({ type: 'paragraph', content: [{ type: 'text', text: 'Ligne ' + (i + 1) }] })) })
    t.open(n.id)
    return n.id
  })
  await page.waitForTimeout(300)
  // audit 0.3.8 bis (M8) : le curseur dans la note, sur « Ligne 30 »
  const caret = await page.evaluate(() => {
    const ed = window.trame.editor; let at = 0
    ed.state.doc.descendants((n, pos) => { if (n.isText && n.text === 'Ligne 30') at = pos + 2 })
    ed.commands.focus(at, { scrollIntoView: false })
    return at
  })
  await page.evaluate(() => { document.getElementById('scroll').scrollTop = 500 })
  await page.click('#lockBtn')
  await page.waitForSelector('#lockScreen')
  ok(await page.evaluate(() => document.getElementById('lockScreen').tagName === 'MAIN'), 'verrouillage : écran dans un repère main')
  await axe('écran de verrouillage', page)
  await page.fill('#lockScreen input[type=password]', MDP)
  await page.click('#lockScreen .btn.primary')
  await page.waitForSelector('#homeBtn', { timeout: 60000 })
  await page.waitForTimeout(600)
  const apres = await page.evaluate(() => ({ id: window.trame.current?.id, home: window.trame.atHome, top: document.getElementById('scroll').scrollTop }))
  ok(apres.id === avant && !apres.home && Math.abs(apres.top - 500) < 2, 'déverrouillage : retour à la note ouverte, au même endroit ' + JSON.stringify(apres))
  const cur = await page.evaluate(() => ({ inNote: !!document.activeElement?.closest('.ProseMirror'), from: window.trame.editor.state.selection.from }))
  ok(cur.inNote && cur.from === caret, `déverrouillage : le curseur est rendu à la note, au même endroit ${JSON.stringify(cur)} (avant : ${caret})`)
  await page.keyboard.type('X')
  ok(await page.evaluate(() => document.querySelector('.ProseMirror').textContent.includes('LiXgne 30')), 'déverrouillage : on reprend la frappe sans recliquer')

  ok(!errors.length, 'aucune erreur dans la console' + (errors.length ? ' : ' + errors.join(' / ') : ''))
  if (AXE) {
    console.log('\n--- axe-core (wcag2a/aa, wcag21a/aa, best-practice)')
    for (const [n, v] of axeRes) console.log(`${v.length ? '✗' : '✓'} ${n}${v.length ? '\n    ' + v.join('\n    ') : ''}`)
  } else console.log('(axe-core introuvable : AXE_PATH=… pour l’analyse)')
  console.log('\nTOUT EST BON')
} catch (e) {
  console.error(e.message)
  await page.screenshot({ path: 'e2e/out-interface-echec.png' }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  await srv.close()
}
