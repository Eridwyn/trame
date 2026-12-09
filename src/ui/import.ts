import type { App } from './app'
import { convertBackup, isLegacyBackup, type NoteReport } from '../migration/legacy'
import { pickFiles } from '../editor/editor'
import { h, dialog, toast } from './dom'
import * as db from '../store/db'
import { isTrameBackup, restoreBackup, makeBackup, download } from '../store/backup'

/** Import de la sauvegarde JSON de l'ancien carnet, avec rapport de contrôle avant d'écrire quoi que ce soit. */
export async function openImport(app: App) {
  const [file] = await pickFiles('.json,application/json', false)
  if (!file) return
  let data: unknown
  try { data = JSON.parse(await file.text()) } catch { await dialog({ title: 'Fichier illisible', body: "Ce fichier n'est pas une sauvegarde JSON valide.", cancel: false }); return }
  if (isTrameBackup(data)) {
    const ok = await dialog({ title: 'Restaurer une sauvegarde Trame', body: `${data.notes.length} note(s) du ${new Date(data.saved).toLocaleString('fr-FR')}. Les notes plus récentes déjà présentes sont gardées ; rien n'est supprimé.`, ok: 'Restaurer' })
    if (!ok) return
    app.commitEditor(); await app.store.flush()
    try { await restoreBackup(data) } catch (e) { await dialog({ title: 'Restauration impossible', body: String(e instanceof Error ? e.message : e), cancel: false }); return }
    await app.store.load(); app.renderSide(); toast('Sauvegarde restaurée ✅')
    return
  }
  if (!isLegacyBackup(data)) { await dialog({ title: 'Fichier non reconnu', body: "Je ne trouve pas de liste de notes dans ce fichier. Choisis la sauvegarde de l'ancien carnet (carnet-tssr-…json ou le fichier de sauvegarde automatique).", cancel: false }); return }

  app.commitEditor()
  await app.store.flush()
  const bar = h('progress', { max: data.notes.length, value: 0, class: 'imp-bar' })
  const info = h('p', { textContent: `Conversion de ${data.notes.length} notes…` })
  const ov = h('div', { class: 'overlay' }, h('div', { class: 'dlg' }, h('h3', { textContent: "Import de l'ancien carnet" }), info, bar))
  document.body.append(ov)
  let res
  try {
    res = await convertBackup(data, { existing: app.store.notes, onProgress: (d) => { bar.value = d } })
  } catch (e) {
    ov.remove()
    await dialog({ title: 'Conversion impossible', body: String(e instanceof Error ? e.message : e), cancel: false })
    return
  }
  ov.remove()

  const bad = res.reports.filter((r) => !r.ok)
  const kept = data.notes.length - (data.deleted?.length ?? 0) - res.notes.length
  const sum = (k: 'images' | 'drawings' | 'tables') => res.reports.reduce((a, r) => a + r.after[k], 0)
  const body = h('div', { class: 'imp-report' },
    h('p', { innerHTML: `<b>${res.notes.length}</b> note(s) prêtes à importer, dans <b>${res.folders.length}</b> dossiers : ${sum('images')} images, ${sum('drawings')} dessins, ${sum('tables')} tableaux, ${res.assets.length} fichiers distincts.` }),
    kept > 0 ? h('p', { textContent: `${kept} note(s) déjà modifiée(s) dans Trame : je les garde telles quelles, et la version de l'ancien carnet va dans leur historique.` }) : null,
    bad.length
      ? h('div', {}, h('p', { class: 'warn', textContent: `⚠ ${bad.length} note(s) avec une différence détectée (rien n'est supprimé de l'ancien carnet) :` }), reportList(bad))
      : h('p', { class: 'ok', textContent: '✓ Contrôle : texte et objets identiques pour toutes les notes.' }),
    h('p', { class: 'muted', textContent: "Ton ancien carnet n'est pas modifié. Tu peux réimporter autant de fois que tu veux." }),
  )
  const ok = await dialog({ title: "Import de l'ancien carnet", body, ok: `Importer ${res.notes.length} note(s)`, wide: true })
  if (!ok) return
  try {
    await app.store.importMany(res.notes, res.versions, res.folders, res.assets)
    await db.put('meta', { at: Date.now(), file: file.name, templates: res.templates, reports: res.reports }, 'legacyImport')
  } catch (e) {
    await dialog({ title: "L'import a échoué", body: `${e instanceof Error ? e.message : e}. Rien n'a été perdu : tes notes Trame et l'ancien carnet sont intacts. Réessaie.`, cancel: false })
    return
  }
  toast(`${res.notes.length} note(s) importée(s) ✅`)
  app.renderSide()
  if (!app.current && res.notes[0]) app.open(res.notes[0].id)
}

function reportList(list: NoteReport[]) {
  const ul = h('ul', { class: 'imp-list' })
  for (const r of list.slice(0, 200)) ul.append(h('li', {}, h('b', { textContent: r.title }), h('ul', {}, ...r.problems.map((p) => h('li', { textContent: p })))))
  return ul
}

/** Télécharge une sauvegarde complète de Trame (un seul fichier). */
export async function exportBackup(app: App) {
  app.commitEditor()
  await app.store.flush()
  const b = await makeBackup()
  download(`trame-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(b))
  localStorage.setItem('trame-last-export', String(Date.now()))
  toast(`Sauvegarde téléchargée (${b.notes.length} notes) 💾`)
}
