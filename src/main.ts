import './styles.css'
import { App } from './ui/app'
import { preloadDrawing, drawingReady, drawingPending } from './drawing/bridge'
import { registerSW } from 'virtual:pwa-register'
import { takeEarlyClip, handToOpenTab, showHandedOff } from './clip/ui'
import { takeEarlyGuide, guideInOpenTab, showGuideElsewhere } from './aide/from-site'
import { isDesktop, onClose, setupDesktopRelay, routeExternalLinks, reportSmoke } from './platform/desktop'
import { watchUpdates } from './ui/update'
import type { CloseUi } from './ui/closing'
import { updateBadge } from './ui/whatsnew'
import { askPersist } from './store/persist'
import { wireFileOpening } from './share/open-file'
import { installErrorNet } from './ui/errors'
import { startSharing } from './share/p2p/service'
import { soloNote, WINDOWS_CHANNEL } from './ui/solo-state'
import { windowHost } from './platform/windows'
import { keepDesktopLayout } from './ui/phone'

// filet global : erreurs et promesses rejetées sans catch → journal + bandeau discret
installErrorNet()

// demande au navigateur de ne pas effacer le coffre tout seul (état visible dans ☁ Synchronisation)
if (soloNote) keepDesktopLayout(); else void askPersist()
if (isDesktop()) { await setupDesktopRelay(); routeExternalLinks() }
// partages par lien en cours : servis dès maintenant, même avant l'ouverture du coffre (et coffre verrouillé)
// (une note ouverte à part laisse ça à la fenêtre principale)
if (!soloNote) void startSharing().catch((e) => console.warn('Trame : partages', e))
const app = new App()
// favori « Envoyer à Trame » : si Trame est déjà ouverte ailleurs, la page lui est passée et cet onglet se ferme
const clip = soloNote ? null : await takeEarlyClip()
const handed = clip ? await handToOpenTab(clip) : false
// fiche d'aide du site, « Me guider dans Trame »
const guide = soloNote ? null : takeEarlyGuide()
if (handed) showHandedOff()
else if (guide && await guideInOpenTab(guide)) showGuideElsewhere()
else {
  const started = app.start(clip, guide)
  // .trame ouvert d'un double-clic (Trame.exe) ou glissé sur la fenêtre : mot de passe du partage une fois le coffre ouvert
  if (!soloNote) wireFileOpening(app, started)
  void started.then(() => setTimeout(preloadDrawing, 1500)).catch((e) => {
    // message d'erreur en texte brut (jamais interprété comme du HTML)
    const fatal = document.createElement('div')
    fatal.className = 'fatal'
    const h2 = document.createElement('h2')
    h2.textContent = "Trame n'a pas pu démarrer"
    const p = document.createElement('p')
    p.textContent = String(e?.message || e)
    fatal.append(h2, p)
    document.body.replaceChildren(fatal)
    console.error(e)
  })
}
// l'appli entière (coffre compris) n'est exposée sur window que pour le développement et les essais e2e
// (fabrication avec VITE_E2E=1, voir e2e/run.mjs) : jamais dans la version publiée
// Trame.exe : à la fermeture on enregistre et on range dans le coffre (attente bornée, voir desktop.ts onClose)
// audit 0.3.8 v5 (données C1) : le dessin ouvert est d'abord versé dans la note (ou gardé en copie de secours) ;
// v6 (code-perfs I1) : versé, on attend que la note soit enregistrée (une photo lourde sur un PC lent prend du
// temps) : la fenêtre attend alors jusqu'à 20 s au lieu de 6
// 0.3.11 : chaque étape est montrée dans la fenêtre « Trame se ferme… » (closing.ts)
const saveOnClose = async (ui?: CloseUi) => {
  const drawing = drawingPending()
  if (drawing) ui?.step('dessin', 'run')
  await app.finishDrawing(4000, 15_000).catch(() => undefined)
  if (drawing) ui?.step('dessin', 'ok')
  ui?.step('note', 'run')
  app.commitEditor(); app.store.writeJournalNow(); await app.store.flush()
  ui?.step('note', 'ok')
  ui?.step('synchro', 'run', 'Ce que tu as écrit depuis le dernier envoi')
  const r = await app.sync.closeSync((done, total) => ui?.step('synchro', 'run', `${done} / ${total} fichier${total > 1 ? 's' : ''}`))
  ui?.step('synchro', r === 'erreur' ? 'warn' : r === 'a-jour' ? 'skip' : 'ok',
    r === 'a-jour' ? 'Déjà à jour : rien à envoyer' : r === 'erreur' ? 'Pas pu tout envoyer : ce sera fait au prochain lancement' : 'Envoyé')
}
const closeLimit = () => drawingPending() ? 60_000 : 6000 // un dessin lourd sur un PC lent : l'écran dit ce qui se passe
// essais e2e : la fermeture de Trame.exe est rejouée dans le navigateur (e2e/dessin-fermeture.mjs)
if (import.meta.env.DEV || import.meta.env.VITE_E2E === '1') Object.assign(window, { trame: app, trameClose: { save: saveOnClose, limit: closeLimit } })

if (soloNote) {
  // fenêtre d'une note : sa fermeture est gérée par ui/solo.ts, les mises à jour par la fenêtre principale
} else if (isDesktop()) {
  // Trame.exe : l'appli est dans l'exe (pas de service worker)
  void onClose(saveOnClose, closeLimit, () => app.sync.rotatePlaces(), drawingPending, {
    keep: async () => { await app.finishDrawing().catch(() => undefined); app.commitEditor(); await app.store.flush() },
    closeAll: () => app.closeWindows(),
  })
  watchUpdates(app)
} else {
  const updateSW = registerSW({
    // nouvelle version cherchée aussi pendant qu'on travaille (pas seulement au chargement de la page)
    onRegisteredSW(_url, r) { if (r) setInterval(() => { if (navigator.onLine) void r.update().catch(() => undefined) }, 3600_000) },
    onNeedRefresh() {
      updateBadge('', async () => { app.commitEditor(); await app.store.flush(); void updateSW(true) })
      const b = app.banner('Une nouvelle version de Trame est prête. ', 'warn')
      const btn = document.createElement('button')
      btn.className = 'btn small'
      btn.textContent = 'Mettre à jour'
      btn.onclick = async () => { app.commitEditor(); await app.store.flush(); void updateSW(true) }
      b.append(btn)
    },
  })
}

/** Essai en CI : une vraie fenêtre de note s'ouvre, sa page parle à celle-ci, puis elle se ferme. */
async function smokeWindow() {
  const host = windowHost(), ch = new BroadcastChannel(WINDOWS_CHANNEL), note = 'essai'
  try {
    const hello = new Promise<void>((ok, ko) => {
      const t = setTimeout(() => ko(new Error('pas de réponse en 15 s')), 15_000)
      ch.onmessage = (e) => { if (e.data?.t === 'hello' && e.data.note === note) { clearTimeout(t); ok() } }
    })
    await host.open(note, 700, 500)
    await hello
    if (!(await host.list()).includes(note)) throw new Error('pas dans la liste')
    await host.close(note)
    for (let i = 0; (await host.list()).includes(note); i++) { if (i > 20) throw new Error('ne se ferme pas'); await new Promise((r) => setTimeout(r, 100)) }
  } finally { ch.close() }
}

// Essai de Trame.exe en CI (bureau.yml) : l'écran d'accueil s'affiche-t-il, et le module de dessin démarre-t-il ?
// La commande ne fait rien chez un utilisateur (pas de variable TRAME_ESSAI).
if (isDesktop() && !soloNote) {
  const errors: string[] = []
  addEventListener('error', (e) => errors.push(String(e.message)))
  addEventListener('unhandledrejection', (e) => errors.push(String((e.reason as Error)?.message ?? e.reason)))
  void (async () => {
    // pas en essai (cas normal) : on s'arrête là, rien n'est chargé en plus
    if (!(await reportSmoke('').catch(() => false))) return
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500))
      const fatal = document.querySelector('.fatal')
      if (fatal) return void reportSmoke('erreur : ' + fatal.textContent).catch(() => undefined)
      if (document.getElementById('lockScreen') || document.querySelector('.app')) {
        const dessin = await drawingReady().then(() => 'dessin ok', (e) => 'dessin en échec : ' + (e instanceof Error ? e.message : e))
        const fenetre = await smokeWindow().then(() => 'fenêtre séparée ok', (e) => 'fenêtre séparée en échec : ' + (e instanceof Error ? e.message : e))
        return void reportSmoke(`ok : ${document.getElementById('lockScreen') ? 'écran du coffre' : 'appli'} ; ${dessin} ; ${fenetre}${errors.length ? ' ; erreurs : ' + errors.join(' | ') : ''}`).catch(() => undefined)
      }
    }
    void reportSmoke('erreur : rien affiché au bout de 30 s').catch(() => undefined)
  })()
}
