// Essai de bout en bout : assistant IA (faux fournisseur Claude, interception réseau).
// Réglages + clé, « Améliorer » toute la note (changements à cocher, images intactes), schéma depuis le texte,
// questions à mes notes (liens, notes envoyées), panneau sous la barre, zone de saisie, réponse en flux + ⏹ Arrêter,
// Ollama. node e2e/ia.mjs (après npm run build)
import { preview } from 'vite'
import { ouvrirCoffre } from './coffre-ui.mjs'
import { ROOT, PORT, launch } from './env.mjs'

const srv = await preview({ root: ROOT, preview: { port: PORT, strictPort: true } })
const browser = await launch()
const page = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const ok = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m); console.log('✓', m) }

// ---- faux Claude : réponse en flux (SSE) calculée à partir de la demande
let reply = () => '<p>ok</p>'
const seen = []
const sse = (text) => {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
  const msg = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } }
  let s = ev('message_start', { message: msg }) + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
  for (let i = 0; i < text.length; i += 40) s += ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 40) } })
  return s + ev('content_block_stop', { index: 0 }) + ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } }) + ev('message_stop', {})
}
await page.route('https://api.anthropic.com/**', async (route) => {
  const req = route.request()
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
  const body = JSON.parse(req.postData() || '{}')
  seen.push({ headers: req.headers(), body })
  const prompt = body.messages.at(-1).content.find((c) => c.type === 'text').text
  await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: sse(reply(prompt, body)) })
})

try {
  await page.goto(`http://localhost:${PORT}/`)
  await ouvrirCoffre(page)
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='
  await page.evaluate(async (png) => {
    const s = window.trame.store
    const p = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
    s.create('Réseau', 'Plan d’adressage du labo', { type: 'doc', content: [p('Le serveur DHCP du labo est en 192.168.50.10, passerelle 192.168.50.254.')] })
    const n = s.create('Réseau', 'Installer le serveur', { type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Installation' }] },
      p('Premiere etape : brancher le cable.'),
      { type: 'image', attrs: { src: png, alt: 'capture 1' } },
      p('Ensuite on configure l’IP.'),
    ] })
    await s.flush()
    window.trame.open(n.id)
  }, PNG)
  await page.waitForSelector('.editor img')

  // ---- ouverture + réglages
  await page.click('.editor p')
  await page.keyboard.press('Alt+KeyI')
  await page.waitForSelector('.ai-panel:not([hidden])')
  // l'avertissement est rempli après la lecture (asynchrone) des réglages : on l'attend au lieu de le lire tout de suite
  ok(await page.waitForSelector('.ai-warn:has-text("clé Claude")', { state: 'visible', timeout: 5000 }).then(() => true, () => false), 'Alt+I : panneau ouvert, il manque la clé')
  await page.click('.ai-warn button')
  await page.waitForSelector('.ai-set')
  await page.fill('.ai-set input[type=password]', 'sk-ant-test-123')
  await page.click('.overlay .btn.primary')
  await page.waitForSelector('.ai-warn', { state: 'hidden' })
  // audit 0.3.8 v4 (interface M7) : nom lisible, identifiant dans l'infobulle
  ok((await page.textContent('.ai-who')).trim() === 'Claude Opus 5.5' && (await page.getAttribute('.ai-who', 'title')).includes('claude-opus-5-5'), 'clé enregistrée, modèle par défaut affiché « Claude Opus 5.5 » (identifiant claude-opus-5-5 en infobulle)')

  // ---- Améliorer toute la note : l'IA corrige et OUBLIE l'image
  reply = (prompt) => {
    const html = prompt.split('dans le même ordre) :\n')[1].split('\n\nObjets de la note')[0]
    return html.replace('Premiere etape : brancher le cable.', 'Première étape : brancher le câble.').replace(/<p>\[img:1\]<\/p>/, '')
  }
  await page.click('.ai-chips button[data-a="ameliorer"]')
  ok(await page.inputValue('.ai-scope') === 'note', 'portée : toute la note')
  await page.click('.ai-go:has-text("Générer")')
  await page.waitForSelector('.ai-hunk')
  const sent = seen.at(-1)
  ok((sent.headers['x-api-key'] === 'sk-ant-test-123' || sent.headers.authorization === 'Bearer sk-ant-test-123') && sent.headers['anthropic-dangerous-direct-browser-access'] === 'true', 'appel direct à Claude avec la clé')
  const txt = JSON.stringify(sent.body)
  ok(txt.includes('[img:1]') && !txt.includes('iVBOR'), 'l’image part comme marqueur, jamais en entier')
  ok(sent.body.model === 'claude-opus-5-5' && sent.body.fallbacks === 'default', 'modèle + repli automatique en cas de refus')
  ok(await page.locator('.ai-hunk').count() === 1 && await page.isVisible('.ai-check:has-text("Garder les 1")'), '1 changement, image oubliée signalée')
  await page.screenshot({ path: 'e2e/out-ia-1-changements.png' })
  await page.click('.ai-out .btn.primary:has-text("Appliquer")')
  await page.waitForTimeout(200)
  let t = await page.evaluate(() => window.trame.editor.getText())
  ok(t.includes('Première étape : brancher le câble.') && await page.locator('.editor img').count() === 1, 'appliqué, image toujours là')
  await page.click('.editor h2')
  await page.keyboard.press('Control+KeyZ')
  t = await page.evaluate(() => window.trame.editor.getText())
  ok(t.includes('Premiere etape') && await page.locator('.editor img').count() === 1, 'un seul Ctrl+Z annule')

  // ---- tuto depuis les captures : les images partent (réduites) pour que l'IA les voie
  reply = (prompt) => prompt.split('dans le même ordre) :\n')[1].split('\n\nObjets de la note')[0]
  await page.click('.ai-chips button[data-a="tuto"]')
  ok(await page.isChecked('.ai-check input'), 'tuto : « joindre les images » coché')
  await page.click('.ai-go:has-text("Générer")')
  await page.waitForSelector('.ai-out .muted:has-text("aucun changement")')
  const im = seen.at(-1).body.messages[0].content
  ok(im[0].type === 'image' && im[0].source.media_type === 'image/jpeg' && im.at(-1).text.includes('Images jointes, dans l’ordre : [img:1]'), 'tuto : capture jointe (JPEG) et repérée par son marqueur')
  await page.uncheck('.ai-check input')

  // ---- schéma depuis le texte
  reply = () => 'Voici le schéma.\n\n```schema\n{"zones":[{"id":"z50","nom":"Labo","vlan":50,"reseau":"192.168.50.0/24"}],"equipements":[{"id":"r1","type":"router","nom":"R1","ip":"192.168.50.254","zone":"z50"},{"id":"s1","type":"server","nom":"DHCP","ip":"192.168.50.10","zone":"z50"}],"liens":[{"de":"r1","vers":"s1"}]}\n```\n\n<p>Le routeur sert de passerelle.</p>'
  await page.click('.ai-chips button[data-a="schema"]')
  ok(await page.inputValue('.ai-scope') === 'new', 'schéma : nouveau contenu')
  await page.click('.ai-go:has-text("Générer")')
  await page.waitForSelector('.ai-out .btn.primary:has-text("Insérer au curseur")', { timeout: 30000 })
  await page.click('.ai-out .btn.primary:has-text("Insérer au curseur")')
  await page.waitForFunction(() => JSON.stringify(window.trame.editor.getJSON()).includes('"drawing"'))
  ok(true, 'schéma inséré comme vrai dessin')
  await page.screenshot({ path: 'e2e/out-ia-2-schema.png' })

  // ---- audit 0.3.8 v4 (code-perfs M2) : « Insérer après » une sélection, alors qu'une autre note est ouverte : refusé
  reply = () => '<p>Texte prévu pour la note du serveur.</p>'
  await page.evaluate(() => {
    const ed = window.trame.editor; let from = 0, to = 0
    ed.state.doc.descendants((n, pos) => { if (n.isText && n.text.includes('Ensuite')) { from = pos; to = pos + n.nodeSize } })
    ed.chain().focus().setTextSelection({ from, to }).run()
  })
  await page.click('.ai-chips button[data-a="ameliorer"]')
  ok(await page.inputValue('.ai-scope') === 'sel', 'sélection : portée « La sélection »')
  await page.click('.ai-go:has-text("Générer")')
  await page.waitForSelector('.ai-out .btn:has-text("Insérer après")', { timeout: 30000 })
  const autre = await page.evaluate(async () => { const t = window.trame; const n = t.store.active.find((x) => x.title === 'Plan d’adressage du labo'); t.open(n.id); return n.id })
  await page.waitForFunction((x) => window.trame.current?.id === x, autre)
  const avantAutre = await page.evaluate(() => JSON.stringify(window.trame.editor.getJSON()))
  await page.click('.ai-out .btn:has-text("Insérer après")')
  await page.waitForTimeout(300)
  ok(await page.evaluate((b) => JSON.stringify(window.trame.editor.getJSON()) === b, avantAutre) && (await page.textContent('#toast')).includes('La note a changé'), '« Insérer après » dans une autre note : refusé, et c’est dit')
  await page.evaluate(() => { const t = window.trame; t.open(t.store.active.find((x) => x.title === 'Installer le serveur').id) })
  await page.waitForSelector('.editor img')
  await page.click('.editor p')

  // ---- questions à mes notes
  reply = (prompt, body) => {
    if (String(JSON.stringify(body.system)).includes('mots-clés de recherche')) return 'DHCP, adressage, plan d’adressage, labo, serveur'
    const m = /### \[lien:(\d+)\] « Plan d’adressage du labo »/.exec(prompt)
    return `<p>Le serveur DHCP est en <b>192.168.50.10</b> (voir [lien:${m ? m[1] : 9}]).</p>`
  }
  await page.click('.ai-tab:has-text("Questions")')
  await page.fill('.ai-pane:not([hidden]) .ai-in', 'quelle adresse pour le serveur dhcp du labo ?')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.ai-a .ai-ref')
  ok((await page.textContent('.ai-kw')).includes('adressage'), 'mots-clés de l’IA affichés avant la réponse')
  ok(seen.some((x) => JSON.stringify(x.body.system).includes('mots-clés de recherche')), 'question reformulée en mots-clés')
  ok((await page.textContent('.ai-a')).includes('192.168.50.10') && (await page.textContent('.ai-a .ai-ref')).includes('Plan d’adressage'), 'réponse tirée de mes notes, avec lien vers la note')
  await page.screenshot({ path: 'e2e/out-ia-3-questions.png' })
  await page.click('.ai-a .btn:has-text("Insérer")')
  await page.waitForFunction(() => JSON.stringify(window.trame.editor.getJSON()).includes('"noteLink"'))
  ok(true, 'réponse insérée avec un vrai lien de note')
  await page.click('.ai-a .ai-ref')
  await page.waitForFunction(() => document.querySelector('#title').value.startsWith('Plan'))
  ok(true, 'clic sur le lien : la note s’ouvre')

  // ---- note citée ouverte AU CLAVIER, notes envoyées affichées (repliable)
  await page.click('.ai-head .ai-x[title^="Fermer"]')
  await page.keyboard.press('Alt+KeyI')
  await page.waitForSelector('.ai-panel:not([hidden])')
  ok(await page.isVisible('.ai-sent summary') && (await page.textContent('.ai-sent summary')).includes('Notes envoyées à Claude'), 'ligne « Notes envoyées à Claude : N » sous la question')
  ok((await page.$$eval('.ai-sent .ai-ref', (b) => b.map((x) => x.textContent))).some((t) => t.includes('Plan d’adressage')), 'les notes envoyées sont listées')
  await page.evaluate(() => window.trame.open(window.trame.store.active.find((n) => n.title.startsWith('Installer')).id))
  await page.waitForFunction(() => document.querySelector('#title').value.startsWith('Installer'))
  await page.focus('.ai-a .ai-ref')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('#title').value.startsWith('Plan'))
  ok(true, 'note citée ouverte au clavier (Entrée)')
  await page.evaluate(() => window.trame.open(window.trame.store.active.find((n) => n.title.startsWith('Installer')).id))
  await page.waitForFunction(() => document.querySelector('#title').value.startsWith('Installer'))

  // ---- panneau SOUS la barre du haut : Partager, Versions, Corbeille et « Enregistré » restent visibles
  const lay = await page.evaluate(() => {
    const tb = document.querySelector('.main .topbar').getBoundingClientRect()
    const pn = document.querySelector('.ai-panel').getBoundingClientRect()
    const free = (sel) => { const e = document.querySelector(sel); const r = e.getBoundingClientRect(); return r.width > 0 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(sel) === e }
    const paper = document.querySelector('.paper').getBoundingClientRect()
    return { gap: Math.round(pn.top - tb.bottom), share: free('#shareBtn'), versions: free('#versionsBtn'), del: free('#delBtn'), status: free('#status') || document.querySelector('#status').getBoundingClientRect().right <= innerWidth, paperRight: paper.right, panelLeft: pn.left }
  })
  ok(Math.abs(lay.gap) <= 1 && lay.share && lay.versions && lay.del && lay.status, 'panneau sous la barre : Partager, Versions, Corbeille, état visibles ' + JSON.stringify(lay))
  ok(lay.paperRight <= lay.panelLeft + 1, 'la note rétrécit à côté du panneau (pas recouverte)')

  // ---- zone de saisie : Maj+Entrée = nouvelle ligne (rien n'est envoyé), grandit jusqu'à la moitié du panneau
  await page.click('.ai-tab:has-text("Questions")')
  const nSeen = seen.length
  const qa = '.ai-pane:not([hidden]) .ai-in'
  await page.click(qa)
  const h0 = await page.$eval(qa, (t) => t.getBoundingClientRect().height)
  await page.keyboard.type('ligne 1')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('ligne 2')
  ok(await page.inputValue(qa) === 'ligne 1\nligne 2' && seen.length === nSeen, 'Maj+Entrée : nouvelle ligne, rien envoyé')
  for (let i = 3; i < 40; i++) { await page.keyboard.press('Shift+Enter'); await page.keyboard.type('ligne ' + i) }
  const grow = await page.evaluate((qa) => { const t = document.querySelector(qa); return { h: t.getBoundingClientRect().height, half: document.querySelector('.ai-panel').clientHeight / 2, oy: getComputedStyle(t).overflowY } }, qa)
  ok(grow.h > h0 && grow.h <= grow.half + 2 && grow.oy === 'auto', `la zone grandit (${Math.round(h0)} → ${Math.round(grow.h)} px), plafonnée à la moitié du panneau, puis défile`)
  await page.fill(qa, '')

  // ---- réponse en flux (paquets coupés n'importe où), mise en forme au fil de l'eau, puis ⏹ Arrêter
  const long = Array.from({ length: 40 }, (_, i) => `<p>Paragraphe ${i + 1} : le serveur <b>DHCP</b> &amp; la passerelle.</p>`).join('')
  await page.evaluate((body) => {
    window.__slowBody = body
    if (window.__fetchPatched) return
    window.__fetchPatched = true
    const orig = window.fetch
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url
      if (!window.__slowBody || !url.startsWith('https://api.anthropic.com/v1/messages') || String(init?.body).includes('mots-clés de recherche')) return orig(input, init)
      const bytes = new TextEncoder().encode(window.__slowBody)
      let i = 0, timer = 0
      const stream = new ReadableStream({
        start(c) {
          init?.signal?.addEventListener('abort', () => { clearInterval(timer); c.error(new DOMException('arrêté', 'AbortError')) })
          timer = setInterval(() => { if (i >= bytes.length) { clearInterval(timer); c.close(); return } c.enqueue(bytes.slice(i, i + 23)); i += 23 }, 15)
        },
      })
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_1' } })
    }
  }, sse(long))
  await page.fill(qa, 'que dit la note sur le DHCP ?')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.ai-a:last-child p', { timeout: 15000 })
  const mid = await page.evaluate(() => { const a = [...document.querySelectorAll('.ai-a')].at(-1); return { n: a.querySelectorAll('p').length, raw: a.textContent.includes('<') || a.textContent.includes('&amp;'), stop: !!document.querySelector('.ai-pane:not([hidden]) .ai-send.stop'), bold: !!a.querySelector('b, strong') } })
  ok(mid.n >= 1 && mid.n < 40 && !mid.raw && mid.bold && mid.stop, `${JSON.stringify(mid)} réponse affichée au fil de l'eau, déjà mise en forme (${mid.n} paragraphes sur 40), bouton ⏹ Arrêter`)
  // pas de clignotement : le 1er paragraphe affiché reste le MÊME élément pendant que la suite arrive
  await page.evaluate(() => { window.__p1 = [...document.querySelectorAll('.ai-a')].at(-1).querySelector('p') })
  await page.waitForFunction(() => [...document.querySelectorAll('.ai-a')].at(-1).querySelectorAll('p').length > 3)
  ok(await page.evaluate(() => [...document.querySelectorAll('.ai-a')].at(-1).querySelector('p') === window.__p1), 'les paragraphes déjà affichés ne sont pas refaits (pas de clignotement)')
  await page.click('.ai-pane:not([hidden]) .ai-send.stop')
  await page.waitForSelector('.ai-a:last-child .ai-stopped')
  const after = await page.evaluate(() => [...document.querySelectorAll('.ai-a')].at(-1).querySelectorAll('p:not(.ai-stopped)').length)
  ok(after > 0 && after < 40 && await page.isVisible('.ai-pane:not([hidden]) .ai-send:has-text("Demander")'), `⏹ Arrêter : la réponse s'arrête (${after}/40 gardés), le bouton redevient « Demander »`)

  // ---- « Cette note » en flux : aperçu au fil de l'eau, RIEN n'est appliqué avant validation
  await page.evaluate((body) => { window.__slowBody = body }, sse(`<h2>Installation</h2><p>Première étape : brancher le câble.</p><p>[img:1]</p><p>Ensuite on configure l’IP.</p>${'<p>Complément.</p>'.repeat(30)}`))
  await page.click('.ai-tab:has-text("Cette note")')
  await page.click('.ai-chips button[data-a="ameliorer"]')
  const before = await page.evaluate(() => JSON.stringify(window.trame.editor.getJSON()))
  await page.click('.ai-go:has-text("Générer")')
  await page.waitForSelector('.ai-live:not([hidden]) p', { timeout: 15000 })
  ok(await page.evaluate((b) => JSON.stringify(window.trame.editor.getJSON()) === b, before), 'aperçu en flux affiché, la note n’a pas bougé')
  await page.waitForSelector('.ai-hunk', { timeout: 30000 })
  ok(await page.evaluate((b) => JSON.stringify(window.trame.editor.getJSON()) === b, before) && await page.isHidden('.ai-live'), 'fin du flux : changements à cocher, note toujours intacte')
  await page.evaluate(() => { window.__slowBody = null })

  // ---- ✨ Ranger mes notes : plan cochable, appliqué, puis annulé
  reply = (prompt) => {
    const num = (t) => prompt.split('\n').find((l) => l.includes(t)).split('.')[0]
    return '```json\n' + JSON.stringify({ explication: 'Les procédures à part.', dossiers: ['Réseau / Procédures', 'Modèles'], deplacements: [{ note: Number(num('Installer le serveur')), vers: 'Réseau / Procédures' }, { note: Number(num('Plan d’adressage')), vers: 'Réseau' }, { note: 999, vers: 'X' }] }) + '\n```'
  }
  await page.click('.editor h2') // focus hors du panneau : Échap ne le ferme pas
  await page.keyboard.press('Escape')
  await page.click('#folders >> text=Réseau', { button: 'right' })
  await page.click('text=Ranger ce dossier avec l’IA')
  await page.click('.dlg .btn.primary:has-text("Demander un plan")')
  await page.waitForSelector('.org-list')
  const sentOrg = seen.at(-1).body
  ok(sentOrg.system.includes('ranger') || JSON.stringify(sentOrg.system).includes('ranger'), 'consigne de rangement envoyée')
  ok(!JSON.stringify(sentOrg.messages).includes('base64'), 'aucune image envoyée')
  ok((await page.$$('.org-row')).length === 1, 'un seul déplacement utile (déjà rangée, numéro inconnu et Modèles écartés)')
  ok(!!(await page.$('.org-head:has-text("Réseau / Procédures") .org-new')), 'nouveau dossier signalé')
  await page.screenshot({ path: 'e2e/out-ia-4-ranger.png' })
  await page.click('.dlg .btn.primary:has-text("Ranger")')
  await page.waitForTimeout(400)
  const folderOf = (t) => page.evaluate((t) => window.trame.store.active.find((n) => n.title.startsWith(t)).folder, t)
  ok(await folderOf('Installer') === 'Réseau / Procédures', 'note déplacée')
  await page.click('#toast .toast-act')
  await page.waitForTimeout(400)
  ok(await folderOf('Installer') === 'Réseau', 'Annuler : note remise en place')
  ok(!(await page.evaluate(() => window.trame.store.folders.includes('Réseau / Procédures'))), 'dossier créé retiré')

  // ---- Ollama (local)
  await page.route('http://localhost:11434/**', (route) => {
    const u = route.request().url()
    if (u.endsWith('/api/tags')) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ models: [{ name: 'llama3.2' }] }) })
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/x-ndjson', body: [{ message: { content: '<p>Résumé ' } }, { message: { content: 'local.</p>' } }, { done: true }].map((x) => JSON.stringify(x)).join('\n') })
  })
  await page.click('.ai-head .ai-x[title^="Réglages"]')
  await page.selectOption('.ai-set select', 'ollama')
  await page.click('.ai-set button:has-text("Tester")')
  await page.waitForSelector('.ai-set .muted:has-text("Connexion réussie")')
  ok(await page.inputValue('.ai-set input.ai-model') === 'llama3.2', 'Ollama : modèles listés, premier choisi')
  await page.click('.overlay .btn.primary')
  await page.click('.ai-tab:has-text("Cette note")')
  await page.click('.ai-chips button[data-a="resume"]')
  await page.click('.ai-go:has-text("Générer")')
  await page.waitForSelector('.ai-prev:has-text("Résumé local")')
  ok(true, 'Ollama : réponse en flux')

  // ---- Claude Code (abonnement) : seulement dans Trame.exe (ici, un faux pont Tauri)
  await page.click('.ai-head .ai-x[title^="Réglages"]')
  ok(!(await page.$('.ai-set select option[value="claudecode"]')), 'navigateur : pas d’option « Claude Code (abonnement) »')
  await page.click('.overlay .dlg-btns .btn:not(.primary)')
  await page.evaluate(() => {
    window.__calls = []
    // faux pont : les canaux (réponse au fil de l'eau) passent par transformCallback, comme dans Trame.exe
    const cbs = []
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    window.__TAURI_INTERNALS__ = { transformCallback: (cb) => cbs.push(cb) - 1, unregisterCallback: () => {}, invoke: async (cmd, args) => {
      window.__calls.push({ cmd, args })
      if (cmd === 'claude_code_version') return '2.1.0 (Claude Code)'
      if (cmd === 'claude_code_arreter') { window.__stopped = args.id; return true }
      if (cmd === 'claude_code') {
        const send = (message, index) => cbs[args.onText.id]({ message, index })
        if (window.__slow) { send('Début de réponse longue', 0); for (let i = 0; i < 100 && window.__stopped !== args.id; i++) await wait(50); return 'Début de réponse longue' }
        send('<p>Résumé par', 0); await wait(400)
        window.__mid = document.querySelector('.ai-live:not([hidden])')?.textContent ?? ''
        send('<p>Résumé par mon abonnement.</p>', 1)
        return '<p>Résumé par mon abonnement.</p>'
      }
      throw new Error('commande inattendue ' + cmd)
    } }
  })
  await page.click('.ai-head .ai-x[title^="Réglages"]')
  await page.selectOption('.ai-set select', 'claudecode')
  ok(await page.isHidden('.ai-set input[type=password]'), 'Trame.exe : Claude Code proposé, sans clé')
  await page.click('.ai-set button:has-text("Tester")')
  await page.waitForSelector('.ai-set .muted:has-text("Claude Code trouvé (2.1.0")')
  await page.click('.overlay .btn.primary')
  await page.click('.ai-chips button[data-a="resume"]')
  await page.click('.ai-go:has-text("Générer")')
  await page.waitForSelector('.ai-prev:has-text("Résumé par mon abonnement")')
  const cc = await page.evaluate(() => window.__calls.find((c) => c.cmd === 'claude_code').args)
  ok(cc.prompt.includes('Demande :') && cc.system.includes('assistant de Trame') && Array.isArray(cc.images) && cc.model === null, 'demande envoyée à Claude Code (consigne, modèle par défaut)')
  ok(typeof cc.id === 'string' && cc.onText, 'Claude Code : demande en flux (identifiant + canal)')
  ok((await page.evaluate(() => window.__mid)).includes('Résumé par'), 'Claude Code : début de réponse affiché avant la fin')
  // ⏹ Arrêter : Trame.exe doit tuer Claude Code (claude_code_arreter avec le même identifiant)
  await page.evaluate(() => { window.__slow = true })
  await page.click('.ai-go:has-text("Générer")')
  await page.waitForSelector('.ai-go.stop')
  await page.click('.ai-go.stop')
  await page.waitForFunction(() => !!window.__stopped)
  const ids = await page.evaluate(() => [window.__stopped, window.__calls.filter((c) => c.cmd === 'claude_code').at(-1).args.id])
  ok(ids[0] === ids[1], '⏹ Arrêter : Claude Code arrêté (même demande)')
  await page.evaluate(() => { window.__slow = false })
  ok(!errors.length, 'aucune erreur JS ' + errors.join(' | '))
} catch (e) { console.error(e); console.error(errors); await page.screenshot({ path: 'e2e/out-ia-ERREUR.png' }); process.exitCode = 1 } finally { await browser.close(); srv.httpServer.close() }
