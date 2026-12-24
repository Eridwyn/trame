/** Script de la page /aide du site (empaqueté par scripts/aide.mjs) : recherche, choix de l'appareil, films, copie du lien. */
import { enliven } from './live'
import { findTopics } from './search'
import { NOTHING, mood, reply } from './render'

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)
const html = document.documentElement

// ---- appareil : celui de la personne au départ, puis son choix (le temps de la visite)
const seg = document.querySelectorAll<HTMLButtonElement>('[data-dev]')
const show = (d: string) => { html.dataset.dev = d; for (const b of seg) b.setAttribute('aria-pressed', String(b.dataset.dev === d)) }
if (seg.length) {
  let d = innerWidth < 800 ? 'tel' : 'pc'
  try { d = sessionStorage.getItem('aide-appareil') ?? d } catch { /* stockage refusé : le choix ne suit pas d'une page à l'autre */ }
  show(d)
  for (const b of seg) b.onclick = () => { show(b.dataset.dev!); try { sessionStorage.setItem('aide-appareil', b.dataset.dev!) } catch { /* idem */ } }
}
enliven(document.body)

// ---- copier le lien de la fiche
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  const label = b.textContent
  b.onclick = async () => {
    try { await navigator.clipboard.writeText(location.origin + location.pathname); b.textContent = 'Lien copié ✓' } catch { b.textContent = location.origin + location.pathname }
    setTimeout(() => { b.textContent = label }, 2500)
  }
}

// ---- recherche : dans les liens de la page, qui portent leurs mots-clés
const q = $<HTMLInputElement>('#q')
if (q) {
  const cards = [...document.querySelectorAll<HTMLElement>('#cards>a')].map((el) => ({ el, title: el.querySelector('b')!.textContent!, summary: '', words: el.dataset.words! }))
  const found = $('#found')!, all = $('#all')!, guide = $('#hero-logo'), says = $('#says')!
  let timer = 0
  const search = () => {
    const v = q.value.trim(), list = v ? findTopics(cards, v) : []
    all.hidden = !!v
    found.hidden = !v
    found.replaceChildren(...list.map((c) => c.el))
    if (v && !list.length) found.innerHTML = NOTHING
    clearTimeout(timer)
    if (!v) { mood(guide, ''); says.textContent = 'Tu cherches quoi\u00a0?'; return }
    mood(guide, 'cherche')
    timer = window.setTimeout(() => { mood(guide, list.length ? 'joie' : 'perdu', list.length ? 1700 : 0); says.textContent = reply(list.length) }, 380)
  }
  q.oninput = search
  q.onkeydown = (e) => { if (e.key === 'Enter') found.querySelector<HTMLElement>('a')?.click() }
  // /aide?q=tableau : recherche déjà faite (retour depuis une fiche, lien envoyé)
  const asked = new URLSearchParams(location.search).get('q')
  if (asked) { q.value = asked; search() } else if (q.value) search()
}
