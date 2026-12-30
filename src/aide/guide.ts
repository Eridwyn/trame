/**
 * Le guide pas à pas : éclaire le vrai bouton à toucher et suit ce que fait la personne. À tout moment il montre la
 * première étape qui n'est pas faite, d'après l'état réel de Trame : on peut aller plus vite, revenir en arrière,
 * se tromper ou fermer une fenêtre, il retombe sur ses pieds.
 */
import { dress } from '../icons/icon'
import { fullBarForGuide } from '../ui/bar'
import type { App } from '../ui/app'
import { h, toast } from '../ui/dom'
import { isPhone } from '../ui/phone'
import { GUIDES, shown, type Ctx, type Guide, type Step } from './guides'
import { logo, mood, rich } from './render'
import './aide.css'
import './guide.css'

interface Run { id: string; g: Guide; c: Ctx; note: string | null; used: Set<Step>; wrong: string; step: Step | null; since: number; skip: number; over: boolean; /** étape montrée, et depuis quand elle semble défaite */ at: number; back: number; kept: Set<Step> }
let run: Run | null = null
let root: HTMLElement | null = null
let timer: ReturnType<typeof setInterval> | undefined
let showing = false
let openHelp: (app: App, id?: string) => void = () => {}
let closeHelp = () => {}
/** Le panneau d'aide se branche ici (il charge ce module, pas l'inverse). */
export const wirePanel = (open: typeof openHelp, close: () => void) => { openHelp = open; closeHelp = close }
export const guiding = () => run?.id ?? null

const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches
const say = (c: Ctx, t: Step['text']) => (typeof t === 'function' ? t(c) : t).replace(/§/g, c.phone ? 'Touche' : 'Clique sur')
const target = (s: Step, c: Ctx): HTMLElement | null => {
  const el = typeof s.at === 'string' ? [...document.querySelectorAll(s.at)].find(shown) : s.at(c)
  return shown(el) ? el : null
}
const locked = () => !!document.getElementById('lockScreen') || !!document.querySelector('iframe.ink-frame:not([hidden])')

/** Étapes utiles ici ; une étape conditionnelle déjà rencontrée reste comptée. */
const steps = (r: Run) => r.g.steps.filter((s) => r.used.has(s) || !s.when || (s.when(r.c) && !!r.used.add(s)))

const isDone = (s: Step, r: Run) => r.kept.has(s) || (!!s.done?.(r.c) && (!s.once || !!r.kept.add(s)))

function current(r: Run): { step: Step | null; el: HTMLElement | null; at: number; of: number; end?: boolean } {
  const list = steps(r)
  const pick = (i: number) => ({ step: list[i], el: target(list[i], r.c), at: i + 1, of: list.length })
  const needed = list.findIndex((s) => s.must && !isDone(s, r))
  if (needed >= 0) return pick(needed)
  let last = -1
  for (let i = list.length - 1; i >= 0; i--) if (!list[i].must && target(list[i], r.c)) { last = i; break }
  if (last < 0) {
    const i = list.findIndex((s) => !s.must && !isDone(s, r))
    return i < 0 ? { step: null, el: null, at: 0, of: list.length, end: true } : pick(i)
  }
  for (let i = 0; i < last; i++) if (!list[i].must && list[i].done && !isDone(list[i], r) && target(list[i], r.c)) return pick(i)
  if (!isDone(list[last], r)) return pick(last)
  return last === list.length - 1 ? { step: null, el: null, at: 0, of: list.length, end: true } : pick(last + 1)
}

export function startGuide(app: App, id: string, ready = false) {
  const g = GUIDES[id]
  if (!g) { openHelp(app, id); return }
  if (g.ready && !ready) { void g.ready().then(() => startGuide(app, id, true)); return }
  endGuide()
  closeHelp()
  const c: Ctx = { app, phone: isPhone(), before: { text: app.current ? app.editor.state.doc.textContent : '', notes: app.store.active.length } }
  const no = g.no?.(c)
  if (no) { finish(app, id, no, 'perdu'); return }
  run = { id, g, c, note: g.note && !app.atHome ? app.current?.id ?? null : null, used: new Set(), wrong: '', step: null, since: 0, skip: -1, over: false, at: 0, back: 0, kept: new Set() }
  fullBarForGuide(true)
  mount()
  timer = setInterval(tick, 200)
  tick()
}

/** Ferme le guide. `later` : propose de le reprendre. */
export function endGuide(later = false) {
  const r = run
  clearInterval(timer); run = null; showing = false
  fullBarForGuide(false)
  root?.remove(); root = null
  document.removeEventListener('pointerdown', press, true); document.removeEventListener('pointerup', release, true)
  document.removeEventListener('click', watch, true); document.removeEventListener('keydown', escape)
  removeEventListener('scroll', place, true); removeEventListener('resize', place)
  document.querySelector('.g-again')?.remove()
  if (later && r) again(r.c.app, r.id, r.g)
}

function mount() {
  root = h('div', { class: 'aide in-app g-root' })
  root.dataset.guide = ''
  shield(root)
  document.body.append(root)
  document.addEventListener('pointerdown', press, true); document.addEventListener('pointerup', release, true)
  document.addEventListener('click', watch, true); document.addEventListener('keydown', before, true); document.addEventListener('keydown', escape)
  addEventListener('scroll', place, true); addEventListener('resize', place)
}

// Toucher la bulle ne ferme ni un menu, ni une palette, et garde la sélection dans la note.
const shielded = new Set<HTMLElement>()
let shieldOn = false
function shield(el: HTMLElement) {
  shielded.add(el)
  if (shieldOn) return
  shieldOn = true
  for (const t of ['mousedown', 'pointerdown', 'touchstart'] as const) {
    addEventListener(t, (e) => {
      if (![...shielded].some((x) => x.contains(e.target as Node))) return
      e.stopPropagation()
      if (t === 'mousedown') e.preventDefault()
    }, { capture: true, passive: false })
  }
}

let listOpen = false
const before = () => { listOpen = !!document.querySelector('.sg-box') }
const escape = (e: KeyboardEvent) => {
  // dans la note, l'éditeur prend toujours la touche sans rien en faire, sauf pour fermer la liste des liens [[
  const taken = e.defaultPrevented && (listOpen || !(e.target as Element).closest?.('.ProseMirror'))
  if (e.key !== 'Escape' || taken || document.querySelector('.overlay,.ctxmenu,.pal.open')) return
  endGuide(true)
}

/** L'étape finit le guide dès qu'on touche son bouton. */
const closing = (n: ReturnType<typeof current>) => n.at === n.of && !!n.step && !n.step.done && !n.step.read && !n.step.must
// une couleur est posée dès qu'on appuie, et sa palette se ferme avant le « click » : on retient ce qui est pressé
let pressed: Step | null = null
const press = (e: PointerEvent) => {
  const now = run && !showing ? current(run) : null
  pressed = now && closing(now) && now.el?.contains(e.target as Node) ? now.step : null
}
const release = () => { if (run && pressed) over(run); pressed = null }

/** Ce que la personne touche : la dernière étape faite termine le guide, un autre bouton de Trame est nommé. */
function watch(e: MouseEvent) {
  const r = run, el = e.target as HTMLElement
  if (!r || showing || r.over || root?.contains(el)) return
  const now = current(r)
  if (now.el?.contains(el)) {
    r.wrong = ''
    if (now.step?.go) { const go = now.step.go; setTimeout(() => { if (run === r) startGuide(r.c.app, go) }, 250) }
    else if (closing(now)) over(r)
    return
  }
  const b = el.closest<HTMLElement>('.toolbar button,.topbar button,.ctxmenu button,.side-foot button,.newrow button')
  if (!b || !now.el) return
  const name = (b.getAttribute('aria-label') || b.title || b.textContent || '').split(/ ?[(:]/)[0].trim()
  setTimeout(() => {
    if (run !== r || !name || current(r).step !== now.step) return
    r.wrong = `Celui-là, c’est «${name}». Le bon est éclairé.`
    draw(true)
  }, 350)
}

/** Dernier geste fait : le temps que Trame réagisse, puis le mot de la fin. */
const over = (r: Run) => { if (r.over) return; r.over = true; setTimeout(() => { if (run === r) done(r) }, 300) }
const done = (r: Run) => finish(r.c.app, r.id, (r.g.yours ? 'À toi ! ' : 'Voilà, c’est fait ! ') + (typeof r.g.after === 'function' ? r.g.after(r.c) : r.g.after), 'joie')

/** Dernière bulle : c'est fait, ou pourquoi ce n'est pas possible ici. */
function finish(app: App, id: string, text: string, how: 'joie' | 'perdu') {
  endGuide()
  mount()
  const read = h('button', { type: 'button', textContent: 'Lire la fiche' }), ok = h('button', { type: 'button', class: 'p', textContent: how === 'joie' ? 'Terminer' : 'D’accord' })
  read.onclick = () => { endGuide(); openHelp(app, id) }
  ok.onclick = () => endGuide()
  root!.append(bubble(text, how, [read, ok]))
  place()
}

function bubble(text: string, m: '' | 'joie' | 'perdu', acts: HTMLElement[], left = '') {
  const b = h('div', { class: 'g-bul', role: 'status', innerHTML: `${logo()}<p class="g-tx">${rich(text)}</p>` })
  dress(b)
  mood(b, m)
  const x = h('button', { type: 'button', class: 'g-x', textContent: '×' })
  x.setAttribute('aria-label', 'Arrêter le guide')
  x.onclick = () => endGuide(!!run)
  b.append(x, h('div', { class: 'g-ba' }, h('span', { textContent: left }), ...acts))
  return b
}

let drawn = ''
function tick() {
  const r = run
  if (!r || showing || r.over) return
  if (locked()) { root!.hidden = true; return }
  root!.hidden = false
  const cur = r.c.app.current?.id ?? null
  if (r.g.note && !r.note && cur && !r.c.app.atHome) { r.note = cur; r.c.before.text = r.c.app.editor.state.doc.textContent }
  draw()
}

function draw(shake = false) {
  const r = run!
  const app = r.c.app
  if (r.note && app.current && app.current.id !== r.note && !app.atHome) {
    if (drawn === 'note') return
    drawn = 'note'
    const back = h('button', { type: 'button', textContent: 'Revenir à l’autre' }), here = h('button', { type: 'button', class: 'p', textContent: 'Continuer ici' })
    back.onclick = () => { app.open(r.note!); drawn = ''; tick() }
    here.onclick = () => { r.note = app.current?.id ?? null; r.used.clear(); drawn = ''; tick() }
    root!.replaceChildren(bubble('Tu as changé de note. On continue où ?', 'perdu', [back, here]))
    r.step = null
    place()
    return
  }
  const now = current(r)
  if (now.end) { done(r); return }
  // une fenêtre se ferme juste avant que la suivante s'ouvre : on ne revient en arrière que si ça dure
  if (now.at < r.at && !shake) {
    r.back ||= Date.now()
    if (Date.now() - r.back < 700) return
  }
  r.at = now.at; r.back = 0
  const s = now.step!
  // ce qui était déjà fait en commençant n'est pas compté
  r.skip = r.skip < 0 ? now.at - 1 : Math.min(r.skip, now.at - 1)
  if (s !== r.step) { r.wrong = ''; r.since = Date.now() }
  const top = [...document.querySelectorAll<HTMLElement>('.overlay')].pop()
  const over = now.el && coverOf(now.el), covered = !!over
  const busy = !!top?.querySelector('.btn.busy') // Trame prépare ce qui a été demandé (lien, fichier…)
  const text = busy ? 'Trame prépare ça, une seconde…' : covered ? 'Le bouton est caché par ce qui est ouvert. Ferme-le pour continuer.' : r.wrong || say(r.c, s.text)
  const key = [now.at, now.of, text, !!now.el, covered, r.skip].join('|')
  if (key !== drawn || !root!.querySelector('.g-bul')) {
    // le bouton suivant met un instant à apparaître : on n'affiche pas une étape sans rien à montrer pendant ce temps
    if (!now.el && Date.now() - r.since < 700 && s !== r.step && root!.childElementCount) { return }
    drawn = key
    r.step = s
    const b = h('button', { type: 'button', textContent: s.read && !covered ? 'Compris' : s.go && !covered ? 'On y va' : 'Montre-moi', class: s.read ? 'p' : '' })
    b.onclick = () => { if (s.read && !covered) done(r); else if (s.go && !covered) startGuide(app, s.go); else if (over) uncover(over); else demo(r, s) }
    if (covered) b.textContent = 'La fermer'
    b.hidden = busy
    const old = root!.querySelector<HTMLElement>('.g-spot')?.style.cssText, oldB = root!.querySelector<HTMLElement>('.g-bul')?.style.cssText
    root!.replaceChildren(h('div', { class: 'g-spot' }), bubble(text, r.wrong ? 'perdu' : '', [b], busy ? '' : `Étape ${now.at - r.skip} sur ${now.of - r.skip}`))
    // repart de la place d'avant : la lumière glisse d'un bouton à l'autre
    if (old) root!.querySelector<HTMLElement>('.g-spot')!.style.cssText = old
    if (oldB) root!.querySelector<HTMLElement>('.g-bul')!.style.cssText = oldB
    void root!.offsetWidth
    if (now.el && !covered) reveal(now.el)
  }
  if (shake) root!.querySelector('.g-bul')?.classList.add('non')
  place()
}

/** Ce qui cache le bouton : une fenêtre de Trame, ou un écran posé par-dessus (explorateur, panneau, graphe…). */
function coverOf(el: HTMLElement): HTMLElement | null {
  const top = [...document.querySelectorAll<HTMLElement>('.overlay')].pop()
  if (top) return top.contains(el) || el.closest('.ctxmenu') ? null : top
  const r = el.getBoundingClientRect()
  const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 30)
  for (const e of document.elementsFromPoint(x, y)) {
    if (e === el || el.contains(e) || e.contains(el)) return null
    if (root?.contains(e) || e.closest('#toast,.g-again')) continue
    for (let b: HTMLElement | null = e as HTMLElement; b && b !== document.body; b = b.parentElement) if (getComputedStyle(b).position === 'fixed' && !b.contains(el)) return b
    return null
  }
  return null
}
function uncover(box: HTMLElement) {
  const x = box.matches('.overlay') ? null : [...box.querySelectorAll<HTMLElement>('button')].find((b) => shown(b) && /^(Fermer|Revenir)/.test(b.getAttribute('aria-label') || b.title))
  if (x) x.click()
  else box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

/** Amène le bouton à l'écran (barre d'outils qui défile au téléphone, note longue, fenêtre haute). */
function reveal(el: HTMLElement) {
  const row = el.closest<HTMLElement>('.tb-row,.toolbar')
  const r = el.getBoundingClientRect()
  if (row && (r.left < 0 || r.right > innerWidth)) { el.scrollIntoView({ block: 'nearest', inline: 'center' }); return }
  if (r.top < 0 || (r.bottom > innerHeight && r.height < innerHeight * 0.8)) el.scrollIntoView({ block: 'center', inline: 'nearest' })
}

function place() {
  const b = root?.querySelector<HTMLElement>('.g-bul')
  if (!b) return
  const spot = root!.querySelector<HTMLElement>('.g-spot')
  const v = window.visualViewport, H = v ? v.height + v.offsetTop : innerHeight, W = innerWidth // clavier du téléphone : la bulle reste au-dessus
  const now = run && run.step ? current(run) : null
  const el = now?.el && !coverOf(now.el) ? now.el : null
  const bw = b.offsetWidth, bh = b.offsetHeight
  if (!el) {
    if (spot) spot.hidden = true
    b.style.left = (W - bw) / 2 + 'px'; b.style.top = Math.max(8, H - bh - 16) + 'px'
    return
  }
  const r = el.getBoundingClientRect()
  const x = Math.max(4, r.left - 3), y = Math.max(4, r.top - 3), w = Math.min(W - 8 - x, r.right + 3 - x), hh = Math.min(H - 8 - y, r.bottom + 3 - y)
  if (spot) { spot.hidden = w <= 0 || hh <= 0; Object.assign(spot.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px' }) }
  b.style.left = Math.max(10, Math.min(W - bw - 10, x + w / 2 - bw / 2)) + 'px'
  let t = y + hh + 20
  if (t + bh > H - 8) t = y - bh - 20 // pas la place dessous : au-dessus
  if (t < 8) t = H - bh - 10 // ni l'un ni l'autre : en bas, sur ce qui est éclairé
  b.style.top = t + 'px'
}

/** « Montre-moi » : un doigt va jusqu'au bouton et fait le geste, une seule étape. */
function demo(r: Run, s: Step) {
  const el = target(s, r.c)
  if (!el || showing) { if (!el) toast('Ce bouton n’est pas à l’écran pour l’instant'); return }
  showing = true
  reveal(el)
  const b = el.getBoundingClientRect(), from = root!.querySelector('.g-bul')!.getBoundingClientRect()
  const hand = h('i', { class: 'g-ptr' })
  hand.style.left = from.left + from.width / 2 + 'px'; hand.style.top = from.top + from.height / 2 + 'px'
  root!.append(hand)
  void hand.offsetWidth
  hand.style.left = b.left + b.width / 2 + 'px'; hand.style.top = b.top + Math.min(b.height / 2, 30) + 'px'
  setTimeout(() => {
    hand.remove()
    showing = false
    if (run !== r || !el.isConnected) return
    const now = current(r), last = now.step === s && closing(now)
    if (s.show) s.show(r.c, el); else el.click()
    if (last) over(r); else setTimeout(tick, 60)
  }, calm() ? 60 : 800)
}

/** Guide arrêté en route : un rappel discret, qu'on peut oublier. */
function again(app: App, id: string, g: Guide) {
  const go = h('button', { type: 'button', textContent: 'Reprendre : ' + g.name[0].toLowerCase() + g.name.slice(1) })
  const x = h('button', { type: 'button', class: 'g-x', textContent: '×' })
  x.setAttribute('aria-label', 'Ne pas reprendre')
  const box = h('div', { class: 'aide in-app g-again' }, h('span', { innerHTML: logo() }), go, x)
  box.dataset.guide = ''
  go.onclick = () => { box.remove(); startGuide(app, id) }
  x.onclick = () => box.remove()
  document.body.append(box)
  setTimeout(() => box.remove(), 60_000)
}
