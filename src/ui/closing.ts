/**
 * 0.3.11 : fenêtre « Trame se ferme… » de Trame.exe. Au centre, le logo de Trame qui se tisse (fils de trame
 * tirés, puis le fil de chaîne passé dessus-dessous) ; en dessous, ce que Trame fait à cet instant : dessin
 * terminé, notes enregistrées sur ce PC, dernières modifications envoyées à la synchro. Montrée seulement si la
 * fermeture dure (pas de clignotement quand tout va vite). « Fermer sans attendre l'envoi » n'apparaît qu'une
 * fois les notes enregistrées ici : l'envoi repartira au prochain lancement. Moins d'animations demandées
 * (Windows) : logo fixe, rien ne bouge.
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
const NS = 'http://www.w3.org/2000/svg'

/** Le logo « page tissée », chaque fil prêt à être tiré (pathLength 1 : même vitesse quelle que soit sa longueur). */
function weave(): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', '0 0 64 64'); svg.setAttribute('class', 'cl-logo'); svg.setAttribute('aria-hidden', 'true')
  const el = (tag: string, cls: string, a: Record<string, string | number>) => {
    const e = document.createElementNS(NS, tag)
    e.setAttribute('class', cls)
    for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v))
    e.setAttribute('pathLength', '1')
    svg.append(e)
  }
  el('path', 'cl-page', { d: 'M13 6H41L54 19V55Q54 58 51 58H13Q10 58 10 55V9Q10 6 13 6Z' })
  el('path', 'cl-fold', { d: 'M41 6V17Q41 19 43 19H54Z' })
  el('line', 'cl-weft cl-w1', { x1: 18, y1: 25, x2: 46, y2: 25 })
  el('line', 'cl-weft cl-w2', { x1: 18, y1: 34, x2: 46, y2: 34 })
  el('line', 'cl-weft cl-w3', { x1: 18, y1: 43, x2: 37, y2: 43 })
  // le fil de chaîne passe AU-DESSUS des fils 1 et 3 (trou dans le fil de trame)…
  el('line', 'cl-gap cl-g1', { x1: 30, y1: 22.6, x2: 30, y2: 27.4 })
  el('line', 'cl-gap cl-g3', { x1: 30, y1: 40.6, x2: 30, y2: 45.4 })
  el('line', 'cl-warp', { x1: 30, y1: 17, x2: 30, y2: 51 })
  // … et SOUS le fil 2 (trou dans le fil de chaîne, fil de trame repassé dessus)
  el('line', 'cl-gap cl-g2', { x1: 30, y1: 30.7, x2: 30, y2: 37.3 })
  el('line', 'cl-over', { x1: 27.4, y1: 34, x2: 32.6, y2: 34 })
  return svg
}

export function closingWindow(places: string[], drawing: boolean): CloseUi {
  let skipNow!: () => void
  const skip = new Promise<void>((r) => { skipNow = r })
  const where = places.map((x) => (x.startsWith('coffre local') ? 'ton ' + x : x)).join(' et ')
  const steps: CloseStep[] = [...(drawing ? ['dessin' as const] : []), 'note', ...(where ? ['synchro' as const] : [])]
  const doing: Record<CloseStep, string> = {
    dessin: 'Trame termine le dessin ouvert…',
    note: 'Trame enregistre tes notes sur ce PC…',
    synchro: `Trame envoie tes dernières modifications vers ${where}…`,
  }
  const title = h('p', { class: 'cl-now', textContent: doing[steps[0]] })
  const det = h('p', { class: 'cl-det' })
  const fill = h('i')
  const bar = h('div', { class: 'cl-bar', hidden: true }, fill)
  const count = h('p', { class: 'cl-count' })
  const later = h('button', { type: 'button', class: 'btn small ap-link cl-skip', textContent: 'Fermer sans attendre l’envoi', hidden: true })
  later.onclick = () => { later.disabled = true; skipNow() }
  const hint = h('p', { class: 'cl-hint', hidden: true, textContent: 'Tes notes sont déjà enregistrées sur ce PC. Ce qui n’est pas encore parti sera envoyé au prochain lancement de Trame.' })
  const box = h('div', { class: 'dlg cl-box', role: 'alertdialog' },
    weave(), h('h3', { class: 'cl-h', textContent: 'Trame se ferme' }), title, det, bar, count, hint, later)
  box.setAttribute('aria-label', 'Trame se ferme')
  title.setAttribute('aria-live', 'polite')
  const ov = h('div', { class: 'overlay cl-ov' }, box)
  const timer = setTimeout(() => document.body.append(ov), SHOW_AFTER)
  return {
    skip,
    step(id, state, detail) {
      const i = steps.indexOf(id)
      if (i < 0) return
      count.textContent = steps.length > 1 ? `Étape ${i + 1} sur ${steps.length}` : ''
      if (state === 'run') {
        title.textContent = doing[id]
        det.textContent = detail ?? ''
        const m = /^(\d+) \/ (\d+)/.exec(detail ?? '')
        bar.hidden = !m
        if (m) fill.style.width = `${Math.round((+m[1] / Math.max(1, +m[2])) * 100)}%`
        if (id === 'synchro') { later.hidden = false; hint.hidden = false }
        return
      }
      bar.hidden = true
      if (id === 'synchro' || i === steps.length - 1) {
        later.hidden = true; hint.hidden = true
        box.classList.add(state === 'warn' ? 'cl-warn' : 'cl-done')
        title.textContent = state === 'warn' ? 'Tes notes sont enregistrées sur ce PC.' : 'Tout est à l’abri. À bientôt !'
        det.textContent = state === 'warn' ? detail ?? '' : ''
        count.textContent = ''
      }
    },
    close() { clearTimeout(timer); ov.remove() },
  }
}
