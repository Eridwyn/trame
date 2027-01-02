// Barre d'écriture (légère, complète, téléphone), menu « / », icônes brodées et fil. node e2e/barre.mjs (après la fabrication e2e)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch({ barre: 'legere' })
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const open = async (options) => {
  const p = await (await b.newContext(options)).newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await watch(p) // avant la page : même sur une machine lente, aucun dessin du lancement n'est raté
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.click('#newNote')
  await p.evaluate(() => window.trame.editor.commands.setContent('<p>Le serveur distribue les adresses.</p><pre><code>ls /var</code></pre><p>fin</p>', { emitUpdate: true }))
  return p
}
const painted = (p, sel) => p.$$eval(sel, (l) => l.filter((c) => c.offsetParent).map((c) => { const x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n / (d.length / 4) }))
const shown = (p) => p.evaluate(() => document.querySelector('.tb-main').classList.contains('show'))
const select = (p, a, z) => p.evaluate(([x, y]) => { window.trame.editor.commands.setTextSelection({ from: x, to: y }); window.trame.editor.commands.focus() }, [a, z])
const text = (p) => p.evaluate(() => window.trame.editor.getText())
const wait = (p, ms = 250) => p.waitForTimeout(ms)

/** Note, image par image, chaque barre où un fil est vraiment dessiné, posé pile sur elle. */
const watch = (p) => p.addInitScript(() => {
  window.__fil = new Set()
  const look = () => {
    for (const c of document.querySelectorAll('.ic-thread')) {
      const a = c.getBoundingClientRect(), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let n = 0; for (let i = 3; i < d.length; i += 16) if (d[i] > 40) n++
      const g = [...document.querySelectorAll('.topbar,.tb-row,.tb-quick,.brand-tools')].find((e) => { const r = e.getBoundingClientRect(); return r.width && Math.abs(r.left - a.left) + Math.abs(r.top - a.top) + Math.abs(r.width - a.width) < 2 })
      if (n > 3 && g) window.__fil.add(g.className.split(' ')[0])
    }
    requestAnimationFrame(look)
  }
  look()
})
const seen = (p) => p.evaluate(() => { const l = [...window.__fil]; window.__fil.clear(); return l })

async function computer() {
  const p = await open({ viewport: { width: 1280, height: 800 } })
  await wait(p, 2600)
  { const l = await seen(p); ok(l.includes('topbar') && l.includes('tb-quick'), 'au lancement, un fil coud chaque barre, au bon endroit : ' + l) }
  ok((await painted(p, '.topbar .ic canvas,.tb-quick .ic canvas,.brand-tools .ic canvas')).every((n) => n > 0.03), 'toutes les icônes visibles sont brodées')
  ok(!(await p.$('.ic-thread')), 'au repos : aucun fil, rien ne tourne')

  await select(p, 1, 1); await wait(p)
  ok(!(await shown(p)), 'barre légère : rien sans sélection')
  await select(p, 4, 11); await wait(p)
  ok(await shown(p), 'texte sélectionné : la barre apparaît')
  await wait(p, 900); ok((await seen(p)).includes('tb-row'), 'la première fois, le fil dessine la barre légère')
  const [bar, line] = await p.evaluate(() => { const r = (e) => e.getBoundingClientRect().toJSON(); return [r(document.querySelector('.tb-main')), r(getSelection().getRangeAt(0))] })
  ok(bar.bottom <= line.top || bar.top >= line.bottom, 'elle ne cache pas le texte choisi')
  await p.click('.tb-main [title^="Gras"]')
  ok(await p.evaluate(() => window.trame.editor.isActive('bold')) && await shown(p), 'Gras appliqué, la barre reste')
  await p.click('.tb-main .hlpal .pal-open'); await p.click('.hlpal .pal button[title="Vert"]')
  ok(await p.evaluate(() => window.trame.editor.isActive('highlight')), 'surligné depuis la palette')
  await p.click('.tb-main [title^="Le reste"]')
  ok(await p.isVisible('.tb-more [title^="Citation"]'), '⋯ montre le reste')
  await p.keyboard.press('Escape'); await wait(p)
  ok(!(await shown(p)), 'Échap la ferme'); await select(p, 4, 15); await wait(p)
  ok(await shown(p), 'elle revient à la sélection suivante')
  const code = await p.evaluate(() => { let at = 0; window.trame.editor.state.doc.descendants((n, pos) => { if (n.type.name === 'codeBlock') at = pos + 1 }); return at })
  await select(p, code, code + 3); await wait(p)
  ok(!(await shown(p)), 'pas de barre sur un bloc de code')
  await p.keyboard.press('Alt+F10'); await wait(p)
  ok(await p.evaluate(() => document.activeElement?.closest('.tb-main') !== null), 'Alt+F10 : la barre au clavier'); await p.keyboard.press('Escape')

  await select(p, code, code); await p.keyboard.type('/tab'); await wait(p)
  ok(!(await p.$('.sg-box')), 'pas de menu dans le code')
  await p.evaluate(() => window.trame.editor.commands.focus('end'))
  await p.keyboard.press('Enter'); await p.keyboard.type('cd /'); await wait(p)
  ok(await p.isVisible('.sg-box'), '/ après une espace : le menu s’ouvre')
  await p.keyboard.press('Enter'); await wait(p)
  ok((await text(p)).includes('cd /\n'), 'Entrée sans rien choisir : le texte reste tel quel')
  await p.keyboard.type('/etc/hosts et/ou'); await wait(p)
  ok(!(await p.$('.sg-box')) && (await text(p)).includes('/etc/hosts et/ou'), 'un chemin n’ouvre rien et reste écrit')
  await p.keyboard.press('Enter'); await p.keyboard.type('/encadre att'.slice(0, 8)); await wait(p)
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await wait(p)
  ok(await p.evaluate(() => window.trame.editor.isActive('callout')) && !(await text(p)).includes('/encadr'), '/encadr puis Entrée : un encadré, sans laisser le texte tapé')
  await p.evaluate(() => window.trame.editor.commands.focus('end')); await p.keyboard.press('Enter'); await p.keyboard.press('Enter')
  await p.keyboard.type('/tableau'); await wait(p); await p.keyboard.press('Enter')
  await p.waitForSelector('.tr-size'); await p.keyboard.press('Enter'); await wait(p)
  ok(await p.isVisible('.editor table') && await p.isVisible('.tb-ctx [title^="Ligne en dessous"]'), '/tableau : la taille, puis le tableau et sa barre')
  await p.keyboard.type('mot')
  { const L = p.locator('.editor table :is(td,th)'), a = await L.first().boundingBox(), z = await L.last().boundingBox(); await p.mouse.move(a.x + 20, a.y + 14); await p.mouse.down(); await p.mouse.move(z.x + 20, z.y + 14, { steps: 6 }); await p.mouse.up(); await wait(p) }
  ok(await p.evaluate(() => { const m = document.querySelector('.tb-main').getBoundingClientRect(), C = [...document.querySelectorAll('.selectedCell')].map((c) => c.getBoundingClientRect()); return C.length > 1 && (m.width > 0 && C.every((c) => m.bottom <= c.top || m.top >= c.bottom)) }), 'cases choisies dans un tableau : la barre ne les couvre pas')
  await p.keyboard.press('Escape')
  await p.click('.tb-quick [title^="Insérer"]')
  ok(await p.isVisible('.ins-menu'), '＋ ouvre la même liste'); await p.keyboard.press('Escape')

  await p.click('#shareBtn'); await p.waitForSelector('.overlay')
  await p.waitForSelector('.ic-thread', { state: 'attached', timeout: 2000 }); ok(true, 'un panneau s’ouvre : le fil part broder son icône')
  ok(await p.evaluate(() => { const v = document.querySelector('.overlay'), s = getComputedStyle(v, '::before'), t = document.querySelector('.topbar').getBoundingClientRect(); return getComputedStyle(v).backgroundImage === 'none' && getComputedStyle(v).backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(s.top) === t.top && parseFloat(s.height) === t.height }), 'le voile laisse la barre au clair')
  await p.setViewportSize({ width: 1200, height: 800 }); await wait(p); ok(!(await p.$('.ic-clear')), 'fenêtre redimensionnée : le voile redevient entier'); await p.setViewportSize({ width: 1280, height: 800 })
  await wait(p, 1500)
  ok(!(await p.$('.ic-thread')), 'puis le fil est rentré')
  await p.keyboard.press('Escape'); await wait(p, 2200)
  ok((await painted(p, '.topbar .ic canvas')).every((n) => n > 0.03) && !(await p.$('.ic-thread')), 'panneau fermé : toutes les icônes sont recousues')

  await p.evaluate(() => window.trame.run('barre', 'complete')); await wait(p)
  ok(await p.isVisible('.tb-row [title^="Aligner à gauche"]') && await p.isVisible('.tb-row [title^="Insérer une image"]') && !(await p.isVisible('.tb-quick')), 'barre complète : tous les boutons en haut')
  await p.reload(); await ouvrirCoffre(p)
  ok(await p.evaluate(() => document.documentElement.dataset.bar === 'full'), 'le choix est gardé')
}
async function phone() {
  const p = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })
  await wait(p, 900)
  const r = await p.evaluate(() => { const m = document.querySelector('.tb-main').getBoundingClientRect(); return { bottom: m.bottom, wide: document.documentElement.scrollWidth, small: [...document.querySelectorAll('.tb-main>.tb-row:first-child button:not(.pal button)')].filter((b) => b.getBoundingClientRect().height < 44).length } })
  ok(r.bottom === 780 && r.wide === 390 && !r.small, 'téléphone : la barre est en bas, assez grande pour le doigt, rien ne déborde')
  await p.tap('.tb-main [title^="Insérer :"]'); await wait(p)
  ok(await p.isVisible('.tb-more [title^="Encadré info"]'), '＋ ouvre le reste')
  await p.tap('.tb-more [title^="Encadré info"]'); await wait(p)
  ok(await p.evaluate(() => window.trame.editor.isActive('callout')) && !(await p.isVisible('.tb-more')), 'encadré ajouté, le panneau se referme')
  await p.tap('#editBtn'); await wait(p)
  ok(!(await p.isVisible('.tb-main')), '✓ : lecture, plus de barre')
}
async function still() {
  const p = await open({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
  await p.click('#shareBtn'); await p.waitForSelector('.overlay'); await wait(p, 300)
  ok(!(await p.$('.ic-thread')) && (await painted(p, '.topbar .ic canvas')).every((n) => n > 0.03), 'animations réduites : aucun fil, icônes entières')
}
try {
  await Promise.all([computer(), phone(), still()])
  ok(!errors.length, 'aucune erreur ' + errors.join(' | '))
  console.log('BARRE OK')
} catch (e) { console.error(e.message); process.exitCode = 1 } finally { await b.close(); srv.httpServer.close(); process.exit() }
