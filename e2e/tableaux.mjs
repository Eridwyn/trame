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
// le tableau de la capture 01 de l'audit, plus un tableau à 8 colonnes qui ne peut pas tenir à 1024 px.
// audit 0.3.8 ter (CI) : mots courts dans le tableau à 6 colonnes (« Gi0/1 » plutôt que « GigabitEthernet0/1 »),
// pour que ses mots les plus longs tiennent à 1440 px avec n'importe quelle police (environ 615 px ici, 665 px en
// DejaVu Sans, pour 802 px de place) : la vérification « tient sans défiler » s'applique aussi en CI. Deux colonnes
// de phrases (Nom, Remarque) : si les largeurs « confortables » d'un tableau qui défile restaient après un
// élargissement, il dépasserait (865 px).
const html = '<h2>Adressage</h2><table><tbody>' +
  row(['VLAN', 'Nom', 'Réseau', 'Passerelle', 'Interface', 'Remarque'], 'th') +
  row(['10', 'Admin des serveurs du site', '192.168.10.0/24', '192.168.10.254', 'Gi0/1', 'Accès SSH seulement depuis le poste admin']) +
  row(['20', 'Téléphones IP des bureaux', '192.168.20.0/24', '192.168.20.254', 'Gi0/2', 'QoS EF']) +
  row(['30', 'Wi-Fi des visiteurs et salles', '10.30.0.0/16', '10.30.255.254', 'Po1', 'Isolé, Internet seulement']) +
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
  await p.keyboard.press('End'); await p.keyboard.type(' 10.0.0.9/8 VoIP')
  await p.waitForTimeout(300)
  cut = await broken(p)
  ok(!cut.length, `après frappe dans le tableau : aucun mot coupé ${cut.join(' | ')}`)

  // fenêtre étroite (860 px) : le tableau à 6 colonnes ne tient pas, même coupé : il défile, ses colonnes de
  // phrases gardent une largeur confortable
  await p.setViewportSize({ width: 860, height: 900 })
  await p.waitForTimeout(300)
  s = await scrolls(p)
  ok(s[0].over && s[0].scrollable, '860 px : le tableau à 6 colonnes défile')
  // fenêtre élargie : remesure (largeur changée), le tableau 6 colonnes tient sans défiler et sans coupure
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.waitForTimeout(300)
  cut = await broken(p)
  ok(!cut.length, `1440 px : aucun mot coupé ${cut.join(' | ')}`)
  // somme des mots les plus longs de chaque colonne (marges comprises) : la place qu'il faut au plus serré
  const need = () => p.evaluate(() => {
    const w = document.querySelector('.ProseMirror .tableWrapper')
    const cols = []
    for (const tr of w.querySelector('table').rows) [...tr.cells].forEach((c, i) => {
      const cs = getComputedStyle(c)
      let longest = 0
      const tw = document.createTreeWalker(c, NodeFilter.SHOW_TEXT)
      for (let n = tw.nextNode(); n; n = tw.nextNode()) for (const m of n.data.matchAll(/\S+/g)) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length)
        longest = Math.max(longest, [...r.getClientRects()].reduce((a, x) => a + x.width, 0))
      }
      cols[i] = Math.max(cols[i] ?? 0, longest + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth))
    })
    return { need: Math.round(cols.reduce((a, x) => a + x, 0)), width: w.clientWidth, over: w.scrollWidth > w.clientWidth + 1 }
  })
  const n0 = await need()
  // audit 0.3.8 ter : plus de condition sur la police (avant : vérification vide en CI, 850 > 802)
  ok(n0.need <= n0.width * 0.9, `1440 px : les mots les plus longs du tableau d’adressage tiennent largement ${JSON.stringify(n0)}`)
  // (on laisse au remesurage le temps de passer)
  const fit = await p.waitForFunction(() => {
    const w = document.querySelector('.ProseMirror .tableWrapper')
    return w.scrollWidth <= w.clientWidth + 1
  }, null, { timeout: 3000 }).then(() => true).catch(() => false)
  ok(fit, `1440 px : le tableau d’adressage (6 colonnes) tient sans défiler ${JSON.stringify(await need())}`)

  // ---------- audit 0.3.8 bis : un dossier au chemin long ne cache pas les boutons de la barre du haut (1024 px)
  await p.setViewportSize({ width: 1024, height: 800 })
  await p.evaluate(() => {
    const sel = document.querySelector('#noteFolder')
    const o = document.createElement('option'); o.value = 'long'; o.textContent = 'Cours BTS SIO/SISR/Module 4 - Administration des réseaux et services'
    sel.append(o); sel.value = 'long'
  })
  // audit 0.3.8 ter : et entre 761 et 900 px (barre latérale de 300 px), en clair et en sombre : la barre ne déborde
  // pas (scrollWidth ≤ clientWidth), aucun bouton ne sort de l'écran, le menu des dossiers reste lisible
  for (const scheme of ['light', 'dark']) {
    await p.emulateMedia({ colorScheme: scheme })
    for (const width of [761, 800, 850, 900, 1024]) {
      await p.setViewportSize({ width, height: 800 })
      await p.waitForTimeout(150)
      const bar = await p.evaluate(() => {
        const t = document.querySelector('.topbar')
        return {
          sw: t.scrollWidth, cw: t.clientWidth, h: t.offsetHeight,
          theme: document.documentElement.dataset.theme ?? '',
          folder: document.querySelector('#noteFolder').offsetWidth,
          out: [...t.children].filter((e) => {
            const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > window.innerWidth + 1 || r.right > t.getBoundingClientRect().right + 1)
          }).map((e) => e.id || e.className),
        }
      })
      if (width === 800) await p.screenshot({ path: `e2e/out-tableaux-barre-800-${scheme}.png`, clip: { x: 0, y: 0, width, height: 120 } })
      ok(bar.sw <= bar.cw && !bar.out.length && bar.folder >= 100 && bar.h < 60,
        `${width} px (${scheme}), dossier au nom long : la barre du haut tient sur une ligne, rien ne dépasse, menu des dossiers de ${bar.folder} px ${JSON.stringify(bar)}`)
    }
  }
  await p.emulateMedia({ colorScheme: 'light' })
  await p.setViewportSize({ width: 1024, height: 800 })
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
