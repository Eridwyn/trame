/* Page d'accueil : personne n'est renvoyé vers l'appli. Si Trame a déjà servi dans ce navigateur, « Ouvrir mon carnet »
   passe devant le téléchargement. Deux exceptions, qui visent l'appli et pas cette page : Trame installée depuis
   l'ancienne adresse (elle s'ouvre ici, sans barre de navigateur) et les anciens liens vers une note. */
(function () {
  var installee = navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches)
  if (installee || /^#(note|clip|guide)=/.test(location.hash)) { location.replace('app/' + location.search + location.hash); return }
  var connu = function () { document.documentElement.className += ' connu' }
  // stockage interdit par le navigateur : la page reste celle d'un nouveau venu
  try { for (var i = 0; i < localStorage.length; i++) if (/^trame-/.test(localStorage.key(i) || '')) return connu() } catch (e) {}
  if (window.indexedDB && indexedDB.databases) {
    indexedDB.databases().then(function (l) { if (l.some(function (x) { return x.name === 'trame' })) connu() }, function () {})
  }
})()
