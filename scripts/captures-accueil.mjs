#!/usr/bin/env node
// Captures de la page d'accueil (site/captures/*.webp), toujours faites sur un coffre de DÉMONSTRATION
// créé pour l'occasion (jamais sur de vraies notes), en clair et en sombre.
//   VITE_E2E=1 VITE_PUBLIC_URL=https://trame.markcha.fr/app/ npx vite build   (fabrication e2e : window.trame ; adresse publique pour le bouton « Lien à envoyer »)
//   node scripts/captures-accueil.mjs            → site/captures/*.webp (+ PNG de contrôle dans e2e/out-captures/)
// Demande Python 3 avec Pillow (conversion en WebP).
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { ouvrirCoffre } from '../e2e/coffre-ui.mjs'
import { ROOT, PORT, launch } from '../e2e/env.mjs'

const OUT = join(ROOT, 'e2e/out-captures')
mkdirSync(OUT, { recursive: true })
mkdirSync(join(ROOT, 'site/captures'), { recursive: true })
const W = 1440, H = 900

// ---------------------------------------------------------------- coffre de démonstration
const pad = (n) => String(n).padStart(2, '0')
const jour = (k) => { const d = new Date(); d.setDate(d.getDate() + k); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const task = (t, k, done = false) => `<li data-checked="${done}"><p>${t}${k == null ? '' : ' 📅 ' + jour(k)}</p></li>`
const tasks = (...l) => `<ul class="checklist">${l.join('')}</ul>`
const code = (lang, s) => `<pre><code class="language-${lang}">${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</code></pre>`

const R = 'Formation TSSR / Réseau', S = 'Formation TSSR / Systèmes', SEC = 'Formation TSSR / Sécurité'
const FOLDERS = ['Formation TSSR', R, S, SEC, 'Procédures', 'Labo maison', 'Modèles']
/** [dossier, titre, html, épinglée] ; [[Titre]] devient un lien vers la note. */
const NOTES = [
  [R, 'VLAN et trunk 802.1Q', `<h2>Principe</h2><p>Un VLAN découpe un switch en plusieurs réseaux isolés. Le lien entre deux switchs transporte tous les VLAN en <b>trunk 802.1Q</b> : chaque trame porte l’étiquette de son VLAN.</p>
<div class="callout info"><p>Le VLAN natif passe sans étiquette : le même des deux côtés, et jamais le VLAN 1 en production.</p></div>
<h2>Configuration Cisco</h2>${code('cisco', 'vlan 10\n name ADMIN\nvlan 20\n name USERS\n!\ninterface Gi0/24\n switchport mode trunk\n switchport trunk allowed vlan 10,20,99\n switchport trunk native vlan 99')}
<p>Suite : [[Routage inter-VLAN]] et le [[Plan d’adressage du labo]].</p>`, true],
  [R, 'Routage inter-VLAN', `<p>Le routeur (ou le switch de niveau 3) a une sous-interface par VLAN, avec l’adresse de passerelle du réseau.</p>
<table><tbody><tr><th><p>VLAN</p></th><th><p>Réseau</p></th><th><p>Passerelle</p></th></tr><tr><td><p>10 ADMIN</p></td><td><p>192.168.10.0/24</p></td><td><p>192.168.10.254</p></td></tr><tr><td><p>20 USERS</p></td><td><p>192.168.20.0/24</p></td><td><p>192.168.20.254</p></td></tr><tr><td><p>30 SERVEURS</p></td><td><p>192.168.30.0/24</p></td><td><p>192.168.30.254</p></td></tr></tbody></table>
<p>Voir aussi [[VLAN et trunk 802.1Q]] et [[DHCP : relais et étendues]].</p>`],
  [R, 'DHCP : relais et étendues', `<p>Un seul serveur DHCP pour tous les VLAN : la passerelle relaie les demandes (<code>ip helper-address</code>).</p>${code('cisco', 'interface Gi0/0.20\n ip helper-address 192.168.30.11')}<p>Serveur décrit dans [[Active Directory : installation]].</p>`],
  [R, 'Spanning Tree', `<p>Évite les boucles entre switchs. Pont racine = priorité la plus basse.</p>${tasks(task('Réviser RSTP et les rôles de ports', 2))}<p>Lié à [[VLAN et trunk 802.1Q]].</p>`],
  [R, 'Plan d’adressage du labo', `<p>Le labo de la formation : un routeur, deux switchs, trois VLAN. Touche un équipement du schéma pour voir sa fiche.</p>{{SCHEMA}}<p>Détail des VLAN dans [[Routage inter-VLAN]].</p>`, true],
  [S, 'Active Directory : installation', `<h2>Étapes</h2><ol><li><p>Adresse IP fixe : 192.168.30.11/24</p></li><li><p>Rôle AD DS, promotion en contrôleur de domaine <code>labo.local</code></p></li><li><p>DNS intégré, redirecteurs vers la box</p></li></ol>${code('powershell', 'Install-WindowsFeature AD-Domain-Services -IncludeManagementTools\nInstall-ADDSForest -DomainName "labo.local" -InstallDns')}<p>Ensuite : [[GPO utiles]] et [[Ajouter un poste au domaine]].</p>`, true],
  [S, 'GPO utiles', `<ul><li><p>Mappage des lecteurs réseau</p></li><li><p>Fond d’écran et verrouillage après 10 min</p></li><li><p>Déploiement de logiciels (.msi)</p></li></ul><p>Base : [[Active Directory : installation]].</p>`],
  [S, 'PowerShell : commandes du quotidien', `${code('powershell', 'Get-Service | Where-Object { $_.Status -eq "Running" }\nGet-ADUser -Filter * -SearchBase "OU=Stagiaires,DC=labo,DC=local"\nTest-NetConnection 192.168.30.11 -Port 389')}<p>Utilisé dans [[Ajouter un poste au domaine]].</p>`],
  [S, 'Linux : services systemd', `${code('bash', 'systemctl status ssh\nsudo systemctl enable --now nginx\njournalctl -u nginx --since today')}`],
  [SEC, 'Pare-feu pfSense', `<p>Règles par VLAN, du plus précis au plus large. Tout ce qui n’est pas autorisé est bloqué.</p>${tasks(task('Ajouter la règle DNS vers le contrôleur', 1), task('Exporter la config', -3, true))}<p>Placé dans le [[Plan d’adressage du labo]].</p>`],
  [SEC, 'Sauvegardes 3-2-1', `<p>3 copies, 2 supports, 1 hors site. Le NAS garde les versions : voir [[NAS Synology : partages]].</p>`],
  ['Procédures', 'Ajouter un poste au domaine', `<ol><li><p>DNS du poste = contrôleur de domaine</p></li><li><p>Paramètres → Système → Domaine</p></li><li><p>Redémarrer, se connecter avec un compte du domaine</p></li></ol><div class="callout warn"><p>Vérifier l’heure du poste : un écart de plus de 5 minutes bloque Kerberos.</p></div><p>Prérequis : [[Active Directory : installation]].</p>`],
  ['Procédures', 'Remplacer un switch', `${tasks(task('Sauvegarder la config de l’ancien', 3), task('Étiqueter les câbles', 3), task('Vérifier les trunks', 4))}<p>Rappel : [[VLAN et trunk 802.1Q]], [[Spanning Tree]].</p>`],
  ['Procédures', 'Ajouter un port d’accès', `<p>À chaque nouveau poste, la même commande sur le switch de l’étage. Remplis les trous, copie, colle.</p>${code('cisco', 'interface {interface=Gi0/1}\n description {poste}\n switchport mode access\n switchport access vlan {vlan=10|20|30}\n spanning-tree portfast\n no shutdown')}<p>Les VLAN sont dans [[Routage inter-VLAN]].</p>`],
  ['Procédures', 'Fiche incident : imprimante', `<p><b>Symptôme</b> : impression bloquée au 2e étage.</p><p><b>Cause</b> : étendue DHCP pleine, voir [[DHCP : relais et étendues]].</p>`],
  ['Labo maison', 'NAS Synology : partages', `<p>Partages SMB par service, corbeille réseau activée, instantanés tous les jours.</p>${tasks(task('Tester la restauration d’un instantané', 6))}`],
  ['Labo maison', 'Proxmox : VM de test', `<p>Une VM Windows Server et une Debian pour les TP. Réseau du labo : [[Plan d’adressage du labo]].</p>`],
  ['Formation TSSR', 'À faire', tasks(task('Rendre le TP VLAN', 1), task('Préparer l’oral de mise en situation', 8), task('Relire le cours sur les GPO', 0), task('Inscription au titre TSSR', 13), task('Réviser le subnetting', -1))],
  ['Labo maison', 'Installer un serveur Debian', `<p>Une VM Debian 13 pour les TP réseau : installation minimale, IP fixe, SSH durci. Les étapes faites sont repliées.</p>
<h2 data-folded>1. Préparer la VM</h2><p>2 vCPU, 2 Go de RAM, 20 Go de disque, carte réseau sur le pont vmbr1 (VLAN 30).</p>
<h2 data-folded>2. Installer Debian</h2><p>Installation sans environnement de bureau, avec le serveur SSH.</p>{{IMG1}}
<h2>3. Configurer le réseau</h2><p>Adresse fixe dans <code>/etc/network/interfaces</code> :</p>${code('bash', 'auto ens18\niface ens18 inet static\n    address 192.168.30.20/24\n    gateway 192.168.30.254')}
{{IMG2}}
<div class="tr-toggle" data-closed><p><b>Si l’interface ne monte pas</b></p><p>Vérifier le nom avec <code>ip -br link</code>, puis <code>systemctl restart networking</code>.</p></div>
<div class="tr-toggle"><p><b>Vérifier</b></p><p><code>ping 192.168.30.254</code> puis <code>ping 1.1.1.1</code> : les deux répondent.</p></div>
<h2 data-folded>4. Sécuriser SSH</h2><p>Clé uniquement, pas de connexion root.</p>
<h2 data-folded>5. Sauvegarde</h2><p>Instantané Proxmox avant chaque TP.</p>`],
  ['Modèles', 'Compte rendu de TP', `<h2>{titre}</h2><p>Date : {date}</p><h3>Objectif</h3><p></p><h3>Ce qui a été fait</h3><p></p>`],
  ['Modèles', 'Fiche équipement', `<h2>{hôte}</h2><table><tbody><tr><th><p>Modèle</p></th><td><p></p></td></tr><tr><th><p>Adresse</p></th><td><p>{ip}</p></td></tr></tbody></table>`],
]

// schéma réseau, tapé en texte dans l'outil comme le ferait quelqu'un (onglet « Clavier »)
const NET = `vlan 10 Compta 192.168.10.0/24
vlan 20 Direction 192.168.20.0/24
vlan 30 Serveurs 192.168.30.0/24
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.20 192.168.20.254/24
R1 Gi0/1.30 192.168.30.254/24
Internet > R1
R1 Gi0/1 > SW-COEUR trunk 10,20,30
SW-COEUR > SW-ETAGE trunk 10,20
SRV-AD > SW-COEUR vlan 30
SRV-FICHIERS > SW-COEUR vlan 30
PC-COMPTA-01..02 > SW-ETAGE vlan 10
PC-DIR-01..02 > SW-ETAGE vlan 20`
const EQUIPEMENTS = 10

// ---------------------------------------------------------------- faux Claude (réponse en flux)
const sse = (text) => {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
  const msg = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } }
  let s = ev('message_start', { message: msg }) + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
  for (let i = 0; i < text.length; i += 40) s += ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 40) } })
  return s + ev('content_block_stop', { index: 0 }) + ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } }) + ev('message_stop', {})
}
let reply = () => '<p>ok</p>'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch({ args: ['--lang=fr-FR'], env: { ...process.env, LANG: 'fr_FR.UTF-8', LANGUAGE: 'fr' } })
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, locale: 'fr-FR' })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
await page.route('https://api.anthropic.com/**', async (route) => {
  const req = route.request()
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
  const body = JSON.parse(req.postData() || '{}')
  const prompt = body.messages.at(-1).content.find((c) => c.type === 'text').text
  await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: sse(reply(prompt, body)) })
})

const wait = (ms) => page.waitForTimeout(ms)
const theme = async (t) => { await page.evaluate((t) => window.trame.run('theme', t), t); await wait(300) }
const calme = () => page.addStyleTag({ content: '#toast,.banner{display:none!important} *{caret-color:transparent!important}' })
/** Capture en clair puis en sombre ; `prep` remet l'écran en place après le changement de thème. */
/** Zone à droite de la barre latérale (les captures de détail se lisent mieux sans elle). */
const sansBarre = () => page.evaluate(([w, h]) => { const x = Math.round(document.querySelector('.side-foot').parentElement.getBoundingClientRect().right); return { x, y: 0, width: w - x, height: h } }, [W, H])
async function shot(name, prep = async () => {}, { barre = true, clip = null } = {}) {
  for (const t of ['clair', 'sombre']) {
    await theme(t)
    await prep(t)
    await wait(500)
    await page.screenshot({ path: join(OUT, `${name}-${t}.png`), ...(clip ? { clip } : barre ? {} : { clip: await sansBarre() }) })
    console.log('✓', `${name}-${t}`)
  }
}

try {
  // le schéma se dessine dans un contexte à part : la page du dessin seule ouvre sa propre base, qui gênerait l'appli
  const ctx2 = await browser.newContext({ viewport: { width: W, height: H } })
  const lp = await ctx2.newPage()
  await lp.goto(`http://localhost:${PORT}/legacy/dessin.html`)
  await lp.waitForFunction(() => window.TrameInk)
  const rendu = lp.evaluate(() => window.TrameInk.open('', [], 'light'))
  await lp.click('[data-e=k]')
  await lp.fill('#kbT', NET)
  await wait(900)
  const vu = await lp.evaluate(() => ({ n: window.InkEngine.doc.els.filter((e) => e.t === 'stamp').length, alertes: window.Atelier.issues.filter((i) => !i.tip).map((i) => i.msg) }))
  if (vu.n !== EQUIPEMENTS || vu.alertes.length) throw new Error(`schéma : ${vu.n} équipements au lieu de ${EQUIPEMENTS}, alertes : ${vu.alertes.join(' ; ')}`)
  await lp.click('[data-a=done]')
  const SCHEMA_SRC = (await rendu)?.src
  if (!SCHEMA_SRC) throw new Error('schéma non rendu')
  await ctx2.close()
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page, { reprendre: false })
  await calme()
  // ---- remplissage du coffre de démo
  await page.evaluate(async ({ folders, notes, schema }) => {
    const app = window.trame, s = app.store
    await s.setFolders(folders)
    const ids = {}
    for (const [f, t, , pin] of notes) { const n = s.create(f, t); ids[t] = n.id; if (pin) s.update(n.id, { pinned: true }) }
    await s.flush()
    const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    /** fausse capture de terminal (image PNG dessinée ici) */
    const term = (lines) => {
      const c = document.createElement('canvas'); c.width = 900; c.height = 60 + lines.length * 34
      const g = c.getContext('2d'); g.fillStyle = '#1e1f29'; g.fillRect(0, 0, c.width, c.height)
      g.fillStyle = '#2d2f3d'; g.fillRect(0, 0, c.width, 30)
      for (const [i, col] of ['#ff5f57', '#febc2e', '#28c840'].entries()) { g.fillStyle = col; g.beginPath(); g.arc(20 + i * 22, 15, 6, 0, 7); g.fill() }
      g.font = '20px monospace'; g.fillStyle = '#d6dbe6'
      lines.forEach((l, i) => g.fillText(l, 20, 70 + i * 34))
      return c.toDataURL('image/png')
    }
    for (const [, t, html] of notes) {
      app.open(ids[t])
      await new Promise((r) => setTimeout(r, 30))
      const body = html
        .replace(/\[\[([^\]]+)\]\]/g, (_, x) => `<a href="#note=${encodeURIComponent(ids[x])}">${esc(x)}</a>`)
        .replace('{{SCHEMA}}', `<img class="ink" src="${schema}">`)
        .replace('{{IMG1}}', `<img src="${term(['Installing the base system...', 'Configuring apt sources', 'Select and install software', '[*] SSH server   [*] standard system utilities'])}">`)
        .replace('{{IMG2}}', `<img src="${term(['$ ip -br a', 'lo      UNKNOWN  127.0.0.1/8', 'ens18   UP       192.168.30.20/24'])}">`)
      app.editor.commands.setContent(body, { emitUpdate: true })
      if (t === 'Installer un serveur Debian') {
        // la capture de la partie 3 réduite à une ligne (▴)
        const { state } = app.editor, tr = state.tr
        let n = 0
        state.doc.descendants((node, pos) => { if (node.type.name === 'image' && ++n === 2) tr.setNodeMarkup(pos, undefined, { ...node.attrs, folded: true }) })
        app.editor.view.dispatch(tr)
      }
      app.commitEditor()
    }
    await s.flush()
  }, { folders: FOLDERS, notes: NOTES, schema: SCHEMA_SRC })
  console.log('coffre de démo rempli :', NOTES.length, 'notes')

  const id = (t) => page.evaluate((t) => [...window.trame.store.notes.values()].find((n) => n.title === t).id, t)

  if (process.argv.includes('--remplir')) {
    console.log('arrêt après remplissage'); process.exit(0) }

  // ---- dossier « Formation TSSR » déplié dans la barre latérale
  const ouvrir = async (t) => { await page.evaluate((i) => window.trame.open(i), await id(t)); await page.waitForSelector('.ProseMirror'); await page.evaluate(() => { window.trame.editor.commands.setTextSelection(1); window.trame.editor.commands.blur() }); await wait(400) }
  const accueil = async () => { await page.keyboard.press('Escape'); await page.evaluate(() => window.trame.showHome()); await page.waitForSelector('#home:not([hidden])'); await page.evaluate(() => document.querySelector('#home')?.scrollTo?.(0, 0)) }

  // ---- tableau de bord (haut de page)
  await shot('accueil', accueil)

  // ---- note de cours : code coloré, encadré, liens
  await shot('note', async () => { await ouvrir('VLAN et trunk 802.1Q') }, { barre: false })

  // ---- guide pas à pas (0.3.14) : une case du tableau choisie, le bon bouton éclairé et la bulle du logo
  await shot('guide', async () => {
    await page.evaluate(() => document.querySelector('.g-x')?.click())
    await ouvrir('Routage inter-VLAN')
    await page.evaluate(() => { location.hash = ''; location.hash = '#guide=couleur-tableau' })
    await page.waitForSelector('.g-spot:not([hidden])')
    await page.click('.editor td')
    await page.waitForFunction(() => /🎨/.test(document.querySelector('.g-tx')?.textContent ?? ''))
    await page.addStyleTag({ content: '.g-again{display:none!important}' })
    await wait(900)
  }, { clip: { x: 300, y: 0, width: 980, height: 560 } })
  await page.evaluate(() => document.querySelector('.g-x')?.click()); await wait(200)

  // ---- ▶ Générer : une commande à trous remplie dans la note
  await shot('generer', async () => {
    await page.keyboard.press('Escape'); await wait(200)
    await ouvrir('Ajouter un port d’accès')
    await page.click('.cb-gen')
    await page.waitForSelector('.cm-form input')
    const ins = page.locator('.cm-form input')
    await ins.nth(0).fill('Gi0/12'); await ins.nth(1).fill('PC-ACCUEIL')
    await page.locator('.cm-form select').first().selectOption('20').catch(() => {})
    await page.evaluate(() => document.activeElement?.blur())
  }, { clip: { x: 230, y: 180, width: 980, height: 560 } })
  await page.keyboard.press('Escape'); await wait(300)

  // ---- plier / déplier (titres, bloc dépliant, image réduite) avec le sommaire
  await shot('plier', async () => { await ouvrir('Installer un serveur Debian') }, { barre: false })

  // ---- le schéma ouvert dans l'outil, le serveur choisi (Fermer : rien ne change)
  for (const t of ['clair', 'sombre']) {
    await theme(t); await ouvrir('Plan d’adressage du labo')
    await page.locator('.tr-drawing img').first().dblclick()
    await page.waitForSelector('iframe.ink-frame:not([hidden])', { timeout: 15000 })
    const fr = page.frames().find((x) => /legacy\/dessin\.html/.test(x.url()))
    await fr.waitForSelector('#inkOv.open'); await wait(900)
    const at = await fr.evaluate(() => { const E = window.InkEngine, q = E.bbox(E.doc.els.find((e) => e.p?.name === 'SRV-AD')), r = E.stage.getBoundingClientRect(), [x, y] = E.toScr((q.x + q.X) / 2, (q.y + q.Y) / 2); return [r.left + x, r.top + y] })
    await page.mouse.click(...at); await wait(500)
    await page.screenshot({ path: join(OUT, `outil-${t}.png`) })
    console.log('✓', `outil-${t}`)
    await fr.click('[data-a=cancel]')
    await page.waitForSelector('iframe.ink-frame[hidden]', { state: 'attached', timeout: 10000 }); await wait(300)
  }

  // ---- Apparence : taille et police du texte
  await shot('apparence', async () => {
    await page.keyboard.press('Escape'); await wait(200)
    await ouvrir('VLAN et trunk 802.1Q')
    await page.evaluate(() => window.trame.run('taille', '')); await wait(700)
  })
  await page.keyboard.press('Escape'); await wait(300)

  // ---- graphe des liens, une couleur par dossier
  await shot('graphe', async () => {
    await page.keyboard.press('Escape'); await wait(200)
    await page.evaluate(() => window.trame.run('graphe'))
    await page.waitForSelector('.graph-page'); await wait(2500)
  })
  await page.keyboard.press('Escape'); await wait(300)

  // ---- tâches à échéance, calendrier et note du jour (morceau du tableau de bord)
  await page.setViewportSize({ width: W, height: 1800 })
  for (const t of ['clair', 'sombre']) {
    await theme(t); await accueil(); await wait(600)
    const box = await page.evaluate(() => {
      const r = ['.w-taches', '.w-calendrier', '.w-jour'].map((q) => document.querySelector('#home ' + q).getBoundingClientRect())
      const x = Math.min(...r.map((b) => b.left)), y = Math.min(...r.map((b) => b.top)), X = Math.max(...r.map((b) => b.right)), Y = Math.max(...r.map((b) => b.bottom))
      return { x: x - 16, y: y - 16, width: X - x + 32, height: Y - y + 32 }
    })
    await page.screenshot({ path: join(OUT, `calendrier-${t}.png`), clip: box })
    console.log('✓', `calendrier-${t}`)
  }
  await page.setViewportSize({ width: W, height: H }); await wait(300)

  // ---- palette Ctrl+K
  await shot('palette', async () => {
    await accueil(); await wait(200)
    await page.keyboard.press('Control+k'); await page.waitForSelector('.pal-in')
    await page.keyboard.type('vlan', { delay: 20 }); await wait(400)
  }, { barre: false })
  await page.keyboard.press('Escape'); await wait(300)

  // ---- assistant IA : questions à mes notes (réponse d'un faux Claude, avec les liens vers les notes)
  reply = (prompt) => {
    const lien = (t) => { const m = new RegExp(`\\[lien:(\\d+)\\] « ${t}`).exec(prompt); return m ? ` (voir [lien:${m[1]}])` : '' }
    return `<p>Le serveur DHCP est <b>SRV-AD</b>, en <b>192.168.30.11</b>${lien('Active Directory')}. Les postes des autres VLAN le joignent grâce au relais DHCP : la passerelle de chaque VLAN a une ligne <code>ip helper-address 192.168.30.11</code>${lien('DHCP')}.</p><p>Si un étage n’obtient plus d’adresse, vérifie que l’étendue n’est pas pleine${lien('Fiche incident')}.</p>`
  }
  await ouvrir('Routage inter-VLAN')
  await page.click('.editor p')
  await page.keyboard.press('Alt+KeyI')
  await page.waitForSelector('.ai-panel:not([hidden])')
  if (await page.waitForSelector('.ai-warn button', { state: 'visible', timeout: 5000 }).catch(() => null)) {
    await page.click('.ai-warn button'); await page.waitForSelector('.ai-set')
    await page.fill('.ai-set input[type=password]', 'sk-ant-demo')
    await page.click('.overlay .btn.primary')
    await page.waitForSelector('.ai-warn', { state: 'hidden' })
  }
  await page.click('.ai-tab:has-text("Questions")')
  await page.fill('.ai-pane:not([hidden]) .ai-in', 'Quelle est l’adresse du serveur DHCP et comment les VLAN le joignent ?')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.ai-a .ai-ref', { timeout: 30000 })
  await wait(500)
  for (const t of ['clair', 'sombre']) { await theme(t); await wait(500); await page.screenshot({ path: join(OUT, `ia-${t}.png`), clip: await sansBarre() }); console.log('✓', `ia-${t}`) }
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await wait(300)

  // ---- partage par lien : réglages du lien (durée, à jour ou figée, PDF, mot de passe) et limites affichées
  await ouvrir('Plan d’adressage du labo')
  await page.click('#shareBtn')
  await page.locator('button:has-text("Lien à envoyer")').click()
  await page.waitForSelector('.dlg.wide .p2p-opts')
  await page.locator('.p2p-opts label:has-text("mot de passe") input').check()
  await page.waitForFunction(() => document.querySelector('.p2p-pw input')?.value)
  await page.evaluate(() => { document.querySelector('.p2p-pw input').value = 'milieu-avenir-tresse-lagune' })
  for (const t of ['clair', 'sombre']) { await theme(t); await wait(500); await page.screenshot({ path: join(OUT, `partage-${t}.png`) }); console.log('✓', `partage-${t}`) }
  // ---- conversion en WebP (largeur 2400 px au plus)
  const py = `import sys, glob, os
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
for f in sorted(glob.glob(os.path.join(src, '*-clair.png')) + glob.glob(os.path.join(src, '*-sombre.png'))):
    im = Image.open(f).convert('RGB')
    if im.width > 2400: im = im.resize((2400, round(im.height * 2400 / im.width)), Image.LANCZOS)
    out = os.path.join(dst, os.path.basename(f)[:-4] + '.webp')
    im.save(out, 'WEBP', quality=80, method=6)
    print(os.path.basename(out), im.size, os.path.getsize(out) // 1024, 'Ko')`
  const r = spawnSync('python3', ['-I', '-c', py, OUT, join(ROOT, 'site/captures')], { stdio: 'inherit' })
  if (r.status !== 0) throw new Error('conversion WebP impossible (Python 3 + Pillow)')
} catch (e) {
  console.error(e)
  await page.screenshot({ path: join(OUT, 'ERREUR.png') })
  process.exitCode = 1
} finally {
  if (errors.length) console.log('erreurs JS :', errors)
  await browser.close(); srv.httpServer.close()
}
