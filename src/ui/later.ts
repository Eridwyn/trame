/**
 * Garder la saisie instantanée : la lettre tapée s'affiche d'abord, le travail (recherche, liste)
 * vient juste après, et seule la dernière demande compte quand on tape vite.
 */

/** Lance `fn` après le prochain affichage ; une nouvelle demande remplace celle en attente. */
export class AfterPaint {
  private raf = 0
  private timer = 0
  constructor(private fn: () => void) {}
  get pending() { return !!(this.raf || this.timer) }
  schedule() {
    this.cancel()
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      // le rAF passe avant l'affichage : on attend la tâche suivante pour laisser l'image partir
      this.timer = window.setTimeout(() => { this.timer = 0; this.fn() }, 0)
    })
  }
  /** exécute tout de suite ce qui attendait (ex. Entrée juste après la frappe) */
  flush() { if (this.pending) { this.cancel(); this.fn() } }
  cancel() {
    if (this.raf) cancelAnimationFrame(this.raf)
    if (this.timer) clearTimeout(this.timer)
    this.raf = this.timer = 0
  }
}

/**
 * Ajoute de longues listes par morceaux : le premier tout de suite, les suivants dans des tâches
 * séparées pour ne jamais bloquer la saisie. Renvoie une fonction qui arrête l'ajout.
 */
export function appendInChunks<T>(box: HTMLElement, items: T[], make: (x: T) => Node, opts: { first?: number; size?: number; done?: () => void } = {}): () => void {
  const first = opts.first ?? 40, size = opts.size ?? 60
  let i = 0, stopped = false, timer = 0
  const step = (n: number) => {
    const frag = document.createDocumentFragment()
    for (const end = Math.min(items.length, i + n); i < end; i++) frag.append(make(items[i]))
    box.append(frag)
  }
  step(first)
  const next = () => {
    timer = 0
    if (stopped) return
    if (i < items.length) { step(size); timer = window.setTimeout(next, 0) } else opts.done?.()
  }
  if (i < items.length) timer = window.setTimeout(next, 0)
  else opts.done?.()
  return () => { stopped = true; if (timer) clearTimeout(timer) }
}
