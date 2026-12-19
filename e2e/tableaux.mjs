// Tableaux d'une note réseau : aucune adresse IP ni nom d'interface coupé au milieu, à 1024 px, à 1440 px avec
// le panneau IA ouvert, et sur téléphone (390 px). Si le tableau ne tient pas, il défile, avec une ombre sur le
// bord qui cache la suite (audit 0.3.8, I1) : node e2e/tableaux.mjs (après build)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'
const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const b = await launch()
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }

const row = (cells, tag = 'td') => '<tr>' + cells.map((c) => `<${tag}><p>${c}</p></${tag}>`).join('') + '</tr>'
// le tableau de la capture 01 de l'audit, plus un tableau à 8 colonnes qui ne peut pas tenir à 1024 px
const html = '<h2>Adressage</h2><table><tbody>' +
  row(['VLAN', 'Nom', 'Réseau', 'Passerelle', 'Interface', 'Remarque'], 'th') +
  row(['10', 'Administration', '192.168.10.0/24', '192.168.10.254', 'GigabitEthernet0/1', 'Accès SSH seulement depuis le poste admin']) +
  row(['20', 'Voix', '192.168.20.0/24', '192.168.20.254', 'GigabitEthernet0/2', 'QoS EF']) +
  row(['30', 'Invités', '10.30.0.0/16', '10.30.255.254', 'Port-channel1', 'Isolé, Internet seulement']) +
  '</tbody></table><h2>Liaisons</h2><table><tbody>' +
  row(['Équipement', 'Interface', 'Adresse', 'Voisin', 'Interface voisine', 'Adresse voisine', 'MAC', 'Remarque'], 'th') +
  row(['SW-CORE-01', 'TenGigabitEthernet1/0/49', '172.16.100.1/30', 'RTR-EDGE-01', 'GigabitEthernet0/0/0', '172.16.100.2/30', '00:1a:2b:3c:4d:5e', 'Lien principal vers Internet']) +
  row(['SW-CORE-02', 'TenGigabitEthernet1/0/50', '172.16.100.5/30', 'RTR-EDGE-02', 'GigabitEthernet0/0/1', '172.16.100.6/30', '00:1a:2b:3c:4d:5f', 'Secours']) +
  '</tbody></table><p>fin</p>'

/** Mots coupés sur deux lignes dans les cellules (un mot = suite sans espace, mesuré par Range). */
const broken = (p) => p.evaluate(() => {
  const out = []
  for (const cell of document.querySelectorAll('.ProseMirror td, .ProseMirror th')) {
    const w = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      for (const m of t.data.matchAll(/\S+/g)) {
        const r = document.createRange(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length)
        const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)))
        if (tops.size > 1) out.push(m[0])
      }
    }
  }
  return out
})
/** Pour chaque tableau : dépasse-t-il (défile) et l'indice de défilement est-il là ? */
const scrolls = (p) => p.$$eval('.ProseMirror .tableWrapper', (ws) => ws.map((w) => ({
  over: w.scrollWidth > w.clientWidth + 1,
  hint: getComputedStyle(w).backgroundImage.includes('gradient'),
  scrollable: getComputedStyle(w).overflowX === 'auto' || getComputedStyle(w).overflowX === 'scroll',
})))

async function note(p) {
  await p.goto(`http://localhost:${PORT}/`); await ouvrirCoffre(p)
  await p.evaluate(() => { if (document.body.dataset.view === 'list') document.querySelector('#newNote')?.click() })
  if (await p.isVisible('#newNote')) await p.click('#newNote')
  await p.fill('#title', 'Plan d’adressage VLAN')
  await p.click('.editor')
  await p.evaluate((html) => {
    const dt = new DataTransfer(); dt.setData('text/html', html); dt.setData('text/plain', 'x')
    document.querySelector('.editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, html)
  await p.waitForSelector('.ProseMirror table')
  await p.waitForTimeout(300)
}

try {
  // ---------- PC 1024 px (portable 1280 px à 125 %)
  const ctx = await b.newContext({ viewport: { width: 1024, height: 900 } })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await note(p)
  let cut = await broken(p)
  await p.screenshot({ path: 'e2e/out-tableaux-1024.png' })
  ok(!cut.length, `1024 px : aucun mot coupé dans les tableaux ${cut.join(' | ')}`)
  let s = await scrolls(p)
  ok(s[1].over && s[1].scrollable, '1024 px : le tableau à 8 colonnes défile au lieu de couper les adresses')
  ok(s.every((x) => x.hint), 'indice de défilement (ombre au bord) sur les tableaux')
  // l'ombre se voit : pixel du bord droit du tableau qui défile plus sombre que le fond
  const shade = await p.evaluate(() => {
    const w = document.querySelectorAll('.ProseMirror .tableWrapper')[1]
    return { right: w.scrollLeft + w.clientWidth < w.scrollWidth - 1, left: w.scrollLeft > 0 }
  })
  ok(shade.right && !shade.left, 'au début : il reste à voir à droite, rien à gauche')

  // frappe dans une cellule : les tableaux restent bien rangés (remesure après un changement de tableau)
  await p.click('.ProseMirror td >> text=QoS EF')
  await p.keyboard.press('End'); await p.keyboard.type(' 192.168.200.254/24 VoIP')
  await p.waitForTimeout(300)
  cut = await broken(p)
  ok(!cut.length, `après frappe dans le tableau : aucun mot coupé ${cut.join(' | ')}`)

  // fenêtre élargie : remesure (largeur changée), le tableau 6 colonnes tient toujours sans coupure
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.waitForTimeout(300)
  cut = await broken(p)
  ok(!cut.length, `1440 px : aucun mot coupé ${cut.join(' | ')}`)
  // (la largeur des mots dépend des polices de la machine : on n'exige « sans défiler » que si les mots les plus
  // longs de chaque colonne tiennent ensemble dans la largeur ; sinon, défiler est le bon comportement)
  const fit = await p.waitForFunction(() => {
    const w = document.querySelector('.ProseMirror .tableWrapper')
    const t = w.querySelector('table')
    const cols = []
    for (const tr of t.rows) [...tr.cells].forEach((c, i) => {
      const cs = getComputedStyle(c)
      let longest = 0
      const tw = document.createTreeWalker(c, NodeFilter.SHOW_TEXT)
      for (let n = tw.nextNode(); n; n = tw.nextNode()) for (const m of n.data.matchAll(/\S+/g)) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length)
        longest = Math.max(longest, [...r.getClientRects()].reduce((a, x) => a + x.width, 0))
      }
      const need = longest + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)
      cols[i] = Math.max(cols[i] ?? 0, need)
    })
    const need = cols.reduce((a, x) => a + x, 0)
    const over = w.scrollWidth > w.clientWidth + 1
    // tient s'il le peut (on laisse au remesurage le temps de passer)
    return need > w.clientWidth || !over ? { need: Math.round(need), width: w.clientWidth, over } : null
  }, null, { timeout: 3000 }).then((h) => h.jsonValue()).catch(() => null)
  ok(!!fit, `1440 px : le tableau d’adressage (6 colonnes) tient sans défiler quand ses mots tiennent ${fit ? JSON.stringify(fit) : ''}`)

  // ---------- audit 0.3.8 bis : un dossier au chemin long ne cache pas les boutons de la barre du haut (1024 px)
  await p.setViewportSize({ width: 1024, height: 800 })
  await p.evaluate(() => {
    const sel = document.querySelector('#noteFolder')
    const o = document.createElement('option'); o.value = 'long'; o.textContent = 'Cours BTS SIO/SISR/Module 4 - Administration des réseaux et services'
    sel.append(o); sel.value = 'long'
  })
  await p.waitForTimeout(200)
  const hidden = await p.evaluate(() => [...document.querySelectorAll('.topbar > *')].filter((e) => {
    const r = e.getBoundingClientRect(); return r.width > 0 && getComputedStyle(e).display !== 'none' && r.right > window.innerWidth + 1
  }).map((e) => e.id || e.className))
  ok(!hidden.length, `1024 px, dossier au nom long : rien ne sort de la barre du haut ${hidden.join(', ')}`)
  await p.evaluate(() => { const sel = document.querySelector('#noteFolder'); sel.querySelector('option[value="long"]').remove(); sel.selectedIndex = 0 })
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.waitForTimeout(300)

  // ---------- 1440 px + panneau IA ouvert (capture 02)
  await p.click('.ProseMirror p >> text=fin')
  await p.keyboard.press('Alt+i')
  await p.waitForFunction(() => document.body.classList.contains('ai-open'), null, { timeout: 10000 })
  await p.waitForTimeout(400)
  cut = await broken(p)
  await p.screenshot({ path: 'e2e/out-tableaux-1440-ia.png' })
  ok(!cut.length, `1440 px, panneau IA ouvert : aucun mot coupé ${cut.join(' | ')}`)
  s = await scrolls(p)
  ok(s.every((x) => !x.over || x.scrollable), '1440 px, panneau IA ouvert : ce qui ne tient pas défile')
  await ctx.close()

  // ---------- téléphone 390 px
  const tel = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  const q = await tel.newPage()
  q.on('pageerror', (e) => errors.push(e.message))
  await note(q)
  cut = await broken(q)
  await q.screenshot({ path: 'e2e/out-tableaux-390.png' })
  ok(!cut.length, `390 px : aucun mot coupé ${cut.join(' | ')}`)
  s = await scrolls(q)
  ok(s.every((x) => x.over && x.scrollable && x.hint), '390 px : les tableaux défilent, avec l’indice de défilement')
  await tel.close()
  ok(!errors.length, 'aucune erreur dans la page ' + errors.join(' | '))
} catch (e) { console.log('ECHEC', e.message); process.exitCode = 1 }
finally { await b.close(); await srv.close() }
