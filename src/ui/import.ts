import type { App } from './app'
import { critical, setCritical } from './critical'
import { savingWindow, type SavingUi } from './saving'
import { isDesktop, openBackupFile, type SaveTarget } from '../platform/desktop'
import { convertBackup, isLegacyBackup, type NoteReport } from '../migration/legacy'
import { pickFiles } from '../editor/editor'
import { h, dialog, toast, modal } from './dom'
import * as db from '../store/db'
import { importPackage } from '../share/ui'
import { isPackage } from '../share/package'
import { isTrameBackup, restoreBackup, makeZipBackup, writeBackup, openZipBackup, downloadBlob, type ZipBackup } from '../store/backup'

const tooBig = () => dialog({ title: 'Fichier trop gros pour ce navigateur', body: 'Ce fichier n’a pas pu être lu : il est peut-être trop gros pour être ouvert en une fois ici, ou il a été déplacé. Vérifie qu’il est toujours là, puis essaie un autre navigateur récent (Firefox par exemple) ou un appareil avec plus de mémoire.', cancel: false })

/** Import de la sauvegarde JSON de l'ancien carnet, avec rapport de contrôle avant d'écrire quoi que ce soit. */
export async function openImport(app: App) {
  if (!app.roomToWrite()) return // stockage plein : rien de nouveau n'est écrit
  const [file] = await pickFiles('.json,application/json,.zip,application/zip,.trame', false)
  if (!file) return
  if (/\.trame$/i.test(file.name) || (await isPackage(file))) return importPackage(app, file)
  if (/\.zip$/i.test(file.name) || file.type.includes('zip')) return restoreZip(app, file)
  let data: unknown, text: string
  try { text = await file.text() } catch { await tooBig(); return }
  try { data = JSON.parse(text) } catch { await dialog({ title: 'Fichier illisible', body: "Ce fichier n'est pas une sauvegarde JSON valide.", cancel: false }); return }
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

const aborted = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

/** « Enregistrer sous » : fenêtre de Windows (Trame.exe) ou du navigateur (Chrome, Edge, Vivaldi). 'none' : il n'y en a pas ici. */
async function pickBackupFile(name: string): Promise<SaveTarget | null | 'none'> {
  if (isDesktop()) return openBackupFile(name)
  if (!('showSaveFilePicker' in window)) return 'none'
  const pick = (window as unknown as { showSaveFilePicker(o: object): Promise<FileSystemFileHandle> }).showSaveFilePicker
  let fh: FileSystemFileHandle
  try { fh = await pick.call(window, { id: 'trame-sauvegarde', suggestedName: name, types: [{ description: 'Sauvegarde Trame', accept: { 'application/zip': ['.zip'] } }] }) } catch (e) {
    if (aborted(e)) return null
    throw e
  }
  const w = await fh.createWritable()
  // le navigateur écrit à côté : le fichier choisi n'est remplacé qu'à close()
  return { where: `« ${fh.name} »`, write: (b) => w.write(b), finish: () => w.close(), abort: () => w.abort().catch(() => undefined) }
}

let backingUp = false
/**
 * Sauvegarde complète de Trame : le coffre chiffré, dans un .zip. 0.3.13 : on choisit d'abord où la ranger (la
 * fenêtre s'ouvre tout de suite), puis elle s'écrit morceau par morceau avec l'avancement à l'écran.
 */
export async function exportBackup(app: App) {
  if (backingUp) return
  // pendant « Changer toutes les clés », une sauvegarde mélangerait l'avant et l'après : on attend la fin
  if (critical()) { toast('Changement des clés en cours : fais ta sauvegarde juste après, elle s’ouvrira avec les nouvelles clés.', 7000); return }
  backingUp = true
  let target: SaveTarget | null | 'none' = null
  let ui: SavingUi | null = null
  try {
    const d = new Date(), two = (n: number) => String(n).padStart(2, '0')
    const name = `trame-sauvegarde-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.zip`
    target = await pickBackupFile(name)
    if (!target) return // annulé
    setCritical('💾 Sauvegarde en cours : attends la fin, ou annule-la, avant de fermer Trame.')
    ui = savingWindow()
    app.commitEditor()
    await app.store.flush()
    let bytes: number
    if (target === 'none') {
      const zip = await makeZipBackup(app.vault, { progress: ui.progress, signal: ui.signal })
      bytes = zip.size
      downloadBlob(name, zip)
    } else {
      bytes = await writeBackup(app.vault, target.write, { progress: ui.progress, signal: ui.signal })
      ui.finishing()
      await target.finish(bytes)
    }
    const where = target === 'none' ? null : target.where
    target = null // écrit en entier : plus rien à effacer
    try { localStorage.setItem('trame-last-export', String(Date.now())) } catch { /* stockage plein : la sauvegarde, elle, est faite */ }
    app.home.refreshState() // « Sauvegarde » de la carte État
    await ui.done()
    const size = `${(bytes / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`
    toast(where
      ? `Sauvegarde chiffrée enregistrée (${size}) 💾 dans ${where}. Il faudra ton mot de passe pour la rouvrir.`
      : `Sauvegarde chiffrée téléchargée (${size}) 💾 dans ton dossier Téléchargements. Il faudra ton mot de passe pour la rouvrir.`, 9000)
  } catch (e) {
    if (target && target !== 'none') await target.abort()
    ui?.close()
    if (aborted(e)) { toast('Sauvegarde annulée : aucun fichier n’a été enregistré.'); return }
    await dialog({ title: 'Sauvegarde non enregistrée', body: `${e instanceof Error ? e.message : e}. Rien n’a changé dans ton coffre : réessaie, ou choisis un autre dossier.`, cancel: false })
  } finally {
    ui?.close()
    if (ui) setCritical(null)
    backingUp = false
  }
}

/**
 * Restaure une sauvegarde .zip (de ce coffre, ou d'un autre avec son mot de passe). 0.3.13 : lue morceau par
 * morceau, avec l'avancement à l'écran ; on peut l'arrêter, ce qui est déjà ajouté reste.
 */
async function restoreZip(app: App, file: File) {
  if (backingUp) return
  if (critical()) { toast('Changement des clés en cours : restaure ta sauvegarde juste après.', 7000); return }
  let r: ZipBackup | 'need-secret' | 'bad-secret'
  try {
    r = await openZipBackup(file, app.vault)
    while (r === 'need-secret' || r === 'bad-secret') {
      const secret = await dialog({
        title: 'Sauvegarde d’un autre coffre',
        body: r === 'bad-secret' ? 'Mot de passe (ou clé de secours) incorrect. Réessaie.' : 'Cette sauvegarde a été faite avec un autre mot de passe (autre PC, ou avant un changement). Saisis le mot de passe de cette sauvegarde, ou sa clé de secours.',
        input: '', placeholder: 'Mot de passe de la sauvegarde', password: true, ok: 'Ouvrir',
      })
      if (secret === null) return
      r = await openZipBackup(file, app.vault, secret)
    }
  } catch (e) { await dialog({ title: 'Sauvegarde illisible', body: whyUnread(e), cancel: false }); return }
  const ok = await dialog({ title: 'Restaurer une sauvegarde Trame', body: `${r.notes} note(s), ${r.assets} fichier(s) joint(s). Les notes plus récentes déjà présentes sont gardées ; rien n'est supprimé.`, ok: 'Restaurer' })
  if (!ok) return
  backingUp = true
  setCritical('↩ Restauration en cours : attends la fin, ou arrête-la, avant de fermer Trame.')
  const ui = savingWindow('restore')
  let done: { rejected: string[] } | null = null, failed: unknown = null
  try {
    app.commitEditor()
    await app.store.flush()
    const backup = r
    // synchro en pause : elle ne voit que le résultat, et son ménage n'efface pas une image arrivée avant sa note
    done = await app.sync.paused(() => backup.restore({ progress: ui.progress, signal: ui.signal }))
  } catch (e) { failed = e }
  try {
    await app.refreshAfterSync(app.current ? [app.current.id] : [], true) // même arrêtée : montre ce qui a été ajouté
    if (done) await ui.done()
  } catch (e) { failed ??= e } finally {
    ui.close(); setCritical(null)
    backingUp = false
  }
  if (failed && aborted(failed)) { toast('Restauration arrêtée : ce qui a déjà été ajouté est gardé, rien n’a été supprimé. Relance-la pour finir, sans doublon.', 9000); return }
  if (failed) { await dialog({ title: 'Restauration incomplète', body: `${whyUnread(failed)} Rien n’a été supprimé, et ce qui a déjà été ajouté est gardé. Tu peux la relancer : elle finira sans rien mettre en double.`, cancel: false }); return }
  const bad = done!.rejected.length
  if (!bad) { toast('Sauvegarde restaurée ✅'); return }
  const what = ([['n/', 'note(s)'], ['v/', 'ancienne(s) version(s)'], ['a/', 'fichier(s) joint(s)'], ['m/', 'réglage(s)']] as const)
    .map(([d, name]) => [done!.rejected.filter((x) => x.startsWith(d)).length, name] as const).filter(([n]) => n).map(([n, name]) => `${n} ${name}`).join(', ')
  await dialog({ title: '⚠ Sauvegarde restaurée, sauf une partie abîmée', body: `${what} : illisible(s) dans le .zip (fichier abîmé ou modifié), donc ignoré(s). Tout le reste a été restauré. Si tu as une autre sauvegarde, restaure-la aussi : Trame complétera ce qui manque.`, cancel: false })
}

/** Pourquoi un fichier choisi n'a pas pu être lu, en clair (le navigateur ne dit que « NotReadableError »). */
function whyUnread(e: unknown): string {
  if (e instanceof DOMException && (e.name === 'NotReadableError' || e.name === 'NotFoundError')) return 'Le fichier n’a pas pu être lu : il a été déplacé, modifié ou débranché entre-temps (clé USB ?), ou il est sur un disque en ligne pas encore téléchargé.'
  return `${(e instanceof Error ? e.message : String(e)).replace(/\.$/, '')}.`
}
