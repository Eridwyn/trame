/**
 * Panneau « Assistant IA » : travailler sur la note ouverte, ou poser une question à ses notes.
 */
import type { JSONContent } from '@tiptap/core'
import { Fragment, Slice } from '@tiptap/pm/model'
import type { App } from '../ui/app'
import { h, toast, dialog } from '../ui/dom'
import * as media from '../store/media'
import { buildSchema } from '../drawing/bridge'
import { ACTIONS, SYSTEM, SYSTEM_ASK, SYSTEM_KEYWORDS, type Scope } from './prompts'
import { keywords, parseKeywords, excerpt } from './retrieve'
import { NotesIndex } from './notes-index'
import { tagsOf } from '../ui/search'
import { isSendKey, autoGrow, renderInto, answerHtml, answerFragment, liveRender } from './render'
import { ask, AiError, AiStopped, config, loadConfig, missing, modelOf, modelLabel, providers, ALL_PROVIDERS, saveConfig, listModels, type AiConfig, type Img, type Msg } from './providers'
import { markCells } from '../secret/mask'
import { solidInk, solidUrl, zoned } from '../secret/redact'
import { slimNodes, toHtml, legend, parseAnswer, mediaDropped, diff, applyHunks, restore, standalone, previewHtml, type Objs, type Hunk } from './markers'

const NOTE_MAX = 120_000
/** pose des attributs (aria-*, role) : plus sûr que les propriétés ariaX, pas reflétées partout */
const at = <T extends Element>(e: T, a: Record<string, string>): T => { for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e }
const IMG_MAX = 20

type Panel = HTMLElement & { refresh(): void; index: NotesIndex; place(): void }
let panel: Panel | null = null

/** Mots-clés de recherche proposés par l'IA ; [] si elle ne répond pas vite (on cherche alors avec la question seule). */
async function expandQuery(cfg: AiConfig, q: string, prev: string | undefined, signal: AbortSignal): Promise<string[]> {
  const c = new AbortController()
  const stop = () => c.abort()
  signal.addEventListener('abort', stop)
  const t = setTimeout(stop, 8_000) // au-delà, chercher avec la question seule vaut mieux qu'attendre
  try {
    const text = await ask(cfg, { system: SYSTEM_KEYWORDS, messages: [{ role: 'user', text: (prev ? `Question précédente : ${prev}\n` : '') + `Question : ${q}` }], signal: c.signal, maxTokens: 200 })
    return parseKeywords(text)
  } catch (e) {
    if (signal.aborted) throw e
    return []
  } finally { clearTimeout(t); signal.removeEventListener('abort', stop) }
}

export function openAI(app: App) {
  if (!panel) panel = build(app)
  panel.hidden = false
  document.body.classList.add('ai-open')
  panel.place()
  panel.refresh()
  // l'index des passages se prépare tout de suite, en arrière-plan : la première question n'attend plus
  void panel.index.warm()
}

export function closeAI() {
  if (!panel) return
  panel.hidden = true
  document.body.classList.remove('ai-open')
  panel.index.releaseLater()
}

export const isAIOpen = () => !!panel && !panel.hidden

// ------------------------------------------------------------------ images de la note (captures)

/** Image de la note → JPEG réduit (≤ 1568 px), en base64, pour les modèles qui voient les images. */
async function toJpeg(src: string): Promise<Img | null> {
  try {
    const url = await media.displayUrl(src)
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    const k = Math.min(1, 1568 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round((img.naturalWidth || 800) * k)); c.height = Math.max(1, Math.round((img.naturalHeight || 600) * k))
    const g = c.getContext('2d')!
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    g.drawImage(img, 0, 0, c.width, c.height)
    return { mime: 'image/jpeg', b64: c.toDataURL('image/jpeg', 0.85).split(',')[1] }
  } catch { return null }
}

async function noteImages(objs: Objs, held: ReadonlySet<string>): Promise<{ imgs: Img[]; names: string[] }> {
  const imgs: Img[] = [], names: string[] = []
  for (let i = 0; i < objs.list.length && imgs.length < IMG_MAX; i++) {
    const o = objs.list[i]
    const pics = o.type === 'image' || o.type === 'drawing' ? [o] : o.type === 'imageRow' ? o.content ?? [] : []
    for (const c of pics) {
      const s = c.attrs?.src
      // image d'une case floutée : elle ne part pas ; zones floutées : la copie nettoyée, jamais l'original
      if (typeof s !== 'string' || held.has(s)) continue
      const j = await toJpeg(zoned(c) ? await solidUrl(s, c.attrs!.cls) : await solidInk(s) || s)
      if (j) { imgs.push(j); names.push(`[${o.type === 'drawing' ? 'obj' : 'img'}:${i + 1}]`) }
    }
  }
  return { imgs, names }
}

// ------------------------------------------------------------------ schémas renvoyés par l'IA

/** ```schema {...}``` → vrai dessin ; renvoie le texte où chaque schéma est devenu un marqueur [obj:M]. */
async function buildSchemas(text: string, objs: Objs, replaced: Set<number>): Promise<{ text: string; errors: string[] }> {
  const errors: string[] = []
  const blocks: { full: string; json: string }[] = []
  for (const m of text.matchAll(/```[ \t]*schema[^\n]*\n([\s\S]*?)```/gi)) blocks.push({ full: m[0], json: m[1] })
  // schéma rendu dans un bloc de code ordinaire
  for (const m of text.matchAll(/<pre><code[^>]*>(\{[\s\S]*?\})<\/code><\/pre>/g)) if (/&quot;(equipements|nodes)&quot;|"(equipements|nodes)"/.test(m[1])) blocks.push({ full: m[0], json: m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') })
  for (const b of blocks) {
    let spec: Record<string, unknown> | null = null
    try { spec = JSON.parse(b.json) } catch { try { spec = JSON.parse(b.json.replace(/\/\/[^\n]*/g, '').replace(/,\s*([}\]])/g, '$1')) } catch { /* illisible */ } }
    if (!spec || !(spec.equipements || spec.nodes || spec.devices)) { errors.push('un schéma illisible n’a pas été dessiné'); text = text.replace(b.full, '<div class="callout warn"><p>Schéma non dessiné : format illisible.</p></div>'); continue }
    const rep = /(\d+)/.exec(String(spec.remplace ?? spec.replace ?? ''))
    const base = rep && objs.list[+rep[1] - 1]?.type === 'drawing' ? String(objs.list[+rep[1] - 1].attrs!.src) : null
    try {
      const src = await buildSchema(spec, base)
      objs.list.push({ type: 'drawing', attrs: { src } })
      if (base) replaced.add(+rep![1])
      text = text.replace(b.full, `\n\n<p>[obj:${objs.list.length}]</p>\n\n`)
    } catch (e) {
      errors.push('schéma non dessiné : ' + (e instanceof Error ? e.message : e))
      text = text.replace(b.full, '<div class="callout warn"><p>Schéma non dessiné.</p></div>')
    }
  }
  return { text, errors }
}

// ------------------------------------------------------------------ panneau

/** Ce que partagent les deux onglets : réglages lus, demande en cours (une seule à la fois). */
interface Shared {
  app: App
  el: Panel
  gear: HTMLButtonElement
  cfg: AiConfig | null
  ctrl: AbortController | null
  /** Le bouton d'envoi devient « ⏹ Arrêter » pendant la réponse. */
  busy(on: boolean, btn: HTMLButtonElement): void
}
interface NoteUi { scope: HTMLSelectElement; extra: HTMLTextAreaElement; withImg: HTMLInputElement; live: HTMLElement; out: HTMLElement; go: HTMLButtonElement }
interface AskUi { qLog: HTMLElement; qIn: HTMLTextAreaElement; qGo: HTMLButtonElement; qNew: HTMLButtonElement; bodyAsk: HTMLElement }

const hasSel = (app: App) => { const s = app.editor.state.selection; return !s.empty && !!app.editor.state.doc.textBetween(s.from, s.to, ' ').trim() }
const provName = (ia: Shared) => ALL_PROVIDERS.find((p) => p.id === ia.cfg?.provider)?.name.replace(/ \(.*$/, '') ?? 'l’IA'
const waiting = (ia: Shared) => (ia.cfg?.provider === 'claudecode' ? 'Claude Code rédige…' : 'L’IA rédige…')
const refBtn = (id: string, title: string) => h('button', { type: 'button', class: 'ai-ref', textContent: '📝 ' + title, data: { id } })

/** audit 0.3.8 bis (M3) : médias retirés de la réponse, signalés dans le panneau (jamais dans la note) */
const dropWarn = (n: number) => at(h('p', { class: 'ai-warn ai-dropped', textContent: mediaDropped(n) }), { role: 'status' })

const replacedObj = (o: JSONContent, objs: Objs, rep: Set<number>) => [...rep].some((n) => JSON.stringify(objs.list[n - 1]) === JSON.stringify(o))

/** « Cette note » : demande à l'IA, puis propose ; rien n'est appliqué sans validation. */
async function runNote(ia: Shared, act: (typeof ACTIONS)[number], ui: NoteUi) {
  const { app } = ia, { scope, extra, withImg, live, out, go } = ui
  if (!app.current || !ia.cfg) { toast('Ouvre une note d’abord'); return }
  if (missing(ia.cfg)) { ia.gear.click(); return }
  if (act.id === 'libre' && !extra.value.trim()) { toast('Écris ta demande d’abord'); extra.focus(); return }
  app.commitEditor()
  const ed = app.editor
  const noteId = app.current.id
  const snap = ed.state.doc
  const sc = scope.value as Scope
  const { from, to } = ed.state.selection
  const objs: Objs = { list: [] }
  const full = snap.toJSON().content as JSONContent[]
  // cases des colonnes floutées : leur texte est marqué (mêmes positions), il part donc en [secret:N] comme le reste
  const marked = markCells(snap.toJSON() as JSONContent), sealed = ed.schema.nodeFromJSON(marked.doc)
  const slimAll = slimNodes(marked.doc.content, objs)
  let html = toHtml(slimAll), cut = false
  // les retirer ferait croire à l'IA qu'elles n'existent plus : on prévient
  if (/"cls":"[^"]*\bcache\./.test(JSON.stringify(full.filter((n) => n.type !== 'paragraph')))) toast('Les lignes cachées par un filtre sont envoyées à l’IA aussi.', 6000)
  if (html.length > NOTE_MAX) { html = html.slice(0, NOTE_MAX); cut = true }
  const title = app.current.title || '(sans titre)'
  let p = `Note : « ${title} »\n\nDemande : ${act.prompt || extra.value.trim()}`
  if (act.prompt && extra.value.trim()) p += `\nPrécisions : ${extra.value.trim()}`
  let selObjs: Objs | null = null
  if (sc === 'sel') {
    selObjs = { list: [] }
    const selSlim = slimNodes(sealed.slice(from, to).content.toJSON() as JSONContent[] ?? [], selObjs)
    const sh = toHtml(selSlim.some((n) => n.type === 'text') ? [{ type: 'paragraph', content: selSlim }] : selSlim)
    p += `\n\nContexte (note complète, pour information) :\n${html.slice(0, 20000)}\n\nTEXTE À TRAITER (sélection ; renvoie seulement sa nouvelle version) :\n${sh}`
  } else if (sc === 'note') {
    p += `\n\nCONTENU DE LA NOTE À TRAITER (renvoie la note entière ; recopie à l’identique les passages que tu ne modifies pas, dans le même ordre) :\n${html}`
    if (cut) p += '\n\n(La note est trop longue : elle s’arrête ici. Ne traite que ce passage.)'
  } else p += `\n\nContexte (note actuelle, pour information) :\n${html.slice(0, 20000)}\n\nProduis un NOUVEAU contenu à insérer dans la note.`
  const target = sc === 'sel' ? selObjs! : objs
  const lg = legend(target)
  if (lg) p += `\n\nObjets de la note :\n${lg}`
  ia.ctrl = new AbortController()
  const mine = ia.ctrl
  ia.busy(true, go)
  out.innerHTML = ''
  live.innerHTML = ''
  live.dataset.wait = 'Préparation…'
  let images: Img[] = []
  // aperçu au fil de l'eau : mis en forme, mais RIEN n'est appliqué à la note avant validation
  const view = liveRender((s) => { delete live.dataset.wait; renderInto(live, s, (b) => previewHtml(b, target)); live.scrollTop = live.scrollHeight })
  try {
    if (withImg.checked) {
      live.dataset.wait = 'Préparation des images…'
      const r = await noteImages(target, marked.images)
      images = r.imgs
      if (images.length) p += `\n\nImages jointes, dans l’ordre : ${r.names.join(', ')}.`
      else toast('Aucune image dans ' + (sc === 'sel' ? 'la sélection' : 'la note'))
      if (mine.signal.aborted) throw new AiStopped('')
    }
    live.dataset.wait = waiting(ia)
    const text = await ask(ia.cfg, { system: SYSTEM, messages: [{ role: 'user', text: p, images }], signal: mine.signal, onText: (s) => view.push(s) })
    view.cancel()
    const replaced = new Set<number>()
    const built = await buildSchemas(text, target, replaced)
    if (built.errors.length) toast(built.errors.join(' · '))
    const stats = { dropped: 0 }
    const answer = parseAnswer(built.text, stats)
    if (stats.dropped) out.append(dropWarn(stats.dropped))
    if (!answer.length) { out.append(h('p', { class: 'muted', textContent: 'Réponse vide.' })); return }
    const stillThere = () => app.current?.id === noteId && app.editor.state.doc.eq(snap)
    if (sc === 'note') showHunks(app, out, diff(slimAll, answer, objs, cut).map((hk) => ({ ...hk, lost: hk.lost.filter((o) => !replacedObj(o, objs, replaced)) })), full, slimAll, objs, stillThere)
    else showInsert(app, out, answer, target, sc, from, to, stillThere, replaced)
  } catch (e) {
    view.cancel()
    if (e instanceof AiStopped) out.append(h('p', { class: 'muted ai-stopped', textContent: '⏹ Arrêté : la note n’a pas été modifiée.' }))
    else out.append(h('div', { class: 'callout warn', textContent: e instanceof AiError ? e.message : 'Erreur : ' + (e instanceof Error ? e.message : e) }))
  } finally { ia.busy(false, go); ia.ctrl = null }
}

/** Changements proposés sur la note entière, à cocher un par un. */
function showHunks(app: App, out: HTMLElement, hunks: Hunk[], full: JSONContent[], slim: JSONContent[], objs: Objs, stillThere: () => boolean) {
  if (!hunks.length) { out.append(h('p', { class: 'muted', textContent: 'L’IA n’a proposé aucun changement.' })); return }
  const nLost = hunks.reduce((s, x) => s + x.lost.length, 0)
  const keep = h('input', { type: 'checkbox', checked: true })
  const apply = h('button', { class: 'btn primary', textContent: 'Appliquer' })
  const all = h('button', { class: 'btn small', textContent: 'Tout cocher' })
  const none = h('button', { class: 'btn small', textContent: 'Tout décocher' })
  const boxes: HTMLInputElement[] = []
  out.append(h('div', { class: 'ai-sum' }, h('span', {}, h('b', { textContent: `${hunks.length} changement${hunks.length > 1 ? 's' : ''} proposé${hunks.length > 1 ? 's' : ''}` }), `. Coche ${hunks.length > 1 ? 'ceux' : 'celui'} à garder : le reste de la note ne bouge pas.`), all, none))
  if (nLost) out.append(h('label', { class: 'ai-check' }, keep, ` Garder les ${nLost} image(s) ou objet(s) que l’IA a oubliés (remis à la fin du passage)`))
  hunks.forEach((hk, k) => {
    const cb = h('input', { type: 'checkbox', checked: hk.on })
    boxes.push(cb)
    const kind = hk.old.length && hk.nw.length ? '✏ Modifié' : hk.nw.length ? '＋ Ajouté' : '✕ Supprimé'
    const box = h('div', { class: 'ai-hunk' + (hk.on ? ' on' : '') }, h('label', { class: 'ai-hh' }, cb, ` ${kind}`, hk.lost.length ? h('small', { textContent: ` · 🖼 ${hk.lost.length} objet(s) absent(s) de la réponse` }) : ''))
    if (hk.old.length) box.append(h('div', { class: 'ai-old' }, answerFragment(previewHtml(hk.old.map((i) => slim[i]), objs))))
    if (hk.nw.length) box.append(h('div', { class: 'ai-new' }, answerFragment(previewHtml(hk.nwSlim, objs)))) // audit 0.3.8 : nettoyé, sans média
    cb.onchange = () => { hk.on = cb.checked; box.classList.toggle('on', cb.checked) }
    out.append(box)
    void k
  })
  all.onclick = () => boxes.forEach((b) => { b.checked = true; b.dispatchEvent(new Event('change')) })
  none.onclick = () => boxes.forEach((b) => { b.checked = false; b.dispatchEvent(new Event('change')) })
  out.append(h('div', { class: 'ai-row' }, apply))
  apply.onclick = () => {
    const chosen = hunks.filter((x) => x.on).length
    if (!chosen) { toast('Aucun changement coché'); return }
    if (!stillThere()) { toast('La note a changé entre-temps : relance la demande'); return }
    const ed = app.editor
    const content = applyHunks(full, hunks, keep.checked)
    const frag = Fragment.fromJSON(ed.schema, content)
    ed.view.dispatch(ed.state.tr.replace(0, ed.state.doc.content.size, new Slice(frag, 0, 0)).scrollIntoView())
    toast(`${chosen} changement${chosen > 1 ? 's' : ''} appliqué${chosen > 1 ? 's' : ''} (Ctrl+Z pour annuler)`)
    out.innerHTML = ''
    ed.commands.focus()
  }
}

/** Nouveau contenu (ou nouvelle version de la sélection), à insérer. */
function showInsert(app: App, out: HTMLElement, answer: JSONContent[], objs: Objs, sc: Scope, from: number, to: number, stillThere: () => boolean, replaced: Set<number>) {
  out.append(h('div', { class: 'ai-new ai-prev' }, answerFragment(previewHtml(answer, objs)))) // audit 0.3.8 : nettoyé, sans média
  const used = new Set<number>()
  const nodes = restore(answer, objs, used)
  // « Insérer après » laisse la sélection en place, avec ses objets : les oubliés n'y sont pas remis (ils seraient en double)
  const alone = [...nodes]
  // sélection remplacée : les objets oubliés sont remis à la fin
  let lost = 0
  if (sc === 'sel') objs.list.forEach((o, i) => { if (!used.has(i + 1) && !replaced.has(i + 1)) { lost++; nodes.push(standalone(o)) } })
  if (lost) out.append(h('p', { class: 'muted', textContent: `${lost} image(s) ou objet(s) oubliés par l’IA : remis à la fin si tu remplaces la sélection.` }))
  const ed = app.editor
  const inlineOnly = () => {
    const $f = ed.state.doc.resolve(from), $t = ed.state.doc.resolve(to)
    return $f.sameParent($t) && $f.parent.isTextblock && nodes.length === 1 && nodes[0].type === 'paragraph'
  }
  const btns: HTMLButtonElement[] = []
  if (sc === 'sel') {
    const rep = h('button', { class: 'btn primary', textContent: 'Remplacer la sélection' })
    rep.onclick = () => {
      if (!app.canEdit()) { toast('Ouvre une note modifiable'); return }
      if (!stillThere()) { toast('La note a changé entre-temps : relance la demande'); return }
      ed.chain().focus().insertContentAt({ from, to }, inlineOnly() ? nodes[0].content ?? [] : nodes).run()
      toast('Sélection remplacée (Ctrl+Z pour annuler)'); out.innerHTML = ''
    }
    btns.push(rep)
  }
  const ins = h('button', { class: sc === 'sel' ? 'btn' : 'btn primary', textContent: sc === 'sel' ? 'Insérer après' : 'Insérer au curseur' })
  ins.onclick = () => {
    if (app.current?.id === undefined) return
    if (!app.canEdit()) { toast('Ouvre une note modifiable'); return }
    // audit 0.3.8 v4 (code-perfs M2) : comme « Remplacer la sélection », pas dans une autre note (ou une note changée)
    if (sc === 'sel' && !stillThere()) { toast('La note a changé entre-temps : relance la demande'); return }
    const $t = ed.state.doc.resolve(Math.min(to, ed.state.doc.content.size))
    const at = sc === 'sel' ? ($t.depth >= 1 ? $t.after(1) : to) : ed.state.selection.to
    ed.chain().focus().insertContentAt(Math.min(at, ed.state.doc.content.size), sc === 'sel' ? alone : nodes).run()
    toast('Inséré (Ctrl+Z pour annuler)'); out.innerHTML = ''
  }
  btns.push(ins)
  const top = h('button', { class: 'btn', textContent: 'Insérer en haut' })
  top.onclick = () => { if (!app.canEdit()) { toast('Ouvre une note modifiable'); return } ed.chain().focus().insertContentAt(0, nodes).run(); toast('Inséré en haut de la note'); out.innerHTML = '' }
  if (sc === 'new') btns.push(top)
  out.append(h('div', { class: 'ai-row' }, ...btns))
}

/** « Questions à mes notes » : garde le fil de la discussion ; renvoie de quoi poser la question saisie. */
function questions(ia: Shared, { qLog, qIn, qGo, qNew, bodyAsk }: AskUi): () => Promise<void> {
  const { app } = ia
  let convo: Msg[] = []
  let refs: Objs = { list: [] }
  const refIdx = new Map<string, number>()
  qNew.onclick = () => { if (ia.ctrl) ia.ctrl.abort(); convo = []; refs = { list: [] }; refIdx.clear(); qLog.innerHTML = ''; qIn.focus() }
  // notes citées et notes envoyées : de vrais boutons (Tab, Entrée, Espace), un seul écouteur pour tout le fil
  qLog.addEventListener('click', (e) => {
    const r = (e.target as HTMLElement).closest<HTMLElement>('.ai-ref')
    if (r?.dataset.id) app.open(r.dataset.id, true)
  })

  async function runAsk() {
    const q = qIn.value.trim()
    if (!q || !ia.cfg) return
    if (missing(ia.cfg)) { ia.gear.click(); return }
    app.commitEditor()
    qIn.value = ''
    autoGrow(qIn, ia.el.clientHeight / 2)
    const look = h('div', { class: 'ai-kw muted', textContent: '🔎 Recherche dans tes notes…' })
    const sent = h('details', { class: 'ai-sent' })
    sent.hidden = true
    const ans = at(h('div', { class: 'ai-a' }), { 'aria-busy': 'true' })
    ans.dataset.wait = '…'
    qLog.append(h('div', { class: 'ai-q', textContent: q }), look, sent, ans)
    bodyAsk.scrollTop = bodyAsk.scrollHeight
    ia.ctrl = new AbortController()
    const mine = ia.ctrl
    ia.busy(true, qGo)
    let stick = true
    const onScroll = () => { stick = bodyAsk.scrollHeight - bodyAsk.scrollTop - bodyAsk.clientHeight < 40 }
    bodyAsk.addEventListener('scroll', onScroll, { passive: true })
    const view = liveRender((s) => {
      delete ans.dataset.wait
      renderInto(ans, s, (b) => answerHtml(b, refs))
      if (stick) bodyAsk.scrollTop = bodyAsk.scrollHeight
    })
    try {
      // 1. en même temps : l'IA reformule la question en mots-clés, et l'index des passages finit de se préparer
      //    (commencé à l'ouverture du panneau) ; sans mots-clés, on cherche avec la question seule
      const prev = convo.filter((m) => m.role === 'user').at(-1)?.text.match(/^Question : (.*)$/m)?.[1]
      const [extraKw, passages] = await Promise.all([expandQuery(ia.cfg, q, prev, mine.signal), ia.el.index.warm()])
      if (mine.signal.aborted) throw new AiStopped('')
      // 2. les notes et passages les plus proches
      const active = [...app.store.notes.values()].filter((n) => !n.trashed)
      const found = passages.find(q, { extra: extraKw, skip: (id) => !app.store.get(id) || !!app.store.get(id)!.trashed })
      const top = found[0]?.score ?? 0
      const best = found.filter((x) => x.score >= top * 0.2).slice(0, 8)
      const partsOf = new Map(found.map((x) => [x.id, x.parts]))
      const ids = [...new Set([...(app.current && !app.current.trashed ? [app.current.id] : []), ...best.map((x) => x.id)])]
      // 3. les voisines de la meilleure note, si son dossier est petit (fiche 5 → fiches 1 à 4)
      const near = new Set<string>()
      const first = best[0] && app.store.get(best[0].id)
      if (first?.folder) {
        const sib = active.filter((n) => n.folder === first.folder && !ids.includes(n.id))
        if (sib.length && sib.length <= 15) {
          const rank = new Map(found.map((x, i) => [x.id, i]))
          sib.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || (a.title || '').localeCompare(b.title || '', 'fr', { numeric: true }))
          for (const n of sib.slice(0, 5)) { ids.push(n.id); near.add(n.id) }
        }
      }
      look.textContent = `🔎 Mots cherchés : ${[...keywords(q), ...extraKw].filter((w, i, a) => a.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i).join(', ') || q}`
      let ctx = '', budget = 60_000
      const sentIds: string[] = []
      for (const id of ids) {
        const n = app.store.get(id)
        if (!n) continue
        if (!refIdx.has(id)) { refs.list.push({ type: 'noteLink', attrs: { id, title: n.title || 'Sans titre' } }); refIdx.set(id, refs.list.length) }
        const max = Math.min(near.has(id) ? 2500 : 8000, budget)
        const t = excerpt(app.search.text(id), partsOf.get(id) ?? [], max)
        budget -= t.length
        sentIds.push(id)
        const tag = id === app.current?.id ? ' — note ouverte' : near.has(id) ? ' — même dossier que la note la plus proche' : ''
        ctx += `\n\n### [lien:${refIdx.get(id)}] « ${n.title || 'Sans titre'} » (dossier ${n.folder})${tag}\n${t}`
        if (budget <= 0) break
      }
      // ce qui part chez le fournisseur, dit clairement (repliable)
      sent.hidden = false
      sent.append(
        h('summary', { textContent: sentIds.length ? `Notes envoyées à ${provName(ia)} : ${sentIds.length} (titres et extraits)` : `Envoyé à ${provName(ia)} : ta question seule (aucune note trouvée)` }),
        h('div', { class: 'ai-sent-list' }, ...sentIds.map((id) => refBtn(id, app.store.get(id)?.title || 'Sans titre'))),
      )
      ans.dataset.wait = waiting(ia)
      const userText = `Question : ${q}\n\nExtraits de mes notes :${ctx || '\n(aucune note ne semble en parler)'}`
      const text = await ask(ia.cfg, { system: SYSTEM_ASK, messages: [...convo, { role: 'user', text: userText }], signal: mine.signal, onText: (s) => view.push(s) })
      view.cancel()
      convo.push({ role: 'user', text: userText }, { role: 'assistant', text })
      const stats = { dropped: 0 }
      const blocks = parseAnswer(text, stats)
      renderInto(ans, text, (b) => answerHtml(b, refs))
      if (stats.dropped) ans.prepend(dropWarn(stats.dropped))
      const insert = h('button', { class: 'btn small', type: 'button', textContent: 'Insérer dans la note' })
      insert.onclick = () => {
        if (!app.current || !app.canEdit()) { toast('Ouvre une note modifiable'); return }
        const nodes = restore(blocks, refs, new Set())
        app.editor.chain().focus().insertContentAt(app.editor.state.selection.to, nodes).run()
        toast('Réponse insérée, avec les liens vers tes notes')
      }
      ans.append(h('div', { class: 'ai-row' }, insert))
    } catch (e) {
      view.cancel()
      delete ans.dataset.wait
      if (e instanceof AiStopped) {
        if (e.partial) renderInto(ans, e.partial, (b) => answerHtml(b, refs))
        ans.append(h('p', { class: 'muted ai-stopped', textContent: '⏹ Réponse arrêtée.' }))
      } else {
        ans.textContent = e instanceof AiError ? e.message : 'Erreur : ' + (e instanceof Error ? e.message : e)
        ans.classList.add('err')
      }
    } finally {
      ans.setAttribute('aria-busy', 'false')
      bodyAsk.removeEventListener('scroll', onScroll)
      ia.busy(false, qGo); ia.ctrl = null
      if (stick) bodyAsk.scrollTop = bodyAsk.scrollHeight
    }
  }

  return runAsk
}

function build(app: App): Panel {
  const el = at(h('aside', { class: 'ai-panel' }), { role: 'complementary', 'aria-label': 'Assistant IA' }) as Panel
  el.hidden = true
  const who = h('span', { class: 'ai-who' })
  const gear = at(h('button', { class: 'ai-x', textContent: '⚙', title: 'Réglages de l’IA : fournisseur, clé, modèle' }), { 'aria-label': 'Réglages de l’IA' })
  const x = at(h('button', { class: 'ai-x', textContent: '✕', title: 'Fermer (Échap)' }), { 'aria-label': 'Fermer l’assistant' })
  const tNote = at(h('button', { class: 'ai-tab on', textContent: 'Cette note', id: 'aiTabNote' }), { role: 'tab', 'aria-selected': 'true', 'aria-controls': 'aiPaneNote' })
  const tAsk = at(h('button', { class: 'ai-tab', textContent: 'Questions à mes notes', id: 'aiTabAsk', tabIndex: -1 }), { role: 'tab', 'aria-selected': 'false', 'aria-controls': 'aiPaneAsk' })
  const warn = h('div', { class: 'ai-warn' })
  el.append(h('div', { class: 'ai-head' }, h('b', { textContent: '✨ Assistant' }), who, gear, x), at(h('div', { class: 'ai-tabs' }, tNote, tAsk), { role: 'tablist', 'aria-label': 'Mode de l’assistant' }), warn)

  const ia: Shared = { app, el, gear, cfg: null, ctrl: null, busy: () => undefined }

  /** Zone de saisie : grandit avec le texte (jusqu'à la moitié du panneau), bouton d'envoi intégré. */
  const composer = (ta: HTMLTextAreaElement, send: HTMLButtonElement, ...left: HTMLElement[]) => {
    ta.rows = 3
    ta.addEventListener('input', () => autoGrow(ta, Math.max(80, el.clientHeight / 2)))
    const box = h('div', { class: 'ai-composer' }, ta, h('div', { class: 'ai-cfoot' }, ...left, h('span', { class: 'ai-hint', textContent: 'Maj+Entrée : à la ligne', title: 'Entrée : envoyer · Maj+Entrée : nouvelle ligne' }), send))
    box.addEventListener('pointerdown', (e) => { if (e.target === box || (e.target as HTMLElement).classList.contains('ai-cfoot')) { e.preventDefault(); ta.focus() } })
    ta.addEventListener('keydown', (e) => { if (isSendKey(e)) { e.preventDefault(); if (!ia.ctrl) send.click() } })
    return box
  }
  const sendBtn = (label: string, title: string) => {
    const b = h('button', { class: 'btn primary ai-go ai-send', type: 'button', textContent: label, title, data: { label } })
    return b
  }

  // ---- onglet « Cette note »
  let act = ACTIONS[0]
  const chips = h('div', { class: 'ai-chips' })
  const scope = at(h('select', { class: 'ai-scope' }, h('option', { value: 'sel', textContent: 'La sélection' }), h('option', { value: 'note', textContent: 'Toute la note (changements à cocher)' }), h('option', { value: 'new', textContent: 'Nouveau contenu à insérer' })), { 'aria-label': 'Partie de la note à traiter' }) as HTMLSelectElement
  const extra = at(h('textarea', { class: 'ai-in', placeholder: 'Précisions (facultatif) : public visé, longueur, points à couvrir…' }), { 'aria-label': 'Précisions pour l’IA (Entrée : générer)' })
  const withImg = h('input', { type: 'checkbox' })
  const imgRow = h('label', { class: 'ai-check' }, withImg, ' Joindre les images de la note (l’IA les voit)')
  const go = sendBtn('Générer', 'Générer (Entrée)')
  const live = at(h('div', { class: 'ai-live', hidden: true }), { 'aria-busy': 'true', 'aria-label': 'Réponse en cours (aperçu)' })
  const out = h('div', { class: 'ai-out' })
  const bodyNote = h('div', { class: 'ai-body' }, chips, h('div', { class: 'ai-row' }, h('span', { textContent: 'Sur :' }), scope), imgRow, live, out)
  const paneNote = at(h('div', { class: 'ai-pane', id: 'aiPaneNote' }, bodyNote, composer(extra, go)), { role: 'tabpanel', 'aria-labelledby': 'aiTabNote' })
  const paint = () => chips.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.a === act.id))
  for (const a of ACTIONS) {
    const b = h('button', { textContent: a.label, title: a.prompt || 'Écris ta demande dans le champ en dessous', data: { a: a.id } })
    b.onclick = () => {
      act = a; paint()
      if (a.scope) scope.value = a.scope
      else scope.value = hasSel(app) ? 'sel' : 'note'
      if (a.images) withImg.checked = true
      if (a.id === 'libre') extra.focus()
    }
    chips.append(b)
  }

  // ---- onglet « Questions à mes notes »
  const qLog = at(h('div', { class: 'ai-log' }), { role: 'log', 'aria-live': 'polite' })
  const qIn = at(h('textarea', { class: 'ai-in', placeholder: 'Ta question… (ex. « quelle IP pour le serveur DHCP du labo ? »)' }), { 'aria-label': 'Ta question sur tes notes' })
  const qGo = sendBtn('Demander', 'Demander (Entrée)')
  const qNew = h('button', { class: 'ai-new-chat', type: 'button', textContent: '＋ Nouvelle discussion', title: 'Oublier la discussion en cours' })
  const bodyAsk = h('div', { class: 'ai-body' }, qLog)
  const paneAsk = at(h('div', { class: 'ai-pane', id: 'aiPaneAsk', hidden: true }, bodyAsk, composer(qIn, qGo, qNew)), { role: 'tabpanel', 'aria-labelledby': 'aiTabAsk' })
  el.append(paneNote, paneAsk)
  document.body.append(el)

  const tab = (n: boolean) => {
    tNote.classList.toggle('on', n); tAsk.classList.toggle('on', !n)
    tNote.setAttribute('aria-selected', String(n)); tAsk.setAttribute('aria-selected', String(!n))
    tNote.tabIndex = n ? 0 : -1; tAsk.tabIndex = n ? -1 : 0
    paneNote.hidden = !n; paneAsk.hidden = n; (n ? extra : qIn).focus()
  }
  tNote.onclick = () => tab(true)
  tAsk.onclick = () => tab(false)
  // flèches ← → entre les onglets (motif ARIA « tablist »)
  for (const t of [tNote, tAsk]) t.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const n = t === tAsk; tab(n); (n ? tNote : tAsk).focus() } })
  x.onclick = () => closeAI()
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); if (ia.ctrl) { ia.ctrl.abort(); return } closeAI(); app.editor.commands.focus() } })
  gear.onclick = () => void openSettings().then(() => refresh())

  // ---- sous la barre du haut : Sommaire, Versions, Partager, Corbeille et « Enregistré » restent visibles
  const topbar = document.querySelector<HTMLElement>('.main .topbar')
  el.place = () => {
    const r = topbar?.getBoundingClientRect()
    el.style.setProperty('--ai-top', `${r && r.height > 0 ? Math.max(0, Math.round(r.bottom)) : 0}px`)
  }
  if (topbar && typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => { if (!el.hidden) el.place() })
    ro.observe(topbar)
    const banners = document.getElementById('banners')
    if (banners) ro.observe(banners)
  }
  window.addEventListener('resize', () => { if (!el.hidden) el.place() })

  // ---- index des passages : préparé à l'ouverture, tenu à jour note par note
  el.index = new NotesIndex({
    notes: () => { const all = [...app.store.notes.values()]; app.search.sync(all); return all.filter((n) => !n.trashed) },
    text: (id) => app.search.text(id),
    tags: (id) => tagsOf(app.search.text(id)),
  })
  app.store.onChange(() => el.index.changed())
  app.store.onState(() => el.index.changed())

  async function refresh() {
    const cfg = ia.cfg = config() ?? await loadConfig()
    const p = ALL_PROVIDERS.find((x) => x.id === cfg.provider)!
    // audit 0.3.8 v4 (interface M7) : nom lisible du modèle, l'identifiant reste dans l'infobulle
    const id = modelOf(cfg), prov = p.name.replace(/ \(.*$/, ''), label = id ? modelLabel(id) : (cfg.provider === 'claudecode' ? 'abonnement' : '?')
    who.textContent = cfg.provider === 'claude' && label.startsWith(prov + ' ') ? label : `${prov} · ${label}`
    who.title = id ? `Modèle : ${id}` : ''
    const why = missing(cfg)
    warn.hidden = !why
    warn.innerHTML = ''
    if (why) { const b = h('button', { class: 'btn small', textContent: 'Réglages' }); b.onclick = () => gear.click(); warn.append(why + ' ', b) }
    const sel = hasSel(app)
    ;(scope.querySelector('[value=sel]') as HTMLOptionElement).disabled = !sel
    if (!act.scope) scope.value = sel ? 'sel' : 'note'
    else scope.value = act.scope
    if (scope.value === 'sel' && !sel) scope.value = 'note'
    paint()
  }
  el.refresh = () => void refresh()

  // ---- génération : le bouton d'envoi devient « ⏹ Arrêter » pendant la réponse
  ia.busy = (on, btn) => {
    for (const b of [go, qGo]) {
      const mine = b === btn
      b.disabled = on && !mine
      b.classList.toggle('stop', on && mine)
      b.textContent = on && mine ? '⏹ Arrêter' : b.dataset.label!
      b.title = on && mine ? 'Arrêter la réponse (Échap)' : b.dataset.label + ' (Entrée)'
    }
    live.hidden = !on || btn !== go
  }
  go.onclick = () => { if (ia.ctrl) ia.ctrl.abort(); else void runNote(ia, act, { scope, extra, withImg, live, out, go }) }
  const runAsk = questions(ia, { qLog, qIn, qGo, qNew, bodyAsk })
  qGo.onclick = () => { if (ia.ctrl) ia.ctrl.abort(); else void runAsk() }

  return el
}

// ------------------------------------------------------------------ réglages

export async function openSettings(): Promise<void> {
  const c = { ...(config() ?? await loadConfig()) }
  c.key = { ...c.key }; c.model = { ...c.model }
  const prov = h('select', { class: 'dlg-in' }) as HTMLSelectElement
  for (const p of providers()) prov.append(h('option', { value: p.id, textContent: p.name }))
  if (!providers().some((p) => p.id === c.provider)) c.provider = 'claude'
  prov.value = c.provider
  const key = h('input', { class: 'dlg-in', type: 'password', placeholder: 'Clé API', autocomplete: 'off', spellcheck: false })
  const url = h('input', { class: 'dlg-in', placeholder: 'http://localhost:11434', value: c.ollamaUrl ?? '' })
  const model = h('input', { class: 'dlg-in ai-model', placeholder: 'Modèle', spellcheck: false })
  const list = h('datalist', { id: 'aiModels' })
  model.setAttribute('list', 'aiModels')
  const hint = h('p', { class: 'muted' })
  const test = h('button', { class: 'btn small', type: 'button', textContent: 'Tester et lister les modèles' })
  const res = h('span', { class: 'muted' })
  const keyRow = h('label', { class: 'dlg-field' }, 'Clé API', key)
  const urlRow = h('label', { class: 'dlg-field' }, 'Adresse d’Ollama', url)
  const show = () => {
    const p = ALL_PROVIDERS.find((x) => x.id === prov.value)!
    c.provider = p.id
    const keyed = p.id === 'claude' || p.id === 'openai'
    keyRow.hidden = !keyed; urlRow.hidden = p.id !== 'ollama'
    key.value = p.id === 'claude' || p.id === 'openai' ? c.key[p.id] ?? '' : ''
    model.value = c.model[p.id] ?? ''
    model.placeholder = modelOf({ ...c, model: {} }) || (p.id === 'claudecode' ? 'vide = celui de Claude Code (opus, sonnet…)' : 'nom du modèle')
    list.innerHTML = ''
    for (const m of p.models) list.append(h('option', { value: m }))
    hint.textContent = p.hint
    res.textContent = ''
  }
  const grab = () => {
    if (c.provider === 'claude' || c.provider === 'openai') c.key[c.provider] = key.value.trim() || undefined
    c.model[c.provider] = model.value.trim() || undefined
    c.ollamaUrl = url.value.trim() || undefined
  }
  prov.onchange = () => { grab(); show() }
  test.onclick = async () => {
    grab(); res.textContent = '…'
    try {
      const all = await listModels(c)
      const ver = all.find((m) => m.startsWith('__version:'))
      const ms = all.filter((m) => !m.startsWith('__version:'))
      list.innerHTML = ''
      for (const m of ms) list.append(h('option', { value: m }))
      res.textContent = ver ? `✓ Claude Code trouvé (${ver.slice(10)})` : `✓ Connexion réussie${ms.length ? ` : ${ms.length} modèle(s) proposés dans la liste` : ''}`
      if (c.provider === 'ollama' && !model.value && ms[0]) model.value = ms[0]
    } catch (e) { res.textContent = '✗ ' + (e instanceof Error ? e.message : e) }
  }
  show()
  const body = h('div', { class: 'ai-set' },
    h('label', { class: 'dlg-field' }, 'Fournisseur', prov), keyRow, urlRow,
    h('label', { class: 'dlg-field' }, 'Modèle', model, list), hint, h('div', { class: 'ai-row' }, test, res),
    h('p', { class: 'muted', textContent: 'La clé est rangée dans ton coffre chiffré (et suit la synchro). Elle part directement de Trame vers le fournisseur choisi, jamais ailleurs. Ce que tu envoies à l’IA (texte de la note, images si tu le demandes) est traité par ce fournisseur.' }))
  const ok = await dialog({ title: '✨ Réglages de l’IA', body, ok: 'Enregistrer', wide: true })
  if (!ok) return
  grab()
  await saveConfig(c)
  toast('Réglages de l’IA enregistrés')
}
