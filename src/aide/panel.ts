/** Le panneau « ? » de Trame : chercher une fiche, la lire à côté de sa note, ou se faire guider. */
import { dress } from '../icons/icon'
import type { App } from '../ui/app'
import { h, toast } from '../ui/dom'
import { isPhone } from '../ui/phone'
import { publicBase } from '../share/link'
import { GUIDED } from './guided'
import { GUIDES } from './guides'
import { endGuide, guiding, wirePanel, startGuide } from './guide'
import { enliven } from './live'
import { NOTHING, QUESTION, esc, logo, mood, page, reply, tiles, topic, type RenderOptions } from './render'
import { findTopics } from './search'
import { TOPICS, type Topic } from './topics'

/** Le site de cette fabrication (celui de l'aperçu pour une version d'essai) : adresses des fiches, images et films. Hors ligne, les textes suffisent. */
const SITE = new URL('..', publicBase() ?? 'https://trame.markcha.fr/app/').href.replace(/\/$/, '')
/** Dans le navigateur, les images viennent du même site que Trame. */
const MEDIA = (/\/app\/[^/]*$/.test(location.pathname) ? location.origin : SITE) + '/aide/'

let panel: HTMLElement | null = null
let stopLive = () => {}
let back: HTMLElement | null = null
export const helpOpen = () => !!panel

export function closeHelp() {
  if (!panel) return
  stopLive(); stopLive = () => {}
  panel.remove(); panel = null
  document.removeEventListener('keydown', onKey)
  if (back?.isConnected && !isPhone()) back.focus({ preventScroll: true })
}
const onKey = (e: KeyboardEvent) => {
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.overlay,.ctxmenu')) return
  e.preventDefault()
  closeHelp()
}

/** Ouvre l'aide : sur une fiche (`id`), une recherche, ou l'accueil. */
export function openHelp(app: App, id?: string, query = '') {
  if (guiding() !== 'aide') endGuide(!!guiding())
  closeHelp()
  back = document.activeElement as HTMLElement | null
  const says = h('p', { class: 'a-dit', textContent: 'Tu veux faire quoi\u00a0?', role: 'status' })
  const face = h('span', { innerHTML: logo('tisse') })
  const x = h('button', { type: 'button', class: 'g-x', textContent: '×' })
  x.setAttribute('aria-label', 'Fermer l’aide')
  x.onclick = closeHelp
  const input = h('input', { type: 'search', placeholder: 'couleur tableau, drive…', autocomplete: 'off', value: query })
  input.setAttribute('aria-label', 'Chercher dans l’aide')
  const body = h('div', { class: 'hp-body' })
  panel = h('aside', { class: 'aide in-app help-panel' }, h('div', { class: 'hp-top' }, face, says, x, input), body)
  panel.setAttribute('aria-label', 'Aide')
  const o: RenderOptions = {
    href: (t) => `${SITE}/aide/${t}`, media: MEDIA, devices: [isPhone() ? 'tel' : 'pc'],
    guide: (t) => (GUIDED.has(t) ? { label: 'Me guider', attr: `role="button" tabindex="0" data-go="${t}"` } : null),
  }
  const box = (t: Topic) => `<div class="hp-card t-${t.theme}"><b>${esc(GUIDES[t.id]?.name ?? t.title)}</b><div>${GUIDES[t.id] ? `<button type="button" class="p" data-go="${t.id}">Me guider</button>` : ''}<button type="button" data-topic="${t.id}">Lire la fiche</button></div></div>`
  const fill = (html: string) => { stopLive(); body.innerHTML = html; body.scrollTop = 0; stopLive = enliven(body); dress(body) }

  const home = () => fill(`<h2 class="hp-h">Je te montre${'\u00a0'}?</h2>${useful(app).map((t) => box(topic(t)!)).join('')}<h2 class="hp-h">Toutes les fiches</h2>${tiles(o)}<p class="hp-bas">Pas trouvé${'\u00a0'}? <a href="${QUESTION}" target="_blank" rel="noopener">Poser une question</a> · Toute l’aide sur <a href="${SITE}/aide" target="_blank" rel="noopener">${SITE.replace('https://', '')}/aide</a></p>`)
  const read = (t: Topic) => { fill(page(t, o, '<button type="button" class="a-bk" data-home>← Toutes les fiches</button>')); body.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }) }
  let t = 0
  const search = () => {
    const v = input.value.trim()
    clearTimeout(t)
    if (!v) { home(); mood(face, ''); says.textContent = 'Tu veux faire quoi\u00a0?'; return }
    const list = findTopics(TOPICS, v)
    fill(list.map(box).join('') || NOTHING)
    mood(face, 'cherche')
    t = window.setTimeout(() => { mood(face, list.length ? 'joie' : 'perdu', list.length ? 1700 : 0); says.textContent = reply(list.length) }, 380)
  }
  input.oninput = search
  body.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-go],[data-topic],[data-home],[data-copy]')
    if (!b) return
    e.preventDefault()
    if (b.dataset.go) { const go = b.dataset.go; closeHelp(); startGuide(app, go) }
    else if (b.dataset.topic) read(topic(b.dataset.topic)!)
    else if (b.dataset.copy) { const u = `${SITE}/aide/${b.dataset.copy}`; navigator.clipboard.writeText(u).then(() => toast('Lien copié : ' + u), () => toast(u, 8000)) }
    else search()
  }
  body.onkeydown = (e) => { const b = e.target as HTMLElement; if ((e.key === 'Enter' || e.key === ' ') && b.dataset.go && b.tagName === 'A') { e.preventDefault(); b.click() } }
  document.addEventListener('keydown', onKey)
  document.body.append(panel)
  const f = id ? topic(id) : undefined
  if (f) read(f); else { search(); if (!isPhone()) input.focus() }
}
wirePanel((app, id) => openHelp(app, id), closeHelp)

/** Guides proposés d'office : d'après ce que la personne a sous les yeux. */
function useful(app: App): string[] {
  const n = app.current && !app.atHome
  if (!app.store.active.length) return ['premiere-note', 'dossier-entier', 'autre-appareil'].filter((x) => !(x === 'dossier-entier' && isPhone()))
  if (n && app.editor.isActive('table')) return ['couleur-tableau', 'lignes-colonnes', 'commenter', 'envoyer-lien']
  return n ? ['commenter', 'couleur-tableau', 'envoyer-lien', 'lier-notes'] : ['chercher', 'premiere-note', 'autre-appareil', 'tableau-bord']
}
