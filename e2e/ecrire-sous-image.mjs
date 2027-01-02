// Une image, un dessin ou un tableau n'est jamais remplacé par ce qu'on tape, colle ou glisse : node e2e/ecrire-sous-image.mjs
// (après une fabrication e2e). Au vrai clavier et au vrai presse-papiers : une commande de l'éditeur ne verrait rien.
/* global Atelier, InkEngine */ // outil de dessin, lu dans son cadre par f.evaluate
import { devices } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const context = await browser.newContext({ viewport: { width: 1400, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await context.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const key = (k) => page.keyboard.press(k)
const P = (t) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) })
const TITRE = { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Titre' }] }
const DESSIN = { type: 'drawing', attrs: { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#9cf"/></svg>') } }
/** la note telle qu'elle est enregistrée, lignes vides retirées */
const note = () => page.evaluate(async () => {
  const t = window.trame; t.commitEditor(); await t.store.flush(); await t.store.load()
  const say = (n) => (n.type === 'imageRow' ? `rangée(${n.content.map((c) => c.type).join('+')})` : n.type === 'paragraph' || n.type === 'heading' ? (n.content || []).map((c) => c.text ?? c.type).join('') : n.type)
  return t.store.get(t.current.id).doc.content.map(say).filter(Boolean).join(' | ')
})
const ouvrir = async (...content) => {
  await page.evaluate((d) => { const n = window.trame.store.create('Général', 'Essai', d); window.trame.open(n.id) }, { type: 'doc', content })
  await page.waitForSelector('.ProseMirror[contenteditable="true"]')
  await page.waitForTimeout(200)
}
/** clic sur le dessin ; deux clics au même endroit en moins d'une demi-seconde compteraient pour un double-clic */
const choisir = async () => { await page.waitForTimeout(400); await page.locator('.tr-drawing > img').click(); await page.waitForTimeout(150) }
const ligne = async (i) => { await page.locator('.ProseMirror p').nth(i).click(); await key('End') }
const images = (n) => page.waitForFunction((k) => { let c = 0; window.trame.editor.state.doc.descendants((x) => { if (x.type.name === 'image') c++ }); return c >= k }, n, { timeout: 4000 }).catch(() => {})
const png = () => page.evaluate(() => { const c = document.createElement('canvas'); c.width = 60; c.height = 40; c.getContext('2d').fillRect(5, 5, 30, 20); return c.toDataURL('image/png') })
const attendu = async (veut, quoi) => { const a = await note(); ok(a === veut, `${quoi} (${a})`) }
const cadre = async () => { await page.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 }); const f = page.frames().find((x) => /legacy\/dessin\.html/.test(x.url())); await f.waitForSelector('#inkOv.open'); await page.waitForTimeout(400); return f }
const ferme = () => page.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' })

/** chaque cas a son nom ; `node e2e/ecrire-sous-image.mjs --tout` les joue tous même si l'un échoue */
const CAS = {
  // plusieurs images d'un coup, ou de suite
  async 'trois photos choisies avec 🖼'() {
    await ouvrir(P('Avant'), P()); await ligne(1)
    const buffer = Buffer.from((await png()).split(',')[1], 'base64'), choix = page.waitForEvent('filechooser')
    await page.locator('button[title^="Insérer une image"]').first().click()
    await (await choix).setFiles(['a.png', 'b.png', 'c.png'].map((name) => ({ name, mimeType: 'image/png', buffer })))
    await images(3)
    await attendu('Avant | image | image | image', 'trois photos choisies avec 🖼 : les trois sont là')
  },
  async 'trois photos glissées'() {
    await ouvrir(P('Avant'), P(), P('Après')); await ligne(1)
    await page.evaluate(async (u) => {
      const b = await (await fetch(u)).blob(), dt = new DataTransfer(), r = document.querySelectorAll('.ProseMirror p')[1].getBoundingClientRect()
      for (const n of ['a', 'b', 'c']) dt.items.add(new File([b], n + '.png', { type: 'image/png' }))
      document.querySelector('.ProseMirror').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }))
    }, await png())
    await images(3)
    await attendu('Avant | image | image | image | Après', 'trois photos glissées d’un coup : les trois sont là')
  },
  async 'deux captures collées, puis on écrit'() {
    await ouvrir(P('Avant'), P()); await ligne(1)
    await page.evaluate(async (u) => navigator.clipboard.write([new ClipboardItem({ 'image/png': await (await fetch(u)).blob() })]), await png())
    await key('Control+v'); await images(1); await key('Control+v'); await images(2)
    await page.keyboard.type('suite')
    await attendu('Avant | image | image | suite', 'deux captures collées puis du texte : tout est là')
  },
  async 'dessin copié, collé deux fois, puis on écrit'() {
    await ouvrir(P('Avant'), DESSIN, P('Après'))
    await choisir(); await key('Control+c')
    await ouvrir(P('Avant'), P()); await ligne(1)
    await key('Control+v'); await page.waitForTimeout(200); await key('Control+v'); await page.waitForTimeout(200)
    await page.keyboard.type('suite')
    await attendu('Avant | drawing | drawing | suite', 'dessin collé deux fois puis du texte : tout est là')
  },
  // un bloc sélectionné
  async 'dessin en tête de note, Entrée dans le titre'() {
    await ouvrir(DESSIN, P('Après'))
    await page.click('#title'); await key('Enter'); await page.keyboard.type('suite')
    await attendu('drawing | suite | Après', 'note qui commence par un dessin, Entrée dans le titre, on écrit')
  },
  async 'dessin en tête de note, coller du texte'() {
    await ouvrir(DESSIN, TITRE)
    await page.click('#title'); await key('Enter')
    await page.evaluate(() => navigator.clipboard.writeText('collé')); await key('Control+v'); await page.waitForTimeout(200)
    await attendu('drawing | collé | Titre', 'pareil en collant du texte')
  },
  async 'clic sur un dessin, on écrit'() {
    await ouvrir(P('Avant'), DESSIN, P('Après'))
    await choisir(); await page.keyboard.type('a b')
    await attendu('Avant | drawing | a b | Après', 'dessin cliqué, on écrit')
  },
  async 'image d’une rangée, on écrit'() {
    const i = { type: 'image', attrs: { src: await png() } }
    await ouvrir(P('Avant'), { type: 'imageRow', content: [i, i] }, P('Après'))
    await page.locator('.tr-image > img').first().click(); await page.keyboard.type('suite')
    await attendu('Avant | rangée(image+image) | suite | Après', 'image d’une rangée cliquée, on écrit')
  },
  async 'légende d’une image'() {
    await ouvrir(P('Avant'), DESSIN, P('Après')); await choisir()
    await page.locator('.tr-drawing .tr-cap').click(); await page.keyboard.type('Ma légende'); await key('Enter')
    await attendu('Avant | drawing | Après', 'écrire la légende : rien ne part dans la note')
    ok(await page.evaluate(() => window.trame.store.get(window.trame.current.id).doc.content[1].attrs.caption) === 'Ma légende', 'et la légende est bien écrite')
  },
  async 'accent composé et clavier de téléphone'() {
    await ouvrir(P('Avant'), DESSIN, P('Après')); await choisir()
    const c = await context.newCDPSession(page)
    // comme un vrai clavier : la touche s'annonce (sans dire laquelle), puis la composition commence
    const touche = async (key) => { await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, windowsVirtualKeyCode: 229 }) }
    await touche('Dead'); await c.send('Input.imeSetComposition', { text: '^', selectionStart: 1, selectionEnd: 1 }); await c.send('Input.insertText', { text: 'ê' }); await page.keyboard.type('tre'); await page.waitForTimeout(200)
    await attendu('Avant | drawing | être | Après', 'accent composé (^ puis e)')
    await ouvrir(P('Avant'), DESSIN, P('Après')); await choisir()
    await c.send('Input.insertText', { text: 'mot' }); await page.waitForTimeout(200)
    await attendu('Avant | drawing | mot | Après', 'texte inséré sans touche (téléphone, dictée)')
    await ouvrir(P('Avant'), DESSIN, P('Après')); await choisir()
    await touche('Unidentified'); for (const t of ['m', 'mo', 'mot']) await c.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length })
    await c.send('Input.insertText', { text: 'mot' }); await page.waitForTimeout(200)
    await attendu('Avant | drawing | mot | Après', 'mot composé au clavier du téléphone')
    await ouvrir(P('Avant'), DESSIN, P('Après')); await choisir()
    await touche('Unidentified'); await page.evaluate(() => document.querySelector('.ProseMirror').dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true })))
    await attendu('Avant | Après', 'effacer au clavier du téléphone : le dessin choisi est bien effacé')
  },
  async 'insérer un tableau'() {
    await ouvrir(P('Avant'), DESSIN, P('Après')); await choisir()
    await page.locator('button[title^="Insérer un tableau"]').first().click()
    await page.locator('.tr-size button').nth(18).click()
    await attendu('Avant | drawing | table | Après', 'dessin sélectionné, ▦ : le tableau vient dessous')
  },
  async 'Ctrl+Z puis on écrit'() {
    await ouvrir(P('Avant'), DESSIN, P('Après')); await choisir()
    await key('Delete'); await attendu('Avant | Après', 'dessin sélectionné, Suppr : il est bien effacé')
    await key('Control+z'); await page.keyboard.type('suite')
    const a = await note()
    ok(/drawing/.test(a) && /suite/.test(a), `Ctrl+Z le rend, et écrire ensuite ne le remplace pas (${a})`)
  },
  // une touche de trop à côté
  async 'Retour arrière sous un dessin'() {
    await ouvrir(P('Avant'), DESSIN, P('Après')); await page.locator('.ProseMirror p').last().click(); await key('Home')
    await key('Backspace')
    await attendu('Avant | drawing | Après', 'Retour arrière au début du texte : le dessin est sélectionné, pas effacé')
    await page.keyboard.type('suite')
    await attendu('Avant | drawing | suite | Après', 'et écrire ensuite ne le remplace pas')
    await page.locator('.ProseMirror p').first().click(); await key('End'); await key('Delete')
    await attendu('Avant | drawing | suite | Après', 'Suppr à la fin du texte d’au-dessus : pareil')
    await key('Delete')
    await attendu('Avant | suite | Après', 'une deuxième fois : il est effacé')
  },
  // un bloc entier : tableau, liste, bloc dépliant
  async 'une touche de trop à côté d’un tableau, d’une liste, d’un bloc dépliant'() {
    const visible = () => page.evaluate(() => { const e = document.querySelector('.ProseMirror-selectednode'); return !!e && parseFloat(getComputedStyle(e).outlineWidth) >= 2 && getComputedStyle(e).outlineStyle === 'solid' })
    const cas = {
      table: { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [P('case'), DESSIN] }, { type: 'tableCell', content: [P('b')] }] }] },
      bulletList: { type: 'bulletList', content: [{ type: 'listItem', content: [P('puce'), DESSIN] }] },
      foldBlock: { type: 'foldBlock', attrs: { open: false }, content: [P('Photos de la baie'), DESSIN, DESSIN] },
    }
    await ouvrir(P('Avant'), cas.table, P('Après')); await page.locator('.ProseMirror > p').last().click(); await key('Home'); await key('Backspace')
    ok(await visible(), 'Retour arrière sous un tableau : le tableau sélectionné se voit')
    await page.keyboard.type('suite')
    await attendu('Avant | table | suite | Après', 'et écrire ensuite ne le remplace pas')
    for (const [nom, bloc] of Object.entries(cas)) {
      await ouvrir(P('Avant'), bloc, P('Après')); await ligne(0); await key('Delete')
      ok(await visible(), `Suppr au-dessus (${nom}) : le bloc sélectionné se voit`)
      await page.keyboard.type('suite')
      await attendu(`Avant | ${nom} | suite | Après`, 'et écrire ensuite ne le remplace pas')
      await ligne(0); await key('Delete'); await page.evaluate(() => navigator.clipboard.writeText('collé')); await key('Control+v'); await page.waitForTimeout(200)
      await attendu(`Avant | ${nom} | collé | suite | Après`, 'coller non plus')
      await ligne(0); await key('Delete'); await key('Delete')
      await attendu('Avant | collé | suite | Après', 'deux fois Suppr : il est bien effacé')
    }
  },
  async 'Ctrl+A dans une légende'() {
    const legende = () => page.evaluate(() => window.trame.store.get(window.trame.current.id).doc.content[1]?.attrs?.caption)
    for (const [touches, veut] of [[['Neuve'], 'Neuve'], [[], null]]) {
      await ouvrir(P('Avant'), { ...DESSIN, attrs: { ...DESSIN.attrs, caption: 'Ancienne' } }, P('Après')); await page.waitForTimeout(400)
      await page.locator('.tr-cap').click(); await key('Control+a')
      if (touches[0]) await page.keyboard.type(touches[0]); else await key('Delete')
      await key('Enter')
      await attendu('Avant | drawing | Après', `Ctrl+A dans la légende puis ${touches[0] ? 'écrire' : 'Suppr'} : la note reste entière`)
      ok(await legende() === veut, `et seule la légende change (${await legende()})`)
    }
  },
  async 'bouton du schéma atteint avec Tab, puis on écrit'() {
    for (const geste of ['suite', 'Backspace']) {
      await ouvrir(P('Avant'), DESSIN, P('Après')); await choisir()
      await page.evaluate(() => document.querySelector('.tr-drawing .tr-fold').focus())
      ok(await page.evaluate(() => document.activeElement.className === 'tr-fold'), 'le bouton a le clavier')
      if (geste === 'suite') await page.keyboard.type('suite'); else await key(geste)
      await attendu(geste === 'suite' ? 'Avant | drawing | suite | Après' : 'Avant | drawing | Après', `${geste === 'suite' ? 'écrire' : 'Retour arrière'} depuis un bouton du dessin : il reste`)
    }
  },
  async 'légende en cours, on change de note au clavier ou à la souris'() {
    const cdp = await context.newCDPSession(page)
    const legendes = () => page.evaluate(async () => { const t = window.trame; t.commitEditor(); await t.store.flush(); await t.store.load(); return window.essaiNotes.map((id) => t.store.get(id).doc.content[1].attrs.caption).join(' | ') })
    const partir = {
      'Alt+←': () => key('Alt+ArrowLeft'),
      'bouton « précédent » de la souris': async () => { for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: 700, y: 500, button: 'back', clickCount: 1 }) },
    }
    for (const [nom, geste] of Object.entries(partir)) {
      for (const ajout of [' suite', '']) {
        await page.evaluate((notes) => {
          window.essaiNotes = notes.map(([t, d]) => window.trame.store.create('Général', t, d).id)
          for (const id of window.essaiNotes) window.trame.open(id)
        }, ['Baie', 'Bureau'].map((t) => [t, { type: 'doc', content: [P(t), { ...DESSIN, attrs: { ...DESSIN.attrs, caption: 'Légende ' + t } }, P('Fin')] }]))
        await page.waitForTimeout(300); await page.locator('.tr-cap').click(); await key('End'); if (ajout) await page.keyboard.type(ajout)
        await geste(); await page.waitForFunction(() => document.querySelector('#title').value === 'Baie')
        ok(await page.locator('.tr-cap').textContent() === 'Légende Baie', `${nom} : la note d’avant montre sa légende`)
        await page.locator('.ProseMirror p').first().click(); await page.waitForTimeout(300)
        const a = await legendes()
        ok(a === `Légende Baie | Légende Bureau${ajout}`, `${nom}, ${ajout ? 'légende en cours de frappe' : 'curseur dans la légende'} : chaque note garde la sienne (${a})`)
      }
    }
  },
  async 'Entrée dans une légende, puis on écrit'() {
    const i = { type: 'image', attrs: { src: await png() } }
    const cas = [
      ['texte dessous', [P('Avant'), DESSIN, P('Après')], 'Avant | drawing | suite Après'],
      ['titre dessous', [P('Avant'), DESSIN, TITRE], 'Avant | drawing | suite | Titre'],
      ['rien dessous', [P('Avant'), DESSIN], 'Avant | drawing | suite'],
      ['image d’une rangée', [P('Avant'), { type: 'imageRow', content: [i, i] }, P('Après')], 'Avant | rangée(image+image) | suite Après'],
    ]
    for (const [nom, contenu, veut] of cas) {
      await ouvrir(...contenu); await page.waitForTimeout(400)
      await page.locator('.tr-media > img').first().click(); await page.locator('.tr-cap').first().click(); await page.keyboard.type('Baie'); await key('Enter')
      await page.keyboard.type(nom.includes('titre') || nom.includes('rien') ? 'suite' : 'suite ')
      await attendu(veut, `Entrée dans une légende (${nom}) : on écrit sous l’image`)
      ok(await page.evaluate(() => { const c = []; window.trame.editor.state.doc.descendants((n) => { if (n.attrs.caption) c.push(n.attrs.caption) }); return c.join() }) === 'Baie', 'et la légende est gardée')
    }
  },
  async 'légende en cours, enregistrée sans en sortir'() {
    await ouvrir(P('Avant'), DESSIN, P('Après')); await choisir()
    await page.locator('.tr-cap').click(); await page.keyboard.type('Baie')
    const lue = () => page.evaluate(() => window.trame.store.get(window.trame.current.id).doc.content[1].attrs.caption)
    await key('Control+s'); ok(await lue() === 'Baie', 'Ctrl+S dans une légende : elle est enregistrée')
    await page.keyboard.type(' A'); for (let i = 0; i < 6; i++) await key('Backspace')
    await key('Control+s'); await page.keyboard.type('Local'); await key('Enter')
    await page.waitForTimeout(400) // la note est relue 200 ms après une modif
    ok(await lue() === 'Local', `et le curseur y reste, même vidée (${await lue()})`)
  },
  async 'flèche haut puis une lettre'() {
    await ouvrir(DESSIN, P('Après')); await page.locator('.ProseMirror p').last().click(); await key('ArrowUp'); await page.keyboard.type('x')
    const a = await note()
    ok(a.startsWith('drawing') && a.includes('x'), `flèche haut puis une lettre : le dessin reste (${a})`)
  },
  // le bouton « Modifier »
  async 'bouton « Modifier » dans une note longue'() {
    await ouvrir(P('Avant'), P())
    await ligne(1); await key('Alt+d')
    let f = await cadre(); await f.click('#inkMode [data-m=s]'); await f.click('[data-e=m]'); await page.waitForTimeout(600)
    await f.click('#inkOv [data-a="done"]'); await ferme()
    const src = await page.evaluate(() => { let s; window.trame.editor.state.doc.descendants((n) => { if (n.type.name === 'drawing') s = n.attrs.src }); return s })
    for (const fin of ['done', 'cancel']) {
      await ouvrir(P('Avant'), ...Array.from({ length: 30 }, () => P('ligne')), { type: 'drawing', attrs: { src } }, P('Après'))
      const d = page.locator('.tr-drawing').first()
      await d.scrollIntoViewIfNeeded(); await d.hover()
      await d.locator('.tr-net button:has-text("Modifier")').click()
      f = await cadre()
      if (fin === 'done') await f.evaluate(() => Atelier.change(() => { InkEngine.doc.els.find((e) => e.p?.name).p.note = 'x' }))
      await f.locator(`#inkOv [data-a="${fin}"]`).first().click(); await ferme()
      await page.waitForTimeout(200); await page.keyboard.type('suite ')
      const a = await note()
      ok(a.startsWith('Avant | ligne') && a.endsWith('drawing | suite Après'), `« Modifier » puis ${fin === 'done' ? '« Terminer »' : '« Fermer »'}, on écrit : le texte va sous le schéma (…${a.slice(-40)})`)
    }
  },
}
/** la même note au téléphone : la touche « effacer » y est sans nom, et c'est le navigateur qui efface */
async function telephone() {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] }), p = await ctx.newPage(), s = await ctx.newCDPSession(p)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  const efface = async (n) => {
    for (let i = 0; i < n; i++) {
      await s.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Unidentified', windowsVirtualKeyCode: 229, commands: ['deleteBackward'] })
      await s.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Unidentified', windowsVirtualKeyCode: 229 }); await p.waitForTimeout(120)
    }
  }
  const TABLE = { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [P('case')] }] }] }
  const essai = async (content, fois, veut, quoi, touche = 'Home') => {
    await p.evaluate((d) => { const n = window.trame.store.create('Général', 'Essai', d); window.trame.open(n.id); if (!window.trame.editing && document.querySelector('#editBtn')?.offsetParent) document.querySelector('#editBtn').click() }, { type: 'doc', content })
    await p.waitForTimeout(500)
    await p.locator('.ProseMirror > p').last().tap(); await p.keyboard.press(touche); await p.waitForTimeout(100)
    await efface(fois); await p.waitForTimeout(200)
    const a = await p.evaluate(() => window.trame.editor.getJSON().content.map((n) => (n.type === 'paragraph' ? (n.content || []).map((c) => c.text).join('') || '(vide)' : n.type)).join(' | '))
    ok(a === veut, `téléphone, ${quoi} (${a})`)
  }
  await essai([P('Avant'), DESSIN, P('Après')], 1, 'Avant | drawing | Après', '« effacer » sous un schéma : il est sélectionné, pas effacé')
  await essai([P('Avant'), DESSIN, P('Après')], 2, 'Avant | Après', 'une deuxième fois : il est effacé')
  await essai([P('Avant'), DESSIN, P()], 1, 'Avant | drawing | (vide)', 'ligne vide sous un schéma : il reste')
  await essai([P('Avant'), DESSIN, P('ab')], 3, 'Avant | drawing | (vide)', 'texte effacé lettre à lettre : le schéma reste', 'End')
  await essai([P('Avant'), TABLE, P('Après')], 1, 'Avant | table | Après', '« effacer » sous un tableau : il reste')
  await essai([P('Avant'), P('Après')], 1, 'AvantAprès', 'entre deux textes : ils se rejoignent, comme avant')
  await essai([P('Avant'), P('Après')], 2, 'Avant | Apr', 'au milieu d’un mot : deux lettres', 'End')
  await ctx.close()
}
const tout = process.argv.includes('--tout')
let rate = 0
try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  for (const [nom, essai] of Object.entries(CAS)) {
    try { await essai() } catch (e) { if (!tout) throw e; rate++; console.log('✗', nom, ':', String(e.message).split('\n')[0]) }
  }
  try { await telephone() } catch (e) { if (!tout) throw e; rate++; console.log('✗ téléphone :', String(e.message).split('\n')[0]) }
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
  if (rate) process.exitCode = 1
} catch (e) { console.error(e); console.error(errors); await page.screenshot({ path: 'e2e/out-ecrire-sous-image-ERREUR.png' }); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
