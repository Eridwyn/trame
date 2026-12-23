import type { App } from './app'
import { critical } from './critical'
import { isDesktop, saveFileAs } from '../platform/desktop'
import { convertBackup, isLegacyBackup, type NoteReport } from '../migration/legacy'
import { pickFiles } from '../editor/editor'
import { h, dialog, toast, modal } from './dom'
import * as db from '../store/db'
import { importPackage } from '../share/ui'
import { isPackage } from '../share/package'
import { isTrameBackup, restoreBackup, makeZipBackup, readZipBackup, restoreVaultContent, downloadBlob } from '../store/backup'

const tooBig = () => dialog({ title: 'Fichier trop gros pour ce navigateur', body: 'Ce fichier n’a pas pu être lu : il est peut-être trop gros pour être ouvert en une fois ici, ou il a été déplacé. Vérifie qu’il est toujours là, puis essaie un autre navigateur récent (Firefox par exemple) ou un appareil avec plus de mémoire.', cancel: false })

/** Import de la sauvegarde JSON de l'ancien carnet, avec rapport de contrôle avant d'écrire quoi que ce soit. */
export async function openImport(app: App) {
  if (!app.roomToWrite()) return // stockage plein : rien de nouveau n'est écrit
  const [file] = await pickFiles('.json,application/json,.zip,application/zip,.trame', false)
  if (!file) return
  let all: ArrayBuffer
  try { all = await file.arrayBuffer() } catch { await tooBig(); return }
  if (/\.trame$/i.test(file.name) || isPackage(all)) return importPackage(app, file)
  if (/\.zip$/i.test(file.name) || file.type.includes('zip')) return restoreZip(app, file)
  let data: unknown
  try { data = JSON.parse(await file.text()) } catch { await dialog({ title: 'Fichier illisible', body: "Ce fichier n'est pas une sauvegarde JSON valide.", cancel: false }); return }
  if (isTrameBackup(data)) {
    const ok = await dialog({ title: 'Restaurer une sauvegarde Trame', body: `${data.notes.length} note(s) du ${new Date(data.saved).toLocaleString('fr-FR')}. Les notes plus récentes déjà présentes sont gardées ; rien n'est supprimé.`, ok: 'Restaurer' })
    if (!ok) return
    app.commitEditor(); await app.store.flush()
    try { await restoreBackup(data) } catch (e) { await dialog({ title: 'Restauration impossible', body: String(e instanceof Error ? e.message : e), cancel: false }); return }
    await app.refreshAfterSync(app.current ? [app.current.id] : [], true); toast('Sauvegarde restaurée ✅') // recharge aussi la note affichée
    return
  }
  if (!isLegacyBackup(data)) { await dialog({ title: 'Fichier non reconnu', body: "Je ne trouve pas de liste de notes dans ce fichier. Choisis la sauvegarde de l'ancien carnet (carnet-tssr-…json ou le fichier de sauvegarde automatique).", cancel: false }); return }

  app.commitEditor()
  await app.store.flush()
  const bar = h('progress', { max: data.notes.length, value: 0, class: 'imp-bar' })
  const info = h('p', { textContent: `Conversion de ${data.notes.length} notes…` })
  const pbox = h('div', { class: 'dlg' }, h('h3', { textContent: "Import de l'ancien carnet" }), info, bar)
  const release = modal(h('div', { class: 'overlay' }, pbox), pbox, () => {}) // pas d'annulation pendant la conversion
  let res
  try {
    res = await convertBackup(data, { existing: app.store.notes, onProgress: (d) => { bar.value = d } })
  } catch (e) {
    release()
    await dialog({ title: 'Conversion impossible', body: String(e instanceof Error ? e.message : e), cancel: false })
    return
  }
  release()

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

/** Télécharge une sauvegarde complète de Trame : le coffre chiffré, dans un .zip. */
export async function exportBackup(app: App) {
  // pendant « Changer toutes les clés », une sauvegarde mélangerait l'avant et l'après : on attend la fin
  if (critical()) { toast('Changement des clés en cours : fais ta sauvegarde juste après, elle s’ouvrira avec les nouvelles clés.', 7000); return }
  app.commitEditor()
  await app.store.flush()
  let zip: Blob
  try { zip = await makeZipBackup(app.vault) } catch (e) { await dialog({ title: 'Sauvegarde impossible', body: String(e instanceof Error ? e.message : e), cancel: false }); return }
  const name = `trame-sauvegarde-${new Date().toISOString().slice(0, 10)}.zip`
  const size = `${(zip.size / 1048576).toFixed(1)} Mo`
  // « Enregistrer sous » : Trame.exe (fenêtre de Windows, dossier retenu), ou navigateur qui le permet
  // (Chrome, Edge, Vivaldi : le navigateur retient le dossier) ; sinon, téléchargement habituel
  let where: string | null = null
  try {
    if (isDesktop()) {
      where = await saveFileAs(name, zip)
      if (!where) return // annulé
    } else if ('showSaveFilePicker' in window) {
      const pick = (window as unknown as { showSaveFilePicker(o: object): Promise<FileSystemFileHandle> }).showSaveFilePicker
      let fh: FileSystemFileHandle
      try { fh = await pick.call(window, { id: 'trame-sauvegarde', suggestedName: name, types: [{ description: 'Sauvegarde Trame', accept: { 'application/zip': ['.zip'] } }] }) } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return // annulé
        throw e
      }
      const w = await fh.createWritable(); await w.write(zip); await w.close()
      where = `« ${fh.name} »`
    }
  } catch (e) {
    await dialog({ title: 'Sauvegarde non enregistrée', body: `${e instanceof Error ? e.message : e}. Rien n’a changé dans ton coffre : réessaie, ou choisis un autre dossier.`, cancel: false })
    return
  }
  if (!where) downloadBlob(name, zip)
  localStorage.setItem('trame-last-export', String(Date.now()))
  toast(where
    ? `Sauvegarde chiffrée enregistrée (${size}) 💾 dans ${where}. Il faudra ton mot de passe pour la rouvrir.`
    : `Sauvegarde chiffrée téléchargée (${size}) 💾 dans ton dossier Téléchargements. Il faudra ton mot de passe pour la rouvrir.`, 9000)
}

/** Restaure une sauvegarde .zip (de ce coffre, ou d'un autre avec son mot de passe). */
async function restoreZip(app: App, file: File) {
  let bytes: ArrayBuffer
  try { bytes = await file.arrayBuffer() } catch { await tooBig(); return }
  let r
  try {
    r = await readZipBackup(bytes, app.vault)
    while (r === 'need-secret' || r === 'bad-secret') {
      const secret = await dialog({
        title: 'Sauvegarde d’un autre coffre',
        body: r === 'bad-secret' ? 'Mot de passe (ou clé de secours) incorrect. Réessaie.' : 'Cette sauvegarde a été faite avec un autre mot de passe (autre PC, ou avant un changement). Saisis le mot de passe de cette sauvegarde, ou sa clé de secours.',
        input: '', placeholder: 'Mot de passe de la sauvegarde', password: true, ok: 'Ouvrir',
      })
      if (secret === null) return
      r = await readZipBackup(bytes, app.vault, secret)
    }
  } catch (e) { await dialog({ title: 'Sauvegarde illisible', body: String(e instanceof Error ? e.message : e), cancel: false }); return }
  const warn = r.rejected.length ? ` ⚠ ${r.rejected.length} fichier(s) abîmé(s) ou modifié(s) dans le .zip : ignorés.` : ''
  const ok = await dialog({ title: 'Restaurer une sauvegarde Trame', body: `${r.notes.length} note(s), ${r.assets.length} fichier(s) joint(s). Les notes plus récentes déjà présentes sont gardées ; rien n'est supprimé.${warn}`, ok: 'Restaurer' })
  if (!ok) return
  app.commitEditor(); await app.store.flush()
  try { await restoreVaultContent(r) } catch (e) { await dialog({ title: 'Restauration impossible', body: String(e instanceof Error ? e.message : e), cancel: false }); return }
  await app.refreshAfterSync(app.current ? [app.current.id] : [], true); toast('Sauvegarde restaurée ✅') // recharge aussi la note affichée
}
