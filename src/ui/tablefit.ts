import type { Transaction } from '@tiptap/pm/state'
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
 * audit 0.3.8 : pour chaque colonne, largeur de son mot le plus long (suite sans espace : adresse IP, nom
 * d'interface…) et de son plus long paragraphe sur une seule ligne, marges de la cellule comprises.
 * Une colonne ne descend jamais sous son mot le plus long : aucun mot n'est coupé au milieu.
 * Lecture seule (Range), faite quand la mise en page est déjà à jour.
 */
function measure(table: HTMLTableElement, cols: number): { floors: number[]; naturals: number[] } {
  const floors = new Array<number>(cols).fill(0), naturals = new Array<number>(cols).fill(0)
  const range = document.createRange()
  // largeur d'un bout de texte déjà coupé en plusieurs lignes (« RTR- | EDGE-01 ») : somme des morceaux
  const span = () => { let w = 0; for (const r of range.getClientRects()) w += r.width; return w }
  let pad = -1
  for (const row of table.rows) {
    if (row.cells.length !== cols) continue // rangée avec des cellules fusionnées : colonnes incertaines
    for (let i = 0; i < cols; i++) {
      const cell = row.cells[i]
      if (pad < 0) {
        const cs = getComputedStyle(cell)
        // marges intérieures + bordures + arrondis
        pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) + 2 + 1
      }
      for (const para of cell.children) {
        range.selectNodeContents(para)
        naturals[i] = Math.max(naturals[i], span())
      }
      // le mot le plus long (en caractères) de chaque bout de texte, mesuré au pixel près
      const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
      for (let t = walk.nextNode() as Text | null; t; t = walk.nextNode() as Text | null) {
        let best: RegExpExecArray | null = null
        for (const m of t.data.matchAll(/\S+/g)) if (!best || m[0].length > best[0].length) best = m as RegExpExecArray
        if (!best || best[0].length < 4) continue // mot court : tient toujours dans LEAST
        range.setStart(t, best.index); range.setEnd(t, best.index + best[0].length)
        // code en ligne : ses marges intérieures ne sont pas dans le Range
        const w = span() + (t.parentElement?.closest('code') ? 10 : 0)
        if (w > floors[i]) floors[i] = w
      }
    }
  }
  const out = (l: number[]) => l.map((w) => (w ? Math.ceil(w + Math.max(pad, 0)) : 0))
  return { floors: out(floors), naturals: out(naturals) }
}

/**
 * Tableaux de la note : les colonnes prennent la largeur de leur contenu et le texte se coupe aux espaces,
 * pour garder entières les adresses IP et les noms d'interface. Si le tableau dépasse quand même
 * (beaucoup de colonnes, zone étroite), on autorise la coupure aux espaces dans les colonnes les plus larges,
 * jamais sous la largeur de leur mot le plus long (audit 0.3.8). Si ça ne suffit pas, le tableau défile
 * (.tableWrapper, avec une ombre au bord qui cache la suite) et les colonnes de texte gardent une largeur
 * confortable (pas une rangée par mot). Sur téléphone, le tableau défile toujours.
 * Les classes vont sur <table>, hors du contenu de la note (ProseMirror les ignore, rien n'est enregistré).
 *
 * audit 0.3.8 : toutes les écritures, puis toutes les lectures, puis toutes les écritures : une seule mise
 * en page forcée par appel, quel que soit le nombre de tableaux (avant : deux par tableau qui dépasse).
 */
export function fitTables(root: ParentNode, only?: Set<HTMLTableElement>) {
  const phone = isPhone()
  // only : seulement ces tableaux (ceux que la frappe a touchés), s'ils sont encore dans la note
  const tables = [...root.querySelectorAll<HTMLTableElement>('.tableWrapper > table')].filter((t) => !only || only.has(t))
  // 1. écritures : on mesure sans les classes (le tableau a peut-être retrouvé la place de tenir entier)
  for (const table of tables) {
    for (const c of [...table.classList]) if (CUT.test(c)) table.classList.remove(c)
    for (let i = 1; i <= MAX_COLS; i++) table.style.removeProperty('--cut-' + i)
  }
  // 2. lectures : largeurs, colonnes, mots les plus longs (la mise en page n'est refaite qu'une fois)
  const seen: { table: HTMLTableElement; fits: boolean; pin: boolean }[] = []
  const plans: { table: HTMLTableElement; mins: number[]; cut: boolean[] }[] = []
  for (const table of tables) {
    const box = table.parentElement as HTMLElement
    const widths = columnWidths(table)
    // nouveau tableau : il tient, ses titres restent en haut de l'écran quand on descend ; il défile, sa première colonne reste
    if (table.classList.contains('tr2')) { const over = table.offsetWidth > box.clientWidth + 2; seen.push({ table, fits: !over, pin: over && !!widths && widths[0] < box.clientWidth / 2 }) }
    // cellules fusionnées : on ne sait pas quelle colonne couper sans risque, le tableau défile au besoin
    if (!widths) continue
    const n = Math.min(widths.length, MAX_COLS)
    const m = measure(table, widths.length)
    const floors = m.floors.slice(0, n), naturals = m.naturals.slice(0, n)
    // de combien le tableau dépasse, coupé aux espaces seulement, une fois chaque colonne au moins aussi large
    // que son mot le plus long (le navigateur coupe aussi après un tiret : « Port- | channel1 »)
    const grow = floors.reduce((s, f, i) => s + Math.max(0, f - widths[i]), 0)
    const over = table.offsetWidth - box.clientWidth + 2 + grow
    const plan = !phone && over > 3 ? cutPlan(widths.slice(0, n), over, floors) : over > 3 ? null : floors.map(() => null)
    if (plan) { plans.push({ table, mins: plan.map((p, i) => p ?? floors[i]), cut: plan.map((p) => p !== null) }); continue }
    // ne tient pas même au plus serré : il défile ; chaque colonne garde son mot le plus long, et le texte
    // une largeur confortable (sinon le navigateur réduit tout au minimum : une rangée par mot)
    const comfort = phone ? COMFORT_PHONE : COMFORT
    plans.push({ table, mins: floors.map((f, i) => Math.max(f, Math.min(naturals[i], comfort))), cut: floors.map(() => false) })
  }
  for (const { table, fits, pin } of seen) { table.parentElement!.classList.toggle('fits', fits); table.classList.toggle('pin', pin) }
  // 3. écritures : chaque colonne garde au moins sa largeur minimale (--cut-N) ; les colonnes coupées
  // (cut-N) passent à la ligne n'importe où, sans descendre sous ce minimum
  for (const { table, mins, cut } of plans) {
    mins.forEach((min, i) => {
      if (cut[i]) table.classList.add('cut-' + (i + 1))
      if (min > 48) table.style.setProperty('--cut-' + (i + 1), min + 'px')
    })
  }
}

/** Plus petite largeur laissée à une colonne coupée (environ « 192.168 » en entier). */
export const LEAST = 72
/** Largeur gardée aux colonnes de texte d'un tableau qui défile de toute façon (audit 0.3.8). */
export const COMFORT = 220
const COMFORT_PHONE = 170

/**
 * Colonnes à couper pour rendre `over` px : pour chaque colonne (dans l'ordre de `widths`), la largeur
 * minimale à lui garder, ou null si on n'y touche pas. Le surplus est pris en priorité aux plus larges, en
 * les ramenant à une même largeur, sans descendre sous LEAST ni sous `floors[i]` (son mot le plus long).
 * null : même ainsi ça ne tient pas (le tableau défilera).
 */
export function cutPlan(widths: number[], over: number, floors: number[] = []): (number | null)[] | null {
  if (over <= 0 || !widths.length) return widths.map(() => null)
  const floor = (i: number) => Math.max(LEAST, floors[i] ?? 0)
  // place rendue si toutes les colonnes plus larges que `level` y sont ramenées
  const given = (level: number) => widths.reduce((s, w, i) => s + Math.max(0, w - Math.max(level, floor(i))), 0)
  if (given(0) < over) return null
  // la plus grande largeur commune qui rend assez de place (recherche par dichotomie)
  let lo = 0, hi = Math.max(...widths)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (given(mid) >= over) lo = mid
    else hi = mid - 1
  }
  return widths.map((w, i) => {
    const min = Math.max(lo, floor(i))
    return w > min ? min : null
  })
}

/**
 * Tableaux touchés par la transaction (texte d'une cellule, tableau ajouté, attributs) : leurs positions
 * dans le document final, ou 'all' si on ne sait pas dire lesquels. [] : aucun (frappe hors des tableaux).
 * audit 0.3.8 : la frappe hors des tableaux ne relance plus la mesure, et la frappe dans un tableau ne
 * remesure que celui-là.
 */
export function tablesIn(tr: Transaction): number[] | 'all' {
  if (!tr.docChanged) return []
  const found = new Set<number>()
  // tableaux contenant [from, to] ou contenus dedans ; positions dans `doc`
  const collect = (doc: Transaction['doc'], from: number, to: number, out: (pos: number) => void) => {
    const size = doc.content.size
    const a = Math.max(0, Math.min(from, size)), b = Math.max(a, Math.min(to, size))
    const $a = doc.resolve(a)
    for (let d = $a.depth; d > 0; d--) if ($a.node(d).type.name === 'table') out($a.before(d))
    doc.nodesBetween(a, b, (n, pos) => { if (n.type.name === 'table') { out(pos); return false } return true })
  }
  for (let i = 0; i < tr.steps.length; i++) {
    const after = i + 1 < tr.docs.length ? tr.docs[i + 1] : tr.doc
    // position après ce pas → position dans le document final (pas suivants)
    const rest = tr.mapping.slice(i + 1)
    const keep = (pos: number) => { const r = rest.mapResult(pos, 1); if (!r.deleted) found.add(r.pos) }
    let any = false
    // plage après le pas (un tableau supprimé n'a rien à remesurer : les autres ne bougent pas)
    tr.steps[i].getMap().forEach((...r) => { any = true; collect(after, r[2], r[3], keep) })
    if (any) continue
    // pas de plage (changement d'attribut, de marque…) : on regarde la position du pas
    const s = tr.steps[i] as unknown as { pos?: number; from?: number; to?: number }
    const at = s.pos ?? s.from
    if (typeof at !== 'number') return 'all'
    collect(after, at, s.to ?? at + 1, keep)
  }
  return [...found]
}

/** Après une transaction de l'éditeur : remesure les seuls tableaux qu'elle a touchés. */
export function refitAfter(view: { nodeDOM(pos: number): Node | null }, tr: Transaction, run: (only?: HTMLTableElement[]) => void) {
  const t = tablesIn(tr)
  if (t === 'all') return run()
  const only: HTMLTableElement[] = []
  for (const pos of t) {
    const dom = view.nodeDOM(pos)
    const table = dom instanceof HTMLTableElement ? dom : dom instanceof HTMLElement ? dom.querySelector('table') : null
    if (!table) return run() // vue pas encore à jour : tout
    only.push(table)
  }
  if (only.length) run(only)
}

/**
 * Remesure les tableaux quand la zone change de LARGEUR (tous) ou qu'un tableau change (lui seul), une fois
 * par image. audit 0.3.8 : la hauteur (une ligne de plus dans la note) ne relance plus rien.
 */
export function watchTables(scroll: HTMLElement, host: HTMLElement) {
  let frame = 0
  // null : tous les tableaux
  let only: Set<HTMLTableElement> | null = new Set()
  const run = (tables?: HTMLTableElement[]) => {
    if (!tables) only = null
    else if (only) for (const t of tables) only.add(t)
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const pick = only
      only = new Set()
      fitTables(host, pick ?? undefined)
    })
  }
  // la zone (fenêtre, barre latérale, panneau IA) et le texte lui-même (réglage « Largeur du texte », sommaire)
  const widths = new WeakMap<Element, number>()
  const ro = new ResizeObserver((entries) => {
    let changed = false
    for (const e of entries) {
      const w = Math.round(e.contentRect.width)
      if (widths.get(e.target) !== w) { widths.set(e.target, w); changed = true }
    }
    if (changed) run()
  })
  ro.observe(scroll)
  ro.observe(host)
  return run
}
