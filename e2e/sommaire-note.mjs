// Bloc « Sommaire » dans la note (0.3.12) : pose, mise à jour, clics, page web, PDF. node e2e/sommaire-note.mjs (après build)
import { preview } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const ctx = await b.newContext({ viewport: { width: 1500, height: 850 }, acceptDownloads: true })
const p = await ctx.newPage()
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const lorem = '<p>' + 'Texte de la section, assez long pour faire défiler la note. '.repeat(14) + '</p>'
const paste = (html) => p.evaluate((html) => {
  const dt = new DataTransfer(); dt.setData('text/html', html); dt.setData('text/plain', 'x')
  document.querySelector('.editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, html)
const lines = (pg = p, sel = '.editor .sommaire') => pg.$$eval(sel + ' .som-a', (a) => a.map((x) => x.textContent))
const types = () => p.evaluate(() => window.trame.editor.getJSON().content.map((n) => n.type))
/** Le titre est-il en haut de la zone de lecture ? */
const atTop = (text) => p.waitForFunction((text) => {
  const h = [...document.querySelectorAll('.paper .editor :is(h1,h2,h3)')].find((x) => x.textContent.includes(text))
  const top = document.querySelector('#scroll').getBoundingClientRect().top
  return h && h.getBoundingClientRect().height > 0 && Math.abs(h.getBoundingClientRect().top - top) < 60
}, text, { timeout: 5000 }).then(() => true, () => false)
/** Sélectionne le bloc et l'enlève (moins d'une demi-seconde après le clic d'avant, au même endroit, ce serait un double-clic). */
const remove = async () => {
  await p.waitForTimeout(600)
  await p.click('.editor .som-t'); await p.waitForSelector('.editor .sommaire.ProseMirror-selectednode'); await p.keyboard.press('Delete')
}
try {
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.click('#newNote'); await p.fill('#title', 'Guide VLAN'); await p.click('.editor')

  // pose par le bouton, dans une note sans titre
  await p.click('.tb-row button[title^="Sommaire dans la note"]')
  ok(await p.isVisible('.editor .sommaire .som-vide'), 'note sans titre : le bloc explique ce qu’il attend')
  ok((await types()).join() === 'sommaire,paragraph', 'la ligne vide est remplacée, et on peut écrire dessous')
  await p.keyboard.type('# Préparer')
  ok((await p.textContent('.editor h1')) === 'Préparer', 'le curseur est resté dans la note, sous le bloc')
  await p.waitForFunction(() => document.querySelector('.editor .som-a')?.textContent === '1 Préparer')
  ok(true, 'le titre tapé apparaît tout seul')
  await p.keyboard.press('Enter')
  await paste([lorem, '<h2>Matériel</h2>', lorem, '<h2>Câblage</h2>', lorem, lorem, '<h3>Ports</h3>', lorem, '<h1>Configurer</h1>', lorem, lorem, '<h2>Vérifier</h2>', lorem, lorem, '<pre><code>show vlan brief</code></pre>', lorem].join(''))
  await p.waitForTimeout(400)
  ok((await lines()).join('|') === '1 Préparer|1.1 Matériel|1.2 Câblage|1.2.1 Ports|2 Configurer|2.1 Vérifier', 'numérotation ' + (await lines()).join(' | '))

  // clics, titre plié compris
  await p.click('.editor .som-a:has-text("Vérifier")')
  ok(await atTop('Vérifier'), 'clic → le titre arrive en haut')
  await p.evaluate(() => { document.querySelector('#scroll').scrollTop = 0; const e = window.trame.editor; e.state.doc.descendants((n, pos) => { if (n.type.name === 'heading' && n.textContent === 'Configurer') e.view.dispatch(e.state.tr.setNodeAttribute(pos, 'folded', true)) }) })
  ok(await p.isHidden('.editor h2:has-text("Vérifier")'), 'partie pliée : « Vérifier » est caché')
  await p.click('.editor .som-a:has-text("Vérifier")')
  ok(await atTop('Vérifier'), 'clic vers un titre caché → la partie se déplie')

  // /sommaire au milieu d'une phrase : la phrase reste entière
  await p.evaluate(() => { const e = window.trame.editor; let at = 0; e.state.doc.forEach((n, pos) => { if (!at && n.type.name === 'paragraph') at = pos + 8 }); e.chain().focus().setTextSelection(at).run() })
  const before = await types()
  await p.keyboard.press('Control+p'); await p.keyboard.type('/sommaire'); await p.waitForTimeout(200); await p.keyboard.press('Enter')
  await p.waitForTimeout(200)
  const after = await types()
  ok(after.length === before.length + 1 && after.indexOf('sommaire', 1) === 3, 'commande /sommaire : posé après le paragraphe, sans le couper')
  await p.keyboard.press('Control+z')
  ok((await types()).join() === before.join(), 'Ctrl+Z l’enlève')

  // sélection, suppression
  await p.evaluate(() => { document.querySelector('#scroll').scrollTop = 0 })
  await p.click('.editor .som-t')
  ok(await p.isVisible('.editor .sommaire.ProseMirror-selectednode'), 'clic sur « Sommaire » : le bloc est sélectionné')
  await p.keyboard.press('Delete')
  ok(!(await types()).includes('sommaire'), 'Suppr l’enlève')
  await p.keyboard.press('Control+z')
  ok((await lines()).length === 6, 'Ctrl+Z le remet, avec ses lignes')
  await p.screenshot({ path: 'e2e/out-somnote-1.png' })

  // bouton du panneau Sommaire : en haut si on n'écrit pas, sinon à l'endroit du curseur ; absent si le bloc est déjà là
  ok((await p.textContent('#toc .toc-in')).includes('Voir dans la note'), 'panneau : la note a déjà son sommaire, le bouton le dit')
  await p.evaluate(() => { const s = document.querySelector('#scroll'); s.scrollTop = s.scrollHeight })
  await p.click('#toc .toc-in'); await p.waitForTimeout(200)
  ok(await p.evaluate(() => { const r = document.querySelector('.editor .sommaire').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight }), 'panneau : le clic y amène')
  await p.screenshot({ path: 'e2e/out-somnote-panneau2.png' })
  await remove()
  await p.click('#title'); await p.waitForSelector('#toc .toc-in:not(.there)')
  await p.screenshot({ path: 'e2e/out-somnote-panneau.png' })
  await p.click('#toc .toc-in')
  ok((await types()).indexOf('sommaire') === 0 && await p.isVisible('#toc .toc-in.there'), 'panneau : « Dans la note » le pose en haut')
  await remove()
  await p.click('.editor h2:has-text("Matériel")'); await p.keyboard.press('End'); await p.click('#toc .toc-in:not(.there)')
  const put = await types()
  ok(put.indexOf('sommaire') > 1 && put[put.indexOf('sommaire') - 1] === 'heading', 'panneau : le pose à l’endroit du curseur')
  await p.keyboard.press('Control+z'); await p.click('#title'); await p.click('#toc .toc-in:not(.there)')

  // de quoi remplir des pages : listes, code, et un tableau plus large que la feuille (tout le PDF est alors réduit)
  await p.click('.editor'); await p.keyboard.press('Control+End')
  const wide = '<table><tbody>' + Array.from({ length: 12 }, (_, i) => '<tr>' + Array.from({ length: 11 }, (_, j) => `<td>GigabitEthernet${i}/${j}</td>`).join('') + '</tr>').join('') + '</tbody></table>'
  await paste('<p>fin</p>' + lorem.repeat(9) + '<ul>' + '<li><p>Une puce avec un peu de texte.</p></li>'.repeat(30) + '</ul><pre><code>' + 'interface Gi0/1\n'.repeat(25) + '</code></pre>' + (process.env.LARGE === '0' ? '' : wide))
  await p.waitForTimeout(300)

  // relue après rechargement de la note, et dans les versions
  await p.click('#newNote'); await p.fill('#title', 'Autre note'); await p.click('.editor')
  await p.keyboard.type('[[Guide'); await p.waitForTimeout(250); await p.keyboard.press('Enter')
  await p.click('.tb-row button[title^="Sommaire dans la note"]'); await p.keyboard.type('# Annexe'); await p.waitForTimeout(400)

  // page web de deux notes : les clics restent dans la bonne note
  await p.click('#shareBtn'); await p.waitForSelector('.dlg.share')
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.sh-out:has-text("Page web")')])
  const html = readFileSync(await dl.path(), 'utf8')
  const v = await ctx.newPage()
  await v.setContent(html)
  ok((await lines(v, 'section:first-of-type')).join('|') === '1 Annexe', 'page web : le sommaire de la première note')
  await v.click('section:first-of-type a.notelink')
  ok((await lines(v, 'section:target')).length === 6, 'page web : le sommaire de la note liée')
  await v.click('section:target .som-a:has-text("Vérifier")')
  ok(await v.isVisible('h2:has-text("Vérifier")') && await v.isHidden('section:first-of-type'), 'page web : clic dans le sommaire → on reste dans la bonne note')
  ok(await v.evaluate(() => Math.abs(document.querySelector(':target').getBoundingClientRect().top) < 120), 'page web : le titre est à l’écran')
  await v.close()

  // PDF : chaque ligne du sommaire mène à la page de son titre
  const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('.sh-out:has-text("PDF")')])
  await pop.waitForSelector('section')
  await pop.waitForFunction(() => [...document.querySelectorAll('.som-p')].every((x) => x.textContent))
  // (la fenêtre d'impression de l'appli est déjà en cours d'impression : même page, dans un onglet à part)
  const printed = await pop.content()
  if (process.env.PAGE_PDF) writeFileSync(process.env.PAGE_PDF, printed)
  await pop.close()
  const pr = await ctx.newPage()
  await pr.setContent(printed)
  const data = await pr.pdf({ path: 'e2e/out-somnote.pdf', preferCSSPageSize: true })
  await pr.close()
  const pdf = await getDocument({ data: new Uint8Array(data), verbosity: 0 }).promise
  const found = []
  for (let i = 1; i <= pdf.numPages; i++) {
    for (const a of await (await pdf.getPage(i)).getAnnotations()) {
      if (typeof a.dest !== 'string' || !/-t\d+$/.test(a.dest)) continue
      const d = await pdf.getDestination(a.dest)
      const to = d ? await pdf.getPageIndex(d[0]) + 1 : 0
      const text = to ? (await (await pdf.getPage(to)).getTextContent()).items.map((x) => x.str).join('') : ''
      found.push({ dest: a.dest, to, text })
    }
  }
  const dests = [...new Set(found.map((f) => f.dest))]
  ok(dests.length === 7 && found.every((f) => f.to > 0), `PDF : ${dests.length} liens de sommaire, tous avec une page d’arrivée (${[...new Map(found.map((f) => [f.dest, f.to])).values()].join(', ')})`)
  ok(['Préparer', 'Matériel', 'Câblage', 'Ports', 'Configurer', 'Vérifier'].every((t, i) => found.find((f) => f.dest.endsWith('-t' + (i + 1)) && f.text.includes(t))), 'PDF : la page d’arrivée contient le titre')
  // … et le numéro écrit dans le sommaire est bien celui de la page
  const written = Object.fromEntries([...printed.matchAll(/href="#([^"]+-t\d+)"(?:(?!<\/a>).)*class="som-p">(\d+)</gs)].map((x) => [x[1], Number(x[2])]))
  ok(Object.keys(written).length === 7 && found.every((f) => written[f.dest] === f.to), 'PDF : numéros de page justes (' + Object.values(written).join(', ') + ')')
  ok(!errors.length, 'aucune erreur ' + errors.join(' / '))
} catch (e) { console.log(e.message, errors); process.exitCode = 1; await p.screenshot({ path: 'e2e/out-somnote-err.png' }).catch(() => {}) }
finally { await b.close(); await srv.close() }
