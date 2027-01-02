import { dress } from '../icons/icon'
import { ctrlKey } from './keys'
export const $ = <T extends HTMLElement = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector(s) as T
export const $$ = <T extends HTMLElement = HTMLElement>(s: string, root: ParentNode = document) => [...root.querySelectorAll(s)] as T[]

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string; data?: Record<string, string> } = {}, ...kids: (Node | string | null | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  const { class: cls, data, ...rest } = props
  if (cls) e.className = cls
  if (data) Object.assign(e.dataset, data)
  Object.assign(e, rest)
  for (const k of kids) if (k) e.append(k)
  return e
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

let toastTimer: ReturnType<typeof setTimeout> | null = null
let toastKey: ((e: KeyboardEvent) => void) | null = null
let toastInput: (() => void) | null = null
/** Focus dans une zone de saisie (champ, éditeur) : Ctrl+Z y garde son sens habituel. */
const typing = (el: Element | null) => !!el && (el.matches('input,textarea,select') || (el as HTMLElement).isContentEditable)
/**
 * Message bref en bas de l'écran ; avec `action`, un bouton (ex. « Annuler ») et plus de temps pour cliquer.
 * Au clavier, le bouton répond aussi à Ctrl+Z (hors zone de saisie) tant que le message est affiché.
 * `anywhere` : Ctrl+Z l'annule même depuis la note ouverte, tant que rien n'y a été tapé depuis le message
 * (ex. un rangement : le focus revient dans l'éditeur, où Ctrl+Z n'aurait rien à défaire de toute façon).
 */
export function toast(msg: string, ms = 3500, action?: { label: string; run: () => void; anywhere?: boolean; /** false : le bouton ne s'appliquerait plus à ce qu'on voit */ valid?: () => boolean; /** false : Ctrl+Z ne fait pas la même chose que ce bouton */ keys?: boolean }) {
  let t = $('#toast')
  if (!t) { t = h('div', { id: 'toast', role: 'status' }); document.body.append(t) }
  t.textContent = msg
  const unhook = () => {
    if (toastKey) { document.removeEventListener('keydown', toastKey, true); toastKey = null }
    if (toastInput) { document.removeEventListener('input', toastInput, true); toastInput = null }
  }
  unhook()
  const hide = () => { t.classList.remove('on'); unhook() }
  if (action) {
    const b = h('button', { type: 'button', class: 'toast-act', textContent: action.label + (action.keys === false ? '' : ' (Ctrl+Z)') })
    if (action.keys !== false) b.setAttribute('aria-keyshortcuts', 'Control+Z')
    b.onclick = () => { hide(); if (action.valid?.() === false) toast('Tu as continué à écrire : utilise Ctrl+Z pour revenir en arrière.'); else action.run() }
    t.append(' ', b)
    // devenu sans objet : le bouton s'en va tout seul
    if (action.valid) { const gone = setInterval(() => { if (!b.isConnected) clearInterval(gone); else if (!action.valid!()) { clearInterval(gone); hide() } }, 200) }
    let typed = false
    if (action.anywhere) { toastInput = () => { typed = true }; document.addEventListener('input', toastInput, true) }
    toastKey = (e) => {
      if (!ctrlKey(e, 'z') || action.keys === false) return
      if ((typing(document.activeElement) && (!action.anywhere || typed)) || modals.length) return
      e.preventDefault(); e.stopPropagation(); b.click()
    }
    document.addEventListener('keydown', toastKey, true)
  }
  t.classList.add('on')
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(hide, action ? Math.max(ms, 8000) : ms)
}

/** audit 0.3.8 : retire le message en cours s'il est toujours celui-ci (« Préparation… » devenu périmé). */
export function hideToast(msg: string) {
  const t = $('#toast')
  if (!t || !t.classList.contains('on') || t.textContent !== msg) return
  t.classList.remove('on')
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null }
}

// ------------------------------------------------------------------ fenêtres modales
const modals: HTMLElement[] = []
let dlgIds = 0
/** Tout ce qui n'est pas la fenêtre du dessus devient inerte (ni clic, ni Tab, ni lecteur d'écran). */
function applyInert() {
  const top = modals[modals.length - 1]
  for (const el of [...document.body.children] as HTMLElement[]) {
    if (el.id === 'toast' || el.dataset.guide !== undefined) continue // l'aide pas à pas éclaire aussi les fenêtres
    const want = !!top && el !== top
    if (want && !el.inert) { el.inert = true; el.dataset.modalInert = '1' }
    else if (!want && el.dataset.modalInert) { el.inert = false; delete el.dataset.modalInert }
  }
}
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]'

/**
 * L'élément qui avait le focus a disparu (note fermée, liste redessinée…) : le focus va à la fenêtre
 * encore ouverte en dessous, sinon au contenu principal (<main> : la note ou le tableau de bord), jamais perdu dans le vide.
 */
export function focusFallback() {
  const under = modals[modals.length - 1]
  const target = under
    ? under.querySelector<HTMLElement>(FOCUSABLE) ?? under
    : document.querySelector<HTMLElement>('main')
  if (!target) return
  if (!target.matches(FOCUSABLE) && !target.hasAttribute('tabindex')) target.tabIndex = -1
  target.focus({ preventScroll: true })
}

/**
 * Rend modale une fenêtre `.overlay` > `box` : rôle et nom pour les lecteurs d'écran (titre h2/h3),
 * focus gardé dedans (Tab boucle), reste de la page inerte, Échap = `cancel`, focus rendu à
 * l'élément d'origine à la fermeture. Un clic sur le voile annule, sauf si un champ a été modifié.
 * Ajoute la fenêtre à la page ; renvoie la fonction à appeler à sa fermeture (avant / après `ov.remove()`).
 */
export function modal(ov: HTMLElement, box: HTMLElement, cancel: () => void): () => void {
  const back = document.activeElement as HTMLElement | null
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-modal', 'true')
  const title = box.querySelector('h1,h2,h3')
  if (title) { title.id ||= 'dlg-t' + ++dlgIds; box.setAttribute('aria-labelledby', title.id) }
  // texte tapé et pas encore validé (comparé à ce que le champ contenait en arrivant) : un clic à côté le perdrait
  const initial = new WeakMap<HTMLInputElement | HTMLTextAreaElement, string>()
  const fields = () => [...box.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type]), input[type=text], input[type=search], input[type=url], input[type=email], input[type=number], input[type=password], input[type=tel]')]
  const remember = () => { for (const f of fields()) if (!initial.has(f)) initial.set(f, f.value) }
  remember()
  box.addEventListener('focusin', remember)
  const unsaved = () => fields().some((f) => !f.readOnly && !f.disabled && f.value.trim() !== '' && f.value !== (initial.get(f) ?? f.defaultValue) && f.dataset.saved === undefined)
  const top = () => modals[modals.length - 1] === ov
  const onKey = (e: KeyboardEvent) => {
    if (!top()) return
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); cancel(); return }
    if (e.key !== 'Tab') return
    const f = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement)
    if (!f.length) { e.preventDefault(); return }
    const i = f.indexOf(document.activeElement as HTMLElement)
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus() }
    else if (!e.shiftKey && (i === -1 || i === f.length - 1)) { e.preventDefault(); f[0].focus() }
  }
  // clic à côté : ferme, même après avoir coché ou choisi quelque chose (enregistré aussitôt) ; seulement s'il reste
  // du texte tapé et pas validé, on demande d'abord (sans perdre le focus ni la saisie)
  let asking = false
  ov.addEventListener('mousedown', (e) => {
    if (e.target !== ov || !top()) return
    if (!unsaved()) { cancel(); return }
    e.preventDefault()
    if (asking) return
    asking = true
    void dialog({ title: 'Fermer sans valider ?', body: 'Ce que tu as tapé dans cette fenêtre n’a pas été validé : il sera perdu.', ok: 'Fermer quand même', cancel: 'Continuer', danger: true })
      .then((ok) => { asking = false; if (ok) cancel() })
  })
  document.addEventListener('keydown', onKey)
  if (!ov.isConnected) document.body.append(ov)
  modals.push(ov)
  applyInert()
  let done = false
  // fenêtre retirée directement (ov.remove() ailleurs dans le code) : on libère quand même la page
  const gone = new MutationObserver(() => { if (!ov.isConnected) release() })
  gone.observe(document.body, { childList: true })
  const release = () => {
    if (done) return
    done = true
    gone.disconnect()
    document.removeEventListener('keydown', onKey)
    const i = modals.indexOf(ov)
    if (i >= 0) modals.splice(i, 1)
    ov.remove()
    applyInert()
    if (back && back.isConnected && back !== document.body && !back.closest('[inert]')) back.focus({ preventScroll: true })
    else focusFallback()
  }
  return release
}

/** Petite fenêtre de dialogue (remplace prompt/confirm du navigateur). `plain` : bouton OK sans mise en avant. */
export function dialog(opts: { title: string; body?: Node | string; input?: string; placeholder?: string; password?: boolean; ok?: string; cancel?: string | false; danger?: boolean; wide?: boolean; plain?: boolean; /** élément du corps à focaliser à l'ouverture (ex. le champ à corriger) */ focus?: HTMLElement | null; /** appelé au clic sur OK : false = la fenêtre reste ouverte (l'appelant affiche l'erreur) */ validate?: () => boolean }): Promise<string | null> {
  return new Promise((res) => {
    const input = opts.input !== undefined ? h('input', { class: 'dlg-in', value: opts.input, placeholder: opts.placeholder ?? '', type: opts.password ? 'password' : 'text' }) : null
    input?.setAttribute('aria-label', opts.placeholder || opts.title)
    const okB = h('button', { class: 'btn' + (opts.plain ? '' : ' primary') + (opts.danger ? ' danger' : ''), textContent: opts.ok ?? 'OK', type: 'button' })
    const noB = opts.cancel === false ? null : h('button', { class: 'btn', textContent: opts.cancel ?? 'Annuler', type: 'button' })
    const body = typeof opts.body === 'string' ? h('p', { textContent: opts.body }) : opts.body ?? null
    const box = h('div', { class: 'dlg' + (opts.wide ? ' wide' : '') }, h('h3', { textContent: opts.title }), body, input, h('div', { class: 'dlg-btns' }, noB, okB))
    const ov = h('div', { class: 'overlay' }, box)
    const close = (v: string | null) => { release(); res(v) }
    const release = modal(ov, box, () => close(null))
    okB.onclick = () => { if (opts.validate && !opts.validate()) return; close(input ? input.value : 'ok') }
    if (noB) noB.onclick = () => close(null)
    ov.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && input && document.activeElement === input) { e.preventDefault(); close(input.value) }
    })
    // action dangereuse : le focus va sur Annuler (Entrée par réflexe ne détruit rien)
    if (opts.focus && box.contains(opts.focus)) opts.focus.focus()
    else { ;(opts.danger && noB ? noB : input ?? okB).focus(); input?.select() }
  })
}

export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function fmtDate(t: number) {
  const d = new Date(t), now = new Date()
  const same = d.toDateString() === now.toDateString()
  return same ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

/** Petit menu contextuel (clic droit) à la position de la souris. */
export function popMenu(x: number, y: number, items: ({ label: string; act: () => void; danger?: boolean; /** SVG de Trame (jamais du texte venu d'ailleurs) */ icon?: string } | null)[]) {
  document.querySelector('.ctxmenu')?.remove()
  const prev = document.activeElement as HTMLElement | null
  const m = h('div', { class: 'ctxmenu', role: 'menu' })
  // focus rendu à l'origine (Échap, ou avant l'action : une fenêtre ouverte par l'action le rendra là)
  const close = (restore = false) => {
    m.remove(); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', key, true); window.removeEventListener('blur', blur); window.removeEventListener('orientationchange', blur)
    if (restore) { if (prev?.isConnected && prev !== document.body && !prev.closest('[inert]')) prev.focus({ preventScroll: true }); else focusFallback() }
  }
  const blur = () => close()
  const out = (e: MouseEvent) => { if (!m.contains(e.target as Node)) close() }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(true); return }
    const bs = [...m.querySelectorAll<HTMLButtonElement>('button')]
    const i = bs.indexOf(document.activeElement as HTMLButtonElement)
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (d && bs.length) { e.preventDefault(); bs[(i + d + bs.length) % bs.length].focus() }
    else if (e.key === 'Tab') { e.preventDefault(); close(true) }
  }
  for (const it of items) {
    if (!it) { if (m.lastElementChild?.tagName === 'BUTTON') m.append(h('hr')); continue }
    const b = h('button', { type: 'button', class: it.danger ? 'danger' : '', textContent: it.label })
    b.setAttribute('role', 'menuitem')
    if (it.icon) b.insertAdjacentHTML('afterbegin', it.icon + ' ')
    b.onclick = () => { close(document.activeElement === b || m.contains(document.activeElement)); it.act() }
    m.append(b)
  }
  document.body.append(m)
  dress(m)
  const r = m.getBoundingClientRect()
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px'
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px'
  document.addEventListener('mousedown', out, true); document.addEventListener('keydown', key, true); window.addEventListener('blur', blur); window.addEventListener('orientationchange', blur)
  ;(m.querySelector('button') as HTMLButtonElement | null)?.focus()
}
