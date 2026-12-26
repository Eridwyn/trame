// L'outil schéma à l'usage, dans le cadre seul : node e2e/schema-saisie.mjs
// - rien de tapé ne se perd (Terminer aussitôt, copie de secours, Annuler, clic ailleurs) ;
// - écriture : mots proposés, Tab, exemples, réseaux tout prêts, erreurs avec la bonne écriture ;
// - panneau : carte réseau, DHCP, DNS, routes, Wi-Fi ; « ipconfig /all » ; téléchargements ; dossier technique ;
// - téléphone : second doigt, menus dans l'écran.
/* global InkEngine, Atelier, TrameInk */
import { createServer } from 'vite'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, hmr: false, watch: null }, logLevel: 'error' })
await srv.listen()
const b = await launch()
const errs = []
let ko = 0
const ok = (c, m) => { if (c) console.log('✓', m); else { ko++; console.error('ÉCHEC :', m) } }
const NET = `vlan 10 Compta 192.168.10.0/24
vlan 30 Serveurs 192.168.30.0/24
Internet > R1
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.30 192.168.30.254/24
R1 Gi0/1 > SW1 trunk 10,30
PC-01..03 > SW1 vlan 10
SRV-01 > SW1 vlan 30`

/** une feuille ouverte, et de quoi la conduire */
async function feuille(net, vue = { viewport: { width: 1400, height: 900 }, acceptDownloads: true }) {
  const c = await b.newContext(vue), p = await c.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errs.push(e.message))
  await p.goto(`http://localhost:${PORT}/legacy/dessin.html`)
  await p.waitForFunction(() => window.Atelier && window.TrameInk)
  await p.evaluate(() => { window.fin = 'non'; TrameInk.open(null, [], 'light').then((r) => { window.fin = r }) })
  await p.waitForSelector('#inkOv.open')
  const u = {
    p, c,
    pause: (n = 500) => p.waitForTimeout(n),
    texte: async (t) => { await p.click('#inkLm [data-lm=txt]'); await p.fill('#kbT', t); await p.waitForTimeout(800) },
    icones: async () => { await p.click('#inkLm [data-lm=ico]'); await p.waitForTimeout(300) },
    n: (nom) => p.evaluate((nom) => { const e = InkEngine.doc.els.find((q) => q.t === 'stamp' && q.p?.name === nom); return e && JSON.parse(JSON.stringify({ p: e.p, ifs: e.ifs || [], routes: e.routes, ssid: e.ssid, zn: e.zn, k: e.k })) }, nom),
    noms: () => p.evaluate(() => InkEngine.doc.els.filter((e) => e.t === 'stamp').map((e) => e.p?.name)),
    cables: () => p.evaluate(() => InkEngine.doc.els.filter((e) => e.t === 'line' && e.a1 && e.a2).length),
    at: (nom) => p.evaluate((nom) => { const E = InkEngine, e = E.doc.els.find((q) => q.p?.name === nom || String(q.lb || '').split('\n')[0] === nom), q = E.bbox(e), r = E.stage.getBoundingClientRect(), [x, y] = E.toScr((q.x + q.X) / 2, (q.y + q.Y) / 2); return [x + r.left, y + r.top] }, nom),
    clic: async (nom) => { const [x, y] = await u.at(nom); await p.mouse.click(x, y); await p.waitForTimeout(150) },
    finir: async () => { await p.click('[data-a=done]'); await p.waitForFunction(() => window.fin !== 'non'); return p.evaluate(() => { const r = window.fin; return r && decodeURIComponent(r.src) }) },
  }
  if (net) { await u.texte(net); await u.icones() }
  return u
}
const essai = async (nom, f) => { try { await f() } catch (e) { ko++; console.error('ÉCHEC :', nom, '-', e.message.split('\n')[0]) } }

try {
  await essai('rien ne se perd', async () => {
    let u = await feuille(NET)
    await u.p.click('#inkLm [data-lm=txt]')
    await u.p.focus('#kbT'); await u.p.keyboard.press('Control+End'); await u.p.keyboard.type('\nPC-08 > SW1 vlan 10')
    ok(/PC-08/.test(await u.finir()), 'une ligne tapée puis « Terminer » aussitôt est enregistrée')
    u = await feuille(NET)
    await u.clic('SRV-01')
    await u.p.click('#pf-note'); await u.p.keyboard.type('GARDE-MOI')
    ok(await u.p.evaluate(() => /GARDE-MOI/.test(decodeURIComponent(TrameInk.snapshot() || ''))), 'une remarque en cours de frappe est dans la copie de secours')
    // appui d'une vraie durée : le bouton ne doit pas disparaître sous la souris
    const l = u.p.locator('#inkProp [data-s=dup]')
    await l.scrollIntoViewIfNeeded()
    const r = await l.boundingBox()
    await u.p.mouse.move(r.x + 15, r.y + 9); await u.p.mouse.down(); await u.pause(90); await u.p.mouse.up(); await u.pause()
    ok((await u.noms()).includes('SRV-02'), 'le premier clic sur un bouton, juste après une saisie, est pris')
    await u.p.keyboard.press('Control+z'); await u.pause(200)
    await u.clic('PC-01')
    await u.p.fill('#pf-name', 'PC-ACCUEIL')
    await u.p.click('#inkUndo'); await u.pause(200)
    ok((await u.noms()).includes('PC-01') && (await u.noms()).length === 7, '« Annuler » pendant une saisie retire la saisie, pas le réseau')
    await u.p.click('#inkRedo'); await u.pause(200)
    ok((await u.noms()).includes('PC-ACCUEIL'), '« Rétablir » rend la saisie')
    await u.c.close()
  })

  await essai('texte et commentaires', async () => {
    const u = await feuille(), t = '# le bureau du fond\nPC-01 > SW1\nPC-02 > > SW1'
    await u.texte(t); await u.pause(1000)
    ok(/PC-02|>/.test(await u.p.textContent('#kb .err')), 'une ligne pas comprise est montrée')
    const r = await u.p.locator('#inkStage').boundingBox()
    await u.p.mouse.click(r.x + r.width - 60, r.y + r.height - 120); await u.pause()
    ok(await u.p.inputValue('#kbT') === t, 'commentaires et lignes en erreur restent après un clic sur la feuille')
    await u.p.fill('#kbT', 'PC-01 > SW1\nPC-02 > S'); await u.p.focus('#kbT'); await u.p.keyboard.press('Control+End'); await u.pause(400)
    ok((await u.p.locator('#kb .sug button').count()) > 0, 'des mots sont proposés pendant la frappe')
    await u.p.keyboard.press('Tab'); await u.pause(400)
    ok((await u.p.inputValue('#kbT')).trimEnd().endsWith('> SW1'), 'Tab écrit le mot proposé')
    await u.p.evaluate(() => { document.querySelector('#kb .memo').open = true; document.querySelectorAll('#kb .cas').forEach((d) => { d.open = true }) })
    await u.p.click('#kb .ex [data-x="0.0"]'); await u.pause(600)
    ok(await u.cables() === 2, 'un exemple ne double pas un câble déjà là')
    for (const n of ['bureau', 'vlan', 'secours', 'sites', 'wifi']) {
      await u.p.fill('#kbT', ''); await u.pause(400)
      await u.p.click(`#kb [data-net=${n}]`); await u.pause(900)
      const x = await u.p.evaluate(() => { const E = InkEngine, B = E.doc.els.filter((e) => e.t === 'stamp').map((e) => E.bbox(e)); return { n: B.length, sur: B.some((a, i) => B.some((c, j) => j > i && a.x < c.X && c.x < a.X && a.y < c.Y && c.y < a.Y)), pb: Atelier.issues.map((i) => i.msg), err: document.querySelector('#kb .err').textContent } })
      ok(x.n > 5 && !x.sur && !x.pb.length && !x.err, `réseau tout prêt « ${n} » : ${x.n} équipements, rien à corriger ${x.pb.join(' ; ')}${x.err}`)
    }
    await u.c.close()
  })

  await essai('gestes', async () => {
    const u = await feuille(NET), avant = await u.n('SRV-01')
    await u.clic('SRV-01')
    await u.p.keyboard.press('Control+x'); await u.pause(300)
    await u.p.keyboard.press('Control+v'); await u.pause()
    const apres = await u.n('SRV-01')
    ok(apres && apres.ifs[0].ip === avant.ifs[0].ip && await u.cables() === 6, 'couper puis coller garde le nom, l’adresse et le câble')
    await u.clic('PC-01')
    await u.p.selectOption('#pf-zone', { index: 2 }); await u.pause(700)
    const port = () => u.p.evaluate(() => { const D = InkEngine.doc.els, n = D.find((e) => e.p?.name === 'PC-01'), c = D.find((e) => e.t === 'line' && (e.a1 === n.id || e.a2 === n.id)), s = D.find((e) => e.p?.name === 'SW1'); return s.ifs.find((f) => f.id === c.i1 || f.id === c.i2).vlan })
    ok(/^192\.168\.30\./.test((await u.n('PC-01')).ifs[0].ip) && await port() === '30' && (await u.n('PC-01')).p.gw === '192.168.30.254', 'changer de zone change l’adresse, la passerelle et le VLAN du port')
    await u.p.keyboard.press('Control+z'); await u.pause(300)
    ok(/^192\.168\.10\./.test((await u.n('PC-01')).ifs[0].ip) && await port() === '10', 'Ctrl+Z marche juste après un choix dans une liste')
    await u.p.click('#inkMode [data-m=c]')
    const [x, y] = await u.at('PC-01')
    await u.p.mouse.dblclick(x, y); await u.pause(200)
    await u.p.keyboard.type('zut'); await u.p.keyboard.press('Escape'); await u.p.keyboard.press('Delete'); await u.pause(200)
    ok(await u.p.evaluate(() => InkEngine.doc.els.filter((e) => e.t === 'rect').map((e) => e.lb.split('\n')[0]).join()) === 'VLAN 10 Compta,VLAN 30 Serveurs', 'mode Dessin : un double-clic sur un PC ne touche pas à sa zone')
    await u.c.close()
  })

  await essai('panneau', async () => {
    const u = await feuille('R1 192.168.10.254/24 > SW1\nAP1 > SW1\nPC-01 > SW1')
    await u.clic('PC-01')
    ok(await u.p.locator('#inkProp .ifr').count() === 1, 'un PC a sa carte réseau dès le départ')
    await u.p.fill('#pf-ip', '192.168.10.20/24'); await u.p.keyboard.press('Enter'); await u.pause(200)
    const dns = u.p.locator('#inkProp [data-f=dns]')
    await dns.fill('192.168.10.1, 9.9.9.9'); await u.p.keyboard.press('Enter'); await u.pause(200)
    let n = await u.n('PC-01')
    ok(n.ifs.length === 1 && n.ifs[0].ip === '192.168.10.20' && n.ifs[0].dns.split(/[ ,]+/).join() === '192.168.10.1,9.9.9.9', 'adresse et DNS sont sur la carte')
    await u.p.click('#inkProp [data-ifadd]'); await u.pause(200)
    ok((await u.n('PC-01')).ifs.length === 2, 'une deuxième carte s’ajoute')
    await u.p.keyboard.press('Escape'); await u.p.click('#inkUndo'); await u.pause(200); await u.clic('PC-01')
    await u.p.check('#inkProp [data-c=dhcp]'); await u.pause(200)
    n = await u.n('PC-01')
    ok(n.ifs[0].dhcp === '1' && !n.ifs[0].ip, 'DHCP : la carte n’a plus d’adresse fixe')
    await u.clic('R1')
    await u.p.click('#inkProp [data-rowadd=route]'); await u.pause(200)
    await u.p.locator('#inkProp [data-f=rnet]').last().fill('192.168.50.0/24'); await u.p.keyboard.press('Tab')
    await u.p.locator('#inkProp [data-f=rvia]').last().fill('192.168.10.253'); await u.p.keyboard.press('Enter'); await u.pause(300)
    ok(JSON.stringify((await u.n('R1')).routes) === '[{"net":"192.168.50.0/24","via":"192.168.10.253"}]', 'une route s’écrit dans le panneau')
    await u.clic('AP1')
    await u.p.locator('#inkProp [data-f=sname]').last().fill('Bureau'); await u.p.keyboard.press('Tab')
    await u.p.locator('#inkProp [data-f=svlan]').last().fill('10'); await u.p.keyboard.press('Enter'); await u.pause(300)
    ok(JSON.stringify((await u.n('AP1')).ssid) === '[{"name":"Bureau","vlan":"10"}]', 'un réseau Wi-Fi s’écrit dans le panneau')
    await u.p.click('#inkLm [data-lm=txt]'); await u.pause(300)
    const t = await u.p.inputValue('#kbT')
    ok(/PC-01 .*dhcp/.test(t) && /R1 route 192\.168\.50\.0\/24 via 192\.168\.10\.253/.test(t) && /AP1 ssid Bureau vlan 10/.test(t), 'tout ce qui est réglé à la souris est aussi dans le texte')
    await u.c.close()
  })

  await essai('ipconfig, fichiers, dossier', async () => {
    const u = await feuille(NET)
    await u.p.click('#inkMore'); await u.p.click('#inkMoreM button:has-text("Coller une configuration")')
    await u.p.fill('.inkdlg textarea', `Configuration IP de Windows

   Nom de l'hôte . . . . . . . . . . : PC-RH
   Suffixe DNS principal . . . . . . :

Carte Ethernet Ethernet :

   Adresse physique . . . . . . . . . . . : 00-15-5D-01-02-03
   DHCP activé. . . . . . . . . . . . . . : Non
   Adresse IPv4. . . . . . . . . . . . . .: 192.168.10.77(préféré)
   Masque de sous-réseau. . . . . . . . . : 255.255.255.0
   Passerelle par défaut. . . . . . . . . : 192.168.10.254
   Serveurs DNS. . .  . . . . . . . . . . : 192.168.30.11`)
    await u.p.click('.inkdlg button.main'); await u.pause()
    const n = await u.n('PC-RH')
    ok(n?.ifs.some((f) => f.ip === '192.168.10.77' && f.dns === '192.168.30.11') && n.p.gw === '192.168.10.254', '« ipconfig /all » collé donne un PC avec adresse, DNS et passerelle')
    await u.p.keyboard.press('Escape')
    for (const [nom, ext] of [['Télécharger en PNG', 'png'], ['Télécharger en SVG', 'svg'], ['Exporter pour draw.io', 'drawio']]) {
      await u.p.click('#inkMore')
      const [d] = await Promise.all([u.p.waitForEvent('download'), u.p.click(`#inkMoreM button:has-text("${nom}")`)])
      ok(d.suggestedFilename().endsWith('.' + ext), `« ${nom} » donne un fichier`)
    }
    await u.texte(`vlan 10 A 10.0.0.0/16\nR1 10.0.0.254/16 > SW0\n${Array.from({ length: 6 }, (_, i) => `SW0 > SW${i + 1} trunk 10\nPC-${i + 1}01..${i + 1}20 10.0.${i + 1}.1..20/16 gw 10.0.0.254 role "Poste du service ${i + 1}, bureau partagé" > SW${i + 1} vlan 10`).join('\n')}`)
    await u.p.click('#inkMore'); await u.p.click('#inkMoreM button:has-text("Dossier technique")'); await u.pause(1200)
    const x = await u.p.evaluate(() => { const S = [...document.querySelectorAll('.dossier section.a4')]; return { n: S.length, sort: S.filter((s) => { const r = s.getBoundingClientRect(), f = s.querySelector('footer').getBoundingClientRect(); return [...s.children].some((c) => c.tagName !== 'FOOTER' && c.getBoundingClientRect().bottom > f.top + 1) || s.scrollHeight > r.height + 2 && s.scrollHeight > s.clientHeight + 2 }).length, dernier: S.some((s) => s.textContent.includes('PC-620')) } })
    ok(x.n > 5 && !x.sort && x.dernier, `dossier technique d’un gros réseau : ${x.n} pages, aucune ne déborde, toutes les machines y sont`)
    await u.c.close()
  })

  await essai('agrégat au panneau', async () => {
    const V = 'vlan 10 A 10.0.10.0/24\nvlan 20 B 10.0.20.0/24\n'
    /** clique le premier câble entre deux équipements, et lit les réglages de tous leurs ports reliés */
    const cable = async (u, a, b) => { const [x, y] = await u.p.evaluate(([a, b]) => { const E = InkEngine, D = E.doc.els, n = (i) => D.find((e) => e.id === i)?.p?.name, c = D.find((e) => e.a1 && [n(e.a1), n(e.a2)].sort().join() === [a, b].sort().join()), L = c._np?.length ? c._np : E.connSamples(c), m = L.length >> 1, r = E.stage.getBoundingClientRect(), s = E.toScr((L[m - 1][0] + L[m][0]) / 2, (L[m - 1][1] + L[m][1]) / 2); return [s[0] + r.left, s[1] + r.top] }, [a, b]); await u.p.mouse.click(x, y); await u.p.waitForSelector('#inkProp [data-cb]') }
    const ports = (u, a, b) => u.p.evaluate(([a, b]) => { const D = InkEngine.doc.els, n = (i) => D.find((e) => e.id === i); return D.filter((e) => e.a1 && [n(e.a1)?.p?.name, n(e.a2)?.p?.name].sort().join() === [a, b].sort().join()).flatMap((e) => [[e.a1, e.i1], [e.a2, e.i2]].flatMap(([q, i]) => { const f = n(q), p = f.ifs?.find((x) => x.id === i); return /switch/.test(f.k) && p ? [(p.trunk ? 'T' + p.trunk : 'v' + (p.vlan || '')) + (p.native ? '/' + p.native : '')] : [] })) }, [a, b])
    const champ = async (u, f, v) => { await u.p.fill(`#inkProp [data-f=${f}]`, v); await u.p.press(`#inkProp [data-f=${f}]`, 'Tab'); await u.pause(400) }
    const tous = (L, n, v) => L.length === n && L.every((x) => x === v)
    for (const [nom, net, a, b, n, autre] of [
      ['deux switchs', V + 'SW1 Gi0/1..2 > SW2 Gi0/1..2 lacp vlan 10', 'SW1', 'SW2', 4],
      ['un serveur', V + 'SRV-1 eth0..1 > SW1 Gi0/1..2 lacp 1 vlan 10', 'SRV-1', 'SW1', 2],
      ['un Proxmox sur deux switchs', V + 'PVE1 type hyperviseur\nPVE1 eno1..2 > SW1 Gi0/1..2 lacp vlan 10\nPVE1 eno3..4 > SW2 Gi0/1..2 lacp vlan 20', 'PVE1', 'SW1', 2, 'SW2'],
    ]) {
      const u = await feuille(net), vu = []
      await cable(u, a, b)
      const pas = async (m, v) => { const L = await ports(u, a, b); if (!tous(L, n, v)) vu.push(`${m} : ${L}`) }
      await champ(u, 'acc', '20'); await pas('VLAN', 'v20')
      await u.p.check('#inkProp [data-c=trunk]'); await u.pause(400); await pas('trunk coché', 'Ttous')
      await champ(u, 'allow', '10,20'); await pas('VLAN autorisés', 'T10,20')
      await champ(u, 'nat', '10'); await pas('natif', 'T10,20/10')
      await u.p.uncheck('#inkProp [data-c=trunk]'); await u.pause(400); await pas('trunk décoché', 'v')
      await champ(u, 'acc', '10'); await pas('VLAN après', 'v10')
      if (autre && !tous(await ports(u, a, autre), 2, 'v20')) vu.push(`l'autre agrégat a changé : ${await ports(u, a, autre)}`)
      ok(!vu.length, `agrégat, ${nom} : VLAN, trunk, VLAN autorisés et natif valent pour tous ses câbles ${vu.join(' ; ')}`)
      if (nom === 'deux switchs') {
        await u.p.click('#inkProp [data-cb=trunk]'); await u.pause(400)
        ok((await ports(u, a, b)).sort().join() === 'Ttous,Ttous,v10,v10', 'un câble qui quitte l’agrégat ne change que ses ports ' + await ports(u, a, b))
      }
      await u.c.close()
    }
  })
  await essai('numéro de VLAN changé sur la seule ligne du réseau', async () => {
    const t = (v) => `vlan ${v} Bureau 192.168.10.0/24\nBOX 192.168.10.254/24 > SW1\nPC-01..03 192.168.10.11..13/24 gw 192.168.10.254 > SW1 vlan 10`
    const u = await feuille(t(10)), zones = () => u.p.evaluate(() => InkEngine.doc.els.filter((e) => e.t === 'rect').map((e) => String(e.lb).replace(/\n/g, ' ')).sort().join(' | '))
    await u.texte(t(20)); await u.icones(); await u.pause(700)
    ok(await zones() === 'VLAN 10 | VLAN 20 Bureau 192.168.10.0/24', 'le réseau suit sa ligne, une seule zone le porte : ' + await zones())
    ok(await u.p.evaluate(() => { const D = InkEngine.doc; return D.els.every((e) => e.t !== 'rect' || Math.max(e.x1, e.x2) <= D.W) }), 'la zone neuve tient sur la feuille')
    await u.p.click('#inkMode [data-m=v]'); await u.pause(400)
    await u.p.locator('#inkProp button', { hasText: 'Passer tout le VLAN 10 en 20' }).first().click(); await u.pause(700)
    ok(await zones() === 'VLAN 20 Bureau 192.168.10.0/24', 'le bouton range les postes dans la nouvelle zone : ' + await zones())
    await u.c.close()
  })
  await essai('DNS d’une machine à plusieurs cartes, et câbles sans port', async () => {
    const u = await feuille('PVE-1 eth0 10.0.30.1/24 > SW2\nPVE-1 eth1 10.0.20.1/24 gw 10.0.20.254 > SW1\nPC-1 10.0.20.2/24 > SW1')
    await u.clic('PVE-1'); await u.pause(400)
    const champ = u.p.locator('#inkProp [data-f=dns]')
    ok(await champ.count() === 1 && await champ.isVisible(), 'le DNS se voit sans ouvrir de détails')
    await champ.fill('9.9.9.9'); await champ.press('Tab'); await u.pause(400)
    ok((await u.n('PVE-1')).ifs.map((f) => f.dns || '').join() === ',9.9.9.9', 'il va sur la carte qui mène à la passerelle')
    for (const b of await u.p.locator('#inkProp [data-more]').all()) { await b.click(); await u.pause(200) }
    ok(await u.p.locator('#inkProp [data-f=dns]').count() === 2, 'une carte ouverte garde son DNS à elle, sans le montrer deux fois')
    await u.p.evaluate(() => Atelier.change(() => { const D = InkEngine.doc, s = D.els.find((e) => e.p?.name === 'SW1'); s.ifs = []; for (const c of D.els) if (c.a2 === s.id) { delete c.i2; delete c.l2 } }))
    await u.clic('SW1'); await u.pause(400)
    await u.p.locator('#inkProp button', { hasText: 'Donner un port aux 2 câbles' }).click(); await u.pause(400)
    ok((await u.n('SW1')).ifs.length === 2 && !await u.p.locator('#inkProp [data-ports]').count(), 'les câbles sans port en reçoivent un, d’un clic')
    await u.c.close()
  })
  await essai('port de trunk mis dans un seul VLAN, dans la fiche du switch', async () => {
    const u = await feuille('vlan 10 A 10.0.10.0/24\nvlan 20 B 10.0.20.0/24\nR1 Gi0/1.10 10.0.10.254/24\nR1 Gi0/1.20 10.0.20.254/24\nR1 Gi0/1 > SW1 Gi0/1 trunk 10,20\nPC-1 10.0.10.11/24 gw 10.0.10.254 > SW1 vlan 10\nSRV-1 10.0.20.11/24 gw 10.0.20.254 > SW1 vlan 20')
    await u.clic('SW1'); await u.pause(400)
    const id = await u.p.evaluate(() => InkEngine.doc.els.find((n) => n.p?.name === 'SW1').ifs.find((f) => f.name === 'Gi0/1').id)
    const champ = `#inkProp [data-f=iv][data-i="${id}"]`
    await u.p.fill(champ, 'VLAN 10'); await u.p.press(champ, 'Tab'); await u.pause(400)
    ok(await u.p.evaluate(() => InkEngine.doc.els.find((e) => e.a1).cb) === 'eth', 'le câble n’est plus un trunk')
    ok(/à vérifier/.test(await u.p.innerText('#inkChk')), 'le bouton de vérification le signale')
    await u.c.close()
  })
  await essai('ancien schéma à deux réseaux : disposition gardée, cadre et textes qui suivent', async () => {
    const u = await feuille('NAT type routeur\nSWA type switch\nSWB type switch\nNAT 10.10.20.254/24 > SWA\npve-01 eth0 10.10.20.253/24 > SWA\npve-02 eth0 10.10.20.252/24 > SWA\npve-03 eth0 10.10.20.251/24 > SWA\npve-01 eth1 10.10.30.1/24 > SWB\npve-02 eth1 10.10.30.2/24 > SWB\npve-03 eth1 10.10.30.3/24 > SWB\ntruenas 10.10.30.5/24 > SWB')
    // le même réseau, dessiné avec l'ancien outil : icônes seules, cadre et textes faits à la main
    await u.p.evaluate(() => {
      const E = InkEngine, D = E.doc, k = E.U1(), X = { NAT: [64, 302], SWA: [299, 302], SWB: [841, 302], 'pve-01': [570, 122], 'pve-02': [570, 302], 'pve-03': [570, 484], truenas: [1047, 302] }
      for (const e of D.els) { delete e.ns; delete e.pin; if (e.t === 'stamp') { e.s = 60 * k; e.x = (X[e.p.name][0] - 30) * k; e.y = (X[e.p.name][1] - 30) * k; for (const f of e.ifs || []) f.name = '' } else { delete e.l1; delete e.l2 } }
      D.els.push({ t: 'rect', id: 'cadre', c: '#8a2be2', w: 3 * k, dash: 1, x1: 498 * k, y1: 50 * k, x2: 642 * k, y2: 575 * k }, { t: 'text', id: 'titre', s: 'cluster', x: 536 * k, y: 595 * k, fs: 22 * k, c: '#8a2be2' }, { t: 'text', id: 'libre', s: 'réseau stockage', x: 878 * k, y: 20 * k, fs: 22 * k, c: '#1d2033' })
      E.growToFit(); E.render(); Atelier.refresh()
    })
    const vu = () => u.p.evaluate(() => {
      const E = InkEngine, D = E.doc, at = (n) => E.bbox(D.els.find((e) => e.p?.name === n)), id = (i) => E.bbox(D.els.find((e) => e.id === i)), z = id('cadre'), t = id('titre'), l = id('libre'), P = ['pve-01', 'pve-02', 'pve-03'].map(at), O = ['NAT', 'SWA', 'SWB', 'truenas'].map(at), hit = (a, b) => a.x < b.X && b.x < a.X && a.y < b.Y && b.y < a.Y
      return { dedans: P.every((b) => b.x > z.x && b.X < z.X && b.y > z.y && b.Y < z.Y), dehors: !O.some((b) => hit(b, z)), titre: t.y > z.Y - 5 && t.y < z.Y + 60 * E.U1() && t.x > z.x && t.X < z.X, libre: l.x >= 0 && l.y >= 0 && l.X <= D.W && l.Y <= D.H && ![...P, ...O].some((b) => hit(b, l)), ordre: at('NAT').x < at('SWA').x && at('SWA').X < P[1].x && P[1].X < at('SWB').x && at('SWB').x < at('truenas').x && P[0].Y < P[1].y && P[1].Y < P[2].y }
    })
    const bien = (v) => Object.values(v).every(Boolean)
    const avant = await u.p.evaluate(() => InkEngine.snap())
    await u.p.evaluate(() => Atelier.toNewLook()); await u.pause(900)
    let v = await vu(); ok(bien(v), 'nouveau style : même disposition, cadre, titre et texte à leur place ' + JSON.stringify(v))
    ok(await u.p.evaluate(() => InkEngine.NL.T.some((t) => t.s === '10.10.30.1')), 'l’adresse est au bout de son câble')
    await u.p.evaluate(() => Atelier.doTidy()); await u.pause(900)
    v = await vu(); ok(bien(v), 'Ranger : un switch de chaque côté, le cadre suit ' + JSON.stringify(v))
    await u.p.click('#inkUndo'); await u.p.click('#inkUndo'); await u.pause(300)
    ok(!/"ns":/.test(avant) && await u.p.evaluate(() => InkEngine.snap()) === avant, 'Annuler rend l’ancien dessin, à l’identique')
    await u.c.close()
  })
  await essai('secours entre deux routeurs : dire pourquoi il ne joue pas, et le réparer', async () => {
    const u = await feuille('Internet > R1 Gi0/0\nInternet > R2 Gi0/0\nR1 Gi0/1 192.168.10.252/24 hsrp 192.168.10.254 prio 110 > SW1 Gi0/1\nR2 Gi0/1 192.168.10.253/24 hsrp 192.168.10.254 > SW1 Gi0/2\nPC-01 192.168.10.11/24 gw 192.168.10.254 > SW1 Fa0/1')
    await u.p.evaluate(() => { Atelier.setMode('v'); InkEngine.setTool('cut'); const E = InkEngine, id = (n) => E.doc.els.find((e) => e.p?.name === n).id, c = E.doc.els.find((e) => e.a1 && [e.a1, e.a2].includes(id('Internet')) && [e.a1, e.a2].includes(id('R1'))); Atelier.scene.off.add(c.id); Atelier.scene.sync?.(); Atelier.refresh() })
    await u.pause(400)
    ok(/1 machine sur 1 touchée/.test(await u.p.innerText('body')) && /n'est pas suivi/.test(await u.p.innerText('body')), 'sans suivi : le résultat et sa cause')
    await u.p.click('[data-relais]'); await u.pause(400)
    ok(/Personne d'autre n'est touché/.test(await u.p.innerText('body')) && !(await u.p.locator('[data-relais]').count()), 'un clic suit le lien : R2 prend le relais')
    ok((await u.n('R1')).ifs.find((f) => f.vip).vtrk === 'Gi0/0', 'le suivi est écrit sur R1')
    await u.p.evaluate(() => { Atelier.setMode('s'); const E = InkEngine; E.sel = [E.doc.els.find((e) => e.p?.name === 'R1')]; Atelier.refresh() }); await u.pause(300)
    const i = (await u.n('R1')).ifs.find((f) => f.vip).id
    await u.p.evaluate((i) => { if (!document.querySelector(`[data-f=vip][data-i="${i}"]`)) document.querySelector(`[data-more*="${i}"]`).click() }, i); await u.pause(300)
    await u.p.fill(`[data-f=vip][data-i="${i}"]`, '192.168.10.254/24'); await u.p.press(`[data-f=vip][data-i="${i}"]`, 'Tab'); await u.pause(400)
    ok((await u.n('R1')).ifs.find((f) => f.vip).vip === '192.168.10.254' && /Tout est bon/.test(await u.p.innerText('#inkChk')), 'adresse partagée tapée avec son masque : comprise')
    await u.c.close()
  })
  await essai('téléphone', async () => {
    const u = await feuille(NET, { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true })
    const s = await u.c.newCDPSession(u.p), t = (type, pts) => s.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) }).then(() => u.pause(30))
    const avant = JSON.stringify(await u.n('PC-03')), [x, y] = await u.at('PC-03')
    await t('touchStart', [[x, y]])
    for (let i = 1; i <= 5; i++) await t('touchMove', [[x + i * 16, y]])
    await t('touchStart', [[x + 80, y], [x, y - 120]]); await t('touchMove', [[x + 83, y + 4], [x - 10, y - 130]]); await t('touchEnd', []); await u.pause(700)
    const a = await u.n('PC-03')
    ok(/^192\.168\.(10|30)\./.test(a.ifs[0].ip) && a.p.gw === a.ifs[0].ip.replace(/\d+$/, '254'), 'un second doigt pendant un glisser : zone, adresse et passerelle restent d’accord')
    if (JSON.stringify(a) !== avant) await u.p.tap('#inkUndo')
    await u.pause(300)
    ok((await u.noms()).length === 7, 'Annuler ne retire que ce geste')
    await u.p.tap('#inkMore'); await u.pause(200)
    const m = await u.p.evaluate(() => { const r = document.querySelector('#inkMoreM').getBoundingClientRect(); return [r.left, r.right, innerWidth, document.documentElement.scrollWidth] })
    ok(m[0] >= 0 && m[1] <= m[2] && m[3] <= m[2], 'le menu « Plus » tient dans l’écran')
    await u.p.keyboard.press('Escape')
    await u.p.click('#inkLm [data-lm=txt]'); await u.pause(300)
    ok(await u.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && !document.querySelector('#kb .memo').open), 'écriture : l’aide-mémoire est replié, rien ne dépasse')
    await u.c.close()
  })
} catch (e) { ko++; console.error('ÉCHEC :', e) } finally {
  ok(!errs.length, 'aucune erreur JS ' + errs.join(' | '))
  if (ko) process.exitCode = 1
  await b.close(); await srv.close()
}
