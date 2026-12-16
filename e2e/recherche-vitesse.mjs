// Mesure : la saisie dans les champs de recherche reste instantanée avec beaucoup de notes.
// node e2e/recherche-vitesse.mjs (après npm run build). NOTES=600 MOTS=900 pour changer la taille.
// Chaque frappe est mesurée par l'API Event Timing (de l'appui jusqu'à l'image affichée).
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'

const NOTES = Number(process.env.NOTES || 600), MOTS = Number(process.env.MOTS || 900)
const LIMITE = Number(process.env.LIMITE || 100) // ms par frappe, au pire
const srv = await preview({ root: process.cwd(), preview: { port: 4181, strictPort: true } })
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }

/** tape le texte lettre par lettre ; renvoie la durée (ms) de chaque frappe */
async function frappes(sel, texte) {
  await page.click(sel)
  await page.evaluate(() => {
    window.__d = []
    window.__po?.disconnect()
    window.__po = new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'keydown' || e.name === 'keypress' || e.name === 'keyup') window.__d.push([e.name, e.interactionId, e.duration]) })
    window.__po.observe({ type: 'event', durationThreshold: 16, buffered: false })
  })
  for (const c of texte) { await page.keyboard.type(c); await page.waitForTimeout(30) }
  await page.waitForTimeout(600)
  const d = await page.evaluate(() => window.__d)
  // une frappe = son pire événement (keydown / keypress / keyup)
  const par = new Map()
  for (const [, id, dur] of d) par.set(id, Math.max(par.get(id) ?? 0, dur))
  const l = [...par.values()]
  return { max: l.length ? Math.max(...l) : 0, lentes: l.filter((x) => x > 50).length, toutes: l.map(Math.round) }
}

try {
  await page.goto('http://localhost:4181/')
  await ouvrirCoffre(page)
  await page.evaluate(async ({ NOTES, MOTS }) => {
    const s = window.trame.store
    const voc = ('réseau routeur serveur switch vlan trunk adresse passerelle masque sous-réseau dhcp dns active directory utilisateur groupe stratégie sauvegarde ' +
      'restauration disque partition raid linux windows powershell script commande service pare-feu règle port protocole tcp udp ip ipv6 ' +
      'interface câble fibre wifi point accès sécurité certificat chiffrement mot passe compte domaine contrôleur réplication site lien ' +
      'virtualisation hyperviseur machine virtuelle stockage nas san iscsi supervision journal alerte incident ticket procédure installation configuration').split(' ')
    const folders = ['Réseau', 'Système', 'Linux', 'Windows', 'Sécurité', 'Projets']
    await s.setFolders(folders)
    let x = 7
    const rnd = (n) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x % n }
    for (let i = 0; i < NOTES; i++) {
      const paras = []
      for (let p = 0; p < MOTS / 60; p++) {
        const w = []
        for (let k = 0; k < 60; k++) w.push(rnd(9) ? voc[rnd(voc.length)] : `192.168.${rnd(255)}.${rnd(255)}`)
        paras.push(p % 6 === 0 ? { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: w.slice(0, 4).join(' ') }] } : { type: 'paragraph', content: [{ type: 'text', text: w.join(' ') }] })
      }
      s.create(folders[i % folders.length], `Note ${i} ${voc[rnd(voc.length)]} ${voc[rnd(voc.length)]}`, { type: 'doc', content: paras })
    }
    await s.flush()
  }, { NOTES, MOTS })
  await page.reload()
  await ouvrirCoffre(page)
  await page.waitForSelector('#notes .note-item')
  await page.click('#notes .note-item')
  await page.waitForTimeout(800)
  console.log(`${NOTES} notes de ~${MOTS} mots`)

  const r1 = await frappes('#q', 'reseau serveur')
  console.log('  barre latérale :', r1.toutes.join(' '))
  const vide = async (sel) => { await page.fill(sel, ''); await page.waitForTimeout(400) }
  await vide('#q')
  await page.click('#xpBtn')
  await page.waitForSelector('.xp .xcard')
  const r2 = await frappes('#xpQ', 'reseau serveur')
  console.log('  explorateur :', r2.toutes.join(' '))
  await page.keyboard.press('Escape')
  ok(!errors.length, 'aucune erreur JS : ' + errors.join(' | '))
  ok(r1.max <= LIMITE, `barre latérale : pire frappe ${Math.round(r1.max)} ms (limite ${LIMITE})`)
  ok(r2.max <= LIMITE, `explorateur : pire frappe ${Math.round(r2.max)} ms (limite ${LIMITE})`)
} finally {
  await browser.close()
  srv.httpServer.close()
}
