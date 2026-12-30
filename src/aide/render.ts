/**
 * Mise en page des fiches de l'aide, en HTML : la même pour le site (scripts/aide.mjs, à la fabrication) et pour le
 * panneau « ? » de Trame (panel.ts). Aucun style en ligne : le site les interdit (Content-Security-Policy).
 */
import type { IconName } from '../icons/drawings'
import { flatIcon } from '../icons/flat'
import { THEMES, TOPICS, type Device, type Section, type Theme, type Topic } from './topics'

export interface RenderOptions {
  /** Adresse d'une fiche. */
  href(id: string): string
  /** Début de l'adresse des images et des films, avec la barre finale. */
  media: string
  /** Fiches pour lesquelles Trame sait guider, et l'attribut HTML du bouton « Me guider ». */
  guide(id: string): { label: string; attr: string } | null
  /** Taille d'une image, si on la connaît (la page ne bouge plus pendant le chargement). */
  size?(file: string): [number, number] | null
  /** Appareils à montrer (le site montre les deux, avec un choix). */
  devices: ('pc' | 'tel')[]
}

export const topic = (id: string) => TOPICS.find((t) => t.id === id)
const NB = '\u00a0'
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  .replace(/«[ \u00a0]?/g, '«' + NB).replace(/[ \u00a0]?»/g, NB + '»').replace(/ ([?!:;])/g, NB + '$1')
/** Du texte à recopier : aucune espace n'est changée. */
const raw = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Les boutons cités dans les fiches, avec l'icône qu'ils ont dans Trame. */
const ICONS: Record<string, IconName> = {
  '✏️': 'edit', '🖧': 'schema', '⋯': 'more', '☰': 'menu', '☁': 'cloud', '📤': 'share', '✨': 'ai', '📥': 'inbox', '🎨': 'paint', '✎': 'hl', '🧰': 'tools', '🧩': 'cmd',
  '📑': 'toc', '💬': 'comment', '💡': 'info', '⚠️': 'warn', '✅': 'ok', '▦': 'table', '📄': 'pdf', '☑': 'task', '🗂': 'files', '🖼': 'image', '🔎': 'find', '🕘': 'versions',
  '📝': 'note', '📌': 'pin', '🔒': 'lock', '▸': 'fold', A: 'fg', '←': 'back', '➕': 'plus', '🔗': 'link', '📁': 'folder',
}
/** L'icône seule, ou devant le nom : {📤 Partager}. Hors de Trame (site), c'est ce dessin simple qui reste. */
const withIcon = (t: string) => {
  const m = t.match(/^(\S+)( Partager| Versions(?: précédentes)?| Légende| Changer de dossier…)?$/), n = m && ICONS[m[1]]
  return n ? `<span class="ic" data-ic="${n}">${flatIcon(n)}</span>${m[2] ?? ''}` : t
}
/** Texte d'une fiche : {x} devient un bouton ou une touche, ⦃ ⦄ de vraies accolades. */
export const rich = (s: string) => esc(s)
  .replace(/\{([^{}]+)\}/g, (_, t: string) => `<span class="a-k">${withIcon(t)}</span>`)
  .replace(/⦃/g, '{').replace(/⦄/g, '}')
  .replace(/(<span class="a-k">(?:<span class="ic"[^>]*><svg.*?<\/svg><\/span>)?[^<]*<\/span>)([.,])/g, '<span class="a-nw">$1$2</span>')

/** Le logo, dessiné en traits pour pouvoir bouger (humeurs : voir aide.css). */
export const logo = (mood = '') => `<svg class="a-lg ${mood}" viewBox="0 0 64 64" aria-hidden="true"><g class="bo"><path class="pg" d="M13 6H41L54 19V55Q54 58 51 58H13Q10 58 10 55V9Q10 6 13 6Z"/><path class="fo" d="M41 6V17Q41 19 43 19H54Z"/><path class="we" pathLength="1" d="M18 25H46"/><path class="we w2" pathLength="1" d="M18 34H46"/><path class="we w3" pathLength="1" d="M18 43H37"/><path class="ga" d="M30 22.6V27.4M30 40.6V45.4"/><path class="wa" pathLength="1" d="M30 17V51"/><path class="ga g2" d="M30 30.7V37.3"/><path class="ov" d="M27.4 34H32.6"/></g></svg>`

const ART: Record<Theme, string> = {
  debuter: '<path d="M30 8H74L92 26V78H30Z"/><path d="M74 8V26H92"/><path class="h" pathLength="1" d="M6 60C24 60 26 42 44 42S58 60 76 52"/>',
  importer: '<path d="M12 48V76H108V48"/><path class="h" pathLength="1" d="M60 4C50 18 70 28 60 42V56"/><path d="M44 42L60 58 76 42"/>',
  assistant: '<path d="M12 10H108V60H62L42 78V60H12Z"/><path class="h" pathLength="1" d="M60 18C62 32 66 34 80 36C66 38 62 40 60 54C58 40 54 38 40 36C54 34 58 32 60 18"/>',
  ecrire: '<path d="M10 74H60"/><path class="h" pathLength="1" d="M10 50C22 22 34 22 32 42S46 62 54 38 74 26 82 44"/><path d="M84 44L108 12 118 20 95 51 82 55Z"/>',
  tableaux: '<path class="hf" d="M44 10H78V32H44Z"/><path d="M12 10H110V74H12ZM12 32H110M12 53H110"/><path class="h" pathLength="1" d="M44 4V80M78 80V4"/>',
  organiser: '<path d="M8 12H44V36H8ZM76 8H112V32H76ZM42 54H78V78H42Z"/><path class="h" pathLength="1" d="M44 24C58 24 60 20 76 20M94 32C94 56 90 66 78 66M42 66C26 66 26 52 26 36"/>',
  schemas: '<path d="M36 6H84V26H36ZM6 54H36V74H6ZM84 54H114V74H84Z"/><path class="f" d="M46 16H46.1M56 16H56.1M66 16H66.1"/><path class="h" pathLength="1" d="M21 54V40H60V26V40H99V54"/>',
  partager: '<path d="M8 14H46V74H8ZM18 30H36M18 44H36"/><path d="M80 34L114 14 104 56 94 42ZM94 42L114 14"/><path class="h" pathLength="1" d="M48 60C60 80 76 72 70 58S84 40 92 46"/>',
  proteger: '<path d="M60 4L98 16V40C98 60 82 72 60 80 38 72 22 60 22 40V16Z"/><path class="h" pathLength="1" d="M42 42L55 55 80 28"/>',
}
const art = (t: Theme) => `<svg class="a-ill" viewBox="0 0 120 86" aria-hidden="true">${ART[t]}</svg>`

const link = (t: Topic, o: RenderOptions, cls: string, inside: string) => `<a class="${cls}" href="${esc(o.href(t.id))}" data-topic="${t.id}">${inside}</a>`
export const card = (t: Topic, o: RenderOptions) => link(t, o, `a-rs t-${t.theme}`, `${art(t.theme)}<span><b>${esc(t.title)}</b>${esc(t.summary)}</span>`)

/** Toutes les fiches, rangées par thème. */
export const tiles = (o: RenderOptions) => `<div class="a-tiles">${THEMES.map(([id, name]) =>
  `<section class="a-tu t-${id}"><header><h3>${esc(name)}</h3>${art(id)}</header>${TOPICS.filter((t) => t.theme === id).map((t) => link(t, o, 'a-li', esc(t.title))).join('')}</section>`).join('')}</div>`

function section({ title, kind, rows }: Section, o: RenderOptions) {
  const body = kind === 'table'
    ? `<table class="a-cmp"><thead><tr>${rows[0].map((c) => (c ? `<th scope="col">${esc(c)}</th>` : '<td></td>')).join('')}</tr></thead><tbody>${rows.slice(1).map(([a, ...c]) =>
      `<tr><th scope="row">${rich(a)}</th>${c.map((x) => `<td>${rich(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    : kind === 'choice'
      ? `<div class="a-cx">${rows.map(([want, answer, id]) => link(topic(id)!, o, 't-partager', `<b>${esc(want)}</b><span>${rich(answer)}</span>`)).join('')}</div>`
      : kind === 'code'
        ? `<dl class="a-tx">${rows.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd><pre>${raw(b)}</pre></dd></div>`).join('')}</dl>`
        : `<dl class="a-ls">${rows.map(([a, b]) => `<div><dt>${rich(a)}</dt><dd>${rich(b)}</dd></div>`).join('')}</dl>`
  return `<h2>${esc(title)}</h2>${body}`
}

const THREAD = '<svg class="a-fil" viewBox="0 0 32 100" preserveAspectRatio="none" aria-hidden="true"><path d="M16 0C16 18 4 22 4 38S28 58 28 74 16 88 16 100"/></svg>'

function device(t: Topic, d: 'pc' | 'tel', x: Device, o: RenderOptions) {
  if ('none' in x) return `<div class="a-dev a-${d}"><p class="a-non">${rich(x.none)}</p></div>`
  const file = `${t.id}-${d}`
  let n = 0
  const picture = (alt: string) => {
    const name = `${file}-${++n}.webp`, s = o.size?.(name)
    return `<figure><img src="${o.media}img/${name}" alt="${esc(alt)}" loading="lazy"${s ? ` width="${s[0]}" height="${s[1]}"` : ''}></figure>`
  }
  return `<div class="a-dev a-${d}">
<div class="a-film ${d}"><video src="${o.media}m/${file}.mp4" poster="${o.media}img/${file}-0.webp" width="${d === 'pc' ? 1200 : 620}" height="${d === 'pc' ? 840 : 1018}" muted loop playsinline preload="none" aria-label="Film du geste : ${esc(t.title)}"></video><button type="button" data-play>Lecture</button></div>
<p class="a-ou"><b>Où est le bouton${NB}?</b> <span>${rich(x.where[0].toUpperCase() + x.where.slice(1))}</span></p>
<h2>Étape par étape</h2>
<ol class="a-pas">${x.steps.map(([text, alt]) => `<li>${THREAD}${rich(text)}${alt ? picture(alt) : ''}</li>`).join('')}</ol>
<div class="a-fin">${logo()}<p class="a-dit">Et voilà${NB}!</p></div></div>`
}

/** Une fiche entière. `back` : lien de retour vers toutes les fiches. */
export function page(t: Topic, o: RenderOptions, back: string) {
  const g = o.guide(t.id)
  const shown = o.devices.filter((d) => t[d])
  return `<article class="a-topic t-${t.theme}" data-shown="${shown.join(' ')}">
<header class="a-fh"><div class="a-in">${back}<div><h1 tabindex="-1">${esc(t.title)}</h1><p>${esc(t.summary)}</p>${g ? `<a class="a-gd" ${g.attr}>${esc(g.label)}</a>` : ''}</div>${art(t.theme)}</div></header>
<div class="a-corps">
${shown.length > 1 ? `<div class="a-seg" role="group" aria-label="Ton appareil"><button type="button" data-dev="pc">Sur ordinateur</button><button type="button" data-dev="tel">Au téléphone</button></div>` : ''}
${shown.map((d) => device(t, d, t[d]!, o)).join('\n')}
${(t.sections ?? []).map((s) => section(s, o)).join('\n')}
<h2>Bon à savoir</h2><ul class="a-ast">${t.tips.map(([a, b]) => `<li><b>${esc(a)}</b>${rich(b)}</li>`).join('')}</ul>
<h2>Ça coince${NB}?</h2>${t.trouble.map(([a, b], i) => `<details${i ? '' : ' open'}><summary>${esc(a)}</summary><p>${rich(b)}</p></details>`).join('')}
<div class="a-acts"><button type="button" class="a-bt" data-copy="${t.id}">Copier le lien de la fiche</button></div>
<h2>À voir aussi</h2><div class="a-see">${t.see.map((id) => card(topic(id)!, o)).join('')}</div>
</div></article>`
}

/** Ce que dit le logo selon le nombre de fiches trouvées. */
export const reply = (n: number) => (n > 1 ? `J’ai ${n} fiches pour toi${NB}!` : n ? `Trouvé${NB}!` : 'Là, je perds le fil…')
export const QUESTION = 'https://github.com/Eridwyn/trame/issues/new/choose'
export const NOTHING = `<p class="a-rien">Essaie un mot plus simple, comme «${NB}tableau${NB}» ou «${NB}partage${NB}». Ou <a href="${QUESTION}" target="_blank" rel="noopener">pose ta question sur GitHub</a>.</p>`

/** Change l'humeur du logo : tisse, cherche, joie, perdu, ou rien. */
export function mood(box: Element | null, m: '' | 'tisse' | 'cherche' | 'joie' | 'perdu', ms = 0) {
  const l = box?.querySelector('.a-lg')
  if (!l) return
  l.classList.remove('tisse', 'cherche', 'joie', 'perdu')
  void l.getBoundingClientRect() // relance l'animation
  if (m) l.classList.add(m)
  if (ms) setTimeout(() => l.classList.remove(m), ms)
}
