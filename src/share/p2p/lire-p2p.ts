/**
 * Page d'un lien pair à pair (format 2). Affiche tout de suite la version allégée rangée dans le lien,
 * puis demande la version complète à l'appareil de l'auteur, en direct. Rien n'est stocké nulle part.
 */
import * as envelope from '../../crypto/envelope'
import { cleanPage } from '../../sanitize'
import { decodeLink, shareKeys, passwordBytes, hexOf, F_PDF, F_LIVE, type LinkParts } from './format'
import { unpackLite } from './lite'
import { thumbUrls, litePage } from './lite-read'
import { fetchFull, askNotify, P2PError, type Step } from './receive'
import { RDV, VAPID_PUBLIC } from './config'
import type { FullDoc } from './create'

const CSS = `
html,body{margin:0;height:100%;font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif;background:#f8f7f4;color:#1d2033}
@media (prefers-color-scheme:dark){html,body{background:#14161f;color:#e4e6f0}.lp-bar{background:#1b1e2a!important}.lp-info{background:#1b1e2a!important}}
.lp-bar{display:flex;align-items:center;gap:10px;padding:7px 14px;font-size:13px;border-bottom:1px solid rgba(127,127,160,.25);background:#fff;min-height:42px;box-sizing:border-box;flex-wrap:wrap}
.lp-bar img{width:22px;height:22px}
.lp-title{font-weight:600}
.lp-pill{border-radius:999px;padding:3px 10px;font-size:12px;background:rgba(67,67,191,.12);color:#4343bf;white-space:nowrap}
.lp-pill.ok{background:rgba(16,124,16,.13);color:#107c10}.lp-pill.warn{background:rgba(196,115,0,.15);color:#a35f00}
@media (prefers-color-scheme:dark){.lp-pill{color:#a9a9ff}.lp-pill.ok{color:#6ccb6c}.lp-pill.warn{color:#f0b35a}}
.lp-sp{flex:1}
.lp-btn{font:inherit;font-size:12.5px;border:1px solid rgba(127,127,160,.45);background:transparent;color:inherit;border-radius:8px;padding:4px 10px;cursor:pointer}
.lp-btn.primary{background:#4343bf;border-color:#4343bf;color:#fff}
.lp-info{font-size:12.5px;line-height:1.5;padding:8px 16px;background:#fff;border-bottom:1px solid rgba(127,127,160,.2);color:#555a75}
@media (prefers-color-scheme:dark){.lp-info{color:#b6b9cc}}
.lp-info[hidden]{display:none}
iframe{border:none;width:100%;flex:1;display:block;background:transparent}
.lp-wrap{display:flex;flex-direction:column;height:100%}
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
    const inp = h('input', { type: 'password', placeholder: 'Mot de passe du partage', autocomplete: 'off' })
    const err = h('p', { className: 'err', textContent: again ? 'Mot de passe incorrect.' : '' })
    const ok = h('button', { className: 'lp-btn primary', textContent: 'Ouvrir' })
    const go = () => { if (inp.value) res(inp.value) }
    ok.onclick = go
    inp.onkeydown = (e) => { if (e.key === 'Enter') go() }
    message('🔒 Partage protégé', 'La personne qui t’a envoyé ce lien t’a donné un mot de passe (par un autre moyen que le lien).', inp, err, ok)
    inp.focus()
  })
}

/** Montre une page de partage (HTML déjà fabriqué) dans un cadre isolé : aucun script n'y tourne. */
function frame(html: string, pdf: boolean): HTMLIFrameElement {
  html = cleanPage(html)
  if (!pdf) html = html.replace('</head>', '<style>@media print{body{display:none}}</style></head>')
  const f = document.createElement('iframe')
  f.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox' + (pdf ? ' allow-modals' : ''))
  f.src = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  return f
}

const FAIL: Record<string, string> = {
  absent: 'L’appareil de l’auteur est éteint ou Trame y est fermé (ou bien il ne partage plus rien). Tu lis la version allégée, rangée dans le lien.',
  unknown: 'Ce partage n’est plus servi : l’auteur l’a révoqué, ou il a expiré. La version allégée reste lisible.',
  timeout: 'L’appareil de l’auteur n’a pas répondu à temps. Réessaie dans un moment.',
  network: 'Connexion directe impossible entre ton réseau et celui de l’auteur (réseau d’entreprise ou d’école, partage de connexion 4G…). Essaie depuis un autre réseau.',
  rdv: 'Le point de rendez-vous de Trame est injoignable pour l’instant (connexion ?).',
  denied: 'L’appareil de l’auteur a refusé ce lien.',
}

export async function openP2P(hash: string) {
  document.head.insertAdjacentHTML('beforeend', `<style>${CSS}</style>`)
  const link = decodeLink(hash)
  if (!link) { message('Lien incomplet', 'Ce lien de partage Trame est incomplet ou abîmé. Vérifie que tu l’as copié en entier, y compris la fin après le « # ».'); return }
  let pw: Uint8Array | undefined
  let keys = await shareKeys(link.key)
  let liteDoc: Awaited<ReturnType<typeof readLite>> = null
  for (let again = false; ;) {
    if (link.salt) { message('Ouverture…', 'Vérification du mot de passe.'); pw = await passwordBytes(await askPassword(again), link.salt); message('Ouverture…', 'Déchiffrement dans ton navigateur.'); keys = await shareKeys(link.key, pw) }
    try { liteDoc = await readLite(link, keys.lite); break } catch {
      if (link.salt) { again = true; continue }
      message('Lien incorrect', 'La clé du lien ne permet pas de l’ouvrir. Vérifie que tu l’as copié en entier.'); return
    }
  }
  const pdf = !!(link.flags & F_PDF)
  document.body.classList.toggle('noprint', !pdf)
  if (liteDoc && liteDoc.meta.expires !== null && Date.now() > liteDoc.meta.expires) {
    message('Partage expiré', `Ce lien n’est plus valable depuis le ${when(liteDoc.meta.expires)}. Demande un nouveau lien à la personne qui te l’a envoyé.`); return
  }

  const pill = h('span', { className: 'lp-pill' })
  const title = h('span', { className: 'lp-title', textContent: liteDoc?.meta.title ?? 'Partage Trame' })
  const retry = h('button', { className: 'lp-btn', textContent: '↻ Réessayer', hidden: true })
  const notify = h('button', { className: 'lp-btn', textContent: '🔔 Prévenez-moi', hidden: true, title: 'Une notification quand la version complète est disponible' })
  const print = h('button', { className: 'lp-btn', textContent: '📄 PDF', hidden: !pdf, title: 'Imprimer ou enregistrer en PDF' })
  const infoBtn = h('button', { className: 'lp-btn', textContent: 'ⓘ', title: 'Comment marche ce lien' })
  const info = h('div', { className: 'lp-info', hidden: true })
  const wrap = h('div', { className: 'lp-wrap' }, h('div', { className: 'lp-bar' }, h('img', { src: 'icon.svg', alt: '' }), title, pill, h('span', { className: 'lp-sp' }), notify, retry, print, infoBtn), info)
  document.body.replaceChildren(wrap)
  infoBtn.onclick = () => { info.hidden = !info.hidden }
  const say = (text: string, cls = '') => { pill.textContent = text; pill.className = 'lp-pill' + (cls ? ' ' + cls : '') }
  const explain = (t: string) => { info.textContent = t + ' Tout est chiffré : la clé est dans le lien, après le « # », et n’est envoyée à aucun serveur.'; info.hidden = false }
  let current: HTMLIFrameElement | null = null
  const show = (f: HTMLIFrameElement) => { f.title = title.textContent ?? ''; if (current) current.replaceWith(f); else wrap.append(f); current = f }
  print.onclick = () => current?.contentWindow?.print()

  if (liteDoc) {
    document.title = liteDoc.meta.title
    const thumbs = await thumbUrls(liteDoc.meta, liteDoc.data)
    const lost = liteDoc.meta.thumbs && !thumbs.length
    show(frame(litePage(liteDoc.meta, thumbs, 'Version allégée (rangée dans le lien) : les images sont des aperçus. La version complète arrive de l’appareil de l’auteur quand il est allumé.' + (lost ? ' Ce navigateur ne sait pas afficher les aperçus.' : '')), pdf))
  } else message('Connexion…', 'Ce lien court ne contient pas de version allégée : il faut que l’appareil de l’auteur soit allumé.')

  const steps: Record<Step, string> = { pow: 'Préparation…', rdv: 'Recherche de l’appareil de l’auteur…', connect: 'Connexion directe…', auth: 'Vérification…', download: 'Réception…' }
  const share = hexOf(link.share), host = hexOf(link.host)
  async function full() {
    retry.hidden = true; notify.hidden = true
    retry.textContent = '↻ Réessayer'; retry.title = ''
    try {
      const data = await fetchFull({ rdv: RDV, host, share, auth: keys.auth, onStep: (s, d, t) => say(s === 'download' && t ? `Réception… ${Math.round(100 * (d ?? 0) / t)} %` : steps[s]) })
      const doc = JSON.parse(new TextDecoder().decode(await envelope.open(keys.full, data))) as FullDoc
      if (doc.expires !== null && Date.now() > doc.expires) { say('Expiré', 'warn'); return }
      if (!liteDoc) { document.body.replaceChildren(wrap); title.textContent = doc.title; document.title = doc.title }
      show(frame(doc.html, doc.pdf))
      print.hidden = !doc.pdf; document.body.classList.toggle('noprint', !doc.pdf)
      say(link!.flags & F_LIVE ? 'Version complète, à jour' : 'Version complète', 'ok')
      info.hidden = true
      // « toujours à jour » : la dernière version de l'auteur se récupère à la demande (pas en direct)
      if (link!.flags & F_LIVE) { retry.textContent = '↻ Actualiser'; retry.title = 'Récupérer la dernière version de l’auteur'; retry.hidden = false }
    } catch (e) {
      const kind = e instanceof P2PError ? e.kind : 'network'
      // lien court protégé : sans version allégée, le mot de passe ne se vérifie que sur l'appareil de l'auteur.
      // Refusé = mot de passe faux (le plus probable) : on le redemande.
      if (kind === 'denied' && link!.salt && !liteDoc) {
        const again = await passwordBytes(await askPassword(true), link!.salt)
        keys = await shareKeys(link!.key, again)
        message('Connexion…', 'Nouvel essai avec ce mot de passe.')
        return full()
      }
      say(kind === 'absent' ? 'Auteur hors ligne' : kind === 'unknown' ? 'Plus servi' : 'Version allégée', 'warn')
      if (!liteDoc) message(kind === 'unknown' ? 'Partage retiré' : 'Partage indisponible', FAIL[kind] ?? FAIL.network, retry)
      else explain(FAIL[kind] ?? FAIL.network)
      retry.hidden = kind === 'unknown'
      notify.hidden = !(kind === 'absent' && pushOk())
    }
  }
  retry.onclick = () => void full()
  notify.onclick = () => void notifyMe({ host, share, title: title.textContent ?? 'Partage Trame' }).then((ok) => { notify.hidden = ok; if (ok) explain('C’est noté : tu recevras une notification quand l’appareil de l’auteur sera de nouveau en ligne (au plus tard dans 7 jours). Ton adresse de notification est effacée dès qu’elle a servi.') }).catch((e) => explain('Notification impossible : ' + (e instanceof Error ? e.message : String(e))))
  void full()
}

async function readLite(link: LinkParts, key: CryptoKey) {
  if (!link.lite) {
    // lien court : on vérifie quand même la clé plus tard (version complète)
    return null
  }
  return unpackLite(await envelope.open(key, link.lite))
}

const pushOk = () => !!VAPID_PUBLIC && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function notifyMe(o: { host: string; share: string; title: string }): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') return false
  const reg = await navigator.serviceWorker.register('lire-sw.js', { scope: './lire' })
  await navigator.serviceWorker.ready
  const key = Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((VAPID_PUBLIC.length + 3) % 4)), (c) => c.charCodeAt(0))
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
  // la page qui sera rouverte au clic sur la notification : rangée chez moi seulement (service worker)
  ;(reg.active ?? reg.waiting ?? reg.installing)?.postMessage({ t: 'attente', url: location.href, title: o.title })
  await askNotify({ rdv: RDV, host: o.host, share: o.share, endpoint: sub.endpoint })
  return true
}
