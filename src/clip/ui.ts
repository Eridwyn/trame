/** Fenêtre « Capturer » (page web, Word, PDF) et réception du favori « Envoyer à Trame ». */
import type { App } from '../ui/app'
import type { JSONContent } from '@tiptap/core'
import { h, toast, dialog } from '../ui/dom'
import { pickFiles, importPdf } from '../editor/editor'
import { clipUrl, clipHtml, hasRelay, relayImage, type Clip } from './web'
import { docxToDoc } from './docs'
import { openFolderImport, openZipImport } from './folder-ui'

export const CLIP_FOLDER = 'Web'

async function newNote(app: App, title: string, doc: JSONContent, folder = CLIP_FOLDER) {
  if (!app.store.folders.includes(folder)) await app.store.setFolders([...app.store.folders, folder])
  app.commitEditor()
  const n = app.store.create(folder, title, doc)
  await app.store.flush()
  app.renderSide()
  app.open(n.id)
  return n
}

const report = (c: Clip) => c.images.failed ? ` (${c.images.failed} image${c.images.failed > 1 ? 's' : ''} non récupérée${c.images.failed > 1 ? 's' : ''}, remplacée${c.images.failed > 1 ? 's' : ''} par un lien)` : ''

export async function openClipper(app: App) {
  if (app.readOnly) { toast('Lecture seule'); return }
  const relay = await hasRelay()
  const url = h('input', { class: 'dlg-in', type: 'url', placeholder: 'https://… colle l’adresse d’une page', spellcheck: false })
  const go = h('button', { class: 'btn primary', textContent: '📥 Capturer', disabled: !relay })
  const status = h('p', { class: 'muted small', textContent: relay ? 'La page devient une note normale (modifiable, annotable), rangée dans le dossier « Web ». Images comprises, lisible hors ligne.' : '⚠ La capture par adresse passe par le petit serveur de Trame (Lancer-Trame.cmd) : il n’est pas joignable ici.' })
  const paste = h('div', { class: 'clip-paste', contentEditable: 'true', role: 'textbox', 'aria-label': 'Coller une page' } as Partial<HTMLDivElement>)
  paste.dataset.ph = 'Clique ici puis Ctrl+V : colle une page ou un passage copié dans ton navigateur (Ctrl+A puis Ctrl+C sur la page).'
  paste.onpaste = (e) => {
    e.preventDefault()
    const html = e.clipboardData?.getData('text/html') || ''
    const text = e.clipboardData?.getData('text/plain') || ''
    if (!html && !text) return
    void fromPaste(html || text.split(/\n{2,}/).map((p) => `<p>${p.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!).replace(/\n/g, '<br>')}</p>`).join(''))
  }
  const fromPaste = async (html: string) => {
    let u = url.value.trim()
    if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u
    paste.textContent = '⏳ Import…'
    try {
      const c = await clipHtml(html, u || 'about:blank', { title: '', selection: html, getImage: relay ? relayImage : undefined })
      if (!u) c.doc.content = c.doc.content!.slice(1) // pas de source connue : pas d'encadré « Source »
      done()
      const first = new DOMParser().parseFromString(html, 'text/html').querySelector('h1,h2,title')?.textContent?.trim()
      const title = first?.slice(0, 200) || 'Page collée'
      const k = u ? 1 : 0, h1 = c.doc.content![k] // titre déjà dans le champ titre : pas de doublon dans le texte
      if (h1?.type === 'heading' && (h1.content || []).map((n) => n.text || '').join('').trim() === title) c.doc.content!.splice(k, 1)
      await newNote(app, title, c.doc)
      toast('Page collée ✅' + report(c), 6000)
    } catch (e) { paste.textContent = ''; status.textContent = '⚠ Collage impossible : ' + (e instanceof Error ? e.message : e) }
  }
  const word = h('button', { class: 'btn', textContent: '📝 Document Word (.docx)' })
  const pdf = h('button', { class: 'btn', textContent: '📄 PDF' })
  const dir = h('button', { class: 'btn', textContent: '📁 Un dossier entier' })
  const zip = h('button', { class: 'btn', textContent: '📦 Un .zip (export Notion…)' })
  const close = h('button', { class: 'btn', textContent: 'Fermer' })
  const box = h('div', { class: 'dlg wide clipper', role: 'dialog' },
    h('h3', { textContent: '📥 Capturer' }),
    h('div', { class: 'section-label', textContent: 'Une page web' }), h('div', { class: 'clip-row' }, url, go), status,
    h('div', { class: 'section-label', textContent: 'Ou coller une page' }), paste,
    h('p', { class: 'muted small', textContent: 'Pour les sites qui bloquent la capture : la mise en forme et les images sont gardées. Si tu as mis l’adresse au-dessus, elle est notée comme source.' }),
    h('div', { class: 'section-label', textContent: 'Un document' }), h('div', { class: 'clip-row' }, word, pdf, dir, zip),
    h('p', { class: 'muted small', textContent: 'Word : texte, titres, listes, tableaux et images deviennent modifiables. PDF : texte modifiable, ou pages en images à annoter. Dossier : tout son contenu, sous-dossiers compris, avec un résumé avant l’import.' }),
    h('p', { class: 'muted small', textContent: 'Notion : Paramètres › Général › Exporter « Contenu de l’espace de travail », format « Markdown et CSV », puis choisis ici le .zip reçu (ou son dossier décompressé). Noms, liens entre pages et bases de données sont remis au propre. Pages privées absentes de l’export ? Exporte-les depuis le menu ⋯ de la page › Exporter, en incluant les sous-pages.' }),
    h('div', { class: 'dlg-btns' }, close))
  const ov = h('div', { class: 'overlay' }, box)
  const done = () => ov.remove()
  close.onclick = done
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) done() })
  ov.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.querySelectorAll('.overlay')[document.querySelectorAll('.overlay').length - 1] === ov) done(); if (e.key === 'Enter' && document.activeElement === url) go.click() })
  document.body.append(ov)
  url.focus()

  go.onclick = async () => {
    let u = url.value.trim()
    if (!u) { url.focus(); return }
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u
    go.disabled = true; go.textContent = '⏳ Capture…'
    try {
      const c = await clipUrl(u)
      done()
      await newNote(app, c.title, c.doc)
      toast('Page capturée ✅' + report(c), 6000)
    } catch (e) {
      status.textContent = '⚠ Capture impossible : ' + (e instanceof Error ? e.message : e)
    } finally { go.disabled = false; go.textContent = '📥 Capturer' }
  }
  word.onclick = async () => {
    const [f] = await pickFiles('.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', false)
    if (!f) return
    try {
      const r = await docxToDoc(f, f.name)
      done()
      await newNote(app, r.title, r.doc, app.current?.folder ?? CLIP_FOLDER)
      toast('Document Word importé ✅' + (r.warnings ? ` (${r.warnings} mise(s) en forme simplifiée(s))` : ''))
    } catch (e) { await dialog({ title: 'Import Word impossible', body: String(e instanceof Error ? e.message : e), cancel: false }) }
  }
  dir.onclick = () => { done(); void openFolderImport(app) }
  zip.onclick = () => { done(); void openZipImport(app) }
  pdf.onclick = async () => {
    const [f] = await pickFiles('application/pdf,.pdf', false)
    if (!f) return
    done()
    await newNote(app, f.name.replace(/\.pdf$/i, ''), { type: 'doc', content: [{ type: 'paragraph' }] }, app.current?.folder ?? CLIP_FOLDER)
    await importPdf(app.editor, f)
  }
}

// ---------------------------------------------------------------- réception d'une capture (#clip) — le favori lui-même est mis de côté pour l'instant
/*
 * Le favori ouvre Trame (#clip) puis lui envoie la page par postMessage. Souvent, Trame est déjà
 * ouverte dans un autre onglet (qui seul a le droit d'écrire) : l'onglet ouvert par le favori lui
 * passe alors la page (BroadcastChannel, même adresse seulement) et se referme, sans même demander
 * le mot de passe. Rien n'est créé sans confirmation dans l'onglet Trame.
 */
export interface ClipMsg { trame: 'clip'; url: string; title: string; html: string; sel: string }
const isClipMsg = (d: unknown): d is ClipMsg => !!d && typeof d === 'object' && (d as ClipMsg).trame === 'clip' && typeof (d as ClipMsg).html === 'string' && typeof (d as ClipMsg).url === 'string'
export type Pending = { kind: 'page'; msg: ClipMsg } | { kind: 'url'; url: string }
const CHANNEL = 'trame-clip'

/** Au chargement, AVANT d'ouvrir le coffre : récupère ce que le favori envoie (ou null). */
export async function takeEarlyClip(): Promise<Pending | null> {
  const hash = location.hash
  if (!hash.startsWith('#clip')) return null
  history.replaceState(null, '', location.pathname + location.search)
  const m = /^#clip=(.+)$/.exec(hash)
  let url: string | null = null
  try { url = m ? decodeURIComponent(m[1]) : null } catch { /* abîmé */ }
  const byUrl: Pending | null = url && /^https?:\/\//i.test(url) ? { kind: 'url', url } : null
  const opener = window.opener as Window | null
  // pas de lien avec l'onglet d'origine (site qui le coupe, ou favori ouvert dans le même onglet) : par l'adresse
  if (!opener) return byUrl
  return new Promise((res) => {
    const t = setTimeout(() => { removeEventListener('message', on); res(byUrl) }, 4000)
    const on = (e: MessageEvent) => {
      if (e.source !== opener || !isClipMsg(e.data)) return
      clearTimeout(t); removeEventListener('message', on); res({ kind: 'page', msg: e.data })
    }
    addEventListener('message', on)
    try { opener.postMessage({ trame: 'clip-ready' }, '*') } catch { /* onglet d'origine fermé */ } // seule information envoyée : « prêt »
  })
}

/** Passe la capture à l'onglet Trame déjà ouvert. true = il l'a prise. */
export function handToOpenTab(p: Pending): Promise<boolean> {
  if (typeof BroadcastChannel === 'undefined') return Promise.resolve(false)
  const ch = new BroadcastChannel(CHANNEL)
  const id = Math.random().toString(36).slice(2)
  return new Promise((res) => {
    const t = setTimeout(() => { ch.close(); res(false) }, 1500)
    ch.onmessage = (e) => { if (e.data?.type === 'ack' && e.data.id === id) { clearTimeout(t); ch.close(); res(true) } }
    ch.postMessage({ type: 'clip', id, p })
  })
}

/** Affiché dans l'onglet du favori quand la page est partie dans l'onglet Trame. */
export function showHandedOff() {
  document.body.innerHTML = '<div class="fatal"><h2>📥 Envoyé à Trame ✓</h2><p>Confirme la capture dans ton onglet Trame. Tu peux fermer celui-ci.</p></div>'
  setTimeout(() => window.close(), 1200)
}

/** Dans l'onglet Trame (celui qui écrit) : traite une capture reçue au démarrage ou d'un autre onglet. */
export function watchClips(app: App, early: Pending | null) {
  window.name = 'trame' // le favori vise cet onglet quand le navigateur le permet
  const handle = async (p: Pending) => {
    // coffre verrouillé : on attend qu'il soit rouvert
    while (document.getElementById('lockScreen')) await new Promise((r) => setTimeout(r, 1000))
    if (p.kind === 'url') await fromUrl(app, p.url); else await fromPage(app, p.msg)
  }
  if (early) void handle(early)
  if (typeof BroadcastChannel !== 'undefined') {
    const ch = new BroadcastChannel(CHANNEL)
    ch.onmessage = (e) => {
      const p = e.data?.p as Pending | undefined
      if (e.data?.type !== 'clip' || !p || (p.kind === 'page' ? !isClipMsg(p.msg) : typeof p.url !== 'string')) return
      ch.postMessage({ type: 'ack', id: e.data.id })
      window.focus()
      void handle(p)
    }
  }
  // même onglet : le favori a juste changé l'adresse (#clip=…)
  addEventListener('hashchange', () => { void takeEarlyClip().then((p) => { if (p) void handle(p) }) })
}

async function fromUrl(app: App, u: string) {
  if (!/^https?:\/\//i.test(u)) return
  if (!(await dialog({ title: '📥 Capturer cette page ?', body: u, ok: 'Capturer' }))) return
  try { const c = await clipUrl(u); await newNote(app, c.title, c.doc); toast('Page capturée ✅' + report(c), 6000) } catch (e) { toast('Capture impossible : ' + (e instanceof Error ? e.message : e), 6000) }
}

async function fromPage(app: App, m: ClipMsg) {
  const onlySel = h('input', { type: 'checkbox', checked: !!m.sel })
  const body = h('div', {}, h('p', {}, h('b', { textContent: m.title || m.url })), h('p', { class: 'muted small', textContent: m.url }),
    m.sel ? h('label', { class: 'cm-opt' }, onlySel, ' Seulement le passage sélectionné') : null)
  if (!(await dialog({ title: '📥 Capturer cette page ?', body, ok: 'Capturer' }))) return
  const relay = await hasRelay()
  try {
    const c = await clipHtml(m.html, m.url, { title: m.title, selection: onlySel.checked ? m.sel : undefined, getImage: relay ? relayImage : undefined })
    await newNote(app, c.title, c.doc)
    toast('Page capturée ✅' + report(c), 6000)
  } catch (e) { toast('Capture impossible : ' + (e instanceof Error ? e.message : e), 6000) }
}
