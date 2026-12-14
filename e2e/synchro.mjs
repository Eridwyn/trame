// Synchro par dossier dans Chromium : node e2e/synchro.mjs (après npm run build)
// Le « dossier » est simulé par le stockage privé du navigateur (OPFS), qui a la même interface.
// Deux appareils = deux origines (ports) ; on recopie les fichiers de l'un à l'autre comme le ferait SynologyDrive.
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { ouvrirCoffre, MDP } from './coffre-ui.mjs'

const s1 = await preview({ root: process.cwd(), preview: { port: 4191, strictPort: true } })
const s2 = await preview({ root: process.cwd(), preview: { port: 4192, strictPort: true } })
const browser = await chromium.launch(process.env.CHROME ? { channel: 'chrome' } : { executablePath: '/opt/pw-browsers/chromium' })
const errors = []
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }
const shim = () => {
  window.showDirectoryPicker = async () => {
    const root = await navigator.storage.getDirectory()
    const d = await root.getDirectoryHandle('SynologyDrive', { create: true })
    d.queryPermission ??= async () => 'granted'
    d.requestPermission ??= async () => 'granted'
    return d
  }
}
async function device(port) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 } })
  await ctx.addInitScript(shim)
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(port + ': ' + e.message))
  await p.goto(`http://localhost:${port}/`)
  return p
}
const dump = (p) => p.evaluate(async () => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('SynologyDrive', { create: true })
  const out = {}
  const walk = async (d, pre) => { for await (const h of d.values()) { if (h.kind === 'directory') await walk(h, pre + h.name + '/'); else out[pre + h.name] = [...new Uint8Array(await (await h.getFile()).arrayBuffer())] } }
  await walk(root, '')
  return out
})
const load = (p, files) => p.evaluate(async (files) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('SynologyDrive', { create: true })
  for (const [name, bytes] of Object.entries(files)) {
    const parts = name.split('/'); let d = root
    for (const s of parts.slice(0, -1)) d = await d.getDirectoryHandle(s, { create: true })
    const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable(); await w.write(new Uint8Array(bytes)); await w.close()
  }
}, files)
const syncAndWait = async (p) => { await p.evaluate(() => window.trame.sync.syncNow()); return p.evaluate(() => window.trame.sync.status) }

try {
  // ---- PC 1 : coffre + une note + choix du dossier
  const A = await device(4191)
  await ouvrirCoffre(A)
  await A.click('#newNote'); await A.fill('#title', 'Cours VLAN'); await A.click('.editor'); await A.keyboard.type('trunk 802.1Q natif 99')
  await A.waitForTimeout(1000)
  await A.click('#syncBtn'); await A.waitForSelector('.vault-settings')
  await A.screenshot({ path: 'e2e/out-synchro-1-panneau.png' })
  await A.click('.vault-settings .btn.primary')
  await A.waitForFunction(() => window.trame.sync.status.kind === 'ok')
  let files = await dump(A)
  const names = Object.keys(files)
  ok(names.includes('coffre.json') && names.some((n) => n.startsWith('n/')), `dossier rempli (${names.length} fichiers)`)
  ok(!JSON.stringify(Object.values(files).map((b) => String.fromCharCode(...b.slice(0, 4000)))).includes('802.1Q'), 'rien de lisible dans le dossier')

  // ---- PC 2 : premier lancement, « j'ai déjà un coffre dans un dossier »
  const B = await device(4192)
  await load(B, files)
  await B.waitForSelector('#lockScreen')
  await B.click('.lock-links .link')
  await B.click('.dlg .btn:not(.primary)') // « Dans un dossier »
  await B.waitForSelector('.dlg input[type=password]')
  await B.fill('.dlg input[type=password]', 'faux'); await B.click('.dlg .btn.primary')
  await B.waitForSelector('.dlg input[placeholder*="Incorrect"]')
  await B.fill('.dlg input[type=password]', MDP); await B.click('.dlg .btn.primary')
  await B.waitForSelector('#lockScreen input.pin', { timeout: 60000 })
  await B.click('#lockScreen .btn:not(.primary)')
  await B.waitForSelector('.note-item:has-text("Cours VLAN")', { timeout: 20000 })
  ok(true, 'PC 2 : coffre du dossier ouvert avec le mot de passe, note reçue')

  // ---- modif sur PC 2, retour sur PC 1
  await B.click('.note-item:has-text("Cours VLAN")')
  await B.click('.editor'); await B.keyboard.press('Control+End'); await B.keyboard.type(' + VLAN 10 voix')
  await B.waitForTimeout(800)
  ok((await syncAndWait(B)).kind === 'ok', 'PC 2 synchronisé')
  await load(A, await dump(B))
  ok((await syncAndWait(A)).kind === 'ok', 'PC 1 synchronisé')
  await A.waitForFunction(() => document.querySelector('.editor')?.textContent.includes('VLAN 10 voix'))
  ok(true, 'la note affichée sur PC 1 montre la modif de PC 2')

  // ---- conflit : modif des deux côtés
  await A.click('.editor'); await A.keyboard.press('Control+End'); await A.keyboard.type(' [A]'); await A.waitForTimeout(800)
  await syncAndWait(A)
  await B.waitForTimeout(50)
  await B.click('.editor'); await B.keyboard.press('Control+End'); await B.keyboard.type(' [B]'); await B.waitForTimeout(800)
  await syncAndWait(B)
  await load(B, await dump(A))
  await syncAndWait(B)
  await B.waitForSelector('#toast.on:has-text("autre appareil")')
  await B.screenshot({ path: 'e2e/out-synchro-2-conflit.png' })
  const txt = await B.textContent('.editor')
  ok(txt.includes('[B]') && !txt.includes('[A]'), 'conflit : la plus récente (B) gagne')
  await B.click('#versionsBtn'); await B.waitForTimeout(500)
  await B.screenshot({ path: 'e2e/out-synchro-3-versions.png' })
  ok((await B.textContent('body')).includes('Conflit de synchro'), 'la version de A est dans l’historique')
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) {
  console.error(e); console.error(errors); process.exitCode = 1
} finally { await browser.close(); s1.httpServer.close(); s2.httpServer.close() }
