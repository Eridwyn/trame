// Raccourcis clavier et saisie rapide façon Markdown / Obsidian : node e2e/raccourcis.mjs (après build)
// Les touches sont envoyées comme par un clavier AZERTY (key = lettre tapée, code = place de la touche en QWERTY).
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const p = await b.newPage({ viewport: { width: 1500, height: 850 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const cdp = await p.context().newCDPSession(p)
const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 }
/** Touche AZERTY : key = caractère produit, code = place physique (nommée en QWERTY). */
async function press(mods, key, code, keyCode) {
  const modifiers = mods.reduce((a, m) => a | MOD[m], 0)
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, modifiers, windowsVirtualKeyCode: keyCode })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode: keyCode })
  await p.waitForTimeout(250)
}
const L = (l) => [l, 'Key' + ({ a: 'Q', q: 'A', z: 'W', w: 'Z', m: 'Semicolon' }[l] ?? l.toUpperCase()).replace('KeySemicolon', 'Semicolon'), l.toUpperCase().charCodeAt(0)]
const keyOf = (l) => { const [k, c, kc] = L(l); return [k, c.startsWith('Key') || c === 'Semicolon' ? c : 'Key' + c, kc] }
const mouseBtn = async (button) => {
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: 800, y: 400, button, clickCount: 1 })
  await p.waitForTimeout(400)
}
const esc = async () => { for (let i = 0; i < 2; i++) await press([], 'Escape', 'Escape', 27); await p.evaluate(() => document.querySelectorAll('.overlay').forEach((o) => o.remove())) }
// HTML de la note, sans la barre des blocs de code (langage, Copier) ni leurs couleurs, ni les boutons posés par l'affichage (plier un titre)
const html = () => p.$eval('.ProseMirror', (e) => {
  const c = e.cloneNode(true)
  c.querySelectorAll('.ProseMirror-widget').forEach((x) => x.remove())
  c.querySelectorAll('.codeblock').forEach((d) => { d.querySelector('.cb-bar')?.remove(); d.replaceWith(...d.childNodes) })
  c.querySelectorAll('pre code').forEach((x) => { x.replaceChildren(x.textContent) })
  return c.innerHTML.replace(/<br[^>]*>/g, '')
})
const reset = async (text = 'Bonjour le monde') => {
  await p.click('.ProseMirror'); await p.keyboard.press('Control+a'); await p.keyboard.press('Delete')
  if (text) await p.keyboard.type(text)
}
try {
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.click('#newNote'); await p.fill('#title', 'Essai raccourcis'); await reset()

  // ---------------------------------------------------------------- modules (Alt+lettre)
  await press(['alt'], ...keyOf('m'))
  ok((await p.$$('.overlay')).length === 1, 'Alt+M en AZERTY (touche « Semicolon ») ouvre les commandes à variables')
  await esc()
  await press(['alt'], ...keyOf('o')); ok((await p.$$('.overlay')).length === 1, 'Alt+O ouvre les outils réseau'); await esc()
  await press(['alt'], ...keyOf('i')); ok(await p.evaluate(() => document.body.classList.contains('ai-open')), 'Alt+I ouvre l’assistant IA')
  await p.click('.ProseMirror'); await press(['alt'], ...keyOf('i')); ok(!(await p.evaluate(() => document.body.classList.contains('ai-open'))), 'Alt+I une 2e fois referme l’IA')
  await p.click('.ProseMirror')
  await press(['alt'], ...keyOf('d')); await p.waitForTimeout(800)
  ok(await p.evaluate(() => document.activeElement?.className === 'ink-frame'), 'Alt+D ouvre le dessin')
  await p.reload(); await ouvrirCoffre(p); await p.click('.side .item, .side li, #list > *').catch(() => {}); await p.waitForSelector('.ProseMirror'); await reset()

  // ---------------------------------------------------------------- note
  await press(['ctrl'], ...keyOf('f')); ok(await p.evaluate(() => document.activeElement?.classList.contains('fb-in')), 'Ctrl+F : chercher dans la note'); await esc(); await p.click('.ProseMirror')
  await press(['ctrl'], ...keyOf('h')); ok(await p.evaluate(() => document.activeElement?.classList.contains('fb-in')), 'Ctrl+H : remplacer'); await esc(); await p.click('.ProseMirror')
  await press(['ctrl', 'shift'], 'F', 'KeyF', 70); ok(await p.evaluate(() => document.activeElement?.id === 'q'), 'Ctrl+Maj+F : recherche dans toutes les notes'); await p.click('.ProseMirror')
  await p.keyboard.press('Control+a')
  await press(['ctrl'], ...keyOf('k')); ok((await p.$$('.overlay')).length === 1, 'Ctrl+K : lien web'); await esc(); await p.click('.ProseMirror p')

  // ---------------------------------------------------------------- alignement : Ctrl+Maj+E centre (et n'ouvre plus l'explorateur)
  const align = () => p.$eval('.ProseMirror p', (e) => e.style.textAlign)
  await press(['ctrl', 'shift'], 'E', 'KeyE', 69)
  ok(await align() === 'center' && !(await p.evaluate(() => document.body.classList.contains('xpon'))), 'Ctrl+Maj+E centre le texte (plus l’explorateur)')
  await press(['ctrl', 'shift'], 'R', 'KeyR', 82); ok(await align() === 'right', 'Ctrl+Maj+R : à droite')
  await press(['ctrl', 'shift'], 'J', 'KeyJ', 74); ok(await align() === 'justify', 'Ctrl+Maj+J : justifier')
  await press(['ctrl', 'shift'], 'L', 'KeyL', 76); ok(await align() === 'left', 'Ctrl+Maj+L : à gauche')

  // ---------------------------------------------------------------- mise en forme Tiptap, touches AZERTY
  await p.keyboard.press('Control+a')
  await press(['ctrl', 'alt'], '&', 'Digit1', 49); ok((await html()).startsWith('<h1'), 'Ctrl+Alt+1 (touche & en AZERTY) : titre 1')
  await press(['ctrl', 'alt'], 'à', 'Digit0', 48); ok((await html()).startsWith('<p'), 'Ctrl+Alt+0 : texte normal')
  await press(['ctrl', 'shift'], '8', 'Digit8', 56); ok((await html()).startsWith('<ul><li'), 'Ctrl+Maj+8 : puces')
  await press(['ctrl', 'shift'], '8', 'Digit8', 56)
  await press(['ctrl', 'shift'], '9', 'Digit9', 57); ok((await html()).includes('taskList'), 'Ctrl+Maj+9 : tâches')
  await reset(); await p.keyboard.press('Control+a')
  await press(['ctrl', 'shift'], 'H', 'KeyH', 72); ok((await html()).includes('<mark'), 'Ctrl+Maj+H : surligner')
  await press(['ctrl', 'shift'], 'S', 'KeyS', 83); ok((await html()).includes('<s>'), 'Ctrl+Maj+S : barré')
  await press(['ctrl'], ...keyOf('e')); ok((await html()).includes('<code'), 'Ctrl+E : code')
  await press(['ctrl', 'alt'], 'c', 'KeyC', 67); ok((await html()).startsWith('<pre'), 'Ctrl+Alt+C : bloc de code')

  // ---------------------------------------------------------------- partout
  await reset()
  await press(['ctrl'], '²', 'Backquote', 222); ok(await p.evaluate(() => document.body.classList.contains('sidecol')), 'Ctrl+² masque la barre latérale')
  await press(['ctrl'], '²', 'Backquote', 222); ok(!(await p.evaluate(() => document.body.classList.contains('sidecol'))), 'Ctrl+² la remontre')
  await press(['alt'], ...keyOf('e')); ok(await p.evaluate(() => document.body.classList.contains('xpon')), 'Alt+E ouvre l’explorateur')
  await p.click('.xp-main'); await p.evaluate(() => document.querySelector('.xp-main').focus())
  await press(['ctrl'], ...keyOf('a')); ok(await p.evaluate(() => document.querySelectorAll('.xp-main .sel, .xp-main [aria-selected=true]').length) >= 1, 'Ctrl+A en AZERTY (touche « KeyQ ») sélectionne tout dans l’explorateur')
  await press(['alt'], ...keyOf('e')); ok(!(await p.evaluate(() => document.body.classList.contains('xpon'))), 'Alt+E le referme')
  const n0 = await p.$$eval('.side .item, #list .item, .side [data-id]', (x) => x.length)
  await press(['ctrl', 'alt'], 'n', 'KeyN', 78); ok(await p.evaluate(() => document.activeElement?.id === 'title'), 'Ctrl+Alt+N : nouvelle note')
  void n0

  // ---------------------------------------------------------------- note précédente / suivante
  await p.fill('#title', 'Deuxième'); await p.click('.ProseMirror'); await p.keyboard.type('deux')
  const title = () => p.inputValue('#title')
  ok(!(await p.isDisabled('#backBtn')) && await p.isDisabled('#fwdBtn'), 'après une nouvelle note : ← actif, → grisé')
  await p.click('.ProseMirror')
  await press(['alt'], 'ArrowLeft', 'ArrowLeft', 37); ok(await title() === 'Essai raccourcis', 'Alt+← : note précédente')
  ok(!(await p.isDisabled('#fwdBtn')), '→ devient actif')
  await press(['alt'], 'ArrowRight', 'ArrowRight', 39); ok(await title() === 'Deuxième', 'Alt+→ : note suivante')
  await p.click('#backBtn'); ok(await title() === 'Essai raccourcis', 'bouton ← en haut')
  await p.click('#fwdBtn'); ok(await title() === 'Deuxième', 'bouton → en haut')
  const url0 = p.url()
  await mouseBtn('back')
  ok(await title() === 'Essai raccourcis' && p.url() === url0, 'bouton Précédent de la souris : note précédente, sans quitter Trame')
  await mouseBtn('forward')
  ok(await title() === 'Deuxième', 'bouton Suivant de la souris')
  await p.click('.ProseMirror')
  await press(['ctrl'], '^', 'BracketLeft', 221); ok(await title() === 'Essai raccourcis', 'Ctrl+[ (touche ^ en AZERTY) : précédente')
  await press(['ctrl'], '$', 'BracketRight', 186); ok(await title() === 'Deuxième', 'Ctrl+] (touche $ en AZERTY) : suivante')
  await p.click('#backBtn'); await p.click('.side :text("Sans titre")').catch(() => p.click('#newNote'))
  ok(await p.isDisabled('#fwdBtn'), 'ouvrir une autre note vide les « suivantes »')

  // ---------------------------------------------------------------- liste des raccourcis
  await p.click('.ProseMirror')
  await press([], 'F1', 'F1', 112); ok(await p.isVisible('.sc-list'), 'F1 ouvre la liste des raccourcis')
  await p.screenshot({ path: 'e2e/out-raccourcis-liste.png' })
  ok(await p.isVisible('.sc-list :text("Alt+M")'), 'la liste montre Alt+M (module allumé)')
  await esc(); ok(!(await p.isVisible('.sc-list')), 'Échap la ferme')
  await press(['ctrl', 'shift'], '/', 'Period', 191); ok(await p.isVisible('.sc-list'), 'Ctrl+/ en AZERTY (Ctrl+Maj+:) l’ouvre aussi'); await esc()
  await press(['ctrl'], '/', 'NumpadDivide', 111); ok(await p.isVisible('.sc-list'), 'Ctrl+/ du pavé numérique l’ouvre aussi'); await esc()
  await p.click('.ProseMirror')
  await p.click('.tb-allkeys'); ok(await p.isVisible('.sc-list'), 'le lien « Raccourcis (F1) » sous la barre l’ouvre'); await esc()

  // ---------------------------------------------------------------- saisie rapide façon Markdown / Obsidian
  const md = async (txt, re, m) => {
    await reset('')
    const parts = txt.split('\n')
    for (let i = 0; i < parts.length; i++) { await p.keyboard.type(parts[i]); if (i < parts.length - 1) await p.keyboard.press('Enter') }
    await p.waitForTimeout(80)
    const got = await html()
    ok(re.test(got), m + (re.test(got) ? '' : ' → ' + got.slice(0, 160)))
  }
  await md('## Titre', /^<h2>Titre<\/h2>/, '## titre 2')
  await md('- puce', /^<ul><li><p>puce/, '- liste')
  await md('1. un', /^<ol><li><p>un/, '1. liste numérotée')
  await md('> cit', /^<blockquote><p>cit/, '> citation')
  await md('[] faire', /data-type="taskList".*data-checked="false"/, '[] tâche')
  await md('- [ ] faire', /^<ul data-type="taskList"><li data-checked="false".*faire/, '- [ ] tâche (style Obsidian)')
  await md('- [x] fait', /^<ul data-type="taskList"><li data-checked="true".*fait/, '- [x] tâche cochée')
  await md('```\nshow run', /^<pre[^>]*><code[^>]*>show run/, '``` puis Entrée : bloc de code')
  await md('```powershell Get-Item', /^<pre[^>]*><code class="language-powershell">Get-Item/, '```powershell')
  await md('```cisco-ios conf t', /^<pre[^>]*><code class="language-cisco(-ios)?">conf t/, '```cisco-ios (avec tiret)')
  await md('> [!warning] Attention', /^<div class="callout warn"><p>Attention/, '> [!warning] : encadré attention')
  await md('> [!note] Info', /^<div class="callout info"><p>Info/, '> [!note] : encadré info')
  await md('> [!success] ok', /^<div class="callout ok"><p>ok/, '> [!success] : encadré validé')
  await md('---', /^<hr/, '--- : séparation')
  await md('**gras** ', /<strong>gras<\/strong>/, '**gras**')
  await md('*ita* ', /<em>ita<\/em>/, '*italique*')
  await md('`code` ', /<code>code<\/code>/, '`code`')
  await md('~~barre~~ ', /<s>barre<\/s>/, '~~barré~~')
  await md('==surl== ', /<mark>surl<\/mark>/, '==surligné==')
  await md('voir [le site](https://trame.markcha.fr) ici', /<a[^>]*href="https:\/\/trame\.markcha\.fr"[^>]*>le site<\/a> ici/, '[texte](url) : lien')
  await md('![img](https://a.fr/x.png)', /!\[img\]/, '![image](url) laissé tel quel')
  await md('| Nom | IP |\nR1', /<table.*<th[^>]*><p[^>]*>Nom<\/p><\/th><th[^>]*><p[^>]*>IP<\/p><\/th>.*<td[^>]*><p[^>]*>R1<\/p><\/td>/, '| Nom | IP | + Entrée : tableau, curseur dans la 1re cellule')
  await md('[[', /./, '[[ ne casse rien')
  await p.keyboard.press('Escape')
  await p.screenshot({ path: 'e2e/out-raccourcis-note.png' })

  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
  console.log('\nTOUT EST BON')
} finally { await b.close(); await srv.close() }
