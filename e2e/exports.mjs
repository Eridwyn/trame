// Exports fidèles : une note qui contient TOUT ce que l'éditeur sait écrire (chaque bloc, chaque mise en forme) est
// comparée, élément par élément, à la page web (thème clair et sombre) et au PDF. Un type absent de la note d'essai,
// perdu ou d'un autre aspect à l'export = échec, et la version ne sort pas.   node e2e/exports.mjs (après build VITE_E2E=1)
//
// NOUVEAU TYPE DE BLOC OU DE MISE EN FORME ? L'essai échoue avec son nom : ajoute-le dans NOTE ci-dessous, avec un
// texte repère « §nom§ » dedans (ou, sans texte, une vérification dans MEDIAS).
import { preview } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const t = (text, ...marks) => ({ type: 'text', text, ...(marks.length ? { marks: marks.map((m) => (typeof m === 'string' ? { type: m } : m)) } : {}) })
const p = (...c) => ({ type: 'paragraph', content: c.map((x) => (typeof x === 'string' ? t(x) : x)) })
const n = (type, attrs, ...content) => ({ type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) })
const mark = (type, attrs) => ({ type, attrs })
const svg = (w, h, c) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${c}"/></svg>`)
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC'
const cell = (type, text, attrs) => n(type, attrs ?? null, text ? p(text) : n('paragraph'))

/** `autre` : l'identifiant d'une autre note du partage (lien entre notes). */
const NOTE = (autre) => n('doc', null,
  n('sommaire'),
  n('heading', { level: 1 }, t('§titre 1§')), n('heading', { level: 2 }, t('§titre 2§')), n('heading', { level: 3 }, t('§titre 3§')), n('heading', { level: 4 }, t('§titre 4§')),
  p('§paragraphe§'),
  p(t('§gras§', 'bold'), t('§italique§', 'italic'), t('§souligné§', 'underline'), t('§barré§', 'strike'), t('§code en ligne§', 'code'), t('§exposant§', 'superscript'), t('§indice§', 'subscript'), t('§touche§', 'kbd')),
  p(t('§lien§', mark('link', { href: 'https://example.org/' })), t('§surligné§', 'highlight'), t('§surligné rose§', mark('highlight', { color: '#ffd1dc' })), t('§commenté§', mark('comment', { text: 'Remarque' }))),
  p(t('§couleur§', mark('textStyle', { color: '#d62828' })), t('§taille§', mark('textStyle', { fontSize: '22px' })), t('§police§', mark('textStyle', { font: 'livre' }))),
  n('paragraph', { textAlign: 'center' }, t('§centré§')), n('paragraph', { textAlign: 'right' }, t('§à droite§')), n('paragraph', { textAlign: 'justify' }, t('§justifié§')),
  p('Le code est ', t('hors-de-vue', mark('secret', { ref: null })), ' à gauche'),
  p('Avant le retour', n('hardBreak'), '§après le retour§'),
  n('bulletList', null, n('listItem', null, p('§puce§'), n('bulletList', null, n('listItem', null, p('§sous puce§'))))),
  n('orderedList', null, n('listItem', null, p('§numéro§'))),
  n('taskList', null, n('taskItem', { checked: false }, p('§à faire§')), n('taskItem', { checked: true }, p('§faite§'))),
  n('blockquote', null, p('§citation§')),
  n('horizontalRule'),
  n('codeBlock', { language: 'bash' }, t('echo "§code§" # commentaire')),
  ...['info', 'warn', 'ok'].map((kind) => n('callout', { kind }, p(`§encadré ${kind}§`))),
  n('foldBlock', { open: true }, p('§dépliant ouvert§'), p('§dans le dépliant ouvert§')),
  n('foldBlock', { open: false }, p('§dépliant fermé§'), p('§caché dans le dépliant§')),
  n('table', null,
    n('tableRow', null, cell('tableHeader', '§titre de colonne§'), cell('tableHeader', '§titre coloré§', { background: '#cfe8ff' })),
    n('tableRow', null, cell('tableCell', '§cellule§'), cell('tableCell', '§cellule colorée§', { background: '#d8f5d0' })),
    n('tableRow', null, cell('tableCell', '§cellule en bas§', { valign: 'bottom' }), cell('tableCell', '§sans coupure§', { nowrap: true }))),
  n('table', { align: 'center' }, n('tableRow', null, cell('tableCell', '§tableau centré§'))),
  // nouveau tableau : colonnes habillées d'après leur titre, une ligne masquée par un filtre (site « Caché »), total dessous
  n('table', { cls: 'tr2 cache.site.WyJDYWNow6kiXQ' },
    n('tableRow', null, ...['§titre réglé§', 'Prix', 'Pour le', 'État', 'Qui', 'Reçu', 'Adresse IP', 'Site'].map((x) => cell('tableHeader', x))),
    n('tableRow', null, ...['SRV-1', '1150', '14/01/2031', 'Fait §pastille§', '§personne§', 'x', '10.0.0.1/24', '§site§'].map((x) => cell('tableCell', x))),
    n('tableRow', null, ...['PC-2', '12,5 €', '02/01/2020', 'À faire', 'Léa', '', '10.0.0.2/24', 'Metz'].map((x) => cell('tableCell', x))),
    n('tableRow', null, ...['PC-3', '99 €', '', 'En panne', 'Secret', '', '10.0.0.3/24', 'Caché'].map((x) => cell('tableCell', x)))),
  n('image', { src: PNG, width: '200px', align: 'center', caption: '§légende centrée§' }),
  n('image', { src: PNG, width: '150px', align: 'right' }), n('image', { src: PNG, small: true, alt: 'petite' }),
  n('image', { src: PNG, width: '120px', caption: '§légende§' }),
  n('image', { src: PNG, width: '120px', cls: 'flou-100-100-300-300' }),
  n('drawing', { src: svg(320, 90, '#4457ff'), caption: '§légende du dessin§' }),
  n('imageRow', null, n('image', { src: PNG, caption: '§légende en rangée§' }), n('drawing', { src: svg(200, 120, '#0aa') })),
  n('video', { src: 'data:video/webm;base64,GkXfo0AgQoaBAUL3gQFC8oEEQvOBCEKCQAR3ZWJtQoeBAkKFgQIYU4BnQI0VSalmQCgq17FAAw9CQE2AQAZ3aGFtbXlXQUAGd2hhbW15RIlACECPQAAAAAAAFlSua0AxrkAu14EBY8WBAZyBACK1nEADdW5khkAFVl9WUDglhohAA1ZQOIOBAeBABrCBCLqBCB9DtnVAIueBAKNAHIEAAIAwAQCdASoIAAgAAUAmJaQAA3AA/vz0AAA=', width: '260px' }),
  n('youtube', { href: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
  p('Pièce jointe : ', n('pdfAttachment', { href: 'data:application/pdf;base64,JVBERi0xLjQK', name: '§pièce§.pdf', size: '12 Ko' }), ' et note : ', n('noteLink', { id: autre, title: '§lien de note§' })),
  n('rawHtml', { html: '<dl><dt>§terme§</dt><dd style="background:#ffe8a3;padding:6px">§définition§</dd></dl>' }),
  // le même tableau montré autrement
  ...[['fic', '§fiche§'], ['etat', '§carte§'], ['cal', '§jour§'], ['gr', '§barre§'], ['org', '§chef§']].map(([v, name]) => n('table', { cls: `tr2 vue-${v} graph.bar` }, ...[
    ['Nom', 'Prix', 'Note', 'Pour le', 'État', 'Sous'], [name, '12', '3', '14/01/2031', 'Fait', ''], ['Baie', '1150', '8', '20/01/2031', 'À faire', name], ['Local', '99', '7', '', 'En panne', name], ['Toit', '30', '7', '', 'En panne', name],
  ].map((r, i) => n('tableRow', null, ...r.map((x) => cell(i ? 'tableCell' : 'tableHeader', x)))))),
  // un tableau de réseau avec son schéma, le schéma seul, puis la configuration
  ...['deux', 'sch', 'cfg'].map((v) => n('table', { cls: `tr2 vue-${v}` }, ...[['Équipement', 'Adresse IP', 'Port SW-01', 'VLAN', 'Notes'], ['PC-01', '10.1.10.11/24', 'Gi0/1', '10', v === 'deux' ? '§réseau§' : ''], ['SRV-01', '10.1.20.10/24', 'Gi0/2', '20', '']].map((r, i) => n('tableRow', null, ...r.map((x) => cell(i ? 'tableCell' : 'tableHeader', x)))))),
  p('§fin§'))

/** Dans l'éditeur, ces textes sont montrés autrement (accepté) : l'export garde le texte, pas le même habillage. */
const DIFFERENT = {
  code: { cadres: 'la barre du bloc (langage, Copier) prend 20 px de plus en haut' },
  'caché dans le dépliant': { visible: 'fermé dans la note, toujours montré à l’export' },
}
/** Au PDF seulement : le code sort en foncé sur clair, pour rester lisible sur le papier. */
const PAPER = { ...DIFFERENT, code: { cadres: '', couleur: '' } }

/** Aspect d'un texte repère : ce qu'on voit, quelle que soit la structure (l'éditeur a des boutons et des cadres en plus). */
function aspects([root, printing]) {
  const base = document.querySelector(root), out = {}
  const clear = (c) => c === 'transparent' || /, 0\)$/.test(c)
  const w = document.createTreeWalker(base, NodeFilter.SHOW_TEXT)
  for (let x = w.nextNode(); x; x = w.nextNode()) {
    if (x.parentElement.closest('.sommaire,button')) continue
    const m = /§([^§]+)§/.exec(x.data)
    if (!m) continue
    const e = x.parentElement, s = getComputedStyle(e), r = document.createRange()
    r.setStart(x, m.index); r.setEnd(x, m.index + m[0].length)
    const vis = r.getClientRects().length > 0 && s.visibility === 'visible'
    const deco = new Set(), boxes = []
    let ink = true
    for (let a = e; a && a !== base; a = a.parentElement) {
      const c = getComputedStyle(a)
      if (c.textDecorationLine !== 'none') deco.add(c.textDecorationLine)
      const borders = ['Top', 'Right', 'Bottom', 'Left'].map((k) => (c[`border${k}Style`] !== 'none' && parseFloat(c[`border${k}Width`]) > 0 && !clear(c[`border${k}Color`]) ? `${c[`border${k}Width`]} ${c[`border${k}Style`]} ${c[`border${k}Color`]}` : '-'))
      if (clear(c.backgroundColor) && borders.every((b) => b === '-')) continue
      if (!clear(c.backgroundColor) && c.printColorAdjust !== 'exact') ink = false
      const inline = c.display.startsWith('inline')
      boxes.push([clear(c.backgroundColor) ? 'sans fond' : `fond ${c.backgroundColor}`, new Set(borders).size === 1 ? borders[0] : borders.join(' / '), `coins ${c.borderRadius}`, `marge int. ${inline ? [c.paddingLeft, c.paddingRight] : c.padding}`].join(', '))
    }
    const block = e.closest('p,h1,h2,h3,h4,pre,td,th,figcaption,li,dt,dd,div') ?? e, b = getComputedStyle(block)
    out[m[1]] = {
      visible: vis, couleur: s.color, taille: s.fontSize, graisse: s.fontWeight, italique: s.fontStyle, police: s.fontFamily,
      trait: [...deco].sort().join(' '), 'hauteur dans la ligne': s.verticalAlign, alignement: b.textAlign.replace('start', 'left'), cadres: boxes.join(' ; ') || 'aucun',
      ...(printing ? { 'fond imprimé': ink } : {}),
    }
  }
  return out
}

/** Blocs sans texte : présents, chargés, de la même taille et à la même place. */
function medias(root) {
  const base = document.querySelector(root)
  const box = base.getBoundingClientRect(), cs = getComputedStyle(base), left = box.left + parseFloat(cs.paddingLeft), width = box.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
  const place = (e) => {
    const r = e.getBoundingClientRect(), a = r.left - left, b = left + width - r.right
    return { large: Math.round(r.width), haut: Math.round(r.height), cale: Math.abs(a - b) < 3 && a > 3 ? 'centre' : a > b + 3 ? 'droite' : 'gauche', coins: getComputedStyle(e).borderRadius }
  }
  const out = {}
  const pick = (sel) => [...base.querySelectorAll(sel)].filter((e) => !e.closest('.yt') && !e.classList.contains('ProseMirror-separator'))
  pick('img').forEach((e, i) => { out[`image ${i + 1}`] = { ...place(e), chargée: e.naturalWidth > 0 } })
  pick('video').forEach((e) => { out['vidéo'] = { ...place(e), source: !!e.getAttribute('src') } })
  pick('hr').forEach((e) => { const s = getComputedStyle(e); out['ligne de séparation'] = { trait: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, large: place(e).large } })
  // habit du nouveau tableau : ce que chaque case MONTRE (texte remplacé, pastille, case, icône, initiales), et la ligne du dessous
  const seen = (e) => {
    const before = getComputedStyle(e, '::before'), after = getComputedStyle(e, '::after').content, s = getComputedStyle(e), raw = [...e.childNodes].map((x) => (x.nodeType === 3 || getComputedStyle(x).display !== 'none' ? x.textContent : '')).join('')
    return [after === 'none' || after === 'normal' ? raw : after.replace(/^"|"$/g, ''), s.color, s.backgroundColor, s.borderRadius, before.content === 'none' ? '' : [before.content, before.width, before.backgroundColor, before.borderColor, before.maskImage.length, before.backgroundImage.length].join(' ')].join(' · ')
  }
  const cells = [...base.querySelectorAll('table.tr2 td, table.tr2 th')].filter((e) => e.getClientRects().length)
  cells.forEach((e, i) => { out[`case ${i + 1} du nouveau tableau`] = { montre: seen(e.querySelector('p')), alignée: getComputedStyle(e).textAlign.replace('start', 'left') } })
  out['nouveau tableau'] = { cases: cells.length, dessous: [...base.querySelectorAll('.tr-foot :is(.tr-sum,.tr-seen,.tr-done)')].map((e) => e.textContent).join(' | '), coins: getComputedStyle(base.querySelector('table.tr2')).borderRadius }
  // tableaux montrés autrement : mêmes valeurs, mêmes couleurs, mêmes longueurs de barres
  for (const [i, v] of [...base.querySelectorAll('.tr-view')].entries()) {
    const all = (sel, f) => [...v.querySelectorAll(sel)].map(f).join(' | '), look = (e, ...k) => k.map((x) => getComputedStyle(e)[x]).join(' ')
    const net = v.matches('.tv-net') ? { schéma: all('.tv-schema :is(svg,img)', (e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.width)} × ${Math.round(r.height)}` }), config: all('.tv-config :is(b,pre)', (e) => `${e.textContent} ${look(e, 'color', 'fontSize')}`) } : {}
    out[`tableau en ${v.className.match(/tv-(\w+)/)[1]} (${i + 1})`] = {
      ...net,
      valeurs: all('.tv-val:not(:empty)', (e) => seen(e.firstElementChild ?? e)), titres: all('dt:not(:has(+dd>:empty)),small,.tv-title b,.tv-day,.tv-caption', (e) => e.textContent), cadres: all('.tv-card,.tv-lane,.tv-item,.tv-event,.tv-node,.tv-chart', (e) => look(e, 'backgroundColor', 'borderColor', 'borderRadius')),
      barres: all('.tv-bar', (e) => `${Math.round(33 * e.firstChild.getBoundingClientRect().width / Math.max(...[...e.parentElement.querySelectorAll('i')].map((i) => i.getBoundingClientRect().width)))} ${e.textContent} ${look(e.firstChild, 'backgroundColor')}`),
    }
  }
  const row = pick('.imgrow img').map((e) => Math.round(e.getBoundingClientRect().top))
  out['images côte à côte'] = { alignées: row.length === 2 && row[0] === row[1] }
  const yt = base.querySelector('.yt')
  out['vidéo YouTube'] = { présente: !!yt && yt.getBoundingClientRect().height > 10 }
  out.sommaire = { lignes: [...base.querySelectorAll('.sommaire a.som-a')].map((a) => a.textContent.replace(/\s+/g, ' ').trim()).join(' | ') }
  out['cases à cocher'] = { état: pick('li input[type=checkbox]').map((c) => (c.checked ? 'cochée' : 'vide') + (c.getBoundingClientRect().width >= 12 ? '' : ' (invisible)')).join(', ') }
  const list = (m) => { const li = [...base.querySelectorAll('li')].find((x) => x.textContent.includes(m)); return li ? getComputedStyle(li).listStyleType : 'absente' }
  out['puces et numéros'] = { puce: list('§puce§'), 'sous puce': getComputedStyle([...base.querySelectorAll('li li')].find((x) => x.textContent.includes('§sous puce§'))).listStyleType, numéro: list('§numéro§') }
  return out
}

const failures = []
function compare(where, want, got, accepted = DIFFERENT) {
  let bad = 0
  for (const [name, a] of Object.entries(want)) {
    const b = got[name]
    if (!b) { failures.push(`${where} : « ${name} » a disparu`); bad++; continue }
    for (const [k, v] of Object.entries(a)) {
      if (accepted[name] && k in accepted[name]) continue
      const same = typeof v === 'number' ? Math.abs(v - b[k]) <= 2 : v === b[k]
      if (!same) { failures.push(`${where} : « ${name} », ${k}\n      note   : ${v}\n      export : ${b[k]}`); bad++ }
    }
  }
  console.log(bad ? `✗ ${where} : ${bad} écart(s)` : `ok : ${where} : ${Object.keys(want).length} éléments identiques`)
}

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 5000 }, acceptDownloads: true, colorScheme: 'light' })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  const other = await page.evaluate(() => window.trame.store.create('Général', 'Autre note').id)
  const doc = NOTE(other)
  const kinds = new Set()
  JSON.stringify(doc, (k, v) => { if (v && typeof v === 'object' && typeof v.type === 'string') kinds.add(v.type); return v })
  await page.evaluate(async (d) => { const x = window.trame.store.create('Général', 'Tous les blocs', d); await window.trame.store.flush(); window.trame.open(x.id) }, doc)
  await page.waitForFunction(() => document.querySelector('.editor .ProseMirror, .ProseMirror.editor, .editor')?.textContent.includes('§fin§'))

  // ---------- la note d'essai contient-elle tout ce que l'éditeur sait écrire ?
  const schema = await page.evaluate(() => { const s = window.trame.editor.schema; return [...Object.keys(s.nodes), ...Object.keys(s.marks)] })
  const missing = schema.filter((k) => !kinds.has(k))
  ok(!missing.length, `la note d’essai contient les ${schema.length} types de blocs et de mises en forme` + (missing.length ? ` ; IL MANQUE : ${missing.join(', ')} (à ajouter dans NOTE, e2e/exports.mjs)` : ''))
  const lost = await page.evaluate(() => { const k = new Set(); window.trame.editor.state.doc.descendants((x) => { k.add(x.type.name); x.marks.forEach((m) => k.add(m.type.name)) }); return [...k] })
  ok(schema.every((k) => k === 'doc' || lost.includes(k)), 'l’éditeur les garde tous')

  // ---------- la note telle qu'on la voit (dépliant fermé : ouvert pour lire l'aspect de ce qu'il cache)
  const images = (pg) => pg.waitForFunction(() => [...document.querySelectorAll('.editor img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => undefined)
  await images(page); await page.waitForTimeout(600)
  const root = await page.evaluate(() => (document.querySelector('.ProseMirror.editor') ? '.ProseMirror.editor' : '.editor'))
  await page.screenshot({ path: 'e2e/out-exports-note.png', fullPage: false })
  const light = await page.evaluate(aspects, [root, false]), lightMedia = await page.evaluate(medias, root)
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  const dark = await page.evaluate(aspects, [root, false])
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  const width = await page.evaluate((r) => document.querySelector(r).clientWidth, root)
  ok(Object.keys(light).length >= 50, `${Object.keys(light).length} textes repères lus dans la note`)

  // ---------- la page web, telle qu'on la télécharge
  await page.click('#shareBtn'); await page.waitForSelector('.dlg.share')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.sh-out:has-text("Page web")')])
  const html = readFileSync(await dl.path(), 'utf8')
  writeFileSync('e2e/out-exports.html', html)
  ok(!/Secret|Caché|WyJDYWNow/.test(html), 'une ligne masquée par un filtre n’est nulle part dans le fichier donné')
  ok(!html.includes('hors-de-vue') && html.includes('██████'), 'une donnée floutée n’est nulle part dans le fichier donné, une barre la remplace')
  const view = await ctx.newPage()
  view.on('pageerror', (e) => errors.push(e.message))
  await view.setContent(html); await images(view)
  // même largeur de texte que dans la note, pour comparer les tailles
  await view.addStyleTag({ content: `main>section{max-width:none!important;width:max-content}main>section>.editor{width:${width}px}` })
  for (const [name, scheme, want] of [['thème clair', 'light', light], ['thème sombre', 'dark', dark]]) {
    await view.emulateMedia({ colorScheme: scheme })
    await view.locator('.editor').first().screenshot({ path: `e2e/out-exports-web-${scheme}.png` })
    compare(`page web, ${name}`, want, await view.evaluate(aspects, ['.editor', false]))
  }
  await view.emulateMedia({ colorScheme: 'light' })
  compare('page web, blocs sans texte', lightMedia, await view.evaluate(medias, '.editor'))

  // ---------- le PDF, depuis un appareil en thème sombre, « Graphiques d'arrière-plan » décoché (le cas par défaut)
  await view.emulateMedia({ colorScheme: 'dark', media: 'print' })
  const printed = await view.evaluate(aspects, ['.editor', true])
  compare('PDF, aspect', light, printed, PAPER)
  const faded = Object.entries(printed).filter(([, a]) => !a['fond imprimé']).map(([k]) => k)
  if (faded.length) failures.push(`PDF : fond de couleur non imprimé (print-color-adjust) : ${faded.join(', ')}`)
  const pdf = await view.pdf({ path: 'e2e/out-exports.pdf', format: 'A4', printBackground: false })
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const file = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise
  let text = ''
  for (let i = 1; i <= file.numPages; i++) text += (await (await file.getPage(i)).getTextContent()).items.map((x) => x.str).join('')
  const flat = text.replace(/\s+/g, '')
  if (flat.includes('hors-de-vue')) failures.push('PDF : une donnée floutée y est encore')
  const gone = Object.keys(light).filter((k) => !flat.includes(`§${k}§`.replace(/\s+/g, '')))
  if (gone.length) failures.push(`PDF : texte absent : ${gone.join(', ')}`)
  else console.log(`ok : PDF (${file.numPages} pages) : les ${Object.keys(light).length} textes y sont`)

  // ---------- en haut et en bas du papier : le numéro de page seul, même quand « En-têtes et pieds de page » est coché (le cas par défaut).
  // Le modèle d'origine du navigateur (date, titre, adresse) : un modèle fourni ici s'afficherait toujours, sans rien prouver
  const edges = await view.pdf({ path: 'e2e/out-exports-bords.pdf', displayHeaderFooter: true, margin: { top: '15mm', bottom: '15mm', left: '15mm', right: '15mm' } })
  const paper = await getDocument({ data: new Uint8Array(edges), verbosity: 0 }).promise
  const paperHeight = (await paper.getPage(1)).view[3]
  for (let i = 1; i <= paper.numPages; i++) {
    const items = (await (await paper.getPage(i)).getTextContent()).items.filter((x) => x.str.trim())
    const high = items.filter((x) => x.transform[5] > paperHeight - 42).map((x) => x.str).join(' ')
    if (high) failures.push(`PDF, page ${i} : en haut « ${high} » ajouté par le navigateur`)
    const low = items.filter((x) => x.transform[5] < 42).map((x) => x.str).join('')
    if (low !== String(i)) failures.push(`PDF, page ${i} : en bas « ${low} » au lieu du numéro de page`)
  }
  console.log(`bords du papier vérifiés sur ${paper.numPages} pages`)

  if (failures.length) { console.log(`\n${failures.length} écart(s) entre la note et ses exports :`); for (const f of failures) console.log('  - ' + f); throw new Error('ÉCHEC : un bloc sort autrement que dans la note') }
  ok(!errors.length, 'aucune erreur ' + errors.join(' | '))
} catch (e) { console.log(e.message); process.exitCode = 1 } finally { await browser.close(); await srv.close() }
