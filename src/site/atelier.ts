/**
 * Page d'accueil du site : la grande fenêtre Trame à essayer sur place (six scènes) et la pile des fonctions.
 * Le schéma est tenu par le vrai moteur de Trame (reseau.ts), et le coffre chiffre pour de vrai :
 * rien n'est envoyé, tout se passe dans la page. Regroupé en atelier.js par scripts/atelier.mjs.
 */
import { startPile } from './pile'
import { startNet } from './reseau'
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
const net = startNet(one('#sc-schema'), later, stopTimers)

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
  schema() { net.start(!touched && !calm.matches) },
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

startPile(one('.pile'))
