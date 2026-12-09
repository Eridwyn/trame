import './styles.css'
import { App } from './ui/app'
import { preloadDrawing } from './drawing/bridge'
import { registerSW } from 'virtual:pwa-register'

if (navigator.storage?.persist) void navigator.storage.persist()
const app = new App()
void app.start().then(() => setTimeout(preloadDrawing, 1500)).catch((e) => {
  document.body.innerHTML = `<div class="fatal"><h2>Trame n'a pas pu démarrer</h2><p>${String(e?.message || e)}</p></div>`
  console.error(e)
})
;(window as unknown as { trame: App }).trame = app

const updateSW = registerSW({
  onNeedRefresh() {
    const b = app.banner('Une nouvelle version de Trame est prête. ', 'warn')
    const btn = document.createElement('button')
    btn.className = 'btn small'
    btn.textContent = 'Mettre à jour'
    btn.onclick = async () => { app.commitEditor(); await app.store.flush(); void updateSW(true) }
    b.append(btn)
  },
})
