/**
 * Place disponible pour Trame (stockage du navigateur) : presque plein, plein.
 *
 * Règle : rien ne doit être perdu faute de place. On ne laisse donc pas écrire jusqu'à l'échec :
 *  - dès 90 % de la place permise, une alerte bien visible propose de libérer de la place ;
 *  - au-delà de 97 % (ou moins de 15 Mo de libre), ou dès qu'une écriture est refusée faute de place
 *    (QuotaExceededError), Trame passe « plein » : les notes sont en lecture seule AVANT toute nouvelle
 *    écriture ; ce qui n'était pas encore écrit reste en mémoire et dans le journal de secours ;
 *  - on ne repasse en écriture qu'une fois la place revenue (moins de 94 %), après vérification.
 */
import { storageInfo, type StorageInfo } from './persist'

export type SpaceLevel = 'ok' | 'near' | 'full'

/** Alerte visible. */
export const NEAR = 0.9
/** Lecture seule (part de la place permise). */
export const FULL = 0.97
/** Lecture seule aussi s'il reste moins que ça (gros disques : 97 % laisserait encore des Go, petits : rien). */
export const FULL_LEFT = 15e6
/** Retour à l'écriture : en dessous de cette part (écart avec FULL : pas d'aller-retour à chaque Mo). */
export const RESUME = 0.94

/** Une erreur « plus de place » (IndexedDB, localStorage, Cache…), quel que soit le navigateur. */
export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false
  const x = e as { name?: string; code?: number; message?: string; inner?: unknown }
  if (x.name === 'QuotaExceededError' || x.name === 'NS_ERROR_DOM_QUOTA_REACHED' || x.code === 22 || x.code === 1014) return true
  return /quota|no space|disk (is )?full|espace disque/i.test(String(x.message ?? ''))
}

/** Niveau d'après l'estimation du navigateur. `wasFull` : on était plein (il faut descendre sous RESUME pour en sortir). */
export function levelOf(i: Pick<StorageInfo, 'usage' | 'quota'>, wasFull = false): SpaceLevel {
  if (i.usage == null || !i.quota) return 'ok'
  const r = i.usage / i.quota, left = i.quota - i.usage
  if (r >= FULL || left < FULL_LEFT) return 'full'
  if (wasFull && r >= RESUME) return 'full'
  return r >= NEAR ? 'near' : 'ok'
}

type Listener = () => void

export class Space {
  level: SpaceLevel = 'ok'
  info: StorageInfo = { persisted: null, usage: null, quota: null }
  /** Une écriture a été refusée faute de place (on reste « plein » jusqu'à une vérification réussie). */
  refused = false
  /** Estimation du navigateur disponible ? (Trame.exe : pas de limite du navigateur, seulement les refus d'écriture.) */
  estimate = true
  private listeners = new Set<Listener>()
  private last = 0
  private checking: Promise<SpaceLevel> | null = null

  constructor(private read: () => Promise<StorageInfo> = storageInfo) {}

  get full() { return this.level === 'full' }
  on(f: Listener) { this.listeners.add(f); return () => this.listeners.delete(f) }
  private set(l: SpaceLevel) {
    if (l === this.level) return
    this.level = l
    this.listeners.forEach((f) => f())
  }

  /** Relit la place (au plus une fois à la fois). */
  check(): Promise<SpaceLevel> {
    this.checking ??= (async () => {
      try {
        this.last = Date.now()
        if (this.estimate) this.info = await this.read()
        const l = this.estimate ? levelOf(this.info, this.full) : 'ok'
        // une écriture refusée garde « plein » jusqu'au prochain essai voulu (retry) : pas d'aller-retour
        // écriture refusée / écriture permise si l'estimation du navigateur est optimiste
        this.set(this.refused ? 'full' : l)
        return this.level
      } finally { this.checking = null }
    })()
    return this.checking
  }

  /** Relit la place si la dernière lecture date de plus de `ms` (après un enregistrement). */
  checkSoon(ms = 30_000) { if (Date.now() - this.last > ms) void this.check() }

  /** Une écriture vient d'être refusée faute de place : plein tout de suite. */
  hit() {
    this.refused = true
    this.set('full')
    void this.check()
  }

  /**
   * Après un ménage (ou « Réessayer ») : on oublie le refus et on relit la place. L'écriture qui suit fait
   * foi : si elle est refusée à son tour, hit() repasse aussitôt en lecture seule (rien n'est perdu).
   */
  async retry(): Promise<SpaceLevel> {
    this.refused = false
    await this.checking
    return this.check()
  }
}

/**
 * La place revient (plein → presque plein ou ok, par la vérification régulière, sans « Réessayer ») : ce qui
 * attendait en mémoire et dans le journal est écrit tout de suite, sans attendre la prochaine frappe.
 */
export function flushWhenFreed(space: Space, store: { isDirty(): boolean; flush(): Promise<void> }): () => void {
  let was = space.level
  return space.on(() => {
    const freed = was === 'full' && !space.full
    was = space.level
    if (freed && store.isDirty()) void store.flush()
  })
}
