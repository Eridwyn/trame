/**
 * Le fil : un vrai fil souple qui quitte les autres icônes d'une barre pour venir broder celle qu'on ouvre,
 * et qui y reste tant que son panneau est ouvert. Rien ne tourne au repos ; rien ne bouge si l'appareil demande
 * moins d'animations. Le clic, lui, agit toujours tout de suite : le fil ne fait que suivre.
 */
import { clamp, css, mainColor, mix, needle, type RGB } from './stitch'
import { draw, iconOf, measure, prepare, type Icon } from './icon'

const GROUPS = '.topbar,.tb-row,.tb-quick,.brand-tools'
/** Ce qui est ouvert tant que l'icône garde le fil. Les autres boutons se recousent simplement. */
const OPENS: Record<string, string> = {
  find: '#findHost .findbar:not([hidden])', toc: '#tocPop:not([hidden])', versions: '.overlay', share: '.overlay', cloud: '.overlay', sync: '.overlay',
  tools: '.overlay', cmd: '.overlay', link: '.overlay', video: '.overlay', comment: '.overlay', table: '.tr-size', more: '.ctxmenu,.tb-more.open', plus: '.tb-more.open,.ins-menu',
  fg: '.fgpal .pal.open', hl: '.hlpal .pal.open', fonts: '.aa-menu.open',
}
const calm = () => typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion:reduce)').matches
const ease = (t: number) => { t = clamp(t); return t * t * (3 - 2 * t) }
const WHITE: RGB = [255, 250, 240]

interface Point { x: number; y: number; px: number; py: number }
interface Rope { from: Icon; to: Icon; kind: 'gather' | 'return' | 'launch'; at: number; age: number; slack?: number; p?: Point[]; dead?: boolean; /** où court ce fil : chaque barre a sa feuille */ on: Sheet }
interface Sheet { cv: HTMLCanvasElement; x: CanvasRenderingContext2D; left: number; top: number; w: number; h: number }

let now = 0, last = 0, raf = 0, spare = 0
const moving = new Set<Icon>()
let ropes: Rope[] = []
const sheets = new Map<Element, Sheet>()
let held: { group: Element; icon: Icon; sel: string; timer: number } | null = null

const seen = (el: HTMLElement) => el.offsetParent !== null && el.clientWidth > 0
/** Icônes visibles d'une barre, sans celles d'un bouton actif : ce qui est actif reste brodé. */
const free = (group: Element, but?: Icon) => [...group.querySelectorAll<HTMLElement>('.ic')].filter((el) => seen(el) && !el.closest('.on'))
  .map((el) => iconOf(el)).filter((i): i is Icon => !!i && i !== but && measure(i))

function to(i: Icon, q: number, wait: number, ms: number) { i.tween = { from: i.q, to: q, at: now + wait, ms }; moving.add(i) }
function run() { if (!raf) { last = 0; raf = requestAnimationFrame(loop) } }
const center = (i: Icon) => { const r = i.el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }
const near = (list: Icon[], hub: Icon) => { const [x, y] = center(hub); return list.map((i) => { const [a, b] = center(i); return { i, d: Math.hypot(a - x, (b - y) * 3) } }).sort((a, b) => a.d - b.d) }

/** L'icône se recoud sur place. */
export function restitch(i: Icon) {
  if (calm() || !measure(i)) return
  i.q = 0; i.vz = 1.5
  to(i, 1, 0, 430); run()
}

function gather(i: Icon, group: Element, sel: string) {
  if (held?.icon === i) return
  release(false)
  held = { group, icon: i, sel, timer: window.setInterval(() => { if (!document.querySelector(sel) || !i.el.isConnected) release() }, 120) }
  spotlight(group, sel)
  const on = open(group)
  near(free(group, i), i).forEach(({ i: o, d }, n) => {
    if (on && n < 6 && o.q > 0.05) ropes.push({ from: o, to: i, kind: 'gather', at: now, age: 0, on })
    o.zTo = 1; to(o, 0, Math.min(150, (d / i.size) * 14), 460)
  })
  i.q = 0; i.zTo = 1.1; to(i, 1, 130, 620); run()
}

/** Panneau refermé (ou retour à l'écriture) : le fil repart broder les autres. */
function release(back = true) {
  if (!held) return
  const { group, icon, timer } = held
  clearInterval(timer); held = null; ropes = ropes.filter((r) => r.from !== icon && r.to !== icon)
  icon.zTo = 1; to(icon, 1, 0, 200)
  const others = near([...group.querySelectorAll<HTMLElement>('.ic')].map((el) => iconOf(el)).filter((o): o is Icon => !!o && o !== icon && o.q < 1), icon)
  const on = back ? open(group) : null
  others.forEach(({ i: o, d }, n) => {
    if (!seen(o.el)) { o.q = 1; o.tween = undefined; return } // cachée entre-temps : entière à son retour
    if (on && n < 6) ropes.push({ from: icon, to: o, kind: 'return', at: now, age: 0, on })
    to(o, 1, 70 + Math.min(170, (d / icon.size) * 14), 540)
  })
  run()
}

const drawn = new WeakSet<Element>()
/** La première fois qu'on voit une barre : un seul fil coud ses icônes l'une après l'autre. */
function launch(group: Element, total = 1700) {
  const list = free(group)
  if (calm() || list.length < 2 || drawn.has(group)) return
  drawn.add(group)
  const on = open(group), gap = Math.min(190, total / list.length)
  list.forEach((i, n) => {
    i.q = 0; to(i, 1, n * gap, Math.max(260, gap * 1.35)); draw(i)
    const p = list[n - 1]
    if (on && p && Math.abs(center(p)[1] - center(i)[1]) < 4) ropes.push({ from: p, to: i, kind: 'launch', at: now + n * gap - 60, age: 0, on })
  })
  run()
}

/** La feuille où court le fil, juste au-dessus de la barre ; retirée dès qu'il n'y a plus de fil. */
function open(group: Element): Sheet | null {
  const old = sheets.get(group)
  if (old) { old.cv.remove(); sheets.delete(group); ropes = ropes.filter((r) => r.on !== old) }
  const r = group.getBoundingClientRect(), cv = document.createElement('canvas'), x = cv.getContext('2d'), d = Math.min(3, devicePixelRatio || 1)
  if (!x || !r.width) return null
  cv.className = 'ic-thread'; cv.setAttribute('aria-hidden', 'true')
  cv.width = r.width * d; cv.height = r.height * d
  Object.assign(cv.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
  document.body.append(cv)
  x.scale(d, d)
  const s = { cv, x, left: r.left, top: r.top, w: r.width, h: r.height }
  sheets.set(group, s)
  return s
}

function loop(t: number) {
  const dt = Math.min(40, last ? t - last : 16)
  raf = 0; last = t; now += dt
  for (const i of moving) {
    if (!i.el.isConnected) { moving.delete(i); continue }
    const w = i.tween
    if (w) { i.q = w.from + (w.to - w.from) * ease((now - w.at) / w.ms); if (now >= w.at + w.ms) { i.q = w.to; i.tween = undefined } }
    for (let n = 0; n < 4; n++) { i.vz += ((i.zTo - i.z) * 420 - i.vz * 21) * (dt / 4000); i.z += i.vz * (dt / 4000) }
    if (!i.tween && Math.abs(i.zTo - i.z) + Math.abs(i.vz) * 0.02 < 0.0015) { i.z = i.zTo; i.vz = 0; moving.delete(i) }
    if (seen(i.el)) draw(i)
  }
  spare += dt
  for (let n = 0; spare > 8.3 && n < 6; n++) { spare -= 8.3; for (const r of ropes) if (r.at <= now) pull(r) }
  ropes = ropes.filter((r) => !r.dead)
  for (const [g, s] of sheets) {
    const r = g.getBoundingClientRect() // la barre a bougé (défilement, sélection) : le fil la suit ; cachée : plus de fil
    if (!r.width) ropes = ropes.filter((o) => o.on !== s)
    else if (r.left !== s.left || r.top !== s.top) { s.left = r.left; s.top = r.top; s.cv.style.left = r.left + 'px'; s.cv.style.top = r.top + 'px' }
    if (ropes.some((r) => r.on === s)) paint(s); else { s.cv.remove(); sheets.delete(g) }
  }
  if (moving.size || ropes.length) raf = requestAnimationFrame(loop)
}

/** Où est l'aiguille d'une icône, dans la feuille du fil. */
function tip(i: Icon, on: Sheet): [number, number] {
  prepare(i)
  const [x, y] = center(i), [a, b] = needle(i.name, i.sewn!, i.q), s = (i.size / 64) * i.z
  return [x - on.left + a * s, y - on.top + b * s]
}

/** Une corde de 20 points : elle pend, se tend, puis rentre dans l'icône. */
function pull(r: Rope) {
  if (!r.from.el.isConnected || !r.to.el.isConnected) { r.dead = true; return }
  const N = 20, a = tip(r.from, r.on), z = tip(r.to, r.on), size = r.to.size
  const p = (r.p ??= Array.from({ length: N }, () => ({ x: a[0], y: a[1], px: a[0], py: a[1] })))
  r.age++
  const e = ease(r.age / 22), ex = a[0] + (z[0] - a[0]) * e, ey = a[1] + (z[1] - a[1]) * e + Math.sin(e * Math.PI) * size * 0.35
  const loose = r.age > 150 || (r.kind === 'return' ? r.to.q > 0.97 : r.kind === 'launch' ? r.to.q > 0.12 : r.from.q < 0.03)
  if (loose && r.age >= 22) r.slack = (r.slack ?? 1) * 0.86
  const step = (Math.hypot(ex - a[0], ey - a[1]) * 1.02 * (r.slack ?? 1) + (r.slack ? 0 : size * 0.06)) / (N - 1), drag = r.slack ? 0.72 : 0.94
  for (const q of p) {
    const vx = (q.x - q.px) * drag, vy = (q.y - q.py) * drag
    q.px = q.x; q.py = q.y; q.x += vx; q.y = Math.max(3, Math.min(q.y + vy + size * 0.0042, r.on.h - 3))
  }
  for (let i = 0; i < 14; i++) {
    if (!r.slack) { p[0].x = a[0]; p[0].y = a[1] }
    p[N - 1].x = ex; p[N - 1].y = ey
    for (let j = 1; j < N; j++) {
      const u = p[j - 1], v = p[j], dx = v.x - u.x, dy = v.y - u.y, d = Math.hypot(dx, dy) || 0.001
      if (d <= step) continue
      const c = (d - step) / d / 2
      u.x += dx * c; u.y += dy * c; v.x -= dx * c; v.y -= dy * c
    }
  }
  if (r.slack && r.slack < 0.02) r.dead = true
}

function paint(on: Sheet) {
  const { x, w: W, h: H } = on
  x.clearRect(0, 0, W, H)
  x.lineCap = 'round'; x.lineJoin = 'round'
  for (const r of ropes) {
    const p = r.p
    if (!p || r.on !== on) continue
    const w = Math.max(1.15, (r.to.size / 64) * 1.8), a = mainColor(r.from.name), b = mainColor(r.to.name), s = p[0], e = p[p.length - 1], path = new Path2D()
    const shade = (t: number) => { const g = x.createLinearGradient(s.x, s.y, e.x + 0.01, e.y); g.addColorStop(0, css(mix(a, WHITE, t))); g.addColorStop(1, css(mix(b, WHITE, t))); return g }
    path.moveTo(s.x, s.y)
    for (let i = 1; i < p.length - 1; i++) path.quadraticCurveTo(p[i].x, p[i].y, (p[i].x + p[i + 1].x) / 2, (p[i].y + p[i + 1].y) / 2)
    path.lineTo(e.x, e.y)
    x.save(); x.translate(0, w * 0.8); x.strokeStyle = `rgba(6,7,16,${r.to.dark ? 0.34 : 0.16})`; x.lineWidth = w * 1.2; x.stroke(path); x.restore()
    x.strokeStyle = shade(0); x.lineWidth = w; x.stroke(path)
    x.strokeStyle = shade(0.6); x.lineWidth = w * 0.34; x.setLineDash([w * 0.9, w * 1.1]); x.stroke(path); x.setLineDash([])
  }
}

/** Une fenêtre s'ouvre par-dessus Trame : son voile laisse la barre au clair, on voit le fil travailler. */
function spotlight(group: Element, sel: string) {
  const veil = document.querySelector<HTMLElement>(sel), r = group.getBoundingClientRect()
  if (!veil?.matches('.overlay')) return
  veil.classList.add('ic-clear')
  addEventListener('resize', () => veil.classList.remove('ic-clear'), { once: true }) // la barre a bougé : voile entier
  for (const [k, v] of [['x', r.left], ['y', r.top], ['w', r.width], ['h', r.height]] as const) veil.style.setProperty('--clear-' + k, v + 'px')
}

/** La barre légère, la première fois qu'elle apparaît : cousue vite, sans attendre pour s'en servir. */
export const greet = (row: Element) => launch(row, 700)

/** Un clic sur un bouton : son icône se recoud, et prend le fil des autres s'il a ouvert quelque chose. */
function clicked(b: HTMLElement) {
  const group = b.closest(GROUPS), box = b.closest<HTMLElement>('.tb-pal') ?? b, el = box.querySelector<HTMLElement>('.ic'), i = iconOf(el)
  if (!group || !i || !el || calm()) return
  const sel = OPENS[i.name], was = held?.icon === i, on = b.classList.contains('on')
  let tries = 0
  const look = () => {
    if (!i.el.isConnected || !seen(i.el)) return
    if (sel && document.querySelector(sel)) { gather(i, group, sel); return }
    if (tries === 0 && !was && !(on && !b.classList.contains('on'))) restitch(i) // un bouton qu'on éteint ne se recoud pas
    if (sel && ++tries < 22) setTimeout(look, 30) // fenêtre chargée à la demande
  }
  setTimeout(look)
}

let wired = false
/** À appeler une fois la page de Trame en place. */
export function wireStitches() {
  if (!wired) {
    wired = true
    document.addEventListener('click', (e) => { const b = (e.target as Element | null)?.closest?.('button'); if (b && !b.disabled) clicked(b) }, true)
    // de retour dans la note : le fil revient, même si un panneau reste ouvert à côté
    const back = (e: Event) => { if (held && (e.target as Element | null)?.closest?.('.ProseMirror')) release() }
    document.addEventListener('keydown', back, true); document.addEventListener('pointerdown', back, true)
  }
  if (typeof IntersectionObserver !== 'function') return
  // le grand dessin : une seule fois par barre, la première fois qu'on la voit
  const once = new IntersectionObserver((list) => { for (const { target, isIntersecting } of list) if (isIntersecting) { once.unobserve(target); launch(target) } })
  for (const g of document.querySelectorAll('.topbar,.brand-tools,.tb-quick,.toolbar>.tb-main>.tb-row:first-child')) once.observe(g)
}
