/**
 * Filet global d'erreurs : toute erreur non rattrapée (exception ou promesse rejetée sans catch)
 * est journalisée (console + journal circulaire en mémoire, pour un futur « Copier le journal »)
 * et signalée par un bandeau discret, une seule fois par message.
 * Les erreurs bénignes connues (boucle ResizeObserver, requêtes annulées) sont ignorées.
 */

export interface LoggedError {
  t: number
  kind: 'error' | 'rejection'
  message: string
  stack?: string
}

const MAX = 50
const MAX_BANNERS = 3
const journal: LoggedError[] = []
const shown = new Set<string>()

/** Les 50 dernières erreurs, de la plus ancienne à la plus récente. */
export function errorJournal(): LoggedError[] {
  return journal.slice()
}

/** Le journal en texte (une erreur par bloc), prêt à copier. */
export function errorJournalText(): string {
  return journal.map((e) => `[${new Date(e.t).toISOString()}] ${e.kind} : ${e.message}${e.stack ? '\n' + e.stack : ''}`).join('\n\n')
}

/** Vide le journal et l'anti-répétition des bandeaux (essais). */
export function clearErrorJournal() {
  journal.length = 0
  shown.clear()
}

function describe(reason: unknown): { message: string; stack?: string; name?: string } {
  if (reason instanceof Error) return { message: reason.message || reason.name, stack: reason.stack, name: reason.name }
  if (reason && typeof reason === 'object' && 'message' in reason) {
    const r = reason as { message: unknown; name?: unknown }
    return { message: String(r.message), name: typeof r.name === 'string' ? r.name : undefined }
  }
  return { message: reason === undefined ? 'raison inconnue' : String(reason) }
}

/** Erreurs connues et sans conséquence : rien à signaler. */
export function isBenign(message: string, name?: string): boolean {
  if (name === 'AbortError') return true
  return /ResizeObserver loop|The (operation|user) (was )?abort|signal is aborted|^Script error\.?$/i.test(message)
}

function showBanner(message: string) {
  const host = typeof document !== 'undefined' ? document.getElementById('banners') : null
  if (!host) return // appli pas encore construite : la console suffit
  if (host.querySelectorAll('.banner.unexpected').length >= MAX_BANNERS) return
  const b = document.createElement('div')
  b.className = 'banner warn unexpected'
  b.setAttribute('role', 'status')
  const text = document.createElement('span')
  text.textContent = `Une erreur inattendue est survenue : ${message.length > 200 ? message.slice(0, 200) + '…' : message}`
  const close = document.createElement('button')
  close.className = 'btn small'
  close.textContent = '×'
  close.title = 'Fermer'
  close.setAttribute('aria-label', 'Fermer ce message')
  close.onclick = () => b.remove()
  b.append(text, close)
  host.append(b)
}

/** Journalise une erreur inattendue et l'affiche (une fois par message). Renvoie false si ignorée. */
export function reportUnexpected(reason: unknown, kind: LoggedError['kind'] = 'error'): boolean {
  const { message, stack, name } = describe(reason)
  if (isBenign(message, name)) return false
  console.error('Erreur inattendue :', reason)
  journal.push({ t: Date.now(), kind, message, stack })
  if (journal.length > MAX) journal.splice(0, journal.length - MAX)
  if (!shown.has(message)) {
    shown.add(message)
    showBanner(message)
  }
  return true
}

let installed: (() => void) | null = null

/** Pose les gestionnaires `error` et `unhandledrejection` (une seule fois). Renvoie de quoi les retirer. */
export function installErrorNet(target: Window = window): () => void {
  if (installed) return installed
  const onError = (e: Event) => {
    const ev = e as ErrorEvent
    reportUnexpected(ev.error ?? ev.message ?? 'erreur', 'error')
  }
  const onRejection = (e: Event) => {
    reportUnexpected((e as PromiseRejectionEvent).reason, 'rejection')
  }
  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)
  installed = () => {
    target.removeEventListener('error', onError)
    target.removeEventListener('unhandledrejection', onRejection)
    installed = null
  }
  return installed
}
