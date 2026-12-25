/**
 * La pile des fonctions : des fiches décalées dont chaque languette dépasse. On lance la fiche du dessus (elle repasse
 * dessous), ou on touche une languette : la pile tourne jusqu'à elle. Sans JavaScript, les fiches se suivent à plat.
 */
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const FLING = 520, STAGGER = 45

export function startPile(pile: HTMLElement) {
  const cards = [...pile.querySelectorAll<HTMLElement>('.fiche')], n = cards.length
  const tab = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('.languette')!
  const count = document.querySelector<HTMLElement>('#pile-compte')!
  const depth = (i: number, from: number) => (i - from + n) % n
  let front = 0, timers: number[] = [], flying: Animation[] = []

  /** Place, ordre et accès au contenu : tout découle de la fiche du dessus. */
  function settle() {
    timers.forEach(clearTimeout); timers = []
    cards.forEach((c, i) => { const d = depth(i, front); c.style.setProperty('--d', String(d)); c.style.zIndex = String(n - d); mark(c, d === 0) })
    count.textContent = `${front + 1} / ${n}`
    measure()
  }
  function mark(c: HTMLElement, first: boolean) {
    c.classList.toggle('devant', first)
    c.querySelector<HTMLElement>('.corps')!.inert = !first
    if (first) tab(c).setAttribute('aria-current', 'true'); else { tab(c).removeAttribute('aria-current'); unfold(c, false) }
  }
  function unfold(c: HTMLElement, open: boolean) {
    c.classList.toggle('depliee', open)
    const b = c.querySelector<HTMLElement>('.suite')
    if (b) { b.textContent = open ? 'Réduire' : 'Lire la suite'; b.setAttribute('aria-expanded', String(open)) }
  }
  /** Toutes les fiches ont la hauteur de la plus grande ; une fiche dépliée agrandit la pile. */
  function measure() {
    pile.classList.add('mesure') // hauteur naturelle, sans l'étirement ni la transition
    const h = Math.max(...cards.map((c) => c.offsetHeight))
    pile.classList.remove('mesure')
    pile.style.setProperty('--h', h + 'px')
  }

  /** Amène la fiche `to` devant, par le chemin le plus court ; `from` : là où le doigt a lâché la carte. */
  function go(to: number, from = 0) {
    const ahead = depth(to, front), old = front
    if (!ahead) return
    flying.forEach((a) => a.cancel()); flying = []
    const forward = ahead <= n / 2, moved = forward ? ahead : n - ahead
    front = to
    settle()
    if (calm.matches) return
    for (let s = 0; s < moved; s++) {
      // vers l'avant, les fiches du dessus partent dessous ; en arrière, celles du fond repassent dessus
      const c = cards[forward ? (old + s) % n : (old - 1 - s + n) % n], wait = s * STAGGER
      const side = from > 0 || (!from && s % 2) ? 1 : -1, end = c.style.zIndex
      c.style.zIndex = String(forward ? 2 * n - s : 0)
      timers.push(window.setTimeout(() => { c.style.zIndex = end }, wait + FLING * 0.45))
      flying.push(c.animate([
        { translate: `${from}px 0`, rotate: `${from / 40}deg` },
        { translate: `${side * 104}% 0`, rotate: `${side * 9}deg`, offset: 0.45, easing: 'cubic-bezier(.3,0,.2,1)' },
        { translate: '0 0', rotate: '0deg' },
      ], { duration: FLING, delay: wait, easing: 'ease-in', fill: 'backwards' }))
    }
  }

  // ---- lancer la fiche du dessus
  let grab: { x: number; y: number; id: number; at: number; on: boolean } | null = null, dragged = false
  pile.addEventListener('pointerdown', (e) => {
    dragged = false
    if (e.button || !(e.target as Element).closest('.devant')) return
    grab = { x: e.clientX, y: e.clientY, id: e.pointerId, at: e.timeStamp, on: false }
  })
  pile.addEventListener('pointermove', (e) => {
    if (!grab || e.pointerId !== grab.id) return
    const dx = e.clientX - grab.x, c = cards[front]
    if (!grab.on) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - grab.y)) return
      grab.on = dragged = true
      pile.setPointerCapture(grab.id)
      c.classList.add('tenue')
      getSelection()?.removeAllRanges()
    }
    c.style.translate = `${dx}px 0`; c.style.rotate = `${dx / 40}deg`
  })
  const drop = (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return
    const { x, at, on } = grab, dx = e.clientX - x, c = cards[front]
    grab = null
    if (!on) return
    c.classList.remove('tenue')
    c.style.translate = c.style.rotate = ''
    const fast = Math.abs(dx) / Math.max(1, e.timeStamp - at) > 0.45
    if (e.type === 'pointerup' && (Math.abs(dx) > 90 || (fast && Math.abs(dx) > 24))) go((front + 1) % n, dx)
    else if (!calm.matches) c.animate([{ translate: `${dx}px 0`, rotate: `${dx / 40}deg` }, { translate: '0 0', rotate: '0deg' }], { duration: 260, easing: 'cubic-bezier(.2,1.4,.4,1)' })
  }
  pile.addEventListener('pointerup', drop)
  pile.addEventListener('pointercancel', drop)
  // un geste n'est pas un clic : pas de lien suivi en lançant la fiche, pas d'image « attrapée » par le navigateur
  pile.addEventListener('click', (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false } }, true)
  pile.addEventListener('dragstart', (e) => e.preventDefault())

  cards.forEach((c, i) => {
    // toute la partie visible d'une fiche du dessous l'appelle, pas seulement sa languette
    c.addEventListener('click', () => { if (i !== front) go(i) })
    tab(c).addEventListener('keydown', (e) => {
      const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: n - 1 }[e.key]
      if (to === undefined) return
      e.preventDefault()
      go((to + n) % n); tab(cards[front]).focus({ preventScroll: true })
    })
    c.querySelector('.suite')?.addEventListener('click', () => { unfold(c, !c.classList.contains('depliee')); measure() })
  })
  document.querySelector('#pile-avant')!.addEventListener('click', () => go((front - 1 + n) % n))
  document.querySelector('#pile-apres')!.addEventListener('click', () => go((front + 1) % n))

  const fromHash = () => { const i = cards.findIndex((c) => c.id && '#' + c.id === location.hash); if (i >= 0) { go(i); pile.scrollIntoView({ block: 'center' }) } }
  addEventListener('hashchange', fromHash)
  addEventListener('resize', measure)
  pile.closest('section')!.classList.add('empilee')
  settle()
  document.fonts?.ready.then(measure, measure)
  // la pile arrive serrée, puis s'ouvre quand on la voit : on comprend d'un coup combien il y en a
  if (!calm.matches) {
    pile.classList.add('serree')
    new IntersectionObserver((l, o) => { if (l.some((x) => x.isIntersecting)) { o.disconnect(); pile.classList.remove('serree') } }, { threshold: 0.3 }).observe(pile)
  }
  fromHash()
}
