import './styles.css'
import { App } from './ui/app'
import { preloadDrawing } from './drawing/bridge'
import { registerSW } from 'virtual:pwa-register'
import { takeEarlyClip, handToOpenTab, showHandedOff } from './clip/ui'
import { isDesktop, onClose, setupDesktopRelay, routeExternalLinks } from './platform/desktop'
import { watchUpdates } from './ui/update'
import { updateBadge } from './ui/whatsnew'
import { askPersist } from './store/persist'
import { wireFileOpening } from './share/open-file'
import { installErrorNet } from './ui/errors'
import { startSharing } from './share/p2p/service'

// filet global : erreurs et promesses rejetées sans catch → journal + bandeau discret
installErrorNet()

// demande au navigateur de ne pas effacer le coffre tout seul (état visible dans ☁ Synchronisation)
void askPersist()
if (isDesktop()) { await setupDesktopRelay(); routeExternalLinks() }
// partages par lien en cours : servis dès maintenant, même avant l'ouverture du coffre (et coffre verrouillé)
void startSharing().catch((e) => console.warn('Trame : partages', e))
const app = new App()
// favori « Envoyer à Trame » : si Trame est déjà ouverte ailleurs, la page lui est passée et cet onglet se ferme
const clip = await takeEarlyClip()
const handed = clip ? await handToOpenTab(clip) : false
if (handed) showHandedOff()
else {
  const started = app.start(clip)
  // .trame ouvert d'un double-clic (Trame.exe) ou glissé sur la fenêtre : mot de passe du partage une fois le coffre ouvert
  wireFileOpening(app, started)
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
if (import.meta.env.DEV || import.meta.env.VITE_E2E === '1') (window as unknown as { trame: App }).trame = app

if (isDesktop()) {
  // Trame.exe : l'appli est dans l'exe (pas de service worker) ; à la fermeture on enregistre et on range dans le coffre
  void onClose(async () => { app.commitEditor(); app.store.writeJournalNow(); await app.store.flush(); await app.sync.syncNow() })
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
