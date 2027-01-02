/**
 * Page de lecture d'un partage par lien (lire.html). Elle ne connaît aucun coffre :
 * elle télécharge le fichier chiffré, le déchiffre avec la clé du lien, et l'affiche
 * dans un cadre isolé (le contenu partagé ne peut rien exécuter ni rien lire ici).
 */
import { parseLink, openPage, type Source } from './share/link'
import { cleanPage, heldImages } from './sanitize'
import { forget, openedNote, webLabel, WEB_TITLE } from './share/web-images'
import { numberPages } from './share/pages'
import { openP2P } from './share/p2p/lire-p2p'

const DRIVE_KEY = (import.meta.env.VITE_GOOGLE_API_KEY || import.meta.env.VITE_DRIVE_API_KEY) as string | undefined

document.head.insertAdjacentHTML('beforeend', `<style>
html,body{margin:0;height:100%;font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif;background:#f6f7fb;color:#1d2033}
@media (prefers-color-scheme:dark){html,body{background:#14161f;color:#e4e6f0}}
.bar{display:flex;align-items:center;gap:8px;padding:6px 14px;font-size:12.5px;color:#6b7090;border-bottom:1px solid rgba(127,127,160,.25);height:32px;box-sizing:border-box}
.bar img{width:18px;height:18px}
.bar .sp{flex:1}
.bar button{flex:none}
.bar button{font:inherit;font-size:12.5px;border:1px solid rgba(127,127,160,.35);background:transparent;color:inherit;border-radius:7px;padding:2px 10px;cursor:pointer}
@media print{.bar{display:none}}
iframe{border:none;width:100%;height:calc(100% - 32px);display:block;background:transparent}
.msg{max-width:520px;margin:12vh auto;padding:28px;text-align:center;line-height:1.5}
.msg h1{font-size:21px}
</style>`)

function message(title: string, text: string) {
  document.body.innerHTML = `<div class="msg"><img src="icon.svg" width="48" height="48" alt=""><h1></h1><p></p></div>`
  document.querySelector('.msg h1')!.textContent = title
  document.querySelector('.msg p')!.textContent = text
}

async function fetchSource(src: Source): Promise<Uint8Array> {
  const url = src.kind === 'drive'
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(src.id)}?alt=media${DRIVE_KEY ? '&key=' + DRIVE_KEY : ''}`
    : src.url
  // Drive : on donne seulement l'origine (une clé d'API peut être limitée à l'adresse de Trame) ; la clé du partage, après le #, ne part jamais
  // no-store : un lien « toujours à jour » doit montrer la dernière version déposée, jamais une copie gardée par le navigateur
  const r = await fetch(url, { credentials: 'omit', cache: 'no-store', referrerPolicy: src.kind === 'drive' ? 'strict-origin' : 'no-referrer' })
  if (r.status === 404) throw new Error('introuvable')
  // Drive : 403 = clé d'API absente ou refusée pour cette adresse de Trame (ce n'est pas un partage retiré)
  if (r.status === 403) throw new Error(src.kind === 'drive' && !(await r.text().catch(() => '')).includes('notFound') ? 'refusé' : 'introuvable')
  if (!r.ok) {
    // motif donné par Google (ex. downloadQuotaExceeded), pour savoir quoi faire au lieu d'un vague « connexion ? »
    const reason = /"reason"\s*:\s*"([^"]+)"/.exec(await r.text().catch(() => ''))?.[1]
    throw new Error('HTTP ' + r.status + (reason ? ' (' + reason + ')' : ''))
  }
  return new Uint8Array(await r.arrayBuffer())
}

/** Un essai, puis un second après une courte pause : un raté passager du réseau ou de Drive ne doit pas suffire à afficher une erreur. */
async function fetchRetry(src: Source): Promise<Uint8Array> {
  try { return await fetchSource(src) } catch (e) {
    const why = String(e instanceof Error ? e.message : e)
    if (why === 'introuvable' || why === 'refusé') throw e
    await new Promise((ok) => setTimeout(ok, 1500))
    try { return await fetchSource(src) } catch (e2) {
      // fetch qui échoue sans réponse = réseau coupé ou réponse bloquée par le navigateur
      throw e2 instanceof TypeError ? new Error('réseau : ' + e2.message) : e2
    }
  }
}

async function mainDrive() {
  const link = parseLink(location.hash)
  if (!link) { message('Lien incomplet', 'Ce lien de partage Trame est incomplet ou abîmé. Vérifie que tu l’as copié en entier, y compris la fin après le « # ».'); return }
  message('Ouverture du partage…', 'Déchiffrement dans ton navigateur. Rien n’est envoyé à personne.')
  let data: Uint8Array
  try { data = await fetchRetry(link.src) } catch (e) {
    const why = String(e instanceof Error ? e.message : e)
    if (why === 'refusé') {
      message('Google Drive refuse la lecture ici', 'Cette page de Trame n’a pas le droit de lire les fichiers de Google Drive (clé d’accès absente ou limitée à une autre adresse). Le partage n’est pas en cause : ouvre le même lien sur trame.markcha.fr, ou préviens la personne qui te l’a envoyé.')
      return
    }
    message('Partage introuvable', why === 'introuvable'
      ? 'Ce partage a été retiré par la personne qui l’a créé, ou le lien n’est plus valable.'
      : `Impossible de télécharger le partage pour l’instant. Réessaie dans un moment. (Détail : ${why})`)
    return
  }
  let page: { html: string; expires: number | null; pdf: boolean }
  try { page = await openPage(data, link.key) } catch {
    message('Lien incorrect', 'Le partage existe, mais la clé du lien ne permet pas de l’ouvrir. Vérifie que tu as copié le lien en entier.')
    return
  }
  const { expires, pdf } = page
  if (expires !== null && Date.now() > expires) {
    message('Partage expiré', `Ce lien n’est plus valable depuis le ${new Date(expires).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })}. Demande un nouveau lien à la personne qui te l’a envoyé.`)
    return
  }
  // n'importe qui peut chiffrer sa propre page et forger un lien : elle passe par le nettoyeur (sans meta refresh…)
  let web = false // images du web : seulement après un clic
  const prepare = (raw: string) => {
    const html = cleanPage(raw, web)
    // PDF non autorisé par l'auteur : l'impression du navigateur donne une page vide
    return pdf ? html : html.replace('</head>', '<style>@media print{body{display:none}}</style></head>')
  }
  const titleOf = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1]?.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&') || 'Partage Trame'
  let raw = page.html
  let html = prepare(raw)
  document.title = titleOf(html)
  document.body.innerHTML = `<div class="bar"><img src="icon.svg" alt="">Partage Trame chiffré, déchiffré dans ton navigateur${expires ? ' · valable jusqu’au ' + new Date(expires).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : ''}<span class="sp"></span></div>`
  if (!pdf) document.body.insertAdjacentHTML('beforeend', '<style>@media print{body{display:none}}</style>')
  const bar = document.querySelector('.bar')!
  const f = document.createElement('iframe')
  const webBtn = document.createElement('button')
  webBtn.type = 'button'
  webBtn.title = WEB_TITLE
  const countWeb = () => { const n = heldImages(html); webBtn.hidden = !n; webBtn.textContent = webLabel(n) }
  countWeb()
  /** refait la page sans quitter l'endroit où on lit */
  const redraw = () => {
    html = prepare(raw)
    countWeb()
    document.title = f.title = titleOf(html)
    const y = f.contentWindow?.scrollY ?? 0
    f.addEventListener('load', () => f.contentWindow?.scrollTo(0, y), { once: true })
    const old = f.src
    f.src = URL.createObjectURL(new Blob([html], { type: 'text/html' })) + openedNote(f)
    forget(old)
  }
  webBtn.onclick = () => { web = true; redraw() }
  // un lien « toujours à jour » est redéposé au même endroit : ↻ va chercher la dernière version, sans quitter l'endroit où on lit
  const again = document.createElement('button')
  again.type = 'button'
  again.textContent = '↻ Actualiser'
  again.title = 'Récupérer la dernière version de l’auteur'
  again.onclick = async () => {
    again.disabled = true
    again.textContent = '↻ Actualisation…'
    try {
      const next = await openPage(await fetchRetry(link.src), link.key)
      if (next.html === raw) { again.textContent = '✓ Déjà à jour'; return }
      raw = next.html
      redraw()
      again.textContent = '✓ Mis à jour'
    } catch (e) {
      const why = String(e instanceof Error ? e.message : e)
      again.textContent = why === 'introuvable' ? '✕ Partage retiré' : '⚠ Échec, réessayer'
      again.title = 'Tu lis toujours la version déjà reçue. ' + (why === 'introuvable' ? 'Le partage a été retiré.' : 'Détail : ' + why)
    } finally {
      again.disabled = false
      setTimeout(() => { if (!again.disabled) again.textContent = '↻ Actualiser' }, 4000)
    }
  }
  bar.append(webBtn, again)
  if (pdf) {
    const print = document.createElement('button')
    print.type = 'button'
    print.textContent = '📄 PDF'
    print.title = 'Imprimer ou enregistrer en PDF'
    print.onclick = async () => { if (f.contentDocument) await numberPages(f.contentDocument); f.contentWindow?.print() }
    bar.append(print)
  }
  // isolé : aucun script ne peut s'y exécuter (pas de allow-scripts, et la page partagée a sa propre CSP) ;
  // allow-same-origin ne sert qu'à faire marcher les ancres # des liens [[ ]] (sans script, il ne donne accès à rien) ;
  // les liens web s'ouvrent dans un nouvel onglet
  f.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox' + (pdf ? ' allow-modals' : ''))
  f.title = document.title
  f.src = URL.createObjectURL(new Blob([html], { type: 'text/html' })) // (srcdoc casserait les liens # : ils viseraient cette page-ci)
  document.body.append(f)
}
function main() {
  if (/^#?2\./.test(location.hash)) void openP2P(location.hash)
  else void mainDrive()
}
main()
// autre lien collé dans la même page : on repart de zéro (l'ancien partage ne doit rien laisser derrière lui)
addEventListener('hashchange', () => location.reload())
