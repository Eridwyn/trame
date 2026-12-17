import type { Note } from '../model'
import { Passages } from './retrieve'

/** Ce qu'il faut pour indexer : les notes actives, leur texte brut et leurs #tags. */
export interface IndexSource { notes: () => Note[]; text: (id: string) => string; tags: (id: string) => string[] }

/** Délai après fermeture du panneau avant de libérer la mémoire de l'index. */
export const RELEASE_AFTER = 5 * 60_000
/** Une note change : on attend un peu (frappe en cours) avant de la relire. */
const CHANGE_DELAY = 1500

/**
 * Index des passages de « Questions à mes notes », préparé en arrière-plan :
 * - `warm()` dès l'ouverture du panneau, sans bloquer (Passages.sync rend la main toutes les 15 ms) ;
 * - `changed()` quand une note change : seules les notes dont l'empreinte (date, titre, dossier) a bougé
 *   sont relues, l'index n'est jamais reconstruit en entier ;
 * - `releaseLater()` à la fermeture : la mémoire (quelques dizaines de Mo sur un gros carnet) est rendue
 *   si le panneau reste fermé. Verrouiller le coffre recharge la page : tout est libéré.
 */
export class NotesIndex {
  private idx: Passages | null = null
  private job: Promise<Passages> | null = null
  private jobIdx: Passages | null = null
  private again = false
  private releaseTimer: ReturnType<typeof setTimeout> | null = null
  private changeTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private src: IndexSource, private releaseAfter = RELEASE_AFTER) {}

  /** L'index existe-t-il en mémoire ? */
  get alive() { return !!this.idx }
  /** Une mise à jour est-elle en cours ? */
  get busy() { return !!this.job }

  /** Prépare ou met à jour l'index en arrière-plan ; la promesse rend l'index à jour. */
  warm(): Promise<Passages> {
    this.cancelRelease()
    const idx = (this.idx ??= new Passages())
    if (this.job && this.jobIdx === idx) { this.again = true; return this.job }
    const run = async () => {
      do {
        this.again = false
        await idx.sync(this.src.notes(), this.src.text, this.src.tags)
      } while (this.again && this.idx === idx)
      return idx
    }
    const job = run().finally(() => { if (this.job === job) this.job = null })
    this.job = job
    this.jobIdx = idx
    return job
  }

  /** Une note a changé : relue un peu plus tard (seulement si l'index est en mémoire). */
  changed() {
    if (!this.idx) return
    if (this.changeTimer) clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(() => { this.changeTimer = null; if (this.idx) void this.warm() }, CHANGE_DELAY)
  }

  /** Panneau fermé : la mémoire est rendue s'il le reste. */
  releaseLater() {
    this.cancelRelease()
    if (this.idx) this.releaseTimer = setTimeout(() => this.release(), this.releaseAfter)
  }

  /** Libère l'index tout de suite (il sera reconstruit à la prochaine ouverture). */
  release() {
    this.cancelRelease()
    if (this.changeTimer) { clearTimeout(this.changeTimer); this.changeTimer = null }
    this.idx = null
    this.again = false
  }

  private cancelRelease() {
    if (this.releaseTimer) { clearTimeout(this.releaseTimer); this.releaseTimer = null }
  }
}
