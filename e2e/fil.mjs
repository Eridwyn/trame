// Le fil, dans la vraie application : le brin sous la case, le panneau, aller voir sans le fermer, changer partout,
// tout annuler, notes changées entre-temps, téléphone : node e2e/fil.mjs (après build VITE_E2E=1)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const same = (a, e, m) => ok(JSON.stringify(a) === JSON.stringify(e), `${m}${JSON.stringify(a) === JSON.stringify(e) ? '' : ` : ${JSON.stringify(a)} au lieu de ${JSON.stringify(e)}`}`)

const para = (t) => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] })
const code = (t) => ({ type: 'codeBlock', content: [{ type: 'text', text: t }] })
const table = (rows, cls = 'tr2') => ({ type: 'table', attrs: { cls }, content: rows.map((r, i) => ({ type: 'tableRow', content: r.map((t) => ({ type: i ? 'tableCell' : 'tableHeader', content: [para(t)] })) })) })
const doc = (...content) => ({ type: 'doc', content })
const NET = [['Équipement', 'Adresse IP', 'VLAN'], ['SRV-1', '192.168.10.11/24', '10'], ['PC-02', '192.168.20.2/24', '20']]
const at = (p, r, c) => p.locator('.ProseMirror table tr').nth(r).locator('td,th').nth(c)
const text = (p, title) => p.evaluate((t) => { const a = window.trame; a.commitEditor(); const n = a.store.active.find((n) => n.title === t), out = []; const w = (x) => { if (x.text) out.push(x.text); x.content?.forEach(w); if (/^(paragraph|codeBlock)$/.test(x.type)) out.push('|') }; w(n.doc); return out.join('').replace(/\|+$/, '|') }, title)
async function ready(p) {
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text x="5" y="30">192.168.10.11/24</text></svg>')
  await p.evaluate(({ docs }) => {
    const a = window.trame
    for (const [t, d] of docs) { a.newNote(t); a.editor.commands.setContent(d); a.commitEditor() }
    a.editor.commands.blur()
  }, { docs: [
    ['Sauvegardes', doc(para('SRV-1 (192.168.10.11) est sauvegardé à 2 h'), code('ping 192.168.10.11\nssh admin@192.168.10.11'))],
    ['Journal de panne', doc(para('12/11 : 192.168.10.11 ne répond plus'), para('PC-02 avait pris 192.168.10.11'), para('Autre : 192.168.10.110'))],
    ['Plan', doc(para('Le réseau'), { type: 'drawing', attrs: { src: svg } })],
    ['Baie', doc(para('Avant'), table(NET), para('SRV-1 répond sur 192.168.10.11'))],
  ] })
  await p.waitForTimeout(300)
}
const pill = (p) => p.locator('.fil-pill:not([hidden])'), panel = (p) => p.locator('.fil-panel')
const shut = async (p) => { await panel(p).waitFor({ state: 'detached' }) }

try {
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } })
  const p = await ctx.newPage()
  await ready(p)

  // ---------- le brin
  same(await pill(p).count(), 0, 'rien de marqué au repos')
  await at(p, 1, 1).click()
  await pill(p).waitFor()
  same(await pill(p).textContent(), 'Vit à 7 autres endroits', 'première fois : l’étiquette en toutes lettres')
  await at(p, 1, 2).click(); await p.waitForTimeout(500)
  same(await pill(p).count(), 0, 'un VLAN n’est pas suivi')
  await at(p, 1, 1).click(); await pill(p).waitFor()
  same(await pill(p).textContent(), '7', 'ensuite : seulement le nombre')

  // ---------- ouvert depuis le brin
  await pill(p).click()
  await panel(p).waitFor()
  await p.waitForTimeout(1600)
  await p.screenshot({ path: 'e2e/out-fil-1.png' })
  same(await panel(p).locator('.fil-row input:checked').count(), 4, 'quatre endroits cochés d’avance')
  const why = await panel(p).locator('.fil-row small').allTextContents()
  ok(why.some((x) => /^Ligne datée/.test(x)) && why.some((x) => /parle de PC-02/.test(x)) && why.some((x) => /dans le schéma/.test(x)), 'les trois autres disent pourquoi')
  await p.keyboard.type('n’importe quoi')
  ok(await panel(p).locator('.btn.primary').isDisabled(), 'pas une adresse : bouton éteint')
  await panel(p).locator('.fil-input').fill('192.168.10.50')
  same(await panel(p).locator('.btn.primary').textContent(), 'Changer partout (5)', 'la case et les endroits cochés')

  // ---------- aller voir, le fil reste ouvert
  await panel(p).locator('.fil-row', { hasText: 'ssh' }).locator('.fil-view').click()
  await p.waitForTimeout(900)
  same(await p.inputValue('#title'), 'Sauvegardes', '« Voir » ouvre la note')
  same([await p.locator('.ProseMirror .fil-old').textContent(), await p.locator('.ProseMirror .fil-new').textContent()], ['192.168.10.11', '192.168.10.50'], 'avant et après dans la note')
  await p.screenshot({ path: 'e2e/out-fil-2.png' })
  const count = await panel(p).locator('.fil-nav small').textContent()
  ok(/^\d \/ 7$/.test(count), 'place dans la liste : ' + count)
  await panel(p).locator('.fil-step:not(.prev)').click(); await p.waitForTimeout(200)
  ok((await panel(p).locator('.fil-nav small').textContent()) !== count, 'endroit suivant')
  await panel(p).locator('.fil-home').click(); await p.waitForTimeout(300)
  same([await p.inputValue('#title'), await p.locator('.ProseMirror .fil-old').count(), await panel(p).locator('.fil-row input:checked').count()], ['Baie', 0, 4], 'retour au tableau, coches gardées')

  // ---------- changer partout, tout annuler
  const before = {}
  for (const t of ['Sauvegardes', 'Journal de panne', 'Baie', 'Plan']) before[t] = await text(p, t)
  await panel(p).locator('.btn.primary').click()
  await p.waitForTimeout(500)
  await p.screenshot({ path: 'e2e/out-fil-3.png' })
  await shut(p)
  same(await text(p, 'Sauvegardes'), 'SRV-1 (192.168.10.50) est sauvegardé à 2 h|ping 192.168.10.50\nssh admin@192.168.10.50|', 'autre note : texte et commandes')
  same(await text(p, 'Journal de panne'), before['Journal de panne'], 'décochés : intacts')
  ok((await text(p, 'Baie')).includes('SRV-1|192.168.10.50/24|10|') && (await text(p, 'Baie')).endsWith('SRV-1 répond sur 192.168.10.50|'), 'la case garde son /24, et le texte de la note suit')
  ok(/^5 endroits mis à jour, dans 1 autre note/.test(await p.locator('#toast').textContent()), 'message')
  await p.waitForTimeout(500)
  same(await panel(p).count(), 0, 'le fil ne se rouvre pas tout seul')
  await p.locator('.toast-act').click(); await p.waitForTimeout(200)
  for (const t of Object.keys(before)) same(await text(p, t), before[t], `Tout annuler : « ${t} » comme avant`)
  ok((await p.evaluate(async () => { const a = window.trame; return (await a.store.versions(a.store.active.find((n) => n.title === 'Sauvegardes').id)).map((v) => v.why) })).includes('Avant « changer partout »'), 'une version gardée avant')

  // ---------- la valeur changée dans la case
  await at(p, 1, 1).click(); await p.keyboard.press('End')
  for (let i = 0; i < 5; i++) await p.keyboard.press('Backspace')
  await p.keyboard.type('77/24'); await p.keyboard.press('Enter')
  await panel(p).waitFor()
  same(await panel(p).locator('.fil-change').textContent(), '192.168.10.11 devient 192.168.10.77', 'la valeur vient de changer : le fil s’ouvre')
  await p.keyboard.type('Z')
  ok((await at(p, 2, 1).textContent()).includes('Z'), 'le curseur est resté dans le tableau')
  // une des notes change pendant ce temps
  await p.evaluate(() => { const a = window.trame, n = a.store.active.find((n) => n.title === 'Sauvegardes'), d = structuredClone(n.doc); d.content[0].content[0].text = 'Réécrit'; a.store.update(n.id, { doc: d }) })
  await p.waitForTimeout(1200)
  await panel(p).locator('.btn.primary').click(); await shut(p)
  ok(/1 endroit avait changé entre-temps/.test(await p.locator('#toast').textContent()), 'un endroit réécrit entre-temps : laissé, et dit')
  same(await text(p, 'Sauvegardes'), 'Réécrit|ping 192.168.10.77\nssh admin@192.168.10.77|', 'le reste a suivi')

  // ---------- fermer sans rien faire
  await at(p, 1, 1).click(); await pill(p).waitFor(); await pill(p).click(); await panel(p).waitFor()
  await p.keyboard.press('Escape'); await shut(p)
  same(await p.locator('.fil-svg').count(), 0, 'Échap ferme, il ne reste rien')
  await at(p, 1, 1).click(); await pill(p).waitFor(); await pill(p).click(); await panel(p).waitFor()
  await p.evaluate(() => window.trame.showHome()); await p.waitForTimeout(300)
  same([await panel(p).count(), await p.evaluate(() => document.body.classList.contains('fil-open'))], [0, false], 'accueil : le fil se ferme')
  await ctx.close()

  // ---------- sans projet : la même adresse chez un autre client
  const cd = await b.newContext({ viewport: { width: 1360, height: 900 } }), d = await cd.newPage()
  await ready(d)
  await d.evaluate(() => { const a = window.trame; for (const n of a.store.active) if (n.title === 'Sauvegardes') a.store.update(n.id, { folder: 'Clients / Dupont Notaires' }) })
  await at(d, 1, 1).click(); await pill(d).waitFor(); await pill(d).click(); await panel(d).waitFor(); await d.waitForTimeout(1200)
  await d.screenshot({ path: 'e2e/out-fil-dossiers.png' })
  ok((await panel(d).locator('h3').allTextContents()).includes('Sauvegardes · Clients / Dupont Notaires'), 'sans projet : le dossier est écrit à côté de la note')
  const far = panel(d).locator('.fil-row', { hasText: 'Dans un autre dossier' })
  same([await far.count(), await far.locator('input:checked').count(), await panel(d).locator('.fil-row input:checked').count()], [3, 0, 1], 'un autre dossier : montré, décoché ; le même dossier reste coché')
  ok(/3 endroits sont dans un autre dossier/.test(await panel(d).locator('.fil-aside').textContent()), 'le bas du fil dit pourquoi')
  await cd.close()

  // ---------- téléphone
  const ct = await b.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const t = await ct.newPage()
  await ready(t)
  await t.evaluate(() => { window.trame.setEditing(true); const e = window.trame.editor; let pos = 0; e.state.doc.descendants((n, p) => { if (n.isText && n.text.startsWith('192.168.10.11/')) pos ||= p }); e.chain().focus().setTextSelection(pos + 3).run() })
  await pill(t).waitFor(); await pill(t).tap(); await panel(t).waitFor(); await t.waitForTimeout(1600)
  await t.screenshot({ path: 'e2e/out-fil-tel.png' })
  const box = await panel(t).boundingBox()
  ok(box.x === 0 && box.width === 390 && box.y > 250 && Math.abs(box.y + box.height - 780) < 1, 'au téléphone : panneau en bas, la note reste visible')
  same(await t.evaluate(() => document.documentElement.scrollWidth), 390, 'rien ne dépasse')
  const row = panel(t).locator('.fil-row', { hasText: 'ssh' })
  await row.locator('.fil-txt').tap()
  same(await row.locator('input').isChecked(), false, 'toucher la ligne décoche')
  await row.locator('.fil-view').tap(); await t.waitForTimeout(900)
  const v = await t.locator('.ProseMirror .fil-here').boundingBox(), q = await panel(t).boundingBox()
  ok(v.y > 40 && v.y + v.height < q.y, 'la valeur est au-dessus du panneau')
  await t.screenshot({ path: 'e2e/out-fil-tel2.png' })
  await ct.close()
  if (errors.length) throw new Error('erreurs de page : ' + errors.join(' | '))
  console.log('FIL OK')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await b.close(); await srv.close() }
