// Sous-dossiers : création (bouton, clic droit, « A/B » tapé à la main), glisser-déposer d'un dossier : node e2e/sous-dossiers.mjs (après build)
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'

const srv = await preview({ root: '/home/user/trame', preview: { port: 4178, strictPort: true } })
const b = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const p = await b.newPage({ viewport: { width: 1300, height: 850 } })
const errs = []; p.on('pageerror', (e) => errs.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }
const rows = () => p.$$eval('#folders .folder', (a) => a.map((x) => [x.querySelector('.fname').textContent.replace('📁 ', ''), parseInt(x.style.paddingLeft) || 0]))
const row = (name) => p.locator('#folders .folder', { has: p.locator('.fname', { hasText: new RegExp('^📁 ' + name + '$') }) })
const nouveau = async (name) => { await p.fill('.dlg-in', name); await p.click('.dlg .btn.primary'); await p.waitForTimeout(300) }
try {
  await p.goto('http://localhost:4178/')
  await ouvrirCoffre(p)
  await p.click('#addFolder'); await nouveau('réseau')
  await p.click('#addFolder'); await nouveau('Linux')
  // tapé à la main, sans espaces et avec é décomposé
  await p.click('#addFolder'); await nouveau('réseau/VLAN')
  let r = await rows(); console.log(r)
  const iR = r.findIndex((x) => x[0] === 'réseau'), iV = r.findIndex((x) => x[0] === 'VLAN')
  ok(iV === iR + 1 && r[iV][1] > r[iR][1], '« réseau/VLAN » tapé à la main s\'affiche sous réseau')
  // clic droit › Nouveau sous-dossier
  await row('réseau').click({ button: 'right' })
  await p.click('.ctxmenu button:has-text("Nouveau sous-dossier")')
  ok((await p.textContent('.dlg h3')).includes('réseau'), 'fenêtre « Nouveau sous-dossier dans réseau »')
  await nouveau('TP')
  r = await rows(); console.log(r)
  ok(r.some((x) => x[0] === 'TP' && x[1] > 10), 'TP créé sous réseau')
  // une note dans VLAN
  await row('VLAN').click()
  await p.click('#newNote'); await p.fill('#title', 'Config VLAN 10'); await p.waitForTimeout(800)
  await p.screenshot({ path: 'e2e/out-sous-1.png' })
  // glisser VLAN sur Linux
  await row('VLAN').dragTo(row('Linux'))
  await p.waitForTimeout(500)
  r = await rows(); console.log(r)
  const iL = r.findIndex((x) => x[0] === 'Linux'), iV2 = r.findIndex((x) => x[0] === 'VLAN')
  ok(iV2 === iL + 1 && r[iV2][1] > r[iL][1], 'VLAN glissé dans Linux')
  await row('VLAN').click()
  ok((await p.$$eval('.note-item .t', (a) => a.map((x) => x.textContent))).includes('Config VLAN 10'), 'la note a suivi le dossier')
  await p.click('.note-item:has-text("Config VLAN 10")'); ok((await p.inputValue('#noteFolder')) === 'Linux / VLAN', 'la note est rangée dans « Linux / VLAN »')
  // impossible dans lui-même
  await row('Linux').dragTo(row('VLAN'))
  await p.waitForTimeout(300)
  ok((await rows()).some((x) => x[0] === 'Linux' && x[1] <= 10), 'Linux ne peut pas aller dans son propre sous-dossier')
  // retour au premier niveau en glissant sur « Toutes les notes »
  await row('VLAN').dragTo(p.locator('#folders .folder', { hasText: 'Toutes les notes' }))
  await p.waitForTimeout(500)
  r = await rows(); console.log(r)
  ok(r.some((x) => x[0] === 'VLAN' && x[1] <= 10), 'VLAN remonté au premier niveau')
  // renommer : seul le dernier morceau est proposé
  await row('TP').click({ button: 'right' })
  await p.click('.ctxmenu button:has-text("Renommer")')
  ok((await p.inputValue('.dlg-in')) === 'TP', 'renommer propose le nom court')
  await nouveau('Travaux pratiques')
  ok((await rows()).some((x) => x[0] === 'Travaux pratiques' && x[1] > 10), 'renommé et toujours sous réseau')
  // déplacer via le menu
  await row('Travaux pratiques').click({ button: 'right' })
  await p.click('.ctxmenu button:has-text("Déplacer dans")')
  await p.selectOption('.dlg select', 'Linux'); await p.click('.dlg .btn.primary'); await p.waitForTimeout(400)
  await p.screenshot({ path: 'e2e/out-sous-2.png' })
  r = await rows(); console.log(r)
  ok(r.findIndex((x) => x[0] === 'Travaux pratiques') === r.findIndex((x) => x[0] === 'Linux') + 1, '« Déplacer dans… » Linux')
  // glisser une note de la liste sur un dossier
  await row('VLAN').click()
  await p.locator('.note-item', { hasText: 'Config VLAN 10' }).dragTo(row('Linux'))
  await p.waitForTimeout(400)
  await row('Linux').click()
  ok((await p.$$eval('.note-item .t', (a) => a.map((x) => x.textContent))).includes('Config VLAN 10'), 'note glissée de la liste sur le dossier Linux')
  // rechargement : tout est gardé
  await p.reload(); await ouvrirCoffre(p); await p.waitForTimeout(500)
  r = await rows(); console.log(r)
  ok(r.some((x) => x[0] === 'Travaux pratiques'), 'gardé après rechargement')
  // explorateur : arbre et glisser-déposer
  await p.click('#xpBtn'); await p.waitForSelector('#xp .xp-tree')
  await p.locator('#xp .xp-tree .xf[data-xf="Linux / Travaux pratiques"]').dragTo(p.locator('#xp .xp-tree .xf[data-xf="réseau"]'))
  await p.waitForTimeout(500)
  ok(await p.$('#xp .xp-tree .xf[data-xf="réseau / Travaux pratiques"]') !== null, 'explorateur : dossier glissé dans réseau')
  await p.screenshot({ path: 'e2e/out-sous-3.png' })
  ok(!errs.length, 'aucune erreur JS')
} catch (e) { console.log('ECHEC', e.message); await p.screenshot({ path: 'e2e/out-sous-err.png' }); process.exitCode = 1 }
finally { console.log('ERR', errs); await b.close(); await srv.close() }
