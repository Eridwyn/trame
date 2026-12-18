import { isPhone } from './phone'

/** Colonnes dont on autorise la coupure au milieu des mots : classes cut-1 à cut-MAX_COLS du tableau. */
export const MAX_COLS = 16
const CUT = /^cut-\d+$/

/** Largeur de chaque colonne (rangée la plus complète, sans cellules fusionnées), ou null si on ne sait pas. */
function columnWidths(table: HTMLTableElement): number[] | null {
  let best: HTMLTableRowElement | null = null
  for (const r of table.rows) if (!best || r.cells.length > best.cells.length) best = r
  if (!best || [...best.cells].some((c) => c.colSpan > 1)) return null
  return [...best.cells].map((c) => c.offsetWidth)
}

/**
 * Tableaux de la note : les colonnes prennent la largeur de leur contenu et le texte se coupe aux espaces,
 * pour garder entières les adresses IP et les noms d'interface. Si le tableau dépasse quand même
 * (beaucoup de colonnes, zone étroite), on autorise la coupure au milieu des mots dans la colonne la plus
 * large, puis la suivante… jusqu'à ce qu'il tienne, plutôt qu'un défilement horizontal : les colonnes
 * courtes (« VLAN », numéros) restent entières. Sur téléphone, le tableau défile (styles.css) : rien à faire.
 * Les classes vont sur <table>, hors du contenu de la note (ProseMirror les ignore, rien n'est enregistré).
 */
export function fitTables(root: ParentNode) {
  const phone = isPhone()
  for (const table of root.querySelectorAll<HTMLTableElement>('.tableWrapper > table')) {
    const box = table.parentElement as HTMLElement
    // on mesure sans les classes : le tableau a peut-être retrouvé la place de tenir entier
    for (const c of [...table.classList]) if (CUT.test(c)) table.classList.remove(c)
    if (phone) continue
    const fits = () => table.offsetWidth <= box.clientWidth + 1
    if (fits()) continue
    const widths = columnWidths(table)
    // cellules fusionnées : on ne sait pas quelle colonne est la plus large, toutes peuvent couper
    if (!widths) { for (let i = 1; i <= MAX_COLS; i++) table.classList.add('cut-' + i); continue }
    const order = widths.map((w, i) => [w, i] as const).sort((a, b) => b[0] - a[0]).filter(([, i]) => i < MAX_COLS)
    // de combien le tableau dépasse, coupé aux espaces seulement
    const over = table.offsetWidth - box.clientWidth + 2
    // on prend les colonnes les plus larges jusqu'à pouvoir rendre ce qui dépasse sans en écraser aucune
    // (chacune garde au moins LEAST px) ; chaque colonne coupée garde une largeur minimale (--cut-N) pour
    // ne rétrécir que de ce qu'il faut, au lieu de laisser le navigateur l'écraser
    const picked = cutPlan(order.map(([w]) => w), over)
    picked.forEach((min, k) => {
      const i = order[k][1] + 1
      table.classList.add('cut-' + i)
      table.style.setProperty('--cut-' + i, min + 'px')
    })
    // calcul raté (arrondis, contenu particulier) : toutes les colonnes choisies peuvent rétrécir librement
    if (!fits()) picked.forEach((_, k) => table.style.removeProperty('--cut-' + (order[k][1] + 1)))
  }
}

/** Plus petite largeur laissée à une colonne coupée (environ « 192.168 » en entier). */
export const LEAST = 72

/**
 * Colonnes à couper, les plus larges d'abord (widths triées de la plus large à la plus étroite), pour rendre
 * `over` px : renvoie la largeur minimale à garder pour chacune. Le surplus est pris en priorité aux plus larges,
 * en les ramenant à une même largeur, sans descendre sous LEAST.
 */
export function cutPlan(widths: number[], over: number): number[] {
  if (over <= 0 || !widths.length) return []
  for (let n = 1; n <= widths.length; n++) {
    const top = widths.slice(0, n)
    const sum = top.reduce((a, b) => a + b, 0)
    // largeur commune des n colonnes coupées : la place qu'elles avaient, moins ce qui dépasse
    const level = Math.floor((sum - over) / n)
    // assez large pour lire, et pas plus large que la suivante (sinon il fallait la couper aussi)
    if (level >= LEAST && (n === widths.length || level >= widths[n])) return top.map((w) => Math.min(w, level))
  }
  // vraiment trop étroit : toutes les colonnes coupent, au minimum
  return widths.map(() => LEAST)
}

/** Remesure les tableaux quand la zone change de largeur ou que la note change (une fois par image). */
export function watchTables(scroll: HTMLElement, host: HTMLElement) {
  let frame = 0
  const run = () => {
    if (frame) return
    frame = requestAnimationFrame(() => { frame = 0; fitTables(host) })
  }
  // la zone (fenêtre, barre latérale, panneau IA) et le texte lui-même (réglage « Largeur du texte », sommaire)
  const ro = new ResizeObserver(run)
  ro.observe(scroll)
  ro.observe(host)
  return run
}
