/**
 * 0.3.13 : « Sauvegarde en cours ». Même présentation que la fermeture de Trame.exe (closing.ts) : l'appli
 * floutée, le logo qui se tisse, une phrase, l'avancement. « Annuler » arrête : rien n'est gardé.
 */
import { h, modal } from './dom'
import { weave } from './closing'

export interface SavingUi {
  signal: AbortSignal
  progress(done: number, total: number, bytes: number): void
  /** tout est lu et écrit : le fichier prend son nom, ce n'est plus annulable */
  finishing(): void
  /** le logo reste tissé un instant, puis tout disparaît */
  done(): Promise<void>
  close(): void
}

const HOLD = 700

export function savingWindow(): SavingUi {
  const stop = new AbortController()
  const title = h('p', { class: 'cl-now', textContent: 'Sauvegarde de ton coffre…' })
  const det = h('p', { class: 'cl-det' })
  const fill = h('i')
  const bar = h('div', { class: 'cl-bar', role: 'progressbar' }, fill)
  bar.setAttribute('aria-label', 'Avancement de la sauvegarde')
  bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100')
  const cancel = h('button', { type: 'button', class: 'cl-skip', textContent: 'Annuler' })
  cancel.onclick = () => { cancel.disabled = true; title.textContent = 'Annulation…'; stop.abort() }
  const box = h('div', { class: 'cl-box' }, weave(), title, det, bar, cancel)
  const ov = h('div', { class: 'overlay cl-ov' }, box)
  title.setAttribute('aria-live', 'polite')
  // ni Échap ni clic à côté : seul « Annuler » arrête une sauvegarde
  const release = modal(ov, box, () => undefined)
  box.setAttribute('aria-label', 'Sauvegarde en cours')
  let shown = -1
  return {
    signal: stop.signal,
    progress(done, total, bytes) {
      const pct = Math.floor((done / Math.max(1, total)) * 100)
      if (pct !== shown) { shown = pct; fill.style.width = `${pct}%`; bar.setAttribute('aria-valuenow', String(pct)) }
      det.textContent = `${pct} % · ${Math.round(bytes / 1048576).toLocaleString('fr-FR')} Mo`
    },
    finishing() { cancel.hidden = true; det.textContent = 'Dernières vérifications…' },
    async done() {
      cancel.hidden = true; bar.hidden = true
      box.classList.add('cl-done')
      title.textContent = 'Sauvegarde terminée.'; det.textContent = ''
      await new Promise((r) => setTimeout(r, HOLD))
    },
    close() { release(); ov.remove() },
  }
}
