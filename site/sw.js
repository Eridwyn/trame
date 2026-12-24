/*
 * Trame a déménagé de la racine vers /app/ (la racine est maintenant la page d'accueil).
 * Ce service worker remplace l'ancien, enregistré à la racine par les versions d'avant :
 * il se désinscrit tout de suite. Les onglets encore ouverts sur l'ancienne appli continuent
 * de recevoir ses fichiers depuis le cache ; au prochain chargement, la page d'accueil propose
 * « Ouvrir mon carnet », vers /app/ (les notes restent dans le navigateur, même adresse).
 */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  await self.registration.unregister()
  const open = await self.clients.matchAll({ type: 'window' })
  if (!open.length) await clean()
})()))
self.addEventListener('fetch', (e) => {
  const r = e.request
  if (r.method !== 'GET' || r.mode === 'navigate') return
  e.respondWith(caches.match(r, { ignoreSearch: true }).then((c) => c || fetch(r)))
})
/** Caches de l'ancienne appli (ceux de la racine, pas ceux de /app/). */
async function clean() {
  const root = self.registration.scope
  for (const k of await caches.keys()) if (k.endsWith('-' + root)) await caches.delete(k)
}
