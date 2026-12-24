/**
 * Page d'accueil du site : la grande fenêtre Trame à essayer sur place (six scènes) et la mosaïque de fonctions.
 * La config et les alertes du schéma viennent du vrai code de Trame (drawing/net), et le coffre chiffre pour de vrai :
 * rien n'est envoyé, tout se passe dans la page. Regroupé en atelier.js par scripts/atelier.mjs.
 */
import { genConfig } from '../drawing/net/config'
import { checkDoc } from '../drawing/net/check'
import type { Iface, InkDoc, InkEl } from '../drawing/net/types'
import { weave } from './weave'

const calm = matchMedia('(prefers-reduced-motion: reduce)')
const one = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => root.querySelector<T>(s)!
const all = <T extends Element = HTMLElement>(s: string, root: ParentNode = document) => [...root.querySelectorAll<T>(s)]
const box = one('#atelier')
const make = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e }

/** Les minuteries de la scène affichée : toutes arrêtées quand on en change ou quand la personne prend la main. */
let timers: number[] = []
const later = (ms: number, f: () => void) => { timers.push(window.setTimeout(f, ms)) }
const stopTimers = () => { timers.forEach(clearTimeout); timers = [] }
let touched = false

/** Écrit un texte lettre par lettre (d'un coup si les animations sont réduites). */
function typing(text: string, step: (part: string) => void, ms = 45, end?: () => void) {
  if (calm.matches) { step(text); end?.(); return }
  for (let i = 1; i <= text.length; i++) later(i * ms, () => { step(text.slice(0, i)); if (i === text.length) end?.() })
}

// ------------------------------------------------------------------ 1. le schéma
const eq = (id: string, k: string, name: string, ifs: Iface[], gw = ''): InkEl => ({ t: 'stamp', id, k, p: { name, ...(gw ? { gw } : {}) }, ifs })
const link = (a1: string, i1: string, a2: string, i2: string): InkEl => ({ t: 'line', a1, i1, a2, i2 })
const NET = {
  els: [
    eq('fw', 'firewall', 'FW-pfSense', [
      { id: 'fw1', name: 'LAN', trunk: '10,20,30' },
      { id: 'fw2', name: 'LAN.10', ip: '192.168.10.254', mask: '/24', vlan: '10' },
      { id: 'fw3', name: 'LAN.20', ip: '192.168.20.254', mask: '/24', vlan: '20' },
      { id: 'fw4', name: 'LAN.30', ip: '192.168.30.254', mask: '/24', vlan: '30' },
    ]),
    eq('sw', 'switch', 'SW-CORE', [
      { id: 'sw1', name: 'Gi0/1', vlan: '10' },
      { id: 'sw2', name: 'Gi0/2', vlan: '20' },
      { id: 'sw3', name: 'Gi0/3', vlan: '30' },
      { id: 'sw0', name: 'Gi0/24', trunk: '10,20,30' },
    ]),
    eq('web', 'server', 'SRV-WEB', [{ id: 'web0', name: 'eth0', ip: '192.168.20.5', mask: '/24' }], '192.168.20.254'),
    eq('pc', 'pc', 'PC-ADMIN', [{ id: 'pc0', name: 'Ethernet', ip: '192.168.10.21', mask: '/24' }], '192.168.10.254'),
    eq('srv', 'dc', 'SRV-AD', [{ id: 'srv0', name: 'Ethernet0', ip: '192.168.30.10', mask: '/24' }], '192.168.30.254'),
    link('fw', 'fw1', 'sw', 'sw0'), link('sw', 'sw2', 'web', 'web0'), link('sw', 'sw1', 'pc', 'pc0'), link('sw', 'sw3', 'srv', 'srv0'),
  ],
} as unknown as InkDoc
const byId = (id: string) => NET.els.find((e) => e.id === id)!
const PC_IP = '192.168.10.21', TAKEN = '192.168.30.10'
const field = one<HTMLInputElement>('#s-ip'), config = one('#s-config'), warn = one('#s-alerte'), dupBtn = one('#s-double')
let picked = 'sw'
/** l'interface modifiable de l'équipement choisi : son adresse, ou le VLAN du port du poste pour le switch */
const editable = () => { const f = byId(picked).ifs!; return picked === 'fw' ? f[1] : f[0] }

function drawNet(reveal = false) {
  const e = byId(picked), f = editable(), sw = picked === 'sw'
  for (const g of all('.eq')) g.setAttribute('aria-pressed', String(g.dataset.eq === picked))
  for (const x of NET.els) { const t = x.id && x.id !== 'sw' && x.id !== 'fw' ? one(`[data-eq=${x.id}] .ip`) : null; if (t) t.textContent = x.ifs![0].ip || '?' }
  one('#s-champ').textContent = sw ? `VLAN du port ${f.name}` : `Adresse de ${e.p!.name}`
  const now = (sw ? f.vlan : f.ip) || ''
  if (field.value !== now) field.value = now
  const lines = genConfig(NET, e).split('\n')
  config.replaceChildren(...lines.map((l, i) => { const s = make('span', /^[!#]/.test(l) ? 'rem' : '', l + '\n'); if (reveal && !calm.matches) { s.classList.add('naît'); s.style.animationDelay = `${i * 45}ms` } return s }))
  const r = checkDoc(NET), bad = [...r.byEl].filter(([x]) => x.t === 'stamp')
  for (const g of all('.eq')) g.classList.toggle('mal', bad.some(([x]) => x.id === g.dataset.eq))
  const msg = bad.find(([x]) => x.id === picked) || bad[0]
  const other = [...r.byLink.values()][0]
  warn.textContent = msg ? `⚠ ${msg[0].p!.name} : ${msg[1][0]}` : other ? `⚠ ${other[0]}` : '✓ Adressage vérifié : rien à signaler'
  warn.classList.toggle('mal', !!(msg || other))
  dupBtn.textContent = byId('pc').ifs![0].ip === TAKEN ? 'Remettre la bonne adresse' : 'Essayer une IP en double'
}
const setPc = (ip: string) => { byId('pc').ifs![0].ip = ip; picked = 'pc'; drawNet(true) }
for (const g of all('.eq')) {
  const go = () => { picked = g.dataset.eq!; drawNet(true) }
  g.addEventListener('click', go)
  g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go() } })
}
field.addEventListener('input', () => { if (picked === 'sw') editable().vlan = field.value.replace(/\D/g, ''); else editable().ip = field.value.trim(); drawNet() })
dupBtn.addEventListener('click', () => setPc(byId('pc').ifs![0].ip === TAKEN ? PC_IP : TAKEN))

// ------------------------------------------------------------------ 2. la commande à trous
const TEMPLATE = 'interface {interface}\n description {poste}\n switchport mode access\n switchport access vlan {vlan}\n spanning-tree portfast\n no shutdown'
const inputs = all<HTMLInputElement>('#sc-commande [data-var]')
const command = () => TEMPLATE.replace(/\{(\w+)\}/g, (m, n: string) => inputs.find((x) => x.dataset.var === n)?.value || m)
function drawCommand() {
  one('#c-sortie').replaceChildren(...TEMPLATE.split(/(\{\w+\})/).map((p) => {
    const v = /^\{(\w+)\}$/.exec(p)
    if (!v) return document.createTextNode(p)
    const val = inputs.find((x) => x.dataset.var === v[1])!.value
    return make('mark', val ? 'rempli' : '', val || p)
  }))
}
inputs.forEach((x) => x.addEventListener('input', drawCommand))
one('#c-copier').addEventListener('click', (ev) => {
  const b = ev.currentTarget as HTMLElement, say = (t: string) => { b.textContent = t; setTimeout(() => { b.textContent = 'Copier la commande' }, 1800) }
  navigator.clipboard?.writeText(command()).then(() => say('✓ Copiée'), () => say('Copie refusée par le navigateur'))
})

// ------------------------------------------------------------------ 3. le coffre
const clear = one<HTMLTextAreaElement>('#k-clair'), cipher = one('#k-chiffre')
const SECRET = 'Le mot de passe du NAS est sous le clavier.'
let key: Promise<CryptoKey> | null = null, turn = 0
async function encrypt() {
  const mine = ++turn
  if (!globalThis.crypto?.subtle) { cipher.textContent = 'Ce navigateur ne sait pas chiffrer ici.'; return }
  key ??= crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key, new TextEncoder().encode(clear.value.padEnd(150))))
  if (mine === turn) cipher.textContent = btoa(String.fromCharCode(...iv, ...out))
}
clear.addEventListener('input', () => void encrypt())

// ------------------------------------------------------------------ 4. le partage
const share = one('#sc-partage'), cut = one('#p-couper')
function setShared(on: boolean) {
  share.classList.toggle('coupe', !on)
  cut.textContent = on ? 'Couper le lien' : 'Remettre le lien'
  one('#p-etat').textContent = on ? 'La note arrive en direct, sans être déposée en ligne.' : 'Le lien ne s’ouvre plus, pour personne.'
}
cut.addEventListener('click', () => setShared(share.classList.contains('coupe')))

// ------------------------------------------------------------------ 5. l'assistant
const ANSWERS: [string, string, string[]][] = [
  ['Quelle est l’adresse du serveur DHCP ?', 'Le DHCP tourne sur SRV-AD, en 192.168.30.10. Le relais est réglé sur le pare-feu pour les VLAN 10 et 20.', ['Plan d’adressage du labo', 'DHCP : relais et étendues']],
  ['Que me reste-t-il à faire cette semaine ?', 'Trois choses : rendre le TP VLAN demain, réviser RSTP samedi, et ajouter la règle DNS sur le pare-feu.', ['À faire', 'Pare-feu pfSense']],
  ['Résume la procédure de remplacement d’un switch', 'Sauvegarde la config de l’ancien, étiquette les câbles, recopie la config, puis vérifie les trunks avant de fermer la baie.', ['Remplacer un switch']],
]
function ask(i: number) {
  stopTimers()
  const [q, a, src] = ANSWERS[i], text = one('#i-reponse'), from = one('#i-sources')
  all('#i-questions button').forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)))
  one('#i-question').textContent = q
  text.textContent = ''; from.replaceChildren()
  typing(a, (t) => { text.textContent = t }, 16, () => from.replaceChildren(...src.map((s) => make('span', '', '📄 ' + s))))
}
all('#i-questions button').forEach((b, i) => b.addEventListener('click', () => ask(i)))
const WHO: Record<string, string> = { claude: 'Avec ta propre clé Claude.', openai: 'Avec ta propre clé OpenAI.', ollama: 'Tout reste sur ton PC.', aucune: 'Module coupé : rien ne part, nulle part.' }
all('#i-qui button').forEach((b) => b.addEventListener('click', () => {
  all('#i-qui button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
  one('#i-note').textContent = WHO[b.dataset.qui!]
  one('#sc-ia').classList.toggle('sans', b.dataset.qui === 'aucune')
}))

// ------------------------------------------------------------------ 6. l'aide qui montre le bouton
const guide = one('#sc-aide'), bubble = one('#g-bulle')
const STEPS = ['Touche une case du tableau.', 'Clique sur 🎨, dans la barre.', 'Choisis ta couleur.', 'Et voilà ! Dans Trame, c’est pareil, dans ta vraie note.']
let step = 0
function setStep(n: number, color = '') {
  step = n
  guide.dataset.etape = String(n)
  one('#g-texte').textContent = STEPS[n]
  one('#g-compte').textContent = n < 3 ? `Étape ${n + 1} sur 3` : ''
  one('#g-montre').textContent = n < 3 ? 'Montre-moi' : 'Recommencer'
  if (n === 0) guide.dataset.couleur = ''
  if (color) guide.dataset.couleur = color
  // la bulle se pose sous ce qui est éclairé
  const at = one(['#g-case', '#g-palette', '#g-couleurs', '#g-table'][n]), r = at.getBoundingClientRect(), p = guide.getBoundingClientRect()
  const left = Math.max(8, Math.min(r.left - p.left + r.width / 2 - bubble.offsetWidth / 2, p.width - bubble.offsetWidth - 8))
  bubble.style.transform = `translate(${left}px, ${r.bottom - p.top + 14}px)`
}
const next = () => setStep((step + 1) % 4, step === 2 ? 'vert' : '')
one('#g-case').addEventListener('click', () => { if (step === 0) next() })
one('#g-palette').addEventListener('click', () => { if (step === 1) next() })
all('#g-couleurs button').forEach((b) => b.addEventListener('click', () => { if (step >= 2) setStep(3, b.dataset.c) }))
one('#g-montre').addEventListener('click', next)

// ------------------------------------------------------------------ les scènes
const START: Record<string, () => void> = {
  schema() {
    byId('pc').ifs![0].ip = PC_IP; byId('sw').ifs![0].vlan = '10'; picked = 'sw'; drawNet(true)
    if (!touched && !calm.matches) { later(4200, () => setPc(TAKEN)); later(7600, () => setPc(PC_IP)) }
  },
  commande() {
    if (touched || calm.matches) { drawCommand(); return }
    const v = inputs.map((x) => x.dataset.ex!)
    inputs.forEach((x) => { x.value = '' }); drawCommand()
    const run = (i: number) => { if (inputs[i]) typing(v[i], (t) => { inputs[i].value = t; drawCommand() }, 70, () => run(i + 1)) }
    later(500, () => run(0))
  },
  coffre() {
    if (touched || calm.matches) { void encrypt(); return }
    clear.value = ''; void encrypt()
    typing(SECRET, (t) => { clear.value = t; void encrypt() }, 60)
  },
  partage() { setShared(true); if (!touched && !calm.matches) { later(5500, () => setShared(false)); later(8000, () => setShared(true)) } },
  ia() { ask(0) },
  aide() { setStep(0); if (!touched && !calm.matches) [1800, 3600, 5400].forEach((t) => later(t, next)) },
}
const tabs = all<HTMLButtonElement>('[role=tab]', box), stage = one('.scene-boite', box), caption = one('#legende')
const auto = one<HTMLButtonElement>('#a-pause')
const DURATION = 10000
let current = -1, playing = false, visible = false, clock = 0

function show(i: number, moving = true) {
  if (i === current) return
  const first = current < 0
  current = i
  stopTimers()
  tabs.forEach((t, n) => { t.setAttribute('aria-selected', String(n === i)); t.tabIndex = n === i ? 0 : -1 })
  const rail = tabs[i].parentElement!
  rail.scrollTo({ left: tabs[i].offsetLeft - (rail.clientWidth - tabs[i].offsetWidth) / 2, behavior: calm.matches ? 'auto' : 'smooth' })
  const swap = () => {
    if (current !== i) return
    all('.scene', box).forEach((s) => { s.hidden = s.id !== tabs[i].getAttribute('aria-controls') })
    caption.textContent = one('span', tabs[i]).textContent
    START[tabs[i].dataset.scene!]()
  }
  if (first || !moving || calm.matches) swap(); else weave(one<HTMLCanvasElement>('canvas', stage), swap)
  arm()
}
/** Passe seul à la scène suivante, tant que personne n'a touché à la fenêtre et qu'elle est à l'écran. */
function arm() {
  clearTimeout(clock)
  playing = visible && !touched && !calm.matches
  box.classList.toggle('joue', playing)
  auto.hidden = touched || calm.matches
  if (playing) clock = window.setTimeout(() => show((current + 1) % tabs.length), DURATION)
}
function takeOver() { if (touched) return; touched = true; stopTimers(); arm() }

box.addEventListener('pointerdown', takeOver)
box.addEventListener('keydown', (e) => { if (e.key !== 'Tab') takeOver() })
auto.addEventListener('click', takeOver)
tabs.forEach((t, i) => {
  t.addEventListener('click', () => { takeOver(); show(i) })
  t.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!d) return
    e.preventDefault()
    const n = (i + d + tabs.length) % tabs.length
    show(n); tabs[n].focus()
  })
})
box.classList.add('pret')
show(0)
new IntersectionObserver((l) => { visible = l[l.length - 1].isIntersecting; arm() }, { threshold: 0.35 }).observe(stage)
calm.addEventListener('change', arm)
addEventListener('resize', () => { if (!guide.hidden) setStep(step) })

// ------------------------------------------------------------------ la mosaïque
const cards = all<HTMLDetailsElement>('.mosaique details')
cards.forEach((d, i) => {
  d.style.setProperty('view-transition-name', `carte-${i}`)
  one('summary', d).addEventListener('click', (e) => {
    e.preventDefault()
    const open = !d.open
    const flip = () => { cards.forEach((x) => { x.open = x === d && open }) }
    // une carte ouverte plus haut se referme : celle qu'on touche reste à l'écran
    const settle = () => { flip(); if (open) d.scrollIntoView({ block: 'nearest' }) }
    if (document.startViewTransition && !calm.matches) document.startViewTransition(settle); else settle()
  })
})
const fromHash = () => { const d = cards.find((x) => x.id && '#' + x.id === location.hash); if (d) { cards.forEach((x) => { x.open = x === d }); d.scrollIntoView() } }
addEventListener('hashchange', fromHash)
fromHash()
