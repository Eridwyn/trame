/**
 * 0.3.11 : fenêtre « Trame se ferme… » de Trame.exe. Elle dit, étape par étape, ce que Trame fait avant de
 * se fermer : dessin terminé, note enregistrée sur ce PC, dernières modifications envoyées à la synchro.
 * Montrée seulement si la fermeture dure (pas de clignotement quand tout va vite). « Fermer sans attendre »
 * n'apparaît qu'une fois la note enregistrée ici : l'envoi repartira au prochain lancement.
 */
import { h } from './dom'

export type CloseStep = 'dessin' | 'note' | 'synchro'
export type StepState = 'run' | 'ok' | 'skip' | 'warn'
export interface CloseUi {
  step(id: CloseStep, state: StepState, detail?: string): void
  /** résolue quand la personne choisit de fermer sans attendre l'envoi */
  skip: Promise<void>
  close(): void
}

const SHOW_AFTER = 300

export function closingWindow(places: string[], drawing: boolean): CloseUi {
  let skipNow!: () => void
  const skip = new Promise<void>((r) => { skipNow = r })
  const where = places.map((x) => (x.startsWith('coffre local') ? 'ton ' + x : x)).join(' et ')
  const rows = new Map<CloseStep, { li: HTMLElement; ico: HTMLElement; det: HTMLElement }>()
  const list = h('ol', { class: 'cl-steps' })
  const add = (id: CloseStep, label: string) => {
    const ico = h('span', { class: 'cl-ico', textContent: '' }), det = h('small', { class: 'cl-det' })
    const li = h('li', { class: 'cl-wait' }, ico, h('span', { class: 'cl-t' }, h('b', { textContent: label }), det))
    rows.set(id, { li, ico, det }); list.append(li)
  }
  if (drawing) add('dessin', 'Terminer le dessin ouvert')
  add('note', 'Enregistrer tes notes sur ce PC')
  if (where) add('synchro', `Envoyer tes dernières modifications vers ${where}`)
  const later = h('button', { type: 'button', class: 'btn small ap-link cl-skip', textContent: 'Fermer sans attendre l’envoi', hidden: true })
  later.onclick = () => { later.disabled = true; skipNow() }
  const hint = h('p', { class: 'tp-hint cl-hint', hidden: true, textContent: 'Tes notes sont déjà enregistrées sur ce PC. Si tu fermes sans attendre, ce qui n’est pas encore parti sera envoyé au prochain lancement de Trame.' })
  const box = h('div', { class: 'dlg cl-box', role: 'alertdialog' },
    h('h3', { class: 'cl-h', textContent: 'Trame se ferme…' }),
    h('p', { class: 'cl-intro', textContent: 'Trame met tout à l’abri avant de se fermer :' }),
    list, hint, h('div', { class: 'cl-btns' }, later))
  box.setAttribute('aria-label', 'Trame se ferme')
  const ov = h('div', { class: 'overlay cl-ov' }, box)
  const timer = setTimeout(() => document.body.append(ov), SHOW_AFTER)
  return {
    skip,
    step(id, state, detail) {
      const r = rows.get(id)
      if (!r) return
      r.li.className = 'cl-' + state
      r.ico.textContent = state === 'ok' ? '✓' : state === 'skip' ? '–' : state === 'warn' ? '!' : ''
      if (detail !== undefined) r.det.textContent = detail
      if (id === 'synchro' && state === 'run') { later.hidden = false; hint.hidden = false }
      if (id === 'synchro' && state !== 'run') later.hidden = true
    },
    close() { clearTimeout(timer); ov.remove() },
  }
}
