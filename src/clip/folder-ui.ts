/** Fenêtres de l'import d'un dossier : choix, résumé avant import, progression (arrêtable), bilan. */
import type { App } from '../ui/app'
import type { Note } from '../model'
import { h, dialog, toast } from '../ui/dom'
import { docxToDoc } from './docs'
import { clipHtml } from './web'
import {
  planImport, Resolver, mdToHtml, htmlToDoc, textToDoc, codeToDoc, groupDoc, groupTitle, makeNote,
  folderName, entryOrigin, baseName, sizeLabel, type Entry, type InFile, type Plan,
} from './folder'
import { isNotionExport, prepareNotion, csvToHtml, parseCsv } from './notion'
import { unzipFiles } from './zip'
import { pdfToDoc, type PdfMode } from './pdf'

/** Ouvre le sélecteur de dossier du système (navigateur et Trame.exe). */
function pickFolder(): Promise<InFile[]> {
  return new Promise((res) => {
    const i = document.createElement('input')
    i.type = 'file'; i.multiple = true
    i.setAttribute('webkitdirectory', ''); i.setAttribute('directory', '')
    i.onchange = () => res([...(i.files ?? [])].map((file) => ({ file, rel: file.webkitRelativePath || file.name })))
    i.addEventListener('cancel', () => res([]))
    i.click()
  })
}

const KIND_LABEL: [keyof Plan['counts'], string][] = [
  ['pdf', 'PDF'], ['word', 'Word'], ['md', 'Markdown'], ['text', 'texte'], ['code', 'script / config'], ['table', 'tableau CSV'], ['html', 'page web'],
  ['image', 'image'], ['video', 'vidéo'], ['other', 'autre fichier'],
]

/** Ouvre le sélecteur de fichier pour un .zip (export Notion, dossier compressé…). */
function pickZip(): Promise<File | null> {
  return new Promise((res) => {
    const i = document.createElement('input')
    i.type = 'file'; i.accept = '.zip,application/zip'
    i.onchange = () => res(i.files?.[0] ?? null)
    i.addEventListener('cancel', () => res(null))
    i.click()
  })
}

/** Importe un .zip comme un dossier (un export Notion y est reconnu). */
export async function openZipImport(app: App) {
  if (app.readOnly) { toast('Lecture seule'); return }
  const zip = await pickZip()
  if (!zip) return
  toast('⏳ Ouverture du .zip…', 60000)
  let files: InFile[]
  try { files = await unzipFiles(zip) } catch (e) {
    await dialog({ title: '📦 Importer un .zip', body: `Impossible d’ouvrir ce .zip : ${e instanceof Error ? e.message : e}`, cancel: false })
    return
  }
  toast('📦 .zip ouvert', 1000)
  await openFolderImport(app, files, zip.name)
}

export async function openFolderImport(app: App, picked?: InFile[], zipName?: string) {
  if (app.readOnly) { toast('Lecture seule'); return }
  let files = picked ?? await pickFolder()
  if (!files.length) {
    if (picked) await dialog({ title: '📦 Importer un .zip', body: 'Ce .zip est vide.', cancel: false })
    return
  }
  // pas de dossier racine (zip à plat) : le nom du zip en tient lieu
  if (zipName && files.some((f) => !f.rel.includes('/'))) files = files.map((f) => ({ ...f, rel: zipName.replace(/\.zip$/i, '') + '/' + f.rel }))
  let notion: { bases: number } | null = null
  if (isNotionExport(files)) { const p = await prepareNotion(files); files = p.files; notion = p }
  const existing = new Set([...app.store.notes.values()].filter((n) => !n.trashed && n.origin).map((n) => n.origin!))
  const plan = planImport(files, existing)
  const title = notion ? '📥 Importer un export Notion' : picked ? '📦 Importer un .zip' : '📁 Importer un dossier'
  const nNotes = plan.singles.length + plan.groups.length
  if (!nNotes) {
    await dialog({ title, body: plan.already ? `Tout ce dossier est déjà importé (${plan.already} fichier(s)). Rien de nouveau.` : 'Je ne trouve aucun fichier à importer dans ce dossier.', cancel: false })
    return
  }

  // ---- résumé avant import
  const counts = KIND_LABEL.filter(([k]) => plan.counts[k]).map(([k, l]) => `${plan.counts[k]} ${l}${plan.counts[k] > 1 && !l.includes('/') ? 's' : ''}`)
  const mode = h('select', { class: 'dlg-in' },
    h('option', { value: 'pages', textContent: 'Pages en images, annotables (texte cherchable)' }),
    h('option', { value: 'text', textContent: 'Texte modifiable (plus léger)' }),
    h('option', { value: 'attach', textContent: 'Pièce jointe seulement (le plus rapide)' }))
  const orig = h('input', { type: 'checkbox' })
  const big = plan.singles.filter((e) => e.kind === 'pdf').reduce((a, e) => a + e.file.size, 0)
  const body = h('div', { class: 'imp-report' },
    h('p', { innerHTML: '' }, h('b', { textContent: plan.root || 'Dossier' }), ` : ${plan.singles.length + plan.groups.reduce((a, g) => a + g.entries.length, 0)} fichier(s) (${sizeLabel(plan.bytes)}), ${plan.folders.length} dossier(s).`),
    h('p', { textContent: counts.join(', ') + '.' }),
    notion ? h('p', { class: 'ok', textContent: `Export Notion reconnu : les identifiants sont retirés des noms, les liens entre pages deviennent des liens entre notes${notion.bases ? `, et ${notion.bases} base(s) de données deviennent des tableaux` : ''}.` }) : null,
    h('ul', { class: 'imp-list' },
      h('li', { textContent: `${nNotes} note(s) seront créées, rangées dans « ${plan.root} » et ses sous-dossiers.` }),
      plan.counts.image + plan.counts.video ? h('li', { textContent: 'Les images et vidéos d\'un dossier vont dans une note « Images » (celles montrées dans un .md restent dans sa note).' }) : null,
      plan.counts.other ? h('li', { textContent: 'Les autres fichiers (.zip, .doc, .xlsx…) vont dans une note « Fichiers », en pièces jointes ouvrables.' }) : null,
      plan.counts.md ? h('li', { textContent: 'Les liens [[ ]] entre fichiers .md deviennent des liens entre notes.' }) : null),
    plan.counts.pdf ? h('div', {}, h('div', { class: 'section-label', textContent: `PDF (${plan.counts.pdf}, ${sizeLabel(big)})` }), mode,
      h('label', { class: 'cm-opt' }, orig, ' Joindre aussi le PDF d’origine (ouvrable d’un clic, prend plus de place)')) : null,
    plan.already ? h('p', { class: 'muted', textContent: `${plan.already} fichier(s) déjà importé(s) : ignorés (pas de doublon).` }) : null,
    plan.skipped.length ? h('div', {}, h('p', { class: 'warn', textContent: `⚠ ${plan.skipped.length} fichier(s) ignoré(s) :` }),
      h('ul', { class: 'imp-list' }, ...plan.skipped.slice(0, 50).map((s) => h('li', { textContent: `${s.rel} — ${s.why}` })), plan.skipped.length > 50 ? h('li', { textContent: '…' }) : null)) : null,
    h('p', { class: 'muted', textContent: 'Tes fichiers ne sont pas modifiés. Tu peux continuer à utiliser Trame pendant l’import, et l’arrêter à tout moment (ce qui est déjà importé reste).' }),
  )
  const ok = await dialog({ title, body, ok: `Importer ${nNotes} note(s)`, wide: true })
  if (!ok) return
  await runImport(app, plan, { mode: (mode.value as PdfMode) || 'pages', withOriginal: orig.checked })
}

async function runImport(app: App, plan: Plan, pdf: { mode: PdfMode; withOriginal: boolean }) {
  app.commitEditor()
  await app.store.flush()

  // ---- progression (petite fenêtre non bloquante, en bas)
  const total = plan.bytes || 1
  let done = 0, stop = false
  const bar = h('progress', { max: total, value: 0, class: 'imp-bar' })
  const what = h('div', { class: 'muted small imp-what', textContent: 'Préparation…' })
  const stopB = h('button', { class: 'btn', textContent: 'Arrêter' })
  const panel = h('div', { class: 'imp-float', role: 'status' }, h('b', { textContent: `📁 Import de « ${plan.root} »` }), bar, what, stopB)
  stopB.onclick = () => { stop = true; stopB.disabled = true; stopB.textContent = 'Arrêt…' }
  document.body.append(panel)
  const step = (bytes: number) => { done += bytes; bar.value = Math.min(total, done) }

  const folders = () => [...new Set([...app.store.folders, ...plan.folders])]
  const r = new Resolver(plan, app.store.active.map((n) => ({ id: n.id, title: n.title })))
  const used = new Map<string, Entry>()
  const errors: { rel: string; why: string }[] = []
  let batch: Note[] = [], made = 0
  const write = async () => {
    if (!batch.length) return
    await app.store.importMany(batch, [], folders())
    made += batch.length
    batch = []
    app.renderSide()
  }

  // les .md d'abord : ils disent quelles images ils montrent
  const singles = [...plan.singles].sort((a, b) => +(b.kind === 'md') - +(a.kind === 'md'))
  try {
    for (const e of singles) {
      if (stop) break
      what.textContent = e.rel
      try {
        const folder = folderName(e.dir)
        let title = baseName(e.name)
        let doc
        if (e.kind === 'pdf') {
          const res = await pdfToDoc(e.file, { ...pdf, stopped: () => stop, onPage: (i, n) => { what.textContent = `${e.rel} — page ${i} / ${n}` } })
          if (stop) break // PDF à moitié converti : pas de note (il sera repris au prochain import)
          doc = res.doc
        } else if (e.kind === 'word') {
          doc = (await docxToDoc(e.file, e.name)).doc
        } else if (e.kind === 'md') {
          const m = await mdToHtml(await e.file.text(), e, r, used)
          doc = await htmlToDoc(m.html, m.images)
        } else if (e.kind === 'html') {
          const c = await clipHtml(await e.file.text(), 'about:blank', {})
          c.doc.content = c.doc.content!.slice(1) // pas d'adresse d'origine : pas d'encadré « Source »
          doc = c.doc
          if (c.title && c.title !== 'about:blank') title = c.title.slice(0, 200)
        } else if (e.kind === 'table') {
          const rowsDir = [...e.dir, title]
          const html = csvToHtml(parseCsv(await e.file.text()), (t) => { const x = r.row(t, rowsDir); return x && { id: x.id, title: baseName(x.name) } })
          doc = html ? await htmlToDoc(html) : textToDoc('')
        } else if (e.kind === 'code') doc = codeToDoc(await e.file.text(), e.name)
        else doc = textToDoc(await e.file.text())
        batch.push(makeNote(e.id, title, folder, doc, entryOrigin(e)))
      } catch (err) {
        errors.push({ rel: e.rel, why: err instanceof Error ? err.message : String(err) })
      }
      step(e.file.size)
      if (batch.length >= 10 || e.kind === 'pdf') await write()
      await new Promise((res) => setTimeout(res, 0))
    }
    for (const g of plan.groups) {
      if (stop) break
      const rest = g.entries.filter((e) => !used.has(e.rel))
      for (const e of g.entries) if (used.has(e.rel)) step(e.file.size)
      if (!rest.length) continue
      what.textContent = `${folderName(g.dir)} — ${g.kind === 'images' ? 'images' : 'fichiers'}`
      try {
        const gg = { ...g, entries: rest }
        const doc = await groupDoc(gg, () => {})
        batch.push(makeNote(g.id, groupTitle(gg), folderName(g.dir), doc, g.origin))
      } catch (err) { errors.push({ rel: folderName(g.dir), why: err instanceof Error ? err.message : String(err) }) }
      for (const e of rest) step(e.file.size)
      if (batch.length >= 10) await write()
      await new Promise((res) => setTimeout(res, 0))
    }
    await write()
  } catch (err) {
    panel.remove()
    await dialog({ title: "L'import s'est arrêté", body: `${err instanceof Error ? err.message : err}. ${made} note(s) déjà importée(s) sont gardées ; relance l'import du même dossier pour reprendre (sans doublon).`, cancel: false })
    return
  }
  panel.remove()
  // ouvre le dossier importé
  if (made) { app.folder = plan.root || app.folder; app.renderSide() }
  const head = stop ? `Import arrêté : ${made} note(s) importée(s). Relance l'import du même dossier pour reprendre (sans doublon).` : `${made} note(s) importée(s) dans « ${plan.root} » ✅`
  if (errors.length) {
    await dialog({ title: '📁 Import terminé', wide: true, cancel: false, body: h('div', { class: 'imp-report' }, h('p', { textContent: head }), h('p', { class: 'warn', textContent: `⚠ ${errors.length} fichier(s) non importé(s) :` }),
      h('ul', { class: 'imp-list' }, ...errors.slice(0, 100).map((x) => h('li', { textContent: `${x.rel} — ${x.why}` })))) })
  } else toast(head, 6000)
}
