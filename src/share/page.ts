/**
 * Assemblage de la page partagée à partir du HTML déjà prêt de chaque note (sans l'éditeur) :
 * sert à la page complète (render.ts) et à la version allégée d'un lien, reconstruite par la page de lecture.
 */
import { FIT } from './pages'

/**
 * audit 0.3.8 bis (perfs M1) : la feuille de l'appli en texte (≈ 86 ko, 20 ko gzip) n'est plus dans le morceau
 * chargé au démarrage : elle est lue à la demande, au moment de fabriquer une page (loadNoteCss, attendue par
 * makePage, sealFull et la page de lecture avant pageFromBodies).
 */
let appCss: string | null = null
let loading: Promise<string> | null = null
/** La page de lecture, qui l'a déjà dans son propre morceau (rien à charger après coup, même réseau coupé). */
export function setNoteCss(css: string) { appCss = css; loading = Promise.resolve(css) }
export function loadNoteCss(): Promise<string> {
  return (loading ??= import('../styles.css?raw').then((m) => (appCss = m.default), (e) => { loading = null; throw e }))
}

/** les réglages de pages.ts, pour une feuille en hauteur puis en largeur */
const FIT_CSS = ([['fp', 'portrait'], ['fl', 'landscape']] as const).map(([k, o]) => {
  const t = `.editor table[data-${k}]:not([data-${k}="0"])`, one = (n: number) => `.editor table[data-${k}][data-${k}="${n}"]`
  return `@media print and (orientation:${o}){
${t}{width:100%;min-width:0;max-width:100%;table-layout:auto;line-height:1.3}
${t} :is(td,th){min-width:0;padding:3px 4px;white-space:normal;hyphens:none}
${t} :is(td,th) :is(p,.nw){white-space:normal;margin:0}
${t} :is(colgroup,col){display:none}
${FIT.map(([size, cut], i) => `${one(i + 1)}{font-size:${size}px}${one(i + 1)} :is(td,th){overflow-wrap:${cut === 'rien' ? 'break-word' : 'anywhere'}${cut === 'mots' || cut === 'noms' ? ';min-width:4em!important' : ''}}${cut === 'mots' ? `${one(i + 1)} .nom{white-space:nowrap}` : cut === 'tout' ? `${one(i + 1)} .adr{white-space:normal}` : ''}`).join('\n')}
}`
}).join('\n')

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
export const anchor = (id: string) => 'n-' + id.replace(/[^\w-]/g, '_')

/** Règles de l'appli reprises dans une page : celles de `.editor`, et celles des morceaux de note écrites sans `.editor` devant (encadrés, pièces jointes, liens entre notes, police d'un passage). */
const NOTE_RULE = /(^|,)\s*(\.(editor|callout)\b|a\.(pdfatt|notelink)\b|\[data-font=)/

/** Les règles de mise en forme des notes, reprises de l'appli (le thème sombre suit celui de l'appareil, à l'écran seulement : le papier et le PDF restent clairs). Un oubli ici fait échouer e2e/exports.mjs. */
export function noteCss(css = appCss ?? ''): string {
  const out: string[] = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').matchAll(re)) {
    const sel = m[1].trim()
    if (sel === ':root') out.push(`:root{${m[2]}}`)
    else if (sel === '[data-theme="dark"]') out.push(`@media screen and (prefers-color-scheme:dark){:root{${m[2]}}}`)
    else if (NOTE_RULE.test(sel) && !/ProseMirror|is-editor-empty|selectedCell|column-resize|resize-cursor/.test(sel)) out.push(`${sel}{${m[2]}}`)
  }
  return out.join('\n')
}

const PAGE_CSS = `
/* texte en noir ou en blanc : lisible sur le fond de la page (clair, ou sombre selon l'appareil) */
.editor :is(span[style^="color: #ffffff"],span[style*="; color: #ffffff"],span[style^="color: rgb(255, 255, 255)"],span[style*="; color: rgb(255, 255, 255)"]){color:var(--text)!important}
@media screen and (prefers-color-scheme:dark){.editor :is(span[style^="color: #000000"],span[style*="; color: #000000"],span[style^="color: rgb(0, 0, 0)"],span[style*="; color: rgb(0, 0, 0)"]){color:var(--text)!important}}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--text);font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif;font-size:15px}
.wrap{display:flex;min-height:100vh}
nav{width:270px;flex:none;background:var(--side);border-right:1px solid var(--border);padding:18px 14px;position:sticky;top:0;height:100vh;overflow:auto}
nav h1{font-size:17px;margin:0 0 4px}
nav .sub{color:var(--muted);font-size:12.5px;margin:0 0 14px}
nav h2{font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);margin:14px 0 4px}
nav a{display:block;padding:5px 8px;border-radius:7px;color:var(--text);text-decoration:none;font-size:14px}
nav a:hover{background:var(--hover)}
main{flex:1;min-width:0;padding:28px clamp(16px,5vw,60px) 80px}
main>section{display:none;max-width:860px;margin:0 auto;background:var(--panel);border-radius:14px;box-shadow:var(--shadow);padding:28px clamp(16px,4vw,44px)}
/* la note visée, ou celle qui contient le titre visé (clic dans un sommaire) */
main>section:is(:target,:has(:target)){display:block}
main:not(:has(:target))>section:first-of-type{display:block}
section>h1.title{font-size:28px;margin:0 0 4px}
section>.meta{color:var(--muted);font-size:13px;margin-bottom:18px}
.back{margin-top:28px;padding-top:12px;border-top:1px solid var(--border);font-size:13.5px;color:var(--muted)}
.back a{color:var(--accent)}
main .editor{min-height:0}
.editor :is(img,video){display:block;max-width:100%;height:auto;margin:10px 0;border-radius:10px}
.editor img{box-shadow:var(--shadow)}
.editor img.ink{background:#fff}
.editor img.small,.editor figure:has(>img.small){max-width:45%}
.editor img.center,.editor figure:has(>img.center){margin-left:auto;margin-right:auto}
.editor img.right,.editor figure:has(>img.right){margin-left:auto}
.editor figure{margin:10px 0;width:fit-content;max-width:100%}
.editor figure>img{margin:0;max-width:100%}
.editor figcaption{color:var(--muted);font-size:13px;font-style:italic;padding:4px 2px 0}
.editor figure:has(>img.center)>figcaption,.editor .imgrow figcaption{text-align:center}
.editor .imgrow>:is(img,figure){margin:0;width:auto!important;max-width:100%}
.editor .imgrow>img[style*="width"]{width:100%!important}
.editor .raw img{display:inline;margin:0;border-radius:0;box-shadow:none}
/* bloc dépliant : tout est montré, avec la flèche et le retrait de la note */
.editor .tr-toggle{position:relative;padding-left:1.6em;margin:.35em 0}
.editor .tr-toggle::before{content:"▾";position:absolute;left:.3em;top:.1em;color:var(--muted)}
.editor .tr-toggle>:first-child{margin-top:0}
.editor .notelink.off{color:var(--muted);background:var(--hover);border-radius:6px;padding:0 6px;cursor:help}
.editor .yt{display:inline-block;border:1px solid var(--border);border-radius:9px;padding:6px 12px;text-decoration:none;margin:4px 0}
/* audit 0.3.8 : une seule case par tâche (celle de Tiptap), texte sur la même ligne, case en lecture seule */
.editor ul[data-type="taskList"]{list-style:none;padding-left:4px}
.editor li[data-checked]{list-style:none;display:flex;gap:8px;align-items:flex-start}
.editor li[data-checked]>label{flex:none;margin-top:4px}
.editor li[data-checked]>label input{width:16px;height:16px;accent-color:var(--accent);pointer-events:none}
/* audit 0.3.8 ter : la case désactivée ignore accent-color (cochée = gris pâle) : dessinée à la main */
.editor li[data-checked]>label input{appearance:none;-webkit-appearance:none;margin:0;border:2px solid var(--muted);border-radius:4px;background:var(--panel);display:grid;place-content:center;opacity:1}
.editor li[data-checked]>label input:checked{background:var(--accent);border-color:var(--accent)}
.editor li[data-checked]>label input:checked::after{content:"";width:9px;height:5px;border:solid #fff;border-width:0 0 2px 2px;transform:translateY(-1px) rotate(-45deg)}
/* audit 0.3.8 ter : nom à tirets gardé d'un bloc dans un tableau (voir keepHyphenated) */
.editor td .nw,.editor th .nw{white-space:nowrap}
/* audit 0.3.8 ter : ombre au bord du tableau qui défile, sur le fond de la carte (et non celui de l'appli : bande grise) */
.editor table[data-align="center"]{width:auto;min-width:0;margin-left:auto;margin-right:auto}
.editor .tableWrapper{background:linear-gradient(to right,var(--panel) 30%,transparent) left/24px 100% no-repeat local,linear-gradient(to left,var(--panel) 30%,transparent) right/24px 100% no-repeat local,radial-gradient(farthest-side at 0 50%,color-mix(in srgb,var(--text) 25%,transparent),transparent) left/12px 100% no-repeat scroll,radial-gradient(farthest-side at 100% 50%,color-mix(in srgb,var(--text) 25%,transparent),transparent) right/12px 100% no-repeat scroll}
@media print{.editor .tableWrapper{background:none!important;overflow:visible}}
@media screen and (prefers-color-scheme:dark){.editor table.tr2{--tr-ok:#6fd49b;--tr-deep:100%;--tr-go:#8ab4ff;--tr-ink:45%}}
@media screen and (prefers-color-scheme:dark){.editor .tr-view{--tr-ok:#6fd49b;--tr-deep:100%;--tr-go:#8ab4ff;--tr-ink:45%;--tv:#8b8bf5}.editor .tv-plot img{background:#fff}}
.editor li[data-checked]>div{flex:1;min-width:0}
.editor li[data-checked="true"]>div{color:var(--muted);text-decoration:line-through}
.foot{color:var(--muted);font-size:12px;text-align:center;margin-top:30px}
.banner{background:var(--accent-soft);border-radius:9px;padding:7px 12px;font-size:13px;margin:0 0 14px}
/* schéma : la fiche d'un équipement au survol, au clavier ou au doigt ; sur le papier, un tableau dessous */
.net{position:relative}.editor .net>img{margin:0;max-width:100%}
.editor figure.netfig.center{margin-left:auto;margin-right:auto}.editor figure.netfig.right{margin-left:auto}
.editor figure.netfig.center>figcaption{text-align:center}
.spot{position:absolute;border-radius:8px;outline:none}.spot:is(:hover,:focus){box-shadow:0 0 0 2px #5b5bd6}
.fc{display:none;position:absolute;z-index:9;left:0;top:calc(100% + 8px);width:max-content;min-width:190px;max-width:290px;padding:11px 14px;border:1px solid var(--border);border-radius:12px;background:var(--panel);color:var(--text);box-shadow:0 14px 36px #0005;font-size:13px;line-height:1.45;pointer-events:none}
.spot.up>.fc{top:auto;bottom:calc(100% + 8px)}.spot.lf>.fc{left:auto;right:0}.spot:is(:hover,:focus)>.fc{display:block}
.fc b{display:block;font-size:15px}.fc i{display:block;font-style:normal;color:var(--muted);margin-bottom:7px}
.fr{display:flex;gap:12px;justify-content:space-between}.fr>:first-child{color:var(--muted);flex:none}.fr>:last-child{text-align:right;overflow-wrap:anywhere}
.fn{display:block;margin-top:8px;padding-top:8px;border-top:1px solid var(--border)}
.editor table.nettab{display:none}.nettab .ty{color:var(--muted)}
@media (max-width:640px){.spot>.fc,.spot.up>.fc,.spot.lf>.fc{position:fixed;inset:auto 12px 12px 12px;width:auto;max-width:none;font-size:15px}}
.cut{color:var(--muted);font-style:italic}
/* commentaire 💬 au doigt : pas de survol, il s'affiche en bas de l'écran quand on touche le passage */
@media screen and (hover:none){.editor .cmt:hover::before{content:"💬 " attr(data-comment);position:fixed;z-index:9;left:12px;right:12px;bottom:12px;max-height:45vh;overflow:auto;padding:14px 16px;border-radius:12px;border-top:3px solid #d97706;background:var(--panel);color:var(--text);box-shadow:0 8px 28px rgba(0,0,0,.35);font:16px/1.45 "Segoe UI",system-ui,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}}
@media (max-width:760px){.wrap{display:block}nav{position:static;width:auto;height:auto;border-right:none;border-bottom:1px solid var(--border)}main{padding:14px 8px 60px}main>section{border-radius:10px}
  /* audit 0.3.8 : comme dans l'appli, colonnes moins écrasées et ombre au bord du tableau qui défile */
  .editor table{table-layout:auto;width:auto;min-width:100%}
  .editor td,.editor th{overflow-wrap:normal;min-width:7em}}
/* le navigateur (et Trame.exe) ajoute de lui-même la date et le titre en haut du papier, l'adresse de la page en bas
   (« tauri.localhost ») : une case écrite ici sur un bord remplace tout ce qu’il y mettrait.
   Marge fixée : sans elle, la première page pouvait garder « 1/5 » en plus, et les grands tableaux sont réglés pour 15 mm (pages.ts) */
@page{margin:15mm;@top-center{content:""}@bottom-center{content:counter(page);font:12px "Segoe UI",system-ui,sans-serif;color:#5d6283}}
@media print{
  nav{position:static;height:auto;width:auto;border:none;background:none;break-after:page}
  .wrap{display:block} main{padding:0} .foot{display:none}
  main>section,main>section:is(:target,:has(:target)),main:not(:has(:target))>section:first-of-type{display:block;box-shadow:none;border-radius:0;padding:0;max-width:none;break-before:page}
  .back{display:none}
  /* couleurs de fond de toute la note (encadrés, surlignage, cases de tableau, code…) gardées même si « Graphiques
     d'arrière-plan » est décoché, le cas par défaut */
  .editor{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .editor img{box-shadow:none}
  .editor :is(figure,.imgrow){break-inside:avoid}
  /* encadrés : pas coupés entre deux pages s'ils tiennent sur une seule, sinon chaque morceau garde ses marges et ses coins */
  .callout{break-inside:avoid;-webkit-box-decoration-break:clone;box-decoration-break:clone}
  .editor .sommaire.som-pages .som-d{display:block;flex:1;min-width:20px;align-self:baseline;border-bottom:2px dotted var(--muted);opacity:.55;transform:translateY(-3px)}
  .editor .sommaire.som-pages .som-p{display:block;flex:none;min-width:2.2em;text-align:right;font-variant-numeric:tabular-nums}
  /* code en foncé sur clair : lisible sur le papier, sans grand aplat d'encre */
  .net>.spot{display:none}
  .editor table.nettab{display:table;font-size:12px}.nettab tr{break-inside:avoid}
  /* le papier ne défile pas : un tableau d'adressage, ou tout tableau de neuf colonnes et plus, tient dans la largeur de la feuille */
  .editor table:is(.inkplan,:has(tr>:nth-child(9))):not([data-fp]){width:100%;min-width:0;max-width:100%;table-layout:auto;font-size:10px;line-height:1.3}
  .editor table:not([data-fp]):has(tr>:nth-child(12)){font-size:8.5px}
  .editor table:is(.inkplan,:has(tr>:nth-child(9))):not([data-fp]) :is(td,th){min-width:0!important;padding:3px 4px;white-space:normal;overflow-wrap:anywhere;hyphens:none}
  .editor table:is(.inkplan,:has(tr>:nth-child(9))):not([data-fp]) :is(td,th) :is(p,.nw){white-space:normal;margin:0}
  .editor table:is(.inkplan,:has(tr>:nth-child(9))):not([data-fp]) :is(colgroup,col){display:none}
  /* nouveau tableau : dates, noms et prix d'un seul tenant à l'écran, coupés aux espaces sur une feuille trop étroite */
  .editor table.tr2:not([data-fp]) :is(td,th){white-space:normal}
  .editor table.tr2 tr{break-inside:avoid}
  .editor .tv-config pre{background:none!important;border:0;break-inside:auto}.editor .tv-config>.tv-head{break-after:avoid}
  .editor table.entier :is(td,th){overflow-wrap:normal!important;word-break:normal!important}.adr{white-space:nowrap}
  .editor table.inkplan tr{break-inside:avoid}
  .editor pre{white-space:pre-wrap;background:#f5f6fa!important;color:#1f2333!important;border:1px solid #d3d7e3;break-inside:avoid;
    --hl-key:#7b2fbe;--hl-fn:#1f55c4;--hl-str:#2f6f1e;--hl-num:#a8401a;--hl-com:#5f6680;--hl-meta:#0b6b86;--hl-title:#875a00;--hl-var:#b3261e}
}
${FIT_CSS}`

export interface PageOpts { title: string; when?: Date; /** bandeau en haut de chaque note (version allégée…) */ banner?: string }
export interface Body { id: string; title: string; folder: string; updated: number; html: string; back?: { id: string; title: string }[]; cut?: boolean }

/** La page complète à partir des corps de notes déjà nettoyés. */
export function pageFromBodies(notes: Body[], opts: PageOpts): string {
  if (appCss === null) console.warn('Trame : page fabriquée sans les styles des notes (loadNoteCss non attendu)')
  const when = (opts.when ?? new Date()).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
  const byFolder = new Map<string, Body[]>()
  for (const n of notes) byFolder.set(n.folder, [...(byFolder.get(n.folder) ?? []), n])
  const nav = [...byFolder].map(([f, list]) => (byFolder.size > 1 ? `<h2>${esc(f)}</h2>` : '') + list.map((n) => `<a href="#${anchor(n.id)}">${esc(n.title || 'Sans titre')}</a>`).join('')).join('')
  const sections = notes.map((n) => {
    const bl = n.back ?? []
    return `<section id="${anchor(n.id)}"><h1 class="title">${esc(n.title || 'Sans titre')}</h1>` +
      `<div class="meta">${esc(n.folder)} · modifiée le ${new Date(n.updated).toLocaleDateString('fr-FR')}</div>` +
      (opts.banner ? `<div class="banner">${esc(opts.banner)}</div>` : '') +
      `<div class="editor">${n.cut ? '<p class="cut">Cette note n’a pas tenu dans le lien : elle est dans la version complète.</p>' : n.html}</div>` +
      `<div class="back">${bl.length ? 'Notes qui renvoient ici : ' + bl.map((b) => `<a href="#${anchor(b.id)}">${esc(b.title || 'Sans titre')}</a>`).join(', ') : ''}</div></section>`
  }).join('\n')
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:; media-src data:; style-src 'unsafe-inline'; frame-src 'none'">
<meta name="generator" content="Trame">
<title>${esc(opts.title)}</title><style>${noteCss()}\n${PAGE_CSS}</style></head>
<body><div class="wrap"><nav><h1>${esc(opts.title)}</h1><p class="sub">${notes.length} note${notes.length > 1 ? 's' : ''} · partagé le ${when}</p>${nav}</nav>
<main>${sections}<p class="foot">Partagé depuis Trame</p></main></div></body></html>`
}
