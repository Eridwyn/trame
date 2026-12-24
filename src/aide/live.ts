/** Ce qui bouge dans une fiche affichée, sur le site comme dans Trame : film, images absentes, logo de la fin. */
import { mood } from './render'

const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches

/** Branche les films et les images de `box` ; renvoie de quoi tout débrancher. */
export function enliven(box: HTMLElement): () => void {
  const play = (v: HTMLVideoElement) => { v.muted = true; void v.play().catch(() => { /* lecture auto refusée : le bouton reste */ }) }
  const io = new IntersectionObserver((list) => {
    for (const e of list) {
      if (e.target instanceof HTMLVideoElement) { if (e.isIntersecting) { if (!calm() && !e.target.dataset.held) play(e.target) } else e.target.pause() }
      else if (e.isIntersecting) { io.unobserve(e.target); if (!calm()) { mood(e.target, 'tisse'); setTimeout(() => mood(e.target, 'joie', 1700), 1500) } }
    }
  }, { threshold: 0.35 })
  for (const v of box.querySelectorAll('video')) {
    const b = v.parentElement!.querySelector<HTMLButtonElement>('[data-play]')!
    v.addEventListener('play', () => { b.textContent = 'Pause' })
    v.addEventListener('pause', () => { b.textContent = 'Lecture' })
    // hors ligne, ou site injoignable : la fiche se lit sans son film
    v.addEventListener('error', () => { v.parentElement!.hidden = true })
    b.onclick = () => { if (v.paused) { delete v.dataset.held; play(v) } else { v.dataset.held = '1'; v.pause() } }
    io.observe(v)
  }
  for (const i of box.querySelectorAll<HTMLImageElement>('figure img')) i.addEventListener('error', () => { i.closest('figure')!.hidden = true })
  for (const f of box.querySelectorAll('.a-fin')) io.observe(f)
  return () => { io.disconnect(); for (const v of box.querySelectorAll('video')) v.pause() }
}
