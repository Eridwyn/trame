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
export function toast(msg: string, ms = 3500) {
  let t = $('#toast')
  if (!t) { t = h('div', { id: 'toast', role: 'status' }); document.body.append(t) }
  t.textContent = msg
  t.classList.add('on')
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => t.classList.remove('on'), ms)
}

/** Petite fenêtre de dialogue (remplace prompt/confirm du navigateur). */
export function dialog(opts: { title: string; body?: Node | string; input?: string; placeholder?: string; password?: boolean; ok?: string; cancel?: string | false; danger?: boolean; wide?: boolean }): Promise<string | null> {
  return new Promise((res) => {
    const input = opts.input !== undefined ? h('input', { class: 'dlg-in', value: opts.input, placeholder: opts.placeholder ?? '', type: opts.password ? 'password' : 'text' }) : null
    const okB = h('button', { class: 'btn primary' + (opts.danger ? ' danger' : ''), textContent: opts.ok ?? 'OK', type: 'button' })
    const noB = opts.cancel === false ? null : h('button', { class: 'btn', textContent: opts.cancel ?? 'Annuler', type: 'button' })
    const body = typeof opts.body === 'string' ? h('p', { textContent: opts.body }) : opts.body ?? null
    const box = h('div', { class: 'dlg' + (opts.wide ? ' wide' : ''), role: 'dialog' }, h('h3', { textContent: opts.title }), body, input, h('div', { class: 'dlg-btns' }, noB, okB))
    const ov = h('div', { class: 'overlay' }, box)
    const close = (v: string | null) => { ov.remove(); res(v) }
    okB.onclick = () => close(input ? input.value : 'ok')
    if (noB) noB.onclick = () => close(null)
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(null) })
    ov.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(null) }
      if (e.key === 'Enter' && input && document.activeElement === input) { e.preventDefault(); close(input.value) }
    })
    document.body.append(ov)
    ;(input ?? okB).focus()
    input?.select()
  })
}

export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function fmtDate(t: number) {
  const d = new Date(t), now = new Date()
  const same = d.toDateString() === now.toDateString()
  return same ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}

/** Petit menu contextuel (clic droit) à la position de la souris. */
export function popMenu(x: number, y: number, items: ({ label: string; act: () => void; danger?: boolean } | null)[]) {
  document.querySelector('.ctxmenu')?.remove()
  const m = h('div', { class: 'ctxmenu', role: 'menu' })
  const close = () => { m.remove(); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', esc, true); window.removeEventListener('blur', close) }
  const out = (e: MouseEvent) => { if (!m.contains(e.target as Node)) close() }
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close() } }
  for (const it of items) {
    if (!it) { m.append(h('hr')); continue }
    const b = h('button', { type: 'button', class: it.danger ? 'danger' : '', textContent: it.label })
    b.setAttribute('role', 'menuitem')
    b.onclick = () => { close(); it.act() }
    m.append(b)
  }
  document.body.append(m)
  const r = m.getBoundingClientRect()
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px'
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px'
  document.addEventListener('mousedown', out, true); document.addEventListener('keydown', esc, true); window.addEventListener('blur', close)
  ;(m.querySelector('button') as HTMLButtonElement | null)?.focus()
}
