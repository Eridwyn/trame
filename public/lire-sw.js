// Trame Partage : service de la page de lecture, seulement pour « Prévenez-moi ».
// Il garde (dans CE navigateur) l'adresse des partages attendus, et affiche la notification quand le point
// de rendez-vous signale que l'appareil de l'auteur est de nouveau en ligne. Le message reçu est vide.
const CACHE = 'trame-lire-attente'
const KEY = new Request('./lire-attente.json')

async function readList() {
  const r = await (await caches.open(CACHE)).match(KEY)
  return r ? r.json() : []
}
async function writeList(list) {
  await (await caches.open(CACHE)).put(KEY, new Response(JSON.stringify(list), { headers: { 'content-type': 'application/json' } }))
}

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('message', (e) => {
  const m = e.data || {}
  if (m.t !== 'attente' || typeof m.url !== 'string') return
  e.waitUntil(readList().then((list) => writeList([{ url: m.url, title: String(m.title || 'Partage Trame'), at: Date.now() }, ...list.filter((x) => x.url !== m.url)].slice(0, 20))))
})

self.addEventListener('push', (e) => {
  e.waitUntil(readList().then(async (list) => {
    const fresh = list.filter((x) => Date.now() - x.at < 8 * 864e5)
    const first = fresh[0]
    await self.registration.showNotification(first ? `« ${first.title} » est disponible` : 'Un partage Trame est disponible', {
      body: fresh.length > 1 ? `${fresh.length} partages attendus : l’auteur est de nouveau en ligne.` : 'L’auteur est de nouveau en ligne : la version complète peut s’ouvrir.',
      icon: 'icon.svg',
      tag: 'trame-partage',
      data: { url: first ? first.url : null },
    })
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = e.notification.data && e.notification.data.url
  if (!url) return
  e.waitUntil(readList().then((list) => writeList(list.filter((x) => x.url !== url))).then(() => self.clients.openWindow(url)))
})
