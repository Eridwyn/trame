// Le fil hors des tableaux, dans la vraie application : une phrase, une commande, un schéma (note fermée, flou, passerelle),
// tout un réseau machine par machine, tout annuler, téléphone : node e2e/fil-etendu.mjs (après build VITE_E2E=1)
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
const pill = (p) => p.locator('.fil-pill:not([hidden])'), panel = (p) => p.locator('.fil-panel'), go = (p) => panel(p).locator('.btn.primary')
const shut = (p) => panel(p).waitFor({ state: 'detached' })
const text = (p, title) => p.evaluate((t) => { const a = window.trame; a.commitEditor(); const out = []; const w = (x) => { if (x.text) out.push(x.text); x.content?.forEach(w); if (/^(paragraph|codeBlock)$/.test(x.type)) out.push('|') }; w(a.store.active.find((n) => n.title === t).doc); return out.join('') }, title)
/** données et image du schéma d'une note */
const ink = (p, title) => p.evaluate((t) => { const a = window.trame; a.commitEditor(); let s = null; const w = (x) => { if (x.type === 'drawing') s = x.attrs.src; x.content?.forEach(w) }; w(a.store.active.find((n) => n.title === t).doc); const svg = decodeURIComponent(s.slice(s.indexOf(',') + 1)), d = new DOMParser().parseFromString(svg, 'image/svg+xml'), els = JSON.parse(d.getElementById('inkdata').textContent).els; return { src: s, seen: [...d.querySelectorAll('text')].map((x) => x.textContent).join('|'), eq: Object.fromEntries(els.filter((e) => e.t === 'stamp').map((e) => [e.p?.name, [e.ifs?.[0]?.ip ?? '', e.p?.gw ?? '']])), zone: els.find((e) => e.t === 'rect')?.lb ?? '' } }, title)
const open = (p, t) => p.evaluate((t) => { const a = window.trame; a.open(a.store.active.find((n) => n.title === t).id) }, t)
/** curseur juste après ce texte, dans la note ouverte */
const caret = (p, t) => p.evaluate((t) => { const e = window.trame.editor; let at = 0; e.state.doc.descendants((n, pos) => { if (at || !n.isText) return; const i = n.text.indexOf(t); if (i >= 0) at = pos + i + t.length }); e.chain().focus().setTextSelection(at).run() }, t)
const type = async (p, del, s) => { await p.waitForTimeout(200); for (let i = 0; i < del; i++) await p.keyboard.press('Backspace'); await p.keyboard.type(s) }

async function ready(p) {
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.waitForFunction(() => document.querySelector('iframe.ink-frame')?.contentWindow?.Atelier, null, { timeout: 30000 })
  // un vrai schéma, fait par l'outil
  const src = await p.evaluate(async () => {
    const w = document.querySelector('iframe.ink-frame').contentWindow
    return w.InkAI.build({ nodes: [
      { id: 'r', type: 'router', name: 'R1', interfaces: [{ name: 'Gi0/0', ip: '192.168.10.254', mask: '/24' }] },
      { id: 's', type: 'switch', name: 'SW1' },
      { id: 'a', type: 'pc', name: 'PC-10', gateway: '192.168.10.254', interfaces: [{ name: 'eth0', ip: '192.168.10.10', mask: '/24' }] },
      { id: 'b', type: 'server', name: 'SRV-1', gateway: '192.168.10.254', interfaces: [{ name: 'eth0', ip: '192.168.10.20', mask: '/24' }] },
    ], links: [{ from: 'r', to: 's' }, { from: 'a', to: 's' }, { from: 'b', to: 's' }] }, null)
  })
  await p.evaluate(({ docs, src }) => {
    const a = window.trame
    for (const [t, d] of docs) { a.newNote(t); a.editor.commands.setContent(JSON.parse(JSON.stringify(d), (k, v) => (v === '@SRC' ? src : v))); a.commitEditor() }
    a.editor.commands.blur()
  }, { src, docs: [
    ['Plan', doc(para('Le réseau 192.168.10.0/24'), { type: 'drawing', attrs: { src: '@SRC' } }, para('fin'))],
    ['Sauvegardes', doc(para('PC-10 (192.168.10.10) est sauvegardé à 2 h'), code('ping 192.168.10.10\nping 192.168.10.20'))],
    ['Adresses', doc(table([['Équipement', 'Adresse IP'], ['PC-10', '192.168.10.10/24'], ['SRV-1', '192.168.10.20/24']]))],
    ['Journal', doc(para('12/11 : 192.168.10.10 ne répond plus'), para('Rien à voir : 192.168.11.10'))],
    ['Notes', doc(para('Le poste PC-10 est en 192.168.10.10, bureau 4.'), code('ssh admin@192.168.10.10'), para('Après'))],
  ] })
  await p.waitForTimeout(300)
}
const only = process.argv[2]
const part = async (name, f) => { if (only ? only !== name : name === 'vitesse') return; console.log('── ' + name); await f() }
const fresh = async (o = {}) => { const c = await b.newContext({ viewport: { width: 1360, height: 900 }, ...o }); const p = await c.newPage(); p.setDefaultTimeout(8000); await ready(p); return { c, p } }

try {
  await part('phrase', async () => {
    const { c, p } = await fresh()
    same(await pill(p).count(), 0, 'rien de marqué au repos')
    await caret(p, 'en 192.168.10.10'); await type(p, 2, '77')
    await p.waitForTimeout(300)
    same(await pill(p).count(), 0, 'rien pendant qu’on écrit')
    await pill(p).waitFor()
    ok(/^Changer aussi ailleurs \(\d+\)$/.test(await pill(p).textContent()), 'puis l’étiquette : ' + await pill(p).textContent())
    same(await panel(p).count(), 0, 'rien ne s’ouvre tout seul')
    await p.screenshot({ path: 'e2e/out-fil2-1.png' })
    await p.keyboard.type(' '); await p.waitForTimeout(100)
    same(await pill(p).count(), 0, 'on continue d’écrire : elle s’efface'); await pill(p).waitFor()
    await pill(p).click(); await panel(p).waitFor(); await p.waitForTimeout(1600)
    await p.screenshot({ path: 'e2e/out-fil2-2.png' })
    same(await panel(p).locator('.fil-change').textContent(), '192.168.10.10 devient 192.168.10.77', 'avant et après')
    same(await panel(p).locator('.fil-way:not([hidden])').count(), 0, 'même réseau : pas de choix en plus')
    const rows = await panel(p).locator('.fil-row .fil-line').allTextContents()
    ok(rows.some((x) => x.startsWith('PC-10 · 192.168.10.10192.168.10.77/24')), 'le schéma est là, avec sa machine')
    ok(!(await panel(p).locator('.fil-row.fixed').count()), 'et il se coche')
    const before = await ink(p, 'Plan'), n = { s: await text(p, 'Sauvegardes'), a: await text(p, 'Adresses'), me: await text(p, 'Notes') }
    await go(p).click(); await shut(p)
    const after = await ink(p, 'Plan')
    same([after.eq['PC-10'], after.eq['SRV-1']], [['192.168.10.77', '192.168.10.254'], ['192.168.10.20', '192.168.10.254']], 'schéma d’une note fermée : ses données ont changé, rien d’autre')
    ok(after.seen.includes('192.168.10.77') && !after.seen.includes('192.168.10.10'), 'et son image aussi')
    ok((await text(p, 'Adresses')).includes('192.168.10.77/24') && (await text(p, 'Notes')).includes('ssh admin@192.168.10.77'), 'tableau et commande ont suivi')
    same(await text(p, 'Journal'), '12/11 : 192.168.10.10 ne répond plus|Rien à voir : 192.168.11.10|', 'la ligne datée reste')
    await p.locator('.toast-act').click(); await p.waitForTimeout(600)
    same([(await ink(p, 'Plan')).src === before.src, await text(p, 'Sauvegardes'), await text(p, 'Adresses'), await text(p, 'Notes')], [true, n.s, n.a, n.me], 'Tout annuler : le schéma d’avant, au caractère près, et le reste')
    await open(p, 'Plan'); await p.waitForTimeout(600)
    await p.screenshot({ path: 'e2e/out-fil2-3.png' })
    await c.close()
  })
  await part('autre-machine', async () => {
    const { c, p } = await fresh()
    await caret(p, 'en 192.168.10.10'); await type(p, 2, '20'); await p.waitForTimeout(2300)
    same([await pill(p).count(), await panel(p).count()], [0, 0], 'l’adresse d’une autre machine : rien n’est proposé')
    await c.close()
  })
  await part('reseau', async () => {
    const { c, p } = await fresh()
    await caret(p, 'en 192.168.10.10'); await type(p, 5, '20.10'); await pill(p).waitFor()
    await pill(p).click(); await panel(p).waitFor()
    await panel(p).getByRole('radio', { name: 'Tout le réseau' }).click()
    await panel(p).locator('.fil-machine').first().waitFor(); await p.waitForTimeout(1200)
    await p.screenshot({ path: 'e2e/out-fil2-4.png' })
    same(await panel(p).locator('.fil-machine .fil-line').allTextContents(), ['Le réseau 192.168.10.0192.168.20.0', 'PC-10 192.168.10.10192.168.20.10', 'SRV-1 192.168.10.20192.168.20.20', 'R1 192.168.10.254192.168.20.254'], 'machine par machine, chacune garde la fin de son adresse')
    same(await go(p).textContent(), 'Déplacer 3 machines', 'le bouton dit combien de machines bougent')
    await panel(p).locator('.fil-machine', { hasText: 'SRV-1' }).locator('input').uncheck()
    same(await go(p).textContent(), 'Déplacer 2 machines', 'une machine décochée')
    await go(p).click(); await shut(p)
    same((await ink(p, 'Plan')).eq, { R1: ['192.168.20.254', ''], SW1: ['', ''], 'PC-10': ['192.168.20.10', '192.168.20.254'], 'SRV-1': ['192.168.10.20', '192.168.20.254'] }, 'schéma : adresses et passerelles')
    same(await text(p, 'Sauvegardes'), 'PC-10 (192.168.20.10) est sauvegardé à 2 h|ping 192.168.20.10\nping 192.168.10.20||', 'les notes')
    await p.locator('.toast-act').click(); await p.waitForTimeout(600)
    same((await ink(p, 'Plan')).eq['PC-10'], ['192.168.10.10', '192.168.10.254'], 'tout annulé')
    await c.close()
  })
  /** l'outil schéma ouvert sur le dessin de la note, côté clavier */
  const tool = async (p) => {
    await p.waitForSelector('iframe.ink-frame:not([hidden])')
    const f = p.frames().find((x) => /legacy\/dessin\.html/.test(x.url()))
    await f.waitForSelector('#inkOv.open'); await p.waitForTimeout(300)
    if (!(await f.locator('#kbT').isVisible())) await f.click('#inkLm [data-lm=txt]')
    return f
  }
  const done = async (p, f) => { await p.waitForTimeout(500); await f.click('[data-a=done]'); await p.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached' }) }
  const NET = '# le bureau de Léa\nvlan 10 Compta 192.168.10.0/24\nR1 Gi0/1 192.168.10.254/24 > SW1 Gi0/1\nPC-10 192.168.10.10/24 > SW1 Fa0/1 vlan 10\nSRV-1 192.168.10.20/24 > SW1 Fa0/2 vlan 10'
  const drawn = async (p, t) => { await p.evaluate((t) => window.trame.newNote(t), t); await p.click('.ProseMirror'); await p.keyboard.press('Alt+d'); const f = await tool(p); await f.fill('#kbT', NET); await done(p, f); await p.waitForTimeout(500) }
  await part('schema', async () => {
    const { c, p } = await fresh()
    await drawn(p, 'Salle 2')
    await p.screenshot({ path: 'e2e/out-fil2-5.png' })
    same(await pill(p).count(), 0, 'nouveau schéma : rien')
    const again = async (a, b) => { await p.locator('.tr-drawing img').first().dblclick(); const f = await tool(p); const v = await f.inputValue('#kbT'); await f.fill('#kbT', v.replace(a, b)); await done(p, f) }
    await again('192.168.10.10/24', '192.168.10.99/24')
    await pill(p).waitFor()
    await p.screenshot({ path: 'e2e/out-fil2-6.png' })
    ok(/^Changer aussi ailleurs/.test(await pill(p).textContent()), 'une adresse changée dans l’outil : l’étiquette sur le schéma')
    await pill(p).click(); await panel(p).waitFor(); await p.waitForTimeout(1300)
    await p.screenshot({ path: 'e2e/out-fil2-7.png' })
    same(await panel(p).locator('.fil-change').textContent(), '192.168.10.10 devient 192.168.10.99', 'ce qui a changé')
    ok((await panel(p).locator('.fil-row small').allTextContents()).includes('Schéma'), 'l’autre schéma est proposé')
    await panel(p).locator('.fil-row', { hasText: 'PC-10 ·' }).locator('.fil-view').click(); await p.waitForTimeout(900)
    same([await p.inputValue('#title'), await panel(p).locator('.fil-home').textContent()], ['Plan', 'Retour au schéma'], 'aller voir, et revenir')
    await p.screenshot({ path: 'e2e/out-fil2-8.png' })
    await panel(p).locator('.fil-home').click(); await p.waitForTimeout(300)
    await go(p).click(); await shut(p); await p.waitForTimeout(300)
    same((await ink(p, 'Plan')).eq['PC-10'][0], '192.168.10.99', 'les autres ont suivi')
    // tout le réseau, depuis l'outil
    const f0 = async () => { await p.locator('.tr-drawing img').first().dblclick(); const f = await tool(p), v = await f.inputValue('#kbT'); ok(v.includes('# le bureau de Léa'), 'le texte tapé garde son commentaire'); return [f, v] }
    const [f, v] = await f0(); await f.fill('#kbT', v.replaceAll('192.168.10.', '10.0.5.')); await done(p, f)
    await pill(p).waitFor(); await pill(p).click(); await panel(p).waitFor(); await p.waitForTimeout(1300)
    await p.screenshot({ path: 'e2e/out-fil2-9.png' })
    same(await panel(p).locator('.fil-way button').allTextContents(), ['Ces adresses', 'Tout le réseau'], 'plusieurs adresses d’un coup')
    await panel(p).getByRole('radio', { name: 'Tout le réseau' }).click(); await p.waitForTimeout(900)
    await p.screenshot({ path: 'e2e/out-fil2-10.png' })
    await go(p).click(); await shut(p)
    const plan = await ink(p, 'Plan')
    same([plan.eq['PC-10'], plan.eq['SRV-1'], plan.eq.R1[0]], [['10.0.5.99', '10.0.5.254'], ['10.0.5.20', '10.0.5.254'], '10.0.5.254'], 'tout le réseau a suivi')
    ok((await text(p, 'Plan')).startsWith('Le réseau 10.0.5.0/24'), 'et l’adresse du réseau')
    // un schéma tapé au clavier, changé de l'extérieur : son texte suit, son commentaire reste
    await open(p, 'Notes'); await caret(p, 'en 10.0.5.99'); await type(p, 2, '7'); await pill(p).waitFor(); await pill(p).click(); await panel(p).waitFor(); await go(p).click(); await shut(p)
    await open(p, 'Salle 2'); await p.waitForTimeout(500)
    const [g, t] = await f0()
    ok(t.includes('10.0.5.7/24') && !t.includes('10.0.5.99'), 'le texte du schéma suit')
    await done(p, g)
    await c.close()
  })
  await part('flou', async () => {
    const { c, p } = await fresh()
    await drawn(p, 'Salle 2')
    await p.locator('.tr-drawing img').first().dblclick(); let f = await tool(p)
    await f.evaluate(() => { const E = window.InkEngine, n = E.doc.els.find((e) => e.p?.name === 'SRV-1'); window.Atelier.change(() => { n.fl = ['data', 'note'] }) })
    await done(p, f); await p.waitForTimeout(500)
    const a = await ink(p, 'Salle 2'); ok(!a.seen.includes('192.168.10.20') && a.eq['SRV-1'][0] === '192.168.10.20', 'SRV-1 floutée dans le schéma')
    await open(p, 'Adresses')
    await p.locator('.ProseMirror td').nth(3).click(); await p.keyboard.press('End'); await type(p, 5, '21/24'); await p.keyboard.press('Enter'); await panel(p).waitFor()
    ok(!(await panel(p).locator('h3').allTextContents()).includes('Salle 2'), 'une donnée floutée n’apparaît pas dans le fil')
    await panel(p).locator('.btn', { hasText: 'Laisser' }).click(); await shut(p)
    // une autre machine du même schéma change : le flou reste un flou
    await p.locator('.ProseMirror td').nth(1).click(); await p.keyboard.press('End'); await type(p, 5, '12/24'); await p.keyboard.press('Enter'); await panel(p).waitFor()
    await go(p).click(); await shut(p)
    const z = await ink(p, 'Salle 2')
    same([z.eq['PC-10'][0], z.eq['SRV-1'][0], z.seen.includes('192.168.10.12'), /192\.168\.10\.20/.test(z.seen), /"fl":/.test(decodeURIComponent(z.src))], ['192.168.10.12', '192.168.10.20', true, false, true], 'note fermée redessinée : la donnée floutée le reste dans l’image, la vraie n’est pas perdue')
    await c.close()
  })
  await part('projets', async () => {
    const { c, p } = await fresh()
    await p.evaluate(async () => {
      const a = window.trame, put = (t, f) => a.store.update(a.store.active.find((n) => n.title === t).id, { folder: f })
      put('Notes', 'Lyon'); put('Plan', 'Lyon'); put('Sauvegardes', 'Nantes'); put('Adresses', 'Lille')
      for (const f of ['Lyon', 'Nantes', 'Lille']) await a.makeProject(f)
    })
    await open(p, 'Notes'); await caret(p, 'en 192.168.10.10'); await type(p, 5, '20.10'); await pill(p).waitFor(); await pill(p).click(); await panel(p).waitFor()
    await panel(p).getByRole('button', { name: 'Lier Nantes' }).click(); await panel(p).locator('h3', { hasText: 'Sauvegardes' }).waitFor()
    same((await panel(p).locator('h3').allTextContents()).map((x) => x.split(' · ')[0]), ['Cette note', 'Plan', 'Sauvegardes'], 'son projet et le projet lié, rien d’autre')
    await panel(p).getByRole('radio', { name: 'Tout le réseau' }).click(); await panel(p).locator('.fil-machine').first().waitFor()
    ok(/existe aussi chez Lille/.test(await panel(p).locator('.fil-aside').first().textContent()), 'ailleurs : dit, pas touché')
    await go(p).click(); await shut(p)
    same([(await ink(p, 'Plan')).eq['SRV-1'][0], (await text(p, 'Sauvegardes')).includes('192.168.20.20'), (await text(p, 'Adresses')).includes('192.168.10.20')], ['192.168.20.20', true, true], 'le réseau déménage dans les deux projets, pas chez les autres')
    await c.close()
  })
  await part('case', async () => {
    const { c, p } = await fresh()
    await open(p, 'Adresses'); await p.locator('.ProseMirror td').nth(1).click(); await p.keyboard.press('End'); await type(p, 8, '30.10/24'); await p.keyboard.press('Enter'); await panel(p).waitFor()
    await panel(p).getByRole('radio', { name: 'Tout le réseau' }).click(); await panel(p).locator('.fil-machine').first().waitFor()
    await go(p).click(); await shut(p)
    ok((await text(p, 'Adresses')).includes('192.168.30.20/24'), 'depuis une case : le reste du tableau suit')
    await p.keyboard.press('Control+z'); await p.waitForTimeout(700)
    ok((await text(p, 'Adresses')).includes('192.168.10.20/24') && (await ink(p, 'Plan')).eq['SRV-1'][0] === '192.168.10.20', 'Ctrl+Z défait tout')
    // ouvert depuis le brin : on écrit la nouvelle valeur dans le panneau, et c'est tout le réseau qui part
    await open(p, 'Notes'); await p.waitForTimeout(300); await caret(p, 'poste'); await caret(p, 'en 192.168.10.1'); await pill(p).waitFor(); await pill(p).click(); await panel(p).waitFor()
    await panel(p).locator('.fil-input').fill('172.16.4.10'); await panel(p).getByRole('radio', { name: 'Tout le réseau' }).click(); await panel(p).locator('.fil-machine').first().waitFor()
    await panel(p).locator('.fil-input').fill('172.16.5.10'); await p.waitForTimeout(900)
    await p.screenshot({ path: 'e2e/out-fil2-11.png' })
    await go(p).click(); await shut(p)
    same(await text(p, 'Notes'), 'Le poste PC-10 est en 172.16.5.10, bureau 4.|ssh admin@172.16.5.10|Après|', 'la ligne de départ et la commande')
    same((await ink(p, 'Plan')).eq['PC-10'], ['172.16.5.10', '172.16.5.254'], 'et le schéma')
    await c.close()
  })
  await part('vitesse', async () => {
    const { c, p } = await fresh()
    await p.evaluate(async () => {
      const a = window.trame, plan = a.store.active.find((n) => n.title === 'Plan').doc, words = 'réseau serveur sauvegarde onduleur baie câble poste client '.repeat(40)
      for (let i = 0; i < 600; i++) a.store.create('Général', 'N' + i, i % 6 ? { type: 'doc', content: Array.from({ length: 20 }, (_, k) => ({ type: 'paragraph', content: [{ type: 'text', text: `${words} 10.${i % 200}.${k}.7` }] })) } : structuredClone(plan))
      await a.store.flush(); a.renderSide()
      window.__long = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long = Math.max(window.__long, e.duration) }).observe({ type: 'longtask' })
    })
    await open(p, 'Notes'); await p.waitForTimeout(3000); await p.evaluate(() => { window.__long = 0 })
    let t = Date.now(); await caret(p, 'en 192.168.10.1'); await pill(p).waitFor({ timeout: 20000 })
    console.log('étiquette en', Date.now() - t, 'ms, plus long blocage', await p.evaluate(() => window.__long), 'ms'); await p.evaluate(() => { window.__long = 0 })
    await pill(p).click(); await panel(p).waitFor(); await panel(p).locator('.fil-input').fill('10.9.9.10'); t = Date.now()
    await panel(p).getByRole('radio', { name: 'Tout le réseau' }).click(); await panel(p).locator('.fil-machine').first().waitFor({ timeout: 20000 })
    console.log('réseau en', Date.now() - t, 'ms, plus long blocage', await p.evaluate(() => window.__long), 'ms,', await panel(p).locator('#filTitle').textContent()); await p.evaluate(() => { window.__long = 0 })
    t = Date.now(); await go(p).click(); await panel(p).waitFor({ state: 'detached', timeout: 60000 })
    console.log('écrit en', Date.now() - t, 'ms, plus long blocage', await p.evaluate(() => window.__long), 'ms,', await p.locator('#toast').textContent())
    await c.close()
  })
  /** au milieu de cette machine, sur l'image du schéma */
  const machine = async (p, name) => {
    await p.waitForFunction(() => document.querySelector('.tr-drawing img')?.naturalWidth > 0)
    await p.locator('.tr-drawing img').first().scrollIntoViewIfNeeded()
    return p.evaluate(async (name) => {
      const i = document.querySelector('.tr-drawing img'), r = i.getBoundingClientRect(), d = new DOMParser().parseFromString(await (await fetch(i.src)).text(), 'image/svg+xml'), t = [...d.querySelectorAll('text')].find((x) => x.textContent === name), g = document.importNode(d.documentElement, true)
      g.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;visibility:hidden`; document.body.append(g)
      const q = [...g.querySelectorAll('text')].find((x) => x.textContent === t.textContent).getBoundingClientRect(); g.remove()
      return [q.left + q.width / 2, q.top + q.height / 2]
    }, name)
  }
  const form = (p) => p.locator('.netedit')
  await part('fiche', async () => {
    const { c, p } = await fresh()
    await open(p, 'Plan'); let at = await machine(p, 'PC-10')
    // une vraie souris bouge encore quand les fiches sont prêtes
    await p.mouse.move(...at); await p.waitForTimeout(600); await p.mouse.move(at[0] + 1, at[1]); await p.locator('.netcard:not([hidden])').waitFor()
    same(await form(p).count(), 0, 'au survol : la fiche, comme avant')
    await p.mouse.click(...at); await form(p).waitFor()
    same([await form(p).locator('input').inputValue(), await p.locator('.netcard:not(.netedit):not([hidden])').count()], ['192.168.10.10/24', 0], 'au clic : son adresse se change dans la fiche, une seule fiche à l’écran')
    ok(/^PC-10/.test(await form(p).textContent()), 'le nom de la machine en tête')
    await p.waitForTimeout(450); await p.screenshot({ path: 'e2e/out-fil2-f1.png' })
    await p.keyboard.type('192.168.10'); await p.keyboard.press('Enter')
    ok(/Écris une adresse/.test(await form(p).textContent()), 'pas une adresse : dit, rien d’enregistré')
    await p.keyboard.press('Escape'); same([await form(p).count(), (await ink(p, 'Plan')).eq['PC-10'][0]], [0, '192.168.10.10'], 'Échap referme sans rien changer')
    await p.mouse.click(...at); await p.waitForTimeout(450); await p.keyboard.type('192.168.20.10'); await p.keyboard.press('Enter'); await pill(p).waitFor()
    const i = await ink(p, 'Plan'); ok(i.eq['PC-10'][0] === '192.168.20.10' && i.seen.includes('192.168.20.10'), 'le schéma a changé, données et image')
    await p.screenshot({ path: 'e2e/out-fil2-f2.png' })
    await pill(p).click(); await panel(p).waitFor(); await panel(p).getByRole('radio', { name: 'Tout le réseau' }).click(); await panel(p).locator('.fil-machine').first().waitFor(); await go(p).click(); await shut(p)
    same((await ink(p, 'Plan')).eq['SRV-1'], ['192.168.20.20', '192.168.20.254'], 'le fil part de là, et le réseau suit')
    ok((await text(p, 'Sauvegardes')).includes('ping 192.168.20.10'), 'dans les autres notes aussi')
    await p.locator('.toast-act').click(); await p.waitForTimeout(700)
    same([(await ink(p, 'Plan')).eq['SRV-1'][0], (await ink(p, 'Plan')).eq['PC-10'][0]], ['192.168.10.20', '192.168.20.10'], 'Tout annuler : ce que le fil a changé')
    await p.evaluate(() => window.trame.editor.commands.undo()); await p.evaluate(() => window.trame.editor.commands.undo()); await p.waitForTimeout(300)
    at = await machine(p, 'SRV-1'); await p.mouse.dblclick(...at); await p.waitForSelector('iframe.ink-frame:not([hidden])'); await p.waitForTimeout(600)
    same(await form(p).count(), 0, 'double-clic : l’outil s’ouvre, pas la fiche')
    await c.close()
  })
  await part('fiche-floue', async () => {
    const { c, p } = await fresh()
    await open(p, 'Plan'); await p.waitForTimeout(400); await p.locator('.tr-drawing img').first().dblclick(); const f = await tool(p)
    await f.evaluate(() => { const E = window.InkEngine, n = E.doc.els.find((e) => e.p?.name === 'SRV-1'); window.Atelier.change(() => { n.fl = ['data', 'note'] }) })
    await done(p, f); await p.waitForTimeout(500)
    await p.mouse.click(...await machine(p, 'SRV-1')); await p.waitForTimeout(700)
    same(await form(p).count(), 0, 'une adresse floutée ne s’ouvre pas dans la fiche')
    await p.mouse.click(...await machine(p, 'PC-10')); await form(p).waitFor(); await p.waitForTimeout(400); await p.keyboard.type('192.168.10.12'); await p.keyboard.press('Enter'); await p.waitForTimeout(900)
    const z = await ink(p, 'Plan'); same([z.eq['PC-10'][0], z.eq['SRV-1'][0], /192\.168\.10\.20/.test(z.seen)], ['192.168.10.12', '192.168.10.20', false], 'sa voisine change, le flou reste un flou')
    await c.close()
  })
  await part('fiche-telephone', async () => {
    const { c, p } = await fresh({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
    await open(p, 'Plan'); let at = await machine(p, 'PC-10')
    await p.touchscreen.tap(...at); await p.locator('.netcard:not([hidden])').waitFor()
    same(await form(p).count(), 0, 'en lecture : la fiche simple')
    await p.evaluate(() => window.trame.setEditing(true)); await p.waitForTimeout(300); at = await machine(p, 'PC-10')
    await p.touchscreen.tap(...at); await form(p).waitFor(); await p.waitForTimeout(300)
    const q = await form(p).boundingBox(); ok(q.x >= 0 && q.x + q.width <= 390 && q.y >= 0 && q.y + q.height <= 780, 'la fiche tient dans l’écran')
    await form(p).locator('input').tap(); await p.setViewportSize({ width: 390, height: 430 }); await p.waitForTimeout(300)
    const k = await form(p).boundingBox(); ok(k.y >= 0 && k.y + k.height <= 430, 'clavier ouvert : elle reste au-dessus')
    await form(p).locator('input').fill('192.168.10.12/24'); await p.screenshot({ path: 'e2e/out-fil2-f3.png' })
    await form(p).locator('.btn').tap(); await p.setViewportSize({ width: 390, height: 780 }); await pill(p).waitFor(); await p.screenshot({ path: 'e2e/out-fil2-f4.png' })
    await pill(p).tap(); await panel(p).waitFor(); await go(p).tap(); await shut(p)
    same([(await ink(p, 'Plan')).eq['PC-10'][0], (await text(p, 'Adresses')).includes('192.168.10.12/24')], ['192.168.10.12', true], 'le fil suit au téléphone aussi')
    await c.close()
  })
  await part('image', async () => {
    // un schéma posé sur une photo : elle est rangée à part, et doit survivre au changement
    const { c, p } = await fresh()
    await p.evaluate(async () => {
      const a = window.trame, n = a.store.active.find((n) => n.title === 'Plan'), k = Object.assign(document.createElement('canvas'), { width: 300, height: 200 }), g = k.getContext('2d')
      for (let i = 0; i < 6000; i++) { g.fillStyle = `hsl(${(i * 47) % 360} 80% 50%)`; g.fillRect((i * 13) % 300, (i * 7) % 200, 3, 3) }
      const d = structuredClone(n.doc), x = d.content[1], svg = decodeURIComponent(x.attrs.src.slice(x.attrs.src.indexOf(',') + 1))
      x.attrs.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('</metadata>', `</metadata><image id='inkbg' href='${k.toDataURL()}' x='0' y='0' width='300' height='200'/>`))
      a.store.update(n.id, { doc: d }); await a.store.flush()
    })
    const photo = () => p.evaluate(() => { const a = window.trame, s = decodeURIComponent(a.store.active.find((n) => n.title === 'Plan').doc.content[1].attrs.src); return /<image[^>]*href='([^']{0,40})/.exec(s)?.[1] ?? '' })
    await caret(p, 'en 192.168.10.10'); await type(p, 2, '77'); await pill(p).waitFor(); await pill(p).click(); await panel(p).waitFor(); await go(p).click(); await shut(p)
    await p.evaluate(() => window.trame.store.flush())
    ok((await ink(p, 'Plan')).eq['PC-10'][0] === '192.168.10.77' && /^(asset:|data:image)/.test(await photo()), 'la photo est toujours là : ' + await photo())
    await open(p, 'Plan'); await p.waitForFunction(() => document.querySelector('.tr-drawing img')?.naturalWidth > 0)
    ok(await p.evaluate(async () => { const u = document.querySelector('.tr-drawing img').src, t = await (await fetch(u)).text(); return /<image[^>]*href=['"]data:image\/png/.test(t) }), 'et elle s’affiche')
    await c.close()
  })
  await part('telephone', async () => {
    const { c, p } = await fresh({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
    await p.evaluate(() => window.trame.setEditing(true))
    await caret(p, 'en 192.168.10.10'); await type(p, 5, '20.10'); await pill(p).waitFor()
    const box = await pill(p).boundingBox(); ok(box.height >= 30 && box.x >= 0 && box.x + box.width <= 390, 'l’étiquette se touche au doigt')
    await p.screenshot({ path: 'e2e/out-fil2-t1.png' })
    await pill(p).tap(); await panel(p).waitFor(); await p.waitForTimeout(1300)
    await p.screenshot({ path: 'e2e/out-fil2-t2.png' })
    await panel(p).getByRole('radio', { name: 'Tout le réseau' }).tap(); await p.waitForTimeout(900)
    await panel(p).locator('.fil-say').nth(1).tap(); await p.waitForTimeout(300)
    await p.screenshot({ path: 'e2e/out-fil2-t3.png' })
    same(await p.evaluate(() => document.documentElement.scrollWidth), 390, 'rien ne dépasse')
    await go(p).tap(); await shut(p); await p.waitForTimeout(300)
    same((await ink(p, 'Plan')).eq['SRV-1'], ['192.168.20.20', '192.168.20.254'], 'le réseau a suivi')
    await c.close()
  })
  if (errors.length) throw new Error('erreurs de page : ' + errors.join(' | '))
  console.log('FIL ÉTENDU OK')
} catch (e) { console.error(e); process.exitCode = 1 } finally { await b.close(); await srv.close() }
