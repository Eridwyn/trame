/**
 * Icônes brodées dans la page. `ic('pin')` donne le HTML à mettre dans un bouton, `dress(zone)` les dessine :
 * un petit canvas par icône, redessiné seulement si la taille, l'écran ou les couleurs changent.
 */
import { aim, css, drawStitches, mainColor, drawTrace, sew, toRgb, type Inks, type Sewn } from './stitch'
import { drawing, type IconName } from './drawings'

/** Le canvas dépasse un peu le bouton : un point ou un rebond n'est pas coupé au bord. */
const ROOM = 1.4

export interface Icon {
  el: HTMLElement; name: string; cv: HTMLCanvasElement; x: CanvasRenderingContext2D
  size: number; dpr: number; key: string; inks: Inks; dark: boolean
  sewn?: Sewn; full?: HTMLCanvasElement; trace?: HTMLCanvasElement
  /** part cousue (0 à 1), taille (1 = normale) et son élan */
  q: number; z: number; vz: number; zTo: number
  tween?: { from: number; to: number; at: number; ms: number }
}

const icons = new WeakMap<HTMLElement, Icon>()
const alive = new Set<HTMLElement>()
const waiting = new Set<Icon>()
let frame = 0

export const ic = (name: IconName) => `<span class="ic" data-ic="${name}" aria-hidden="true"></span>`

/** Une icône dans un bouton existant ; le texte lu à voix haute reste celui du bouton (aria-label, title). */
export function setIcon(b: HTMLElement, name: IconName) {
  const old = b.querySelector<HTMLElement>(':scope > .ic')
  if (old?.dataset.ic === name) return
  const box = document.createElement('span')
  box.innerHTML = ic(name)
  const el = box.firstElementChild as HTMLElement
  if (old) old.replaceWith(el)
  else b.replaceChildren(el)
  dress(b)
}

const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver((list) => { for (const e of list) { const i = icons.get(e.target as HTMLElement); if (i) queue(i) } }) : null

export function dress(root: ParentNode) {
  for (const el of root.querySelectorAll<HTMLElement>('.ic')) {
    if (icons.has(el) || !drawing(el.dataset.ic ?? '')) continue
    const cv = document.createElement('canvas'), x = cv.getContext?.('2d')
    if (!x) continue
    const said = el.querySelector('svg')?.getAttribute('aria-label')
    if (said) { el.setAttribute('role', 'img'); el.setAttribute('aria-label', said) }
    el.replaceChildren(cv)
    const icon: Icon = { el, name: el.dataset.ic!, cv, x, size: 0, dpr: 0, key: '', inks: FALLBACK, dark: true, q: 1, z: 1, vz: 0, zTo: 1 }
    el.closest('button')?.style.setProperty('--ic-c', css(mainColor(icon.name))) // couleur des points sous un bouton actif
    icons.set(el, icon); alive.add(el)
    sizes?.observe(el)
    queue(icon)
  }
  watchTheme()
}
export const iconOf = (el: Element | null | undefined) => (el ? icons.get(el as HTMLElement) : undefined)

function queue(i: Icon) {
  waiting.add(i)
  frame ||= requestAnimationFrame(work)
}
/** Quelques icônes par image : ouvrir Trame ne se fige pas pendant qu'elles se dessinent. */
function work() {
  frame = 0
  const end = performance.now() + 10
  for (const i of waiting) {
    waiting.delete(i)
    if (measure(i)) draw(i)
    if (performance.now() > end) break
  }
  if (waiting.size) frame = requestAnimationFrame(work)
}

/** La couleur d'une seule icône a changé (palette). */
export function refreshIcon(el: HTMLElement) { const i = icons.get(el); if (i) queue(i) }

const FALLBACK: Inks = { ink: [228, 230, 240], last: [255, 86, 116] }
/** Relit taille, écran et couleurs. Vrai si l'icône est à l'écran (il faut la dessiner). */
export function measure(i: Icon): boolean {
  if (!i.el.isConnected) return false
  const size = i.el.clientWidth
  if (!size) return false
  const st = getComputedStyle(i.el), dpr = Math.min(3, devicePixelRatio || 1), last = st.getPropertyValue('--pal-last')
  const key = [size, dpr, st.color, last].join('|')
  if (key === i.key) return true
  i.inks = { ink: toRgb(st.color, FALLBACK.ink), last: last ? toRgb(last, FALLBACK.last) : toRgb(drawing(i.name)!.c, FALLBACK.last) }
  const [r, g, b] = i.inks.ink
  Object.assign(i, { size, dpr, key, dark: r * 0.3 + g * 0.59 + b * 0.11 > 128, sewn: undefined, full: undefined, trace: undefined })
  i.cv.width = i.cv.height = Math.round(size * ROOM * dpr)
  return true
}

const ready = new Map<string, { sewn: Sewn; full: HTMLCanvasElement }>()
function sheet(i: Icon, paint: (x: CanvasRenderingContext2D) => void) {
  // dessinée deux fois trop grande puis réduite : les points restent nets
  const c = document.createElement('canvas'), s = (c.width = c.height = Math.ceil(i.size * ROOM * i.dpr * 2)), x = c.getContext('2d')!
  x.translate(s / 2, s / 2)
  aim(x, i.name, (i.size / 64) * i.dpr * 2)
  paint(x)
  return c
}
/** Points et image finie d'une icône, gardés en mémoire (la même icône à la même taille n'est cousue qu'une fois). */
export function prepare(i: Icon) {
  if (i.sewn) return
  const key = i.name + '|' + i.key
  let r = ready.get(key)
  if (!r) {
    const sewn = sew(i.name, (i.size / 64) * i.dpr, i.inks)
    r = { sewn, full: sheet(i, (x) => drawStitches(x, sewn, Infinity, i.dark)) }
    if (ready.size > 240) ready.clear()
    ready.set(key, r)
  }
  Object.assign(i, r)
}

export function draw(i: Icon) {
  if (!i.key) return
  prepare(i)
  const { x, cv, dpr, size } = i, mid = cv.width / 2, side = cv.width * i.z
  x.setTransform(1, 0, 0, 1, 0, 0)
  x.clearRect(0, 0, cv.width, cv.height)
  x.imageSmoothingQuality = 'high'
  if (i.q >= 1) { x.drawImage(i.full!, mid - side / 2, mid - side / 2, side, side); return }
  i.trace ??= sheet(i, (t) => drawTrace(t, i.name, i.inks))
  x.drawImage(i.trace, mid - side / 2, mid - side / 2, side, side)
  if (i.q <= 0) return
  x.translate(mid, mid)
  aim(x, i.name, (size / 64) * dpr * i.z)
  drawStitches(x, i.sewn!, i.q * i.sewn!.list.length, i.dark)
}

/** Couleurs de l'interface ou zoom changés : seules les icônes qui en dépendent sont refaites. */
export function refresh() {
  for (const el of alive) {
    const i = icons.get(el)
    if (!el.isConnected || !i) { alive.delete(el); sizes?.unobserve(el); continue }
    queue(i)
  }
}
let watching = false
function watchTheme() {
  if (watching || typeof MutationObserver !== 'function') return
  watching = true
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true })
  new MutationObserver(refresh).observe(document.body, { attributes: true, attributeFilter: ['style', 'data-z-side', 'data-z-top', 'data-z-dlg', 'data-look-top'] })
  addEventListener('resize', refresh)
}
