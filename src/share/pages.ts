/**
 * Numéros de page du sommaire dans le PDF (0.3.12). Le navigateur ne sait pas écrire « page du titre X » : on
 * met donc la page en forme une première fois, à l'abri des regards, dans des colonnes de la taille exacte d'une
 * feuille (même moteur, mêmes règles de coupure qu'à l'impression), et la colonne de chaque titre donne sa page.
 * Le format est imposé (A4, marges de 15 mm), sinon les numéros dépendraient des choix faits dans la fenêtre d'impression.
 */
/** réglages d'un grand tableau sur le papier, du plus lisible au plus serré : police, et ce qui a le droit d'être coupé */
export const FIT: [size: number, cut: 'rien' | 'mots' | 'noms' | 'tout'][] = [[10, 'rien'], [9, 'rien'], [8.5, 'rien'], [9, 'mots'], [8.5, 'mots'], [8, 'mots'], [7.5, 'mots'], [8.5, 'noms'], [8, 'noms'], [7.5, 'noms'], [7, 'noms'], [8.5, 'tout']]
const MM = 96 / 25.4
const WIDTH = 180 * MM
const HEIGHT = 267 * MM
/** Page trop large (grand tableau) : le navigateur réduit tout, jusqu'à une fois et demie. */
const SHRINK = 1.5
const PAPER = '@page{size:A4;margin:15mm;@bottom-center{content:counter(page);font:12px "Segoe UI",system-ui,sans-serif;color:#5d6283}}'

/** La feuille de style telle qu'elle s'applique à l'impression, pages remplacées par des colonnes. */
export const printedCss = (css: string) => css
  .replace(/@media\s+print/g, '@media all')
  .replace(/break-(before|after):\s*page/g, 'break-$1:column')

/** un cadre à l'abri des regards, pour mesurer */
function hidden(w = 1280, h = 1400) {
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true')
  f.style.cssText = `position:fixed;left:-20000px;top:0;width:${w}px;height:${h}px;border:0;visibility:hidden`
  document.body.append(f)
  return f
}
/** la page `d` dans ce cadre, avec sa feuille de style d'impression */
async function printed(f: HTMLIFrameElement, d: Document): Promise<Document> {
  const m = f.contentDocument!
  m.open(); m.write('<!DOCTYPE html>' + d.documentElement.outerHTML); m.close()
  for (const s of m.querySelectorAll('style')) s.textContent = printedCss(s.textContent ?? '')
  await Promise.all([...m.images].map((i) => i.decode().catch(() => {})))
  return m
}

/** une adresse IP (et son masque) ou MAC ne se lit plus si elle est coupée ; un port (Gi1/0/48) ou un nom à numéro (PC-DIR-01), mal */
const WHOLE = /(\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b|\b[\da-f]{2}(?:[:-][\da-f]{2}){5}\b)|\b[a-z]+\d+(?:\/\d+)+(?:\.\d+)?\b|\b[a-z][a-z\d]*(?:-[a-z\d]+)*-\d+\b/gi
function keepWhole(t: HTMLTableElement) {
  const d = t.ownerDocument, w = d.createTreeWalker(t, 4), L: Text[] = []
  while (w.nextNode()) L.push(w.currentNode as Text)
  for (const n of L) {
    if (n.parentElement?.closest('.adr,.nom')) continue
    const s = n.data, out: (string | Node)[] = []
    let at = 0
    for (const m of s.matchAll(WHOLE)) { if (m[0].length > 22) continue; const e = d.createElement('span'); e.className = m[1] ? 'adr' : 'nom'; e.textContent = m[0]; out.push(s.slice(at, m.index), e); at = m.index + m[0].length }
    if (out.length) n.replaceWith(...out, s.slice(at))
  }
}

/**
 * Tableaux de beaucoup de colonnes : on ne sait pas encore si la feuille sera en hauteur ou en largeur, donc le réglage
 * le plus lisible qui tient est cherché pour les deux (FIT, page.ts), et la feuille de style prend celui qui convient.
 */
async function fitTables(d: Document): Promise<void> {
  const wide = (x: Document) => [...x.querySelectorAll<HTMLTableElement>('.editor table')].filter((t) => t.matches('.inkplan,.tr2') || [...t.rows].some((r) => r.cells.length > 8)), L = wide(d)
  if (!L.length) return
  L.forEach(keepWhole)
  for (const [k, w, h] of [['fp', WIDTH, HEIGHT], ['fl', HEIGHT, WIDTH]] as const) {
    const f = hidden(w, h)
    try {
      const m = await printed(f, d)
      m.body.style.cssText = `margin:0;width:${w}px`
      wide(m).forEach((t, i) => {
        const fits = () => t.offsetWidth <= (t.parentElement?.clientWidth ?? w) + 1
        // un tableau à soi garde sa taille s'il tient sans couper un mot
        t.dataset[k] = '0'; t.classList.add('entier')
        const ok = !t.matches('.inkplan') && fits() && ![...t.rows].some((r) => [...r.cells].some((c) => c.scrollWidth > c.clientWidth + 1))
        t.classList.remove('entier')
        let n = 0
        if (!ok) do t.dataset[k] = String(++n); while (n < FIT.length && !fits())
        L[i].dataset[k] = String(n)
      })
    } catch (e) { console.warn('Trame : largeur des tableaux', e) } finally { f.remove() }
  }
}

/** Prépare `d` pour l'impression : largeur des grands tableaux, et numéros de page dans les sommaires s'il y en a. */
export async function numberPages(d: Document): Promise<void> {
  await fitTables(d)
  const boxes = [...d.querySelectorAll('.sommaire')].filter((b) => b.querySelector('.som-p'))
  if (!boxes.length) return
  const paper = d.querySelector('style[data-pages]') ?? d.createElement('style')
  paper.setAttribute('data-pages', '')
  paper.textContent = PAPER
  d.head.append(paper)
  for (const b of boxes) b.classList.add('som-pages')
  const f = hidden()
  try {
    const m = await printed(f, d)
    const body = m.body
    body.style.cssText = `margin:0;width:${WIDTH}px`
    const w = Math.min(Math.max(body.scrollWidth, WIDTH), WIDTH * SHRINK)
    body.style.cssText = `margin:0;width:${w}px;height:${HEIGHT * w / WIDTH}px;column-width:${w}px;column-gap:0;column-fill:auto`
    const left = body.getBoundingClientRect().left
    for (const a of d.querySelectorAll('.som-a')) {
      const r = m.getElementById((a.getAttribute('href') ?? '').slice(1))?.getClientRects()[0]
      const p = a.querySelector('.som-p')
      if (p) p.textContent = r ? String(Math.floor((r.left - left + 1) / w) + 1) : ''
    }
  } catch (e) {
    // mieux vaut un PDF sans numéros que pas de PDF
    console.warn('Trame : numéros de page impossibles', e)
    for (const b of boxes) b.classList.remove('som-pages')
  } finally { f.remove() }
}
