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
import { Passages, keywords, parseKeywords, excerpt } from './retrieve'
import { tagsOf } from '../ui/search'
import { ask, AiError, config, loadConfig, missing, modelOf, providers, ALL_PROVIDERS, saveConfig, listModels, type AiConfig, type Img, type Msg } from './providers'
import { slimNodes, toHtml, legend, parseAnswer, diff, applyHunks, restore, previewHtml, type Objs, type Hunk } from './markers'

const NOTE_MAX = 120_000
const IMG_MAX = 20

let panel: HTMLElement | null = null
/** index par passages de « Questions à mes notes » (construit à la première question, puis tenu à jour) */
const passages = new Passages()

/** Mots-clés de recherche proposés par l'IA ; [] si elle ne répond pas vite (on cherche alors avec la question seule). */
async function expandQuery(cfg: AiConfig, q: string, prev: string | undefined, signal: AbortSignal): Promise<string[]> {
  const c = new AbortController()
  const stop = () => c.abort()
  signal.addEventListener('abort', stop)
  const t = setTimeout(stop, 20_000)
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
  ;(panel as HTMLElement & { refresh(): void }).refresh()
}

export function closeAI() {
  if (!panel) return
  panel.hidden = true
  document.body.classList.remove('ai-open')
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

async function noteImages(objs: Objs): Promise<{ imgs: Img[]; names: string[] }> {
  const imgs: Img[] = [], names: string[] = []
  for (let i = 0; i < objs.list.length && imgs.length < IMG_MAX; i++) {
    const o = objs.list[i]
    const srcs = o.type === 'image' || o.type === 'drawing' ? [o.attrs?.src] : o.type === 'imageRow' ? (o.content ?? []).map((c) => c.attrs?.src) : []
    for (const s of srcs) {
      if (typeof s !== 'string') continue
      const j = await toJpeg(s)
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
    if (!spec || !(spec.equipements || spec.nodes || spec.devices)) { errors.push('un schéma illisible n’a pas été dessiné'); text = text.replace(b.full, '<div class="callout warn"><p>⚠ Schéma non dessiné : format illisible.</p></div>'); continue }
    const rep = /(\d+)/.exec(String(spec.remplace ?? spec.replace ?? ''))
    const base = rep && objs.list[+rep[1] - 1]?.type === 'drawing' ? String(objs.list[+rep[1] - 1].attrs!.src) : null
    try {
      const src = await buildSchema(spec, base)
      objs.list.push({ type: 'drawing', attrs: { src } })
      if (base) replaced.add(+rep![1])
      text = text.replace(b.full, `\n\n<p>[obj:${objs.list.length}]</p>\n\n`)
    } catch (e) {
      errors.push('schéma non dessiné : ' + (e instanceof Error ? e.message : e))
      text = text.replace(b.full, '<div class="callout warn"><p>⚠ Schéma non dessiné.</p></div>')
    }
  }
  return { text, errors }
}

// ------------------------------------------------------------------ panneau

function build(app: App): HTMLElement {
  const el = h('aside', { class: 'ai-panel', role: 'complementary' })
  el.hidden = true
  const who = h('span', { class: 'ai-who' })
  const gear = h('button', { class: 'ai-x', textContent: '⚙', title: 'Réglages de l’IA : fournisseur, clé, modèle' })
  const x = h('button', { class: 'ai-x', textContent: '✕', title: 'Fermer (Échap)' })
  const tNote = h('button', { class: 'ai-tab on', textContent: 'Cette note' })
  const tAsk = h('button', { class: 'ai-tab', textContent: 'Questions à mes notes' })
  const warn = h('div', { class: 'ai-warn' })
  el.append(h('div', { class: 'ai-head' }, h('b', { textContent: '✨ Assistant' }), who, gear, x), h('div', { class: 'ai-tabs' }, tNote, tAsk), warn)

  // ---- onglet « Cette note »
  let act = ACTIONS[0]
  const chips = h('div', { class: 'ai-chips' })
  const scope = h('select', { class: 'ai-scope' }, h('option', { value: 'sel', textContent: 'La sélection' }), h('option', { value: 'note', textContent: 'Toute la note (changements à cocher)' }), h('option', { value: 'new', textContent: 'Nouveau contenu à insérer' })) as HTMLSelectElement
  const extra = h('textarea', { class: 'ai-in', placeholder: 'Précisions (facultatif) : public visé, longueur, points à couvrir…', rows: 3 })
  const withImg = h('input', { type: 'checkbox' })
  const imgRow = h('label', { class: 'ai-check' }, withImg, ' Joindre les images de la note (l’IA les voit)')
  const go = h('button', { class: 'btn primary ai-go', textContent: 'Générer' })
  const stop = h('button', { class: 'btn ai-go', textContent: 'Arrêter', hidden: true })
  const live = h('div', { class: 'ai-live', hidden: true })
  const out = h('div', { class: 'ai-out' })
  const paneNote = h('div', { class: 'ai-pane' }, chips, h('div', { class: 'ai-row' }, h('span', { textContent: 'Sur :' }), scope), extra, imgRow, h('div', { class: 'ai-row' }, go, stop), live, out)
  const paint = () => chips.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.a === act.id))
  for (const a of ACTIONS) {
    const b = h('button', { textContent: a.label, title: a.prompt || 'Écris ta demande dans le champ en dessous', data: { a: a.id } })
    b.onclick = () => {
      act = a; paint()
      if (a.scope) scope.value = a.scope
      else scope.value = hasSel() ? 'sel' : 'note'
      if (a.images) withImg.checked = true
      if (a.id === 'libre') extra.focus()
    }
    chips.append(b)
  }

  // ---- onglet « Questions à mes notes »
  const qLog = h('div', { class: 'ai-log' })
  const qIn = h('textarea', { class: 'ai-in', placeholder: 'Ta question… (ex. « quelle IP pour le serveur DHCP du labo ? »)', rows: 2 })
  const qGo = h('button', { class: 'btn primary ai-go', textContent: 'Demander' })
  const qNew = h('button', { class: 'btn ai-go', textContent: 'Nouvelle discussion' })
  const paneAsk = h('div', { class: 'ai-pane', hidden: true }, qLog, qIn, h('div', { class: 'ai-row' }, qGo, qNew))
  el.append(paneNote, paneAsk)
  document.body.append(el)

  const tab = (n: boolean) => { tNote.classList.toggle('on', n); tAsk.classList.toggle('on', !n); paneNote.hidden = !n; paneAsk.hidden = n; (n ? extra : qIn).focus() }
  tNote.onclick = () => tab(true)
  tAsk.onclick = () => tab(false)
  x.onclick = () => closeAI()
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeAI(); app.editor.commands.focus() } })
  gear.onclick = () => void openSettings().then(() => refresh())

  const hasSel = () => { const s = app.editor.state.selection; return !s.empty && !!app.editor.state.doc.textBetween(s.from, s.to, ' ').trim() }

  let cfg: AiConfig | null = null
  async function refresh() {
    cfg = config() ?? await loadConfig()
    const p = ALL_PROVIDERS.find((x) => x.id === cfg!.provider)!
    who.textContent = `${p.name.replace(/ \(.*$/, '')} · ${modelOf(cfg) || (cfg.provider === 'claudecode' ? 'abonnement' : '?')}`
    const why = missing(cfg)
    warn.hidden = !why
    warn.innerHTML = ''
    if (why) { const b = h('button', { class: 'btn small', textContent: 'Réglages' }); b.onclick = () => gear.click(); warn.append(why + ' ', b) }
    const sel = hasSel()
    ;(scope.querySelector('[value=sel]') as HTMLOptionElement).disabled = !sel
    if (!act.scope) scope.value = sel ? 'sel' : 'note'
    else scope.value = act.scope
    if (scope.value === 'sel' && !sel) scope.value = 'note'
    paint()
  }
  ;(el as HTMLElement & { refresh(): void }).refresh = () => void refresh()

  // ---- génération
  let ctrl: AbortController | null = null
  const busy = (on: boolean, btn: HTMLButtonElement, label: string) => { go.disabled = qGo.disabled = on; stop.hidden = !on; btn.textContent = on ? 'L’IA rédige…' : label; live.hidden = !on }
  stop.onclick = () => ctrl?.abort()

  go.onclick = async () => {
    if (!app.current || !cfg) { toast('Ouvre une note d’abord'); return }
    if (missing(cfg)) { gear.click(); return }
    if (act.id === 'libre' && !extra.value.trim()) { toast('Écris ta demande d’abord'); extra.focus(); return }
    app.commitEditor()
    const ed = app.editor
    const noteId = app.current.id
    const snap = ed.state.doc
    const sc = scope.value as Scope
    const { from, to } = ed.state.selection
    const objs: Objs = { list: [] }
    const full = snap.toJSON().content as JSONContent[]
    const slimAll = slimNodes(full, objs)
    let html = toHtml(slimAll), cut = false
    if (html.length > NOTE_MAX) { html = html.slice(0, NOTE_MAX); cut = true }
    const title = app.current.title || '(sans titre)'
    let p = `Note : « ${title} »\n\nDemande : ${act.prompt || extra.value.trim()}`
    if (act.prompt && extra.value.trim()) p += `\nPrécisions : ${extra.value.trim()}`
    let selObjs: Objs | null = null, selSlim: JSONContent[] = []
    if (sc === 'sel') {
      selObjs = { list: [] }
      selSlim = slimNodes(snap.slice(from, to).content.toJSON() as JSONContent[] ?? [], selObjs)
      const sh = toHtml(selSlim.some((n) => n.type === 'text') ? [{ type: 'paragraph', content: selSlim }] : selSlim)
      p += `\n\nContexte (note complète, pour information) :\n${html.slice(0, 20000)}\n\nTEXTE À TRAITER (sélection ; renvoie seulement sa nouvelle version) :\n${sh}`
    } else if (sc === 'note') {
      p += `\n\nCONTENU DE LA NOTE À TRAITER (renvoie la note entière ; recopie à l’identique les passages que tu ne modifies pas, dans le même ordre) :\n${html}`
      if (cut) p += '\n\n(La note est trop longue : elle s’arrête ici. Ne traite que ce passage.)'
    } else p += `\n\nContexte (note actuelle, pour information) :\n${html.slice(0, 20000)}\n\nProduis un NOUVEAU contenu à insérer dans la note.`
    const lg = legend(sc === 'sel' ? selObjs! : objs)
    if (lg) p += `\n\nObjets de la note :\n${lg}`
    let images: Img[] = []
    if (withImg.checked) {
      live.hidden = false; live.textContent = 'Préparation des images…'
      const r = await noteImages(sc === 'sel' ? selObjs! : objs)
      images = r.imgs
      if (images.length) p += `\n\nImages jointes, dans l’ordre : ${r.names.join(', ')}.`
      else toast('Aucune image dans ' + (sc === 'sel' ? 'la sélection' : 'la note'))
    }
    out.innerHTML = ''
    ctrl = new AbortController()
    busy(true, go, 'Générer')
    live.textContent = '…'
    try {
      const text = await ask(cfg, { system: SYSTEM, messages: [{ role: 'user', text: p, images }], signal: ctrl.signal, onText: (s) => { live.textContent = s.slice(-600) } })
      const replaced = new Set<number>()
      const target = sc === 'sel' ? selObjs! : objs
      const built = await buildSchemas(text, target, replaced)
      if (built.errors.length) toast(built.errors.join(' · '))
      const answer = parseAnswer(built.text)
      if (!answer.length) { out.append(h('p', { class: 'muted', textContent: 'Réponse vide.' })); return }
      const stillThere = () => app.current?.id === noteId && app.editor.state.doc.eq(snap)
      if (sc === 'note') showHunks(diff(slimAll, answer, objs, cut).map((hk) => ({ ...hk, lost: hk.lost.filter((o) => !replacedObj(o, objs, replaced)) })), full, slimAll, objs, stillThere)
      else showInsert(answer, target, sc, from, to, stillThere, replaced)
    } catch (e) {
      out.append(h('div', { class: 'callout warn', textContent: e instanceof AiError ? e.message : 'Erreur : ' + (e instanceof Error ? e.message : e) }))
    } finally { busy(false, go, 'Générer'); ctrl = null }
  }

  const replacedObj = (o: JSONContent, objs: Objs, rep: Set<number>) => [...rep].some((n) => JSON.stringify(objs.list[n - 1]) === JSON.stringify(o))

  function showHunks(hunks: Hunk[], full: JSONContent[], slim: JSONContent[], objs: Objs, stillThere: () => boolean) {
    if (!hunks.length) { out.append(h('p', { class: 'muted', textContent: 'L’IA n’a proposé aucun changement.' })); return }
    const nLost = hunks.reduce((s, x) => s + x.lost.length, 0)
    const keep = h('input', { type: 'checkbox', checked: true })
    const apply = h('button', { class: 'btn primary', textContent: 'Appliquer' })
    const all = h('button', { class: 'btn small', textContent: 'Tout cocher' })
    const none = h('button', { class: 'btn small', textContent: 'Tout décocher' })
    const boxes: HTMLInputElement[] = []
    out.append(h('div', { class: 'ai-sum' }, h('b', { textContent: `${hunks.length} changement${hunks.length > 1 ? 's' : ''} proposé${hunks.length > 1 ? 's' : ''}` }), '. Coche ceux à garder : le reste de la note ne bouge pas. ', all, none))
    if (nLost) out.append(h('label', { class: 'ai-check' }, keep, ` Garder les ${nLost} image(s) ou objet(s) que l’IA a oubliés (remis à la fin du passage)`))
    hunks.forEach((hk, k) => {
      const cb = h('input', { type: 'checkbox', checked: hk.on })
      boxes.push(cb)
      const kind = hk.old.length && hk.nw.length ? '✏ Modifié' : hk.nw.length ? '＋ Ajouté' : '✕ Supprimé'
      const box = h('div', { class: 'ai-hunk' + (hk.on ? ' on' : '') }, h('label', { class: 'ai-hh' }, cb, ` ${kind}`, hk.lost.length ? h('small', { textContent: ` · 🖼 ${hk.lost.length} objet(s) absent(s) de la réponse` }) : ''))
      if (hk.old.length) box.append(h('div', { class: 'ai-old', innerHTML: previewHtml(hk.old.map((i) => slim[i]), objs) }))
      if (hk.nw.length) box.append(h('div', { class: 'ai-new', innerHTML: previewHtml(hk.nwSlim, objs) }))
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

  function showInsert(answer: JSONContent[], objs: Objs, sc: Scope, from: number, to: number, stillThere: () => boolean, replaced: Set<number>) {
    out.append(h('div', { class: 'ai-new ai-prev', innerHTML: previewHtml(answer, objs) }))
    const used = new Set<number>()
    const nodes = restore(answer, objs, used)
    // sélection : les objets oubliés sont remis à la fin
    let lost = 0
    if (sc === 'sel') objs.list.forEach((o, i) => { if (!used.has(i + 1) && !replaced.has(i + 1)) { lost++; nodes.push(o.type === 'pdfAttachment' || o.type === 'noteLink' ? { type: 'paragraph', content: [o] } : o) } })
    if (lost) out.append(h('p', { class: 'muted', textContent: `${lost} image(s) ou objet(s) oubliés par l’IA : remis à la fin.` }))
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
      const $t = ed.state.doc.resolve(Math.min(to, ed.state.doc.content.size))
      const at = sc === 'sel' ? ($t.depth >= 1 ? $t.after(1) : to) : ed.state.selection.to
      ed.chain().focus().insertContentAt(Math.min(at, ed.state.doc.content.size), nodes).run()
      toast('Inséré (Ctrl+Z pour annuler)'); out.innerHTML = ''
    }
    btns.push(ins)
    const top = h('button', { class: 'btn', textContent: 'Insérer en haut' })
    top.onclick = () => { if (!app.canEdit()) { toast('Ouvre une note modifiable'); return } ed.chain().focus().insertContentAt(0, nodes).run(); toast('Inséré en haut de la note'); out.innerHTML = '' }
    if (sc === 'new') btns.push(top)
    out.append(h('div', { class: 'ai-row' }, ...btns))
  }

  // ---- questions à mes notes
  let convo: Msg[] = []
  let refs: Objs = { list: [] }
  const refIdx = new Map<string, number>()
  qNew.onclick = () => { convo = []; refs = { list: [] }; refIdx.clear(); qLog.innerHTML = ''; qIn.focus() }
  qIn.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); qGo.click() } }
  qGo.onclick = async () => {
    const q = qIn.value.trim()
    if (!q || !cfg) return
    if (missing(cfg)) { gear.click(); return }
    app.commitEditor()
    qIn.value = ''
    qLog.append(h('div', { class: 'ai-q', textContent: q }))
    const look = h('div', { class: 'ai-kw muted', textContent: '🔎 Recherche dans tes notes…' })
    const ans = h('div', { class: 'ai-a', textContent: '…' })
    qLog.append(look, ans)
    ctrl = new AbortController()
    busy(true, qGo, 'Demander')
    try {
      // 1. l'IA reformule la question en mots-clés (synonymes, sigles, fautes corrigées) ; sans réponse, on cherche avec la question seule
      const prev = convo.filter((m) => m.role === 'user').at(-1)?.text.match(/^Question : (.*)$/m)?.[1]
      const extra = await expandQuery(cfg, q, prev, ctrl.signal)
      // 2. les notes et passages les plus proches
      const active = [...app.store.notes.values()].filter((n) => !n.trashed)
      app.search.sync([...app.store.notes.values()])
      await passages.sync(active, (id) => app.search.text(id), (id) => tagsOf(app.search.text(id)))
      const found = passages.find(q, { extra })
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
      look.textContent = `🔎 Mots cherchés : ${[...keywords(q), ...extra].filter((w, i, a) => a.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i).join(', ') || q}`
      let ctx = '', budget = 60_000
      for (const id of ids) {
        const n = app.store.get(id)
        if (!n) continue
        if (!refIdx.has(id)) { refs.list.push({ type: 'noteLink', attrs: { id, title: n.title || 'Sans titre' } }); refIdx.set(id, refs.list.length) }
        const max = Math.min(near.has(id) ? 2500 : 8000, budget)
        const t = excerpt(app.search.text(id), partsOf.get(id) ?? [], max)
        budget -= t.length
        const tag = id === app.current?.id ? ' — note ouverte' : near.has(id) ? ' — même dossier que la note la plus proche' : ''
        ctx += `\n\n### [lien:${refIdx.get(id)}] « ${n.title || 'Sans titre'} » (dossier ${n.folder})${tag}\n${t}`
        if (budget <= 0) break
      }
      const userText = `Question : ${q}\n\nExtraits de mes notes :${ctx || '\n(aucune note ne semble en parler)'}`
      const text = await ask(cfg, { system: SYSTEM_ASK, messages: [...convo, { role: 'user', text: userText }], signal: ctrl.signal, onText: (s) => { ans.textContent = s.replace(/<[^>]+>/g, ' ') } })
      convo.push({ role: 'user', text: userText }, { role: 'assistant', text })
      const blocks = parseAnswer(text)
      ans.innerHTML = previewHtml(blocks, { list: [] })
      // [lien:N] → liens cliquables vers les notes
      ans.innerHTML = ans.innerHTML.replace(/<span class="ai-chip">❔ lien:(\d+)<\/span>/g, (_m, n) => {
        const r = refs.list[+n - 1]
        return r ? `<a class="ai-ref" data-id="${String(r.attrs!.id).replace(/"/g, '')}">📝 ${String(r.attrs!.title).replace(/[<&]/g, '')}</a>` : ''
      })
      ans.querySelectorAll<HTMLElement>('.ai-ref').forEach((a) => { a.onclick = () => app.open(a.dataset.id!, true) })
      const insert = h('button', { class: 'btn small', textContent: 'Insérer dans la note' })
      insert.onclick = () => {
        if (!app.current || !app.canEdit()) { toast('Ouvre une note modifiable'); return }
        const nodes = restore(blocks, refs, new Set())
        app.editor.chain().focus().insertContentAt(app.editor.state.selection.to, nodes).run()
        toast('Réponse insérée, avec les liens vers tes notes')
      }
      ans.append(h('div', { class: 'ai-row' }, insert))
    } catch (e) {
      ans.textContent = e instanceof AiError ? e.message : 'Erreur : ' + (e instanceof Error ? e.message : e)
      ans.classList.add('err')
    } finally { busy(false, qGo, 'Demander'); ctrl = null; qLog.scrollTop = qLog.scrollHeight }
  }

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
