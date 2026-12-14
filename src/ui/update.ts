/**
 * Trame.exe : nouvelle version ? Vérifiée une fois par jour au démarrage (bandeau discret), ou à la
 * demande dans « Coffre et sécurité ». La mise à jour remplace l'exe sur la clé et relance Trame.
 */
import { h, dialog, toast } from './dom'
import { checkUpdate, installUpdate, type UpdateInfo } from '../platform/desktop'

const LAST = 'trame:maj:last'

interface Host {
  commitEditor(): void
  store: { flush(): Promise<void> }
  sync: { syncNow(): Promise<void> }
  banner(msg: string, kind: 'warn' | 'error', id?: string): HTMLElement
}

async function install(app: Host, info: UpdateInfo) {
  const ok = await dialog({
    title: `Mettre à jour vers Trame ${info.derniere} ?`,
    body: h('div', {},
      h('p', { textContent: `Tu as la version ${info.actuelle}. Trame enregistre tout, range le coffre, remplace Trame.exe sur la clé puis se relance (quelques secondes).` }),
      info.notes ? h('pre', { class: 'muted small', textContent: info.notes.slice(0, 1500) }) : null,
    ),
    ok: 'Mettre à jour',
  })
  if (!ok) return
  toast('Mise à jour : téléchargement…', 60000)
  try {
    app.commitEditor()
    await app.store.flush()
    await app.sync.syncNow()
    await installUpdate(info.url!)
  } catch (e) {
    await dialog({ title: 'Mise à jour impossible', body: String(e) + '. Rien n’a changé : ta version actuelle est intacte.', cancel: false })
  }
}

/** Vérification au démarrage, une fois par jour, sans rien dire s'il n'y a rien. */
export async function dailyUpdateCheck(app: Host) {
  const last = Number(localStorage.getItem(LAST) || 0)
  if (Date.now() - last < 864e5) return
  try {
    const info = await checkUpdate()
    localStorage.setItem(LAST, String(Date.now()))
    if (!info.plusRecente || !info.url) return
    const b = app.banner(`Trame ${info.derniere} est disponible. `, 'warn', 'majBanner')
    b.append(h('button', { class: 'btn small', type: 'button', textContent: 'Mettre à jour', onclick: () => { b.remove(); void install(app, info) } }))
  } catch { /* hors ligne, dépôt privé… : on réessaiera demain */ }
}

/** Bouton « Rechercher une mise à jour ». */
export async function manualUpdateCheck(app: Host) {
  toast('Recherche d’une mise à jour…')
  try {
    const info = await checkUpdate()
    localStorage.setItem(LAST, String(Date.now()))
    if (info.plusRecente && info.url) await install(app, info)
    else toast(`Trame est à jour (version ${info.actuelle}).`)
  } catch (e) {
    toast(String(e), 6000)
  }
}
