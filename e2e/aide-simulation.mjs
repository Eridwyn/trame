// Essai de bout en bout : les guides de l'aide qui demandent un compte, avec un faux Google et une fausse IA.
//   node e2e/aide-simulation.mjs [pc|tel]
//   Drive : « Envoyer un lien par Google Drive » suivi jusqu'au lien, lu par quelqu'un d'autre, mis à jour, révoqué ;
//   IA : brancher (clé refusée puis acceptée), travailler sur une note, questions à mes notes, ranger.
// Chaque guide est suivi avec « Montre-moi », puis la suite se fait comme l'écrit la fiche. Aucun appel ne sort d'ici.
import { devices } from '@playwright/test'
import { createServer } from 'vite'
import { FakeDrive } from '../tests/fake-drive.ts'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

process.env.VITE_PUBLIC_URL = `http://localhost:${PORT}/`
process.env.VITE_GOOGLE_CLIENT_ID = '1234567890-trame.apps.googleusercontent.com'
process.env.VITE_GOOGLE_API_KEY = 'cle-essai'
const srv = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, hmr: false, watch: null }, logLevel: 'error' })
await srv.listen()
const browser = await launch()
const errors = [], dehors = [], vues = []
const OPTIONS = { pc: { viewport: { width: 1280, height: 800 } }, tel: devices['Pixel 7'] }
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
const p = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })

// ---- faux Google : une connexion (comptée), puis le faux Drive des essais de synchro
const GIS = `window.google = { accounts: { oauth2: { initTokenClient(o) { return { requestAccessToken() {
  window.__logins = (window.__logins || 0) + 1
  setTimeout(() => o.callback({ access_token: 'jeton-google', expires_in: 3599, scope: o.scope }), 300)
} } } } } }`
async function faussesAdresses(ctx, drive, ia) {
  // tout ce qui n'est pas prévu est coupé, et fait échouer l'essai
  await ctx.route((u) => u.hostname !== 'localhost', (r) => {
    const u = r.request().url()
    if (/^https?:/.test(u)) dehors.push(u)
    return r.abort()
  })
  await ctx.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: GIS }))
  await ctx.route('https://www.googleapis.com/**', async (r) => {
    const q = r.request(), h = await q.allHeaders(), corps = q.postDataBuffer()
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS })
    const headers = { 'Content-Type': h['content-type'] }
    if (h.authorization) headers.Authorization = h.authorization
    const res = await drive.fetch(q.url(), { method: q.method(), headers, body: corps ? new Uint8Array(corps).buffer : undefined })
    await r.fulfill({ status: res.status, headers: CORS, body: Buffer.from(await res.arrayBuffer()) })
  })
  await ctx.route('https://api.anthropic.com/**', async (r) => {
    const q = r.request()
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS })
    const h = await q.allHeaders()
    if ((h['x-api-key'] ?? h.authorization) !== 'sk-ant-essai' && h.authorization !== 'Bearer sk-ant-essai') return r.fulfill({ status: 401, headers: CORS, contentType: 'application/json', body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) })
    if (/\/models/.test(q.url())) return r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ data: [{ type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: null, last_id: null }) })
    const body = JSON.parse(q.postData())
    await r.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: sse(ia(body.messages.at(-1).content.find((c) => c.type === 'text').text, JSON.stringify(body.system ?? ''))) })
  })
}
const sse = (text) => {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
  return ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
    + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    + ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text } })
    + ev('content_block_stop', { index: 0 }) + ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } }) + ev('message_stop', {})
}
/** Ce que la fausse IA répond, selon la demande. */
function ia(demande, consigne) {
  if (consigne.includes('mots-clés de recherche')) return 'passerelle, VLAN, adressage'
  if (/"dossiers"|deplacements/.test(consigne + demande)) {
    const num = Number(demande.split('\n').find((l) => l.includes('Plan d’adressage')).split('.')[0])
    return '```json\n' + JSON.stringify({ explication: 'Le réseau à part.', dossiers: ['Réseau'], deplacements: [{ note: num, vers: 'Réseau' }] }) + '\n```'
  }
  const cite = /### \[lien:(\d+)\] « Plan d’adressage »/.exec(demande)
  return cite ? `<p>La passerelle est <b>192.168.20.254</b> (voir [lien:${cite[1]}]).</p>` : '<p>En bref : une passerelle par VLAN.</p>'
}

const ok2 = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('ok :', m) }

async function appareil(d) {
  const ok = (c, m) => { if (!c) throw new Error(`ÉCHEC (${d}) : ${m}`); console.log(`ok (${d}) :`, m) }
  const drive = new FakeDrive()
  drive.token = 'jeton-google'
  const ctx = await browser.newContext({ ...OPTIONS[d], permissions: ['clipboard-read', 'clipboard-write'] })
  await faussesAdresses(ctx, drive, ia)
  const page = await ctx.newPage()
  page.setDefaultTimeout(15000)
  vues.push([d, page])
  page.on('pageerror', (e) => errors.push(`${d} : ${e.message}`))
  /** Le guide explique pourquoi ce n'est pas possible, au lieu de finir sur « À toi ! » sans que rien ne s'ouvre. */
  const refuse = async (id, motif) => {
    await page.evaluate(async (x) => (await import('/src/aide/guide.ts')).startGuide(window.trame, x), id)
    await page.waitForSelector(`.g-tx:has-text("${motif}")`)
    await page.click('.g-ba button.p')
    ok(true, `guide « ${id} » : « ${motif} »`)
  }
  /** Suit un guide jusqu'au bout avec « Montre-moi » ; rend les étapes vues et la fin. */
  const suivre = async (id) => {
    await page.evaluate(async (x) => (await import('/src/aide/guide.ts')).startGuide(window.trame, x), id)
    const vu = []
    for (let cle = '', limite = Date.now() + 40000; Date.now() < limite; await page.waitForTimeout(120)) {
      const s = await page.evaluate(() => {
        const b = document.querySelector('.g-bul'), l = document.querySelector('.g-spot')
        if (!b) return null
        const q = b.getBoundingClientRect()
        return { texte: b.querySelector('.g-tx').textContent, etape: b.querySelector('.g-ba span').textContent, lumiere: !!l && !l.hidden && l.getBoundingClientRect().width > 0, dehors: q.left < 0 || q.top < 0 || q.right > innerWidth + 1 || q.bottom > innerHeight + 1 }
      })
      if (!s || s.texte + s.etape === cle) continue
      if (!s.etape && !/une seconde/.test(s.texte)) {
        ok(/^(Voilà|À toi)/.test(s.texte), `guide « ${id} » suivi jusqu’au bout (${vu.length} étapes)`)
        await page.evaluate(() => document.querySelector('.g-ba button.p')?.click())
        return vu
      }
      if (!s.lumiere) continue
      if (s.dehors || /est caché|n’est pas proposé/.test(s.texte)) throw new Error(`ÉCHEC (${d}) : guide « ${id} » : ${s.texte}`)
      cle = s.texte + s.etape
      vu.push(s.texte)
      await page.evaluate(() => [...document.querySelectorAll('.g-ba button')].pop()?.click())
    }
    await page.screenshot({ path: `e2e/out-aide-simulation-${d}-${id}.png` })
    throw new Error(`ÉCHEC (${d}) : guide « ${id} » bloqué après\n   ${vu.join('\n   ')}`)
  }
  const fermer = async () => { for (let i = 0; i < 4 && await page.$('.overlay'); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(80) } }

  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  await page.evaluate((doc) => { const a = window.trame; a.newNote('Plan d’adressage'); a.editor.commands.setContent(doc); a.commitEditor() }, { type: 'doc', content: [p('VLAN 20 : passerelle 192.168.20.254.')] })

  // ---------- Drive
  await suivre('lien-drive')
  await page.waitForSelector('.dlg:has-text("Lien prêt")')
  ok(await page.evaluate(() => window.__logins) === 1, 'une seule fenêtre Google')
  const lien = await page.evaluate(() => navigator.clipboard.readText())
  const fichiers = () => [...drive.files.values()].filter((f) => f.mime !== 'folder')
  ok(lien.startsWith(`http://localhost:${PORT}/lire`) && fichiers().length === 1 && drive.anyone.has(fichiers()[0].id), 'lien copié, un fichier déposé et lisible par lien')
  ok([...drive.files.values()].some((f) => f.name === 'Trame-partages') && !/adressage/i.test(fichiers()[0].name) && !Buffer.from(fichiers()[0].data).includes('192.168'), 'dossier « Trame-partages », nom neutre, contenu illisible pour Google')
  await fermer()
  const autre = await browser.newContext(OPTIONS[d])
  await faussesAdresses(autre, drive, ia)
  const lecteur = await autre.newPage()
  lecteur.on('pageerror', (e) => errors.push(`${d}, lecteur : ${e.message}`))
  const lu = lecteur.frameLocator('iframe').locator('body')
  await lecteur.goto(lien)
  await lu.filter({ hasText: '192.168.20.254' }).waitFor()
  ok(!(await lecteur.evaluate(() => window.__logins)), 'quelqu’un d’autre lit la note, sans compte Google')

  await page.evaluate((doc) => { const a = window.trame; a.editor.commands.setContent(doc); a.commitEditor() }, { type: 'doc', content: [p('VLAN 20 : passerelle 192.168.20.1.')] })
  await suivre('mes-liens')
  await page.click('.sh-links button:text-is("↻")')
  for (let i = 0; i < 50 && !drive.calls.some((c) => c.startsWith('PATCH /upload/')); i++) await page.waitForTimeout(100)
  await lecteur.reload()
  await lu.filter({ hasText: '192.168.20.1.' }).waitFor()
  ok(true, 'note modifiée, {↻} : même lien, nouveau texte')
  await page.click('.sh-links button:has-text("Révoquer")')
  await page.click('.dlg:has-text("Révoquer ce lien") .btn:text-is("Révoquer")')
  await page.waitForFunction(() => /Lien révoqué$/.test(document.querySelector('#toast')?.textContent ?? ''))
  await lecteur.reload()
  await lecteur.waitForSelector('h1:has-text("Partage introuvable")')
  ok(!fichiers().length, 'révoqué : fichier supprimé, « Partage introuvable »')
  await autre.close()
  await fermer()

  // ---------- IA
  await refuse('ia-ranger', 'pas encore branché')
  const branche = await suivre('ia-brancher')
  ok(branche.length >= 3, 'le guide mène à la case de la clé')
  await page.fill('.ai-set input[type=password]', 'sk-ant-fausse')
  await page.click('.ai-set button:has-text("Tester et lister")')
  await page.waitForSelector('.ai-set .ai-row .muted:has-text("✗")')
  console.log(`   clé refusée : ${await page.textContent('.ai-set .ai-row .muted')}`)
  await page.fill('.ai-set input[type=password]', 'sk-ant-essai')
  await page.click('.ai-set button:has-text("Tester et lister")')
  await page.waitForSelector('.ai-set .ai-row .muted:has-text("✓ Connexion réussie")')
  await page.click('.overlay .btn.primary:has-text("Enregistrer")')
  await page.waitForSelector('.ai-warn', { state: 'hidden' })
  ok(true, 'clé fausse refusée, bonne clé acceptée et enregistrée')

  const note = await suivre('ia-note')
  ok(!note.some((t) => /pas encore branché/.test(t)), 'assistant branché : le guide ne redemande pas la clé')
  const avant = await page.evaluate(() => window.trame.editor.getText())
  await page.click('.ai-chips button:has-text("Résumé")')
  await page.click('.ai-go:has-text("Générer")')
  await page.waitForSelector('.ai-out:has-text("une passerelle par VLAN")')
  ok(await page.evaluate(() => window.trame.editor.getText()) === avant, 'résumé affiché, la note n’a pas bougé')
  await page.locator('.ai-out .btn:has-text("Insérer")').first().click()
  await page.waitForFunction(() => window.trame.editor.getText().includes('une passerelle par VLAN'))
  ok(true, 'inséré à la demande')

  await suivre('ia-questions')
  await page.fill('.ai-pane:not([hidden]) .ai-in', 'Quelle passerelle pour le VLAN 20 ?')
  await page.click('.ai-pane:not([hidden]) .ai-send:has-text("Demander")')
  await page.waitForSelector('.ai-a .ai-ref')
  ok(/192\.168\.20\.254/.test(await page.textContent('.ai-a')) && /Plan d’adressage/.test(await page.textContent('.ai-a .ai-ref')), 'réponse avec la note d’où elle vient')
  await page.screenshot({ path: `e2e/out-aide-simulation-${d}-questions.png` })
  await page.click('.ai-a .ai-ref')
  await page.evaluate(() => document.querySelector('.ai-panel:not([hidden]) [aria-label="Fermer l’assistant"]')?.click())
  await page.evaluate(() => { const a = window.trame; for (const n of a.store.active) if (!n.title.startsWith('Plan')) a.store.update(n.id, { trashed: Date.now() }) })
  await refuse('ia-ranger', 'au moins deux notes')
  await page.evaluate((doc) => { const a = window.trame; a.newNote('Recette du dimanche'); a.editor.commands.setContent(doc); a.commitEditor() }, { type: 'doc', content: [p('Une tarte aux pommes.')] })

  await suivre('ia-ranger')
  await page.click('.dlg .btn.primary:has-text("Demander un plan")')
  await page.waitForSelector('.org-list')
  ok(await page.evaluate(() => window.trame.store.active.every((n) => n.folder !== 'Réseau')), 'plan affiché, rien n’a bougé')
  await page.click('.dlg .btn.primary:has-text("Ranger")')
  await page.waitForFunction(() => window.trame.store.active.find((n) => n.title.startsWith('Plan')).folder === 'Réseau')
  ok(true, 'notes cochées rangées')
  await ctx.close()
}

try {
  for (const d of process.argv[2] ? [process.argv[2]] : ['pc', 'tel']) await appareil(d)
  ok2(!dehors.length, 'aucun appel vers l’extérieur ' + [...new Set(dehors)].join(' | '))
  ok2(!errors.length, 'aucune erreur de page ' + errors.join(' | '))
  console.log('\nAIDE EN SIMULATION OK')
} catch (e) {
  console.error(e)
  for (const [d, page] of vues) if (!page.isClosed()) await page.screenshot({ path: `e2e/out-aide-simulation-${d}-echec.png` })
  process.exitCode = 1
} finally {
  await browser.close()
  await srv.close()
}
