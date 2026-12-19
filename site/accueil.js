/* Ceux qui utilisent déjà Trame dans ce navigateur vont directement à l'appli (/?accueil pour voir cette page). */
(function () {
  var q = location.search
  if (/[?&]accueil\b/.test(q)) return
  var d = document.documentElement
  d.className += ' verif'
  var go = function () { location.replace('app/' + q + location.hash) }
  var show = function () { d.className = d.className.replace(' verif', '') }
  try { for (var i = 0; i < localStorage.length; i++) if (/^trame-/.test(localStorage.key(i) || '')) return go() } catch (e) {}
  if (window.indexedDB && indexedDB.databases) {
    var t = setTimeout(show, 800)
    indexedDB.databases().then(function (l) { clearTimeout(t); if (l.some(function (x) { return x.name === 'trame' })) go(); else show() }, function () { clearTimeout(t); show() })
  } else show()
})()
