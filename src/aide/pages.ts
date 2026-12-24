/** Pages de l'aide pour le site (scripts/aide.mjs les écrit dans des fichiers). */
import { GUIDED } from './guided'
import { esc, card, logo, page, tiles, topic, QUESTION, type RenderOptions } from './render'
import { FEATURED, TOPICS } from './topics'

export interface SitePage { path: string; title: string; description: string; image?: string; body: string }

const top = (home: string) => `<div class="w top"><a class="home" href="${home}">${logo()}Trame Aide</a><a class="opt" href="/?accueil">Le site</a><a class="opt" href="/nouveautes">Nouveautés</a><a class="go" href="/app/">Ouvrir Trame</a></div>`
const FOOT = `<footer class="bas"><div class="w"><a href="${QUESTION}" rel="noopener">Poser une question</a><a href="/?accueil">Trame, le carnet de notes</a><a href="/nouveautes">Nouveautés</a><a href="/soutenir">♥ Soutenir Trame</a></div></footer>`
// des fils tirés de droite à gauche, comme sur le logo
const THREADS = ['#ff7a3d', '#7c7cff', '#17b897', '#38a9f5', '#ff6f9c', '#ffc02e'].map((c, i) =>
  `<path stroke="${c}" d="M1010 ${40 + i * 16}C${860 - i * 20} ${20 + i * 50} ${820 + i * 22} ${270 - i * 8} ${640 - i * 20} ${262 - i * 3}S${300 + i * 30} ${300 - i * 5} 200 ${276 + i * 3} ${60 - i * 6} ${268 + i * 5} -10 ${270 + i * 5}"/>`).join('')

export function render(size: (file: string) => [number, number] | null): { pages: SitePage[]; media: string[] } {
  const o: RenderOptions = {
    href: (id) => '/aide/' + id, media: '/aide/', size, devices: ['pc', 'tel'],
    guide: (id) => (GUIDED.has(id) ? { label: 'Me guider dans Trame', attr: `href="/app/#guide=${id}"` } : null),
  }
  const index: SitePage = {
    path: 'aide', title: 'Aide de Trame : comment faire…',
    description: `${TOPICS.length} fiches illustrées pour se servir de Trame : partager une note, commenter, colorer un tableau, dessiner un schéma, synchroniser, sauvegarder…`,
    body: `<header class="nuit">${top('/aide')}
<div class="w hero"><div><h1>Comment faire…</h1><div class="srch"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.7-4.7"/></svg><input id="q" type="search" autocomplete="off" aria-label="Chercher dans l’aide" placeholder="drive, tableau, commentaire…"></div></div>
<div class="guide"><span id="hero-logo">${logo('tisse')}</span><p class="a-dit" id="says" role="status">Tu cherches quoi\u00a0?</p></div></div>
<svg class="fils" viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">${THREADS}</svg></header>
<main class="w"><div id="found" hidden></div><div id="all"><h2 class="st">Regarde faire</h2><div class="films">${FEATURED.map((id) => topic(id)!).map((t) =>
  `<a class="fc t-${t.theme}" href="${o.href(t.id)}"><span class="im"><img src="/aide/img/${t.id}-pc-0.webp" alt="" loading="lazy"></span><b>${esc(t.title)}</b><span>${esc(t.summary)}</span></a>`).join('')}</div>
<h2 class="st">Toutes les fiches</h2>${tiles(o)}</div>
<div id="cards" hidden>${TOPICS.map((t) => card(t, o).replace('<a ', `<a data-words="${esc(t.words + ' ' + t.summary)}" `)).join('')}</div></main>${FOOT}`,
  }
  const media: string[] = []
  const pages = TOPICS.map((t): SitePage => {
    const body = page(t, o, '<a class="a-bk" href="/aide">← Toutes les fiches</a>')
    media.push(...[...body.matchAll(/(?:src|poster)="\/aide\/([^"]+)"/g)].map((m) => m[1]))
    return { path: 'aide/' + t.id, title: `${t.title} · Aide de Trame`, description: t.summary, image: t.pc && 'steps' in t.pc ? `aide/img/${t.id}-pc-0.webp` : undefined, body: `<div class="nuit">${top('/aide')}</div>\n<main>${body}</main>${FOOT}` }
  })
  return { pages: [index, ...pages], media }
}
