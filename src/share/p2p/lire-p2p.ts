/**
 * Page d'un lien pair à pair (format 2). Affiche tout de suite la version allégée rangée dans le lien,
 * puis demande la version complète à l'appareil de l'auteur, en direct. Rien n'est stocké nulle part.
 */
import * as envelope from '../../crypto/envelope'
import { cleanPage, heldImages } from '../../sanitize'
import { forget, openedNote, webLabel, WEB_TITLE } from '../web-images'
import { decodeLink, shareKeys, passwordBytes, hexOf, F_PDF, F_LIVE, F_SPLIT, type LinkParts } from './format'
import { unpackLite } from './lite'
import { thumbUrls, litePage, setNoteCss } from './lite-read'
// la page de lecture garde les styles des notes avec elle (l'appli, elle, les charge à la demande)
import appCss from '../../styles.css?raw'
import { fetchFull, fetchHalf, openRdv, askNotify, P2PError, type Step } from './receive'
import { RDV, VAPID_PUBLIC } from './config'
import type { FullDoc } from './create'
import { numberPages } from '../pages'

const CSS = `
html,body{margin:0;height:100%;height:100dvh;font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif;background:#f8f7f4;color:#1d2033}
@media (prefers-color-scheme:dark){html,body{background:#14161f;color:#e4e6f0}.lp-bar{background:#1b1e2a!important}.lp-info{background:#1b1e2a!important}}
.lp-bar{display:flex;align-items:center;gap:10px;padding:7px 14px;font-size:13px;border-bottom:1px solid rgba(127,127,160,.25);background:#fff;min-height:42px;box-sizing:border-box;flex-wrap:wrap}
.lp-bar img{width:22px;height:22px}
.lp-title{font-weight:600}
.lp-pill{border-radius:999px;padding:3px 10px;font-size:12px;background:rgba(67,67,191,.12);color:#4343bf;white-space:nowrap}
/* audit 0.3.8 ter : textes des pastilles à 4,5:1 au moins sur leur fond (4,2:1 avant) */
.lp-pill.ok{background:rgba(16,124,16,.13);color:#0b6a0b}.lp-pill.warn{background:rgba(196,115,0,.15);color:#8a5000}
@media (prefers-color-scheme:dark){.lp-pill{color:#a9a9ff}.lp-pill.ok{color:#6ccb6c}.lp-pill.warn{color:#f0b35a}}
.lp-sp{flex:1}
.lp-btn{font:inherit;font-size:12.5px;border:1px solid rgba(127,127,160,.45);background:transparent;color:inherit;border-radius:8px;padding:4px 10px;cursor:pointer}
.lp-btn.primary{background:#4343bf;border-color:#4343bf;color:#fff}
.lp-info{font-size:12.5px;line-height:1.5;white-space:pre-line;padding:8px 16px;background:#fff;border-bottom:1px solid rgba(127,127,160,.2);color:#555a75}
@media (prefers-color-scheme:dark){.lp-info{color:#b6b9cc}}
.lp-info[hidden]{display:none}
iframe{border:none;width:100%;flex:1;display:block;background:transparent}
.lp-wrap{display:flex;flex-direction:column;height:100%;height:100dvh}
.msg{max-width:520px;margin:12vh auto;padding:28px;text-align:center;line-height:1.5}
.msg h1{font-size:21px}
.msg input{font:inherit;padding:8px 10px;border-radius:8px;border:1px solid rgba(127,127,160,.5);width:100%;box-sizing:border-box;margin:8px 0}
.msg .err{color:#c42b1c;min-height:1.4em}
@media print{.lp-bar,.lp-info{display:none}}
@media print{body.noprint *{visibility:hidden}body.noprint::after{visibility:visible;content:"Impression désactivée par l’auteur de ce partage.";display:block;padding:40px;font-size:18px}}
`

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  Object.assign(e, props)
  e.append(...kids)
  return e
}
const when = (t: number) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })

function message(title: string, text: string, ...extra: Node[]) {
  document.body.replaceChildren(h('div', { className: 'msg' }, h('img', { src: 'icon.svg', width: 48, height: 48, alt: '' }), h('h1', { textContent: title }), h('p', { textContent: text }), ...extra))
}

function askPassword(again: boolean): Promise<string> {
  return new Promise((res) => {
    const inp = h('input', { type: 'password', placeholder: 'Mot de passe du partage', autocomplete: 'off', ariaLabel: 'Mot de passe du partage' })
    const err = h('p', { className: 'err', textContent: again ? 'Mot de passe incorrect.' : '' })
    err.setAttribute('role', 'alert')
    const ok = h('button', { className: 'lp-btn primary', textContent: 'Ouvrir' })
    const go = () => { if (inp.value) res(inp.value) }
    ok.onclick = go
    inp.onkeydown = (e) => { if (e.key === 'Enter') go() }
    message('🔒 Partage protégé', 'La personne qui t’a envoyé ce lien t’a donné un mot de passe (par un autre moyen que le lien).', inp, err, ok)
    inp.focus()
  })
}

/** Montre une page de partage (HTML passé par cleanPage) dans un cadre isolé : aucun script n'y tourne. */
function frame(html: string, pdf: boolean): HTMLIFrameElement {
  if (!pdf) html = html.replace('</head>', '<style>@media print{body{display:none}}</style></head>')
  const f = document.createElement('iframe')
  f.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox' + (pdf ? ' allow-modals' : ''))
  f.src = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  return f
}

/**
 * Affiche une page reçue. Images du web : rien n'est demandé à un autre site avant le clic sur `btn` ; ce choix tient
 * jusqu'à la fermeture de la page.
 */
function drawer(btn: HTMLButtonElement, show: (f: HTMLIFrameElement, keepScroll: boolean) => void) {
  let web = false
  return function draw(raw: string, pdf: boolean, keepScroll = false) {
    const html = cleanPage(raw, web), held = heldImages(html)
    btn.hidden = !held
    btn.textContent = webLabel(held)
    btn.onclick = () => { web = true; draw(raw, pdf, true) }
    show(frame(html, pdf), keepScroll)
  }
}

const FAIL: Record<string, string> = {
  // audit 0.3.8 : textes pour la personne qui lit, sans détail technique (celui-ci reste derrière ⓘ)
  absent: 'L’auteur n’est pas connecté en ce moment (appareil éteint ou Trame fermée).',
  unknown: 'L’appareil de l’auteur en ligne ne sert pas la version complète de ce lien (version figée créée sur un autre de ses appareils, ou partage expiré).',
  timeout: 'L’appareil de l’auteur n’a pas répondu à temps (en veille ? réseau qui vient de changer ?). Réessaie dans un moment.',
  clock: 'L’horloge de ton appareil semble décalée : règle la date et l’heure (mode automatique), puis réessaie.',
  network: 'Connexion directe impossible entre ton réseau et celui de l’auteur (réseau d’entreprise ou d’école, partage de connexion 4G…). Essaie depuis un autre réseau.',
  rdv: 'Le point de rendez-vous de Trame est injoignable pour l’instant (connexion ?).',
  limite: 'Trop de demandes sont parties de ta connexion en peu de temps. Attends une minute, puis réessaie.',
  denied: 'L’appareil de l’auteur a refusé ce lien.',
  busy: 'L’appareil de l’auteur envoie déjà ses notes à beaucoup de personnes en ce moment. Réessaie dans quelques minutes.',
}
const GONE = 'L’auteur a retiré ce partage, ou il a expiré : il ne se lit plus. Demande un nouveau lien à la personne qui te l’a envoyé.'
const ABOUT = 'Ce lien contient une version allégée de la note (texte, schémas, aperçus des images), lisible même quand l’auteur est hors ligne, tant qu’il ne l’a pas révoquée. La version complète arrive en direct de l’appareil de l’auteur, quand Trame y est ouverte. Tout est chiffré : seul ce lien permet de lire la note, et il ne s’ouvre plus dès que l’auteur le retire ou qu’il expire.'
/** audit 0.3.8 ter : la page tutoie partout (« Prévenez-moi » mélangeait) */
const NOTIFY = '🔔 Me prévenir'
const hour = (t: number) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

export async function openP2P(hash: string) {
  document.head.insertAdjacentHTML('beforeend', `<style>${CSS}</style>`)
  const link = decodeLink(hash)
  if (!link) { message('Lien incomplet', 'Ce lien de partage Trame est incomplet ou abîmé. Vérifie que tu l’as copié en entier, jusqu’au dernier caractère.'); return }
  const share = hexOf(link.share), host = hexOf(link.host)
  // clé coupée en deux : l'autre moitié est au point de rendez-vous, tant que le lien n'est ni révoqué ni expiré
  const opened = await openKey(link, share, host)
  if (!opened) return
  const { half } = opened
  let { ws: rdvWs } = opened
  const rdvAt = Date.now()
  let pw: Uint8Array | undefined
  let keys = await shareKeys(link.key, undefined, half)
  let liteDoc: Awaited<ReturnType<typeof readLite>> = null
  for (let again = false; ;) {
    if (link.salt) { message('Ouverture…', 'Vérification du mot de passe.'); pw = await passwordBytes(await askPassword(again), link.salt); message('Ouverture…', 'Déchiffrement dans ton navigateur.'); keys = await shareKeys(link.key, pw, half) }
    try { liteDoc = await readLite(link, keys.lite); break } catch {
      if (link.salt) { again = true; continue }
      message('Lien incorrect', 'La clé du lien ne permet pas de l’ouvrir. Vérifie que tu l’as copié en entier.'); return
    }
  }
  // le choix « PDF » rangé (chiffré) dans la version allégée fait foi : retoucher l'octet d'options du lien
  // ne débloque rien. Liens d'avant la 0.3.8 / liens courts : l'option du lien (la version complète, chiffrée,
  // redit le vrai choix en arrivant).
  const pdf = typeof liteDoc?.meta.pdf === 'boolean' ? liteDoc.meta.pdf : !!(link.flags & F_PDF)
  document.body.classList.toggle('noprint', !pdf)
  if (liteDoc && liteDoc.meta.expires !== null && Date.now() > liteDoc.meta.expires) {
    message('Partage expiré', `Ce lien n’est plus valable depuis le ${when(liteDoc.meta.expires)}. Demande un nouveau lien à la personne qui te l’a envoyé.`); return
  }

  const pill = h('span', { className: 'lp-pill', role: 'status' })
  pill.setAttribute('aria-live', 'polite')
  const title = h('span', { className: 'lp-title', textContent: liteDoc?.meta.title ?? 'Partage Trame' })
  const retry = h('button', { className: 'lp-btn', textContent: '↻ Réessayer', hidden: true })
  const notify = h('button', { className: 'lp-btn', textContent: NOTIFY, hidden: true, title: 'Une notification quand la version complète est disponible' })
  const print = h('button', { className: 'lp-btn', textContent: '📄 PDF', hidden: !pdf, title: 'Imprimer ou enregistrer en PDF' })
  const infoBtn = h('button', { className: 'lp-btn', textContent: 'ⓘ', title: 'Comment marche ce lien', ariaLabel: 'Comment marche ce lien' })
  infoBtn.setAttribute('aria-expanded', 'false')
  const info = h('div', { className: 'lp-info', hidden: true, textContent: ABOUT })
  const webBtn = h('button', { className: 'lp-btn', hidden: true, title: WEB_TITLE })
  const bar = h('div', { className: 'lp-bar' }, h('img', { src: 'icon.svg', alt: '' }), title, pill, h('span', { className: 'lp-sp' }), webBtn, notify, retry, print, infoBtn)
  const wrap = h('div', { className: 'lp-wrap' }, bar, info)
  document.body.replaceChildren(wrap)
  const showInfo = (on: boolean) => { info.hidden = !on; infoBtn.setAttribute('aria-expanded', String(on)) }
  // ⓘ : le dernier message, puis l'explication complète du lien
  let last = ''
  // audit 0.3.8 ter : bandeau déjà ouvert (un message) sans l'explication : ⓘ l'ajoute, sans rien fermer ;
  // il ne ferme qu'au clic suivant
  infoBtn.onclick = () => {
    if (!info.hidden && info.textContent?.includes(ABOUT)) return showInfo(false)
    info.textContent = last ? last + '\n\n' + ABOUT : ABOUT
    showInfo(true)
  }
  const say = (text: string, cls = '') => { pill.textContent = text; pill.className = 'lp-pill' + (cls ? ' ' + cls : '') }
  const explain = (t: string) => { info.textContent = last = t; showInfo(true) }
  let current: HTMLIFrameElement | null = null
  const show = (f: HTMLIFrameElement, keepScroll: boolean) => {
    f.title = title.textContent ?? ''
    const old = current
    // actualisation : on garde l'endroit où le lecteur en était
    const y = keepScroll ? old?.contentWindow?.scrollY ?? 0 : 0
    if (y) f.addEventListener('load', () => f.contentWindow?.scrollTo(0, y), { once: true })
    f.src += openedNote(old)
    if (old) { old.replaceWith(f); forget(old.src) } else wrap.append(f)
    current = f
  }
  const draw = drawer(webBtn, show)
  print.onclick = async () => { const f = current; if (f?.contentDocument) await numberPages(f.contentDocument); f?.contentWindow?.print() }

  let noThumbs = ''
  if (liteDoc) {
    document.title = liteDoc.meta.title
    // décodeur d'images qui ne répond jamais (certains navigateurs intégrés) : on n'attend pas plus de 8 s
    const thumbs = await Promise.race([thumbUrls(liteDoc.meta, liteDoc.data).catch(() => [] as string[]), new Promise<string[]>((r) => setTimeout(() => r([]), 8000))])
    const lost = liteDoc.meta.thumbs && !thumbs.length
    if (lost) noThumbs = ' Ce navigateur ne sait pas afficher les aperçus des images.'
    let html: string
    // audit 0.3.8 ter : pas d'encadré « version allégée » dans la page : le bandeau du haut le dit déjà (un seul message)
    setNoteCss(appCss)
    try {
      html = litePage(liteDoc.meta, thumbs, '')
    } catch { message('Lien abîmé', 'La version rangée dans ce lien est illisible. Demande un nouveau lien à la personne qui te l’a envoyé.'); return }
    draw(html, pdf)
  } else message('Connexion…', 'Ce lien court ne contient pas de version allégée : il faut que l’appareil de l’auteur soit allumé.')

  const steps: Record<Step, string> = { pow: 'Préparation…', rdv: 'Recherche de l’appareil de l’auteur…', connect: 'Connexion directe…', auth: 'Vérification…', download: 'Réception…' }
  const live = !!(link.flags & F_LIVE)
  /** version complète affichée : sa date (dernière modification de l'auteur) et l'heure où elle est arrivée */
  let got: { updated: number; at: number } | null = null
  let busy = false
  async function full() {
    if (busy) return
    busy = true
    retry.hidden = true; notify.hidden = true
    try {
      // première demande : par la connexion déjà ouverte pour la moitié de clé (une seule preuve de travail)
      // (pas si elle est restée muette trop longtemps, mot de passe tapé lentement : elle a pu être coupée sans bruit)
      const ws = rdvWs && Date.now() - rdvAt < 20_000 ? rdvWs : undefined
      if (rdvWs && !ws) try { rdvWs.close() } catch { /* */ }
      rdvWs = undefined
      const data = await fetchFull({ rdv: RDV, host, share, auth: keys.auth, ws, onStep: (s, d, t) => say(s === 'download' && t ? `Réception… ${Math.round(100 * (d ?? 0) / t)} %` : steps[s]) })
      const doc = JSON.parse(new TextDecoder().decode(await envelope.open(keys.full, data))) as FullDoc
      if (doc.expires !== null && Date.now() > doc.expires) {
        if (!liteDoc) message('Partage expiré', `Ce lien n’est plus valable depuis le ${when(doc.expires)}.`)
        else { say('Expiré', 'warn'); explain(`Ce lien n’est plus valable depuis le ${when(doc.expires)}.`) }
        return
      }
      if (!liteDoc && !got) { document.body.replaceChildren(wrap); title.textContent = doc.title; document.title = doc.title }
      const same = got && got.updated === doc.updated
      if (!same) draw(doc.html, doc.pdf, !!got)
      const before = got
      got = { updated: doc.updated, at: Date.now() }
      print.hidden = !doc.pdf; document.body.classList.toggle('noprint', !doc.pdf)
      say(live ? 'Version complète, à jour' : 'Version complète', 'ok')
      if (!info.hidden && !before) showInfo(false)
      // « toujours à jour » : la dernière version de l'auteur se récupère à la demande (pas en direct)
      if (live) {
        retry.textContent = '↻ Actualiser'; retry.title = 'Récupérer la dernière version de l’auteur'; retry.hidden = false
        if (before) explain(same ? `Déjà à jour : dernière modification de l’auteur le ${when(doc.updated)}.` : `Nouvelle version reçue : modifiée par l’auteur le ${when(doc.updated)}.`)
      }
    } catch (e) {
      const kind = e instanceof P2PError ? e.kind : 'network'
      // lien court protégé : sans version allégée, le mot de passe ne se vérifie que sur l'appareil de l'auteur.
      // Refusé = mot de passe faux (le plus probable) : on le redemande.
      if (kind === 'denied' && link!.salt && !liteDoc && !got) {
        const again = await passwordBytes(await askPassword(true), link!.salt)
        keys = await shareKeys(link!.key, again, half)
        message('Connexion…', 'Nouvel essai avec ce mot de passe.')
        busy = false
        return full()
      }
      const canNotify = (kind === 'absent' || kind === 'timeout') && pushOk()
      if (kind === 'gone') {
        // révoqué : plus rien n'est montré, ni version complète ni version allégée
        got = null
        message('Partage retiré', GONE)
        return
      }
      if (got) {
        // actualisation impossible : on garde la version reçue, et on le dit
        say(`Version complète (reçue à ${hour(got.at)})`, 'warn')
        explain(`Impossible d’actualiser : ${FAIL[kind] ?? FAIL.network} Tu lis la version reçue à ${hour(got.at)}.`)
        retry.textContent = '↻ Actualiser'
      } else {
        say(kind === 'absent' ? 'Auteur hors ligne' : 'Version allégée', 'warn')
        retry.textContent = '↻ Réessayer'
        if (!liteDoc) message('Partage indisponible', FAIL[kind] ?? FAIL.network, retry, notify)
        else explain((FAIL[kind] ?? FAIL.network) + ' Tu lis la version allégée rangée dans le lien (images en aperçu).' + noThumbs + (canNotify ? ` Touche « ${NOTIFY} » pour savoir quand la version complète sera disponible.` : ''))
      }
      retry.hidden = false
      notify.hidden = !canNotify
    } finally { busy = false }
  }
  retry.onclick = () => void full()
  notify.onclick = async () => {
    notify.disabled = true; notify.textContent = '🔔 Un instant…'
    try {
      const r = await notifyMe({ host, share, title: title.textContent ?? 'Partage Trame' })
      if (r === 'ok') { notify.hidden = true; explain('C’est noté : tu recevras une notification quand l’appareil de l’auteur sera de nouveau en ligne (au plus tard dans 7 jours). Ton adresse de notification est effacée dès qu’elle a servi.') }
      else explain('Notifications refusées par ton navigateur : autorise-les pour ce site (icône à gauche de l’adresse), puis réessaie.')
    } catch (e) {
      const why = e instanceof P2PError && e.message === 'plein' ? 'trop de personnes attendent déjà ce partage, réessaie plus tard.' : e instanceof P2PError ? 'le point de rendez-vous est injoignable pour l’instant.' : String(e instanceof Error ? e.message : e)
      explain('Notification impossible : ' + why)
    } finally { notify.disabled = false; notify.textContent = NOTIFY }
  }
  // page revenue du cache « précédent / suivant » : on redemande l'état à l'auteur (lien peut-être révoqué)
  addEventListener('pageshow', (e) => { if (e.persisted) void full() })
  void full()
}

/**
 * Moitié de clé du lien, au point de rendez-vous (et connexion gardée ouverte pour la suite).
 * null : révoqué ou expiré (message déjà affiché).
 */
async function openKey(link: LinkParts, share: string, host: string): Promise<{ half?: Uint8Array; ws?: WebSocket } | null> {
  let rdvWs: WebSocket | undefined
  // lien coupé en deux : sans la moitié du point de rendez-vous, rien ne se lit. Lien plus ancien (sans clé coupée) :
  // on demande quand même s'il a été révoqué, pour ne pas l'afficher (blocage de courtoisie, pas cryptographique)
  const split = !!(link.flags & F_SPLIT)
  for (;;) {
    message('Ouverture…', 'Recherche de la clé du partage (2 ou 3 secondes)…')
    let why = ''
    try {
      rdvWs = await openRdv(RDV, host)
      const got = await fetchHalf(rdvWs, share)
      if (got instanceof Uint8Array) return { half: split ? got : undefined, ws: rdvWs }
      if (got === 'revoked' || got === 'expired') { rdvWs.close(); message(got === 'expired' ? 'Partage expiré' : 'Partage retiré', GONE); return null }
      if (!split) return { ws: rdvWs }
      rdvWs.close(); rdvWs = undefined
      why = 'La clé de ce partage n’est pas disponible pour l’instant : elle revient dès qu’un appareil de l’auteur se connecte. Réessaie plus tard.'
    } catch (e) {
      try { rdvWs?.close() } catch { /* déjà fermée */ }
      rdvWs = undefined
      const kind = e instanceof P2PError ? e.kind : 'rdv'
      // lien ancien : le point de rendez-vous injoignable n'empêche pas de lire la version allégée
      if (!split) return {}
      why = kind === 'clock' || kind === 'limite' ? FAIL[kind] : 'Le point de rendez-vous de Trame, qui garde la moitié de la clé de ce lien, est injoignable pour l’instant (connexion ?).'
    }
    const again = h('button', { className: 'lp-btn primary', textContent: '↻ Réessayer' })
    await new Promise<void>((res) => { again.onclick = () => res(); message('Partage indisponible', why, again) })
  }
}

async function readLite(link: LinkParts, key: CryptoKey) {
  if (!link.lite) {
    // lien court : on vérifie quand même la clé plus tard (version complète)
    return null
  }
  return unpackLite(await envelope.open(key, link.lite))
}

const pushOk = () => !!VAPID_PUBLIC && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function notifyMe(o: { host: string; share: string; title: string }): Promise<'ok' | 'refused'> {
  if ((await Notification.requestPermission()) !== 'granted') return 'refused'
  const reg = await navigator.serviceWorker.register('lire-sw.js', { scope: './lire' })
  await navigator.serviceWorker.ready
  const key = Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((VAPID_PUBLIC.length + 3) % 4)), (c) => c.charCodeAt(0))
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
  // la page qui sera rouverte au clic sur la notification : rangée chez moi seulement (service worker)
  ;(reg.active ?? reg.waiting ?? reg.installing)?.postMessage({ t: 'attente', url: location.href, title: o.title })
  await askNotify({ rdv: RDV, host: o.host, share: o.share, endpoint: sub.endpoint })
  return 'ok'
}
