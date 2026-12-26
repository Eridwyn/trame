/**
 * La scène « Schéma » de l'accueil : un petit réseau tenu par le vrai moteur de l'outil (drawing/net), du texte tapé
 * au dessin, à la vérification et à la simulation. Seuls les textes d'accompagnement sont écrits ici.
 */
import { genConfig } from '../drawing/net/config'
import { Graph } from '../drawing/net/graph'
import { ficheHtml, ficheOf } from '../drawing/net/fiche'
import { issuesOf, type Issue } from '../drawing/net/issues'
import { layout, pieces, svgOf, type Mark, type Measure } from '../drawing/net/look'
import { fromText } from '../drawing/net/saisie'
import { Sim, type Trace } from '../drawing/net/sim'
import { applyPlaces, tidy } from '../drawing/net/tidy'
import { isHost, isOutside, type InkDoc, type InkEl } from '../drawing/net/types'

const WIDE = `vlan 10 Compta 192.168.10.0/24
vlan 30 Serveurs 192.168.30.0/24
R1 Gi0/1.10 192.168.10.254/24
R1 Gi0/1.30 192.168.30.254/24
Internet > R1
R1 Gi0/1 > SW1 trunk 10,30
PC-01..02 > SW1 vlan 10
SRV-AD > SW1 vlan 30`
/** au téléphone, une machine par zone : les textes restent lisibles */
const NARROW = WIDE.replace('Internet > R1\n', '').replace('PC-01..02', 'PC-01')
/** nom et tracé des équipements de cette scène, repris de la bibliothèque de l'outil (legacy/dessin.html, STAMPS) */
const KINDS: Record<string, [string, string]> = {
  pc: ['PC', 'M8 8h48v34H8z M26 42l-2 10 M38 42l2 10 M18 54h28'],
  server: ['Serveur', 'M16 4h32v56H16z M16 18h32 M16 32h32 M16 46h32 M22 11h6 M22 25h6 M22 39h6 M22 53h6 M41 11h1 M41 25h1 M41 39h1 M41 53h1'],
  router: ['Routeur', 'M6 24a26 9 0 1 0 52 0a26 9 0 1 0-52 0 M6 24v14a26 9 0 0 0 52 0V24 M19 24h9 M25 21l3 3-3 3 M45 24h-9 M39 21l-3 3 3 3'],
  switch: ['Switch', 'M4 22h56v20H4z M11 32h3 M19 32h3 M27 32h3 M35 32h3 M43 32h3 M51 32h3 M14 14h36 M44 10l6 4-6 4 M50 50H14 M20 46l-6 4 6 4'],
  globe: ['Internet', 'M8 32a24 24 0 1 0 48 0a24 24 0 1 0-48 0 M8 32h48 M32 8c-14 14-14 34 0 48 M32 8c14 14 14 34 0 48 M12 20h40 M12 44h40'],
}
const kind = (k?: string) => KINDS[k ?? '']?.[0] ?? 'Équipement'
const icon = (e: InkEl) => `<path d='${KINDS[e.k ?? '']?.[1] ?? ''}'/>`
const GREEN = '#15803d', RED = '#c62828', AMBER = '#a45a00'

export type NetMode = 'config' | 'trajet' | 'coupe'
const calm = matchMedia('(prefers-reduced-motion: reduce)')

export function startNet(root: HTMLElement, later: (ms: number, f: () => void) => void, stop: () => void) {
  const $ = <T extends HTMLElement = HTMLElement>(q: string) => root.querySelector<T>(q)!
  const plan = $('#s-plan'), side = $('#s-config'), field = $<HTMLInputElement>('#s-ip'), alert = $('#s-alerte'), repair = $('#s-corriger'), dup = $('#s-double'), said = $('#s-dit')
  const pen = document.createElement('canvas').getContext('2d')
  const measure: Measure = (s, fs, fw) => { if (!pen) return s.length * fs * 0.56; pen.font = `${fw} ${fs}px Segoe UI, system-ui, sans-serif`; return pen.measureText(s).width }
  let doc: InkDoc, mode: NetMode = 'config', picked = '', from = '', to = '', off = new Set<string>(), step = Infinity, card = false
  const node = (name: string) => doc.els.find((e) => e.p?.name === name)!
  const byId = (id: string) => doc.els.find((e) => e.id === id)!
  const ip = (e: InkEl) => e.ifs?.find((f) => f.ip) ?? (isHost(e) ? e.ifs?.[0] : undefined)

  function reset() {
    doc = { els: [], nv: 1 }
    const small = matchMedia('(max-width: 640px)').matches
    if (small) doc.lk2 = { leg: false }
    fromText(doc, kind, small ? NARROW : WIDE)
    applyPlaces(doc, kind, tidy(doc, kind, measure), measure)
    mode = 'config'; card = false; picked = node('SW1').id!; from = node('PC-01').id!; to = node('SRV-AD').id!; off = new Set(); step = Infinity
  }

  /** ce que la simulation éclaire, comme dans l'outil */
  function marks(g: Graph): { mark: Mark; trace?: Trace | null; lost?: ReturnType<typeof Sim.impact>['hit'] } {
    if (mode === 'coupe') {
      const lost = off.size ? Sim.impact(g, off).hit : []
      return { lost, mark: { glow: new Map([...lost.map((h): [string, string] => [h.n.id!, h.all ? RED : AMBER]), ...[...off].map((i): [string, string] => [i, RED])]), dim: (id) => off.has(id) && byId(id).t === 'stamp' } }
    }
    if (mode === 'trajet') {
      const trace = to ? new Sim(g).run(from, to) : null, done = trace && step >= trace.steps.length
      const glow = new Map([[from, GREEN]]), on = new Set([from])
      const hops = trace ? (done ? trace.hops : trace.hops.slice(0, trace.steps[step]?.h ?? 0)) : []
      for (const h of hops) { glow.set(h.l.c.id!, GREEN); on.add(h.l.a.id!); on.add(h.l.b.id!) }
      if (done) { glow.set(to, trace.ok ? GREEN : RED); on.add(to); if (trace.at) { glow.set(trace.at, RED); on.add(trace.at) } }
      const inZone = (id: string) => [...on].some((i) => byId(i)?.zn === id)
      return { trace, mark: trace ? { glow, dim: (id) => !on.has(id) && !glow.has(id) && !inZone(id) } : { glow } }
    }
    return { mark: { sel: new Set([picked]) } }
  }

  function draw(reveal = false) {
    // un port sans nom d'élément ne se coupe pas : chaque câble a son identifiant
    for (const e of doc.els) e.id ??= 'e' + Math.random().toString(36).slice(2, 9)
    const g = new Graph(doc, kind), issues = issuesOf(doc, kind).filter((i) => !i.tip), m = marks(g)
    if (mode === 'config' && issues.length) m.mark = { ...m.mark, glow: new Map(issues.map((i) => [i.at, RED])) }
    const L = layout(doc, kind, 'all', measure), G = pieces(L, m.mark), b = L.bounds, focus = plan.contains(document.activeElement) ? document.activeElement?.getAttribute('data-k') : null
    plan.innerHTML = `<svg viewBox='${b.x - 12} ${b.y - 12} ${b.w + 24} ${b.h + 24}' role='group' aria-label='Schéma réseau à manipuler'>${svgOf(G, icon)}</svg>`
    ;[...plan.firstElementChild!.children].forEach((el, i) => {
      const { kind: k, id } = G[i]
      if (k !== 'node' && !(k === 'link' && mode === 'coupe')) return
      const name = k === 'node' ? g.name(byId(id)) : `câble ${g.name(L.E.find((e) => e.id === id)!.l.a)} – ${g.name(L.E.find((e) => e.id === id)!.l.b)}`
      for (const [a, v] of [['data-k', id], ['tabindex', '0'], ['role', 'button'], ['aria-label', name]]) el.setAttribute(a, v)
      if (k === 'link') { const hit = el.firstElementChild!.cloneNode() as Element; hit.setAttribute('stroke', 'transparent'); hit.setAttribute('stroke-width', '26'); hit.removeAttribute('stroke-opacity'); el.append(hit) }
      if (id === focus) (el as SVGElement).focus()
    })
    if (card && mode === 'config') showCard(g, picked)
    root.querySelectorAll('#s-modes button').forEach((x) => x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.m === mode)))
    root.dataset.mode = mode
    if (mode === 'config') showConfig(issues, reveal)
    else if (mode === 'trajet') showTrace(m.trace)
    else showCut(g, m.lost!)
  }

  /** la fiche de l'équipement touché, posée à côté de lui comme dans la note */
  function showCard(g: Graph, id: string) {
    const c = document.createElement('div'), n = plan.querySelector(`[data-n="${id}"]`)!.getBoundingClientRect(), r = plan.getBoundingClientRect()
    c.className = 'netfiche'
    c.innerHTML = ficheHtml(ficheOf(g, byId(id)))
    plan.append(c)
    const right = n.right - r.left + 10, left = n.left - r.left - c.offsetWidth - 10
    c.style.left = `${Math.max(6, right + c.offsetWidth < r.width - 6 ? right : left > 6 ? left : r.width - c.offsetWidth - 6)}px`
    c.style.top = `${Math.max(6, Math.min(n.top - r.top, r.height - c.offsetHeight - 6))}px`
  }
  function showConfig(issues: Issue[], reveal: boolean) {
    const e = byId(picked), f = ip(e), bad = issues.find((i) => i.at === picked) ?? issues[0]
    $('#s-regle').hidden = !f || e.k === 'router'
    $('#s-champ').textContent = `Adresse de ${e.p!.name}`
    if (document.activeElement !== field) field.value = f?.ip ?? ''
    alert.textContent = bad ? `⚠ ${bad.msg}` : '✓ Tout est bon'
    alert.classList.toggle('mal', !!bad)
    repair.hidden = !bad?.fix
    repair.textContent = bad?.fix?.t ?? ''
    repair.onclick = () => { bad!.fix!.run(); card = false; draw(true) }
    dup.hidden = !!bad
    const text = isOutside(e) ? 'Internet : rien à configurer.' : genConfig(doc, e)
    side.replaceChildren(...text.split('\n').map((l, i) => {
      const s = document.createElement('span')
      s.textContent = l + '\n'
      s.className = /^[!#]/.test(l) ? 'rem' : ''
      if (reveal && !calm.matches) { s.classList.add('naît'); s.style.animationDelay = `${i * 40}ms` }
      return s
    }))
  }
  const list = (tag: string, items: string[]) => { const l = document.createElement(tag); l.append(...items.map((t) => { const li = document.createElement('li'); li.textContent = t; return li })); return l }
  const verdict = (t: string, bad = false) => { const p = document.createElement('p'); p.className = 'verdict' + (bad ? ' mal' : ''); p.textContent = t; return p }
  function showTrace(t: Trace | null | undefined) {
    if (!t) { said.replaceChildren(verdict(`De ${byId(from).p!.name} vers…`), 'Touche une autre machine.'); return }
    const done = step >= t.steps.length
    said.replaceChildren(verdict(done ? (t.nat ? 'Oui, si le NAT est configuré' : t.ok ? 'Oui, ça passe' : 'Non, ça bloque') : `${byId(from).p!.name} joint ${byId(to).p!.name} ?`, done && !t.ok), list('ol', t.steps.slice(0, step + 1).map((s) => s.t)))
    if (done && t.why) said.append(t.why)
    said.scrollTop = said.scrollHeight
  }
  function showCut(g: Graph, lost: ReturnType<typeof Sim.impact>['hit']) {
    if (!off.size) { said.replaceChildren(verdict('Et si je coupe ?'), 'Touche un câble ou un équipement : Trame te dit qui serait touché.'); return }
    const total = g.nodes.filter((n) => isHost(n) && !off.has(n.id!)).length
    said.replaceChildren(verdict(lost.length ? `${lost.length} machine${lost.length > 1 ? 's' : ''} sur ${total} touchée${lost.length > 1 ? 's' : ''}` : 'Personne n’est touché', !!lost.length),
      list('ul', lost.map((h) => (h.all ? `${g.name(h.n)} ne joint plus rien` : `${g.name(h.n)} ne joint plus ${h.lost.map((x) => g.name(x)).join(', ')}`))))
  }

  /** suit le trajet étape par étape */
  function play() {
    const t = new Sim(new Graph(doc, kind)).run(from, to)
    if (!t || calm.matches) { step = Infinity; draw(); return }
    step = 0; draw()
    for (let i = 1; i <= t.steps.length; i++) later(i * 420, () => { step = i === t.steps.length ? Infinity : i; draw() })
  }
  function setMode(m: NetMode) {
    stop(); mode = m; card = false; off = new Set()
    if (m === 'trajet') { from = node('PC-01').id!; to = node('SRV-AD').id!; play() } else draw(true)
  }
  function duplicate() { stop(); card = false; const s = ip(node('SRV-AD'))!; picked = node('PC-01').id!; ip(node('PC-01'))!.ip = s.ip; mode = 'config'; draw(true) }

  const touch = (e: Event) => {
    const el = (e.target as Element).closest('[data-k]')
    if (!el) { if (card) { card = false; draw() } return }
    const id = el.getAttribute('data-k')!
    stop()
    if (mode === 'config') { card = !(card && picked === id); picked = id; field.blur(); draw(true) } else if (mode === 'coupe') { if (off.has(id)) off.delete(id); else off.add(id); draw() } else {
      const n = byId(id)
      if (!isHost(n) && !isOutside(n)) return
      if (to || id === from) { from = id; to = ''; step = Infinity; draw() } else { to = id; play() }
    }
  }
  plan.addEventListener('click', touch)
  plan.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); touch(e) } })
  field.addEventListener('input', () => { const f = ip(byId(picked)); if (f) { f.ip = field.value.trim(); draw() } })
  dup.addEventListener('click', duplicate)
  root.querySelectorAll<HTMLElement>('#s-modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.m as NetMode)))

  return {
    /** remet le réseau à neuf ; `demo` : la scène se joue toute seule */
    start(demo: boolean) {
      reset(); draw(true)
      if (!demo) return
      later(700, () => { card = true; draw() })
      later(2500, duplicate0)
      later(4600, () => { (repair.onclick as () => void)?.() })
      later(5700, () => { mode = 'trajet'; play() })
    },
  }
  // la version de la démonstration ne coupe pas les minuteries qui la suivent
  function duplicate0() { card = false; ip(node('PC-01'))!.ip = ip(node('SRV-AD'))!.ip; picked = node('PC-01').id!; draw(true) }
}
