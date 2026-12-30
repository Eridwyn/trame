/** Fenêtres du lien pair à pair : réglages à la création, lien prêt (copier, QR code), limites expliquées. */
import type { Keep } from '../../drawing/net/fiche'
import { h, toast, hideToast, dialog } from '../../ui/dom'
import { within } from './lite'
import { passphrase } from '../../crypto/passphrase'
import qrcode from 'qrcode-generator'
import type { Note } from '../../model'
import { DURATIONS, DEFAULT_DURATION } from '../links'
import { createP2PLink, type Created } from './create'
import { isDesktop } from '../../platform/desktop'

export interface LinkChoice { expires: number | null; live: boolean; pdf: boolean; password?: string; via: 'p2p' | 'drive'; net?: Keep }

/** Mot de passe lisible : 4 mots (44 bits, étirés par Argon2 : assez pour un lien qui expire). */
export const suggestPassword = () => passphrase(4)

export const LIMITS = (live: boolean) => [
  live
    ? 'La version complète (images au pixel près, toujours à jour) arrive en direct de tes appareils : il faut que Trame soit ouverte sur l’un d’eux. Trame.exe peut rester dans la barre des tâches, fenêtre fermée. Tes modifications sont prêtes quelques secondes après l’enregistrement, une vingtaine de secondes au plus quand tu modifies souvent (sur un appareil où le coffre est ouvert) ; la personne les reçoit en rechargeant la page ou avec ↻ Actualiser (pas en direct). Seules les notes choisies maintenant en font partie.'
    : 'La version complète (images au pixel près) arrive en direct de cette installation de Trame (version figée : ce navigateur, ou ce Trame.exe) : il faut qu’elle soit ouverte. Trame.exe peut rester dans la barre des tâches, fenêtre fermée.',
  'PC éteint : la personne lit la version allégée rangée dans le lien (texte, schémas, aperçus des images) et peut demander à être prévenue.',
  'Certains réseaux (entreprise, école, partage de connexion 4G) bloquent la connexion directe : la personne voit alors la version allégée.',
  'Révocation ou échéance : le lien ne s’ouvre plus du tout, version allégée comprise (la moitié de sa clé, gardée par le point de rendez-vous de Trame, est effacée). Une page déjà ouverte chez quelqu’un garde ce qu’elle affiche jusqu’à ce qu’elle soit rechargée, et une capture d’écran, une copie de la page ou de sa clé faite par quelqu’un d’habile ne s’efface pas.',
  'Pour s’ouvrir, le lien a besoin du point de rendez-vous de Trame (en ligne) : s’il est injoignable, le lien attend qu’il revienne.',
  'La personne qui a le lien voit les adresses réseau de l’appareil qui le sert (comme pour tout échange direct) : l’adresse publique de ta box et, si ta connexion a l’IPv6 (la plupart des box récentes), l’adresse IPv6 publique de ton PC lui-même. Celle-ci n’est pas masquée : c’est elle qui permet la connexion directe. Les adresses de ton PC dans ton réseau local ne sont montrées qu’à quelqu’un que Trame croit connecté à la même box que toi. Trame peut se tromper : en 4G ou chez certains fournisseurs, des inconnus partagent la même adresse publique et verraient ces adresses locales ; à l’inverse, quelqu’un chez toi peut ne pas être reconnu.',
  'Les images insérées depuis une adresse web (pas collées ni importées) sont chargées depuis leur site, qui voit alors passer la personne.',
]

/** Réglages du lien. null = annulé. */
export function askLinkOptions(driveName: string | null): Promise<LinkChoice | null> {
  return new Promise((res) => {
    const dur = h('select', { class: 'dlg-in' })
    DURATIONS.forEach(([label], i) => dur.append(h('option', { value: String(i), textContent: label, selected: i === DEFAULT_DURATION })))
    const live = h('input', { type: 'radio', name: 'p2p-mode', checked: true })
    const fixed = h('input', { type: 'radio', name: 'p2p-mode' })
    const pdf = h('input', { type: 'checkbox' })
    const pw = h('input', { type: 'checkbox' })
    const pw1 = h('input', { class: 'dlg-in', type: 'text', placeholder: 'Mot de passe du lien', autocomplete: 'off' })
    const gen = h('button', { class: 'btn small', type: 'button', textContent: '🎲 Proposer' })
    const pwBox = h('div', { class: 'p2p-pw', hidden: true }, h('div', { class: 'row' }, pw1, gen), h('p', { class: 'muted small', textContent: 'Donne-le par un autre moyen que le lien (SMS, de vive voix…). Sans lui, personne ne peut lire le partage, pas même la version allégée.' }))
    const via = h('select', { class: 'dlg-in' }, h('option', { value: 'p2p', textContent: isDesktop() ? 'En direct depuis ce PC (rien n’est déposé nulle part)' : 'En direct depuis cet appareil (rien n’est déposé nulle part)' }))
    if (driveName) via.append(h('option', { value: 'drive', textContent: `Déposé sur ${driveName} (ancien mode, sans version allégée)` }))
    const limits = h('ul', { class: 'p2p-limits small' })
    // audit 0.3.8 : les 7 points restent sous un volet replié ; seule la condition principale est visible d'emblée
    const limitsBox = h('details', { class: 'p2p-more' },
      h('summary', { textContent: `Bon à savoir (${LIMITS(true).length} points)` }), limits)
    const fillLimits = () => { limits.replaceChildren(...LIMITS(live.checked).map((t) => h('li', { textContent: t }))) }
    live.onchange = fillLimits; fixed.onchange = fillLimits; fillLimits()
    pw.onchange = async () => { pwBox.hidden = !pw.checked; if (!pw.checked || pw1.value) return; const s = await suggestPassword(); if (!pw1.value) { pw1.value = proposed = s; advise() } } // déjà en train de taper le sien : on n'y touche pas
    gen.onclick = async () => { pw1.value = proposed = await suggestPassword(); advise() }
    const err = h('p', { class: 'warn small', role: 'alert' })
    const pwRow = h('div', {}, h('label', {}, pw, ' Protéger par un mot de passe'), pwBox)
    const driveNote = h('p', { class: 'muted small', hidden: true, textContent: 'Déposé sur ton Drive : lisible même quand ton PC est éteint. « Toujours à jour » : Trame redépose le partage après tes modifications, quand elle est ouverte sur un de tes appareils. Pas de mot de passe possible dans ce mode (seule la clé dans le lien protège le partage).' })
    const lead = h('p', { class: 'muted small p2p-lead', textContent: 'La version complète n’arrive que si Trame est ouverte sur un de tes appareils. Sinon, la personne lit une version allégée.' })
    const body = h('div', { class: 'p2p-opts' },
      h('label', { class: 'section-label', textContent: 'Durée' }), dur,
      h('fieldset', { class: 'p2p-set' }, h('legend', { class: 'section-label', textContent: 'Contenu' }),
        h('label', {}, live, ' Toujours à jour : suit tes modifications'),
        h('label', {}, fixed, ' Version figée : telle qu’aujourd’hui')),
      h('div', { class: 'section-label', textContent: 'Options' }),
      h('label', {}, pdf, ' Autoriser l’impression et le téléchargement en PDF'),
      h('p', { class: 'muted small', textContent: 'Décoché : le bouton PDF et l’impression sont retirés de la page, ce qui gêne la copie sans l’empêcher (une capture d’écran reste possible).' }),
      pwRow,
      driveName ? h('div', {}, h('div', { class: 'section-label', textContent: 'Servi par' }), via) : null,
      driveNote, lead, limitsBox, err)
    via.onchange = () => {
      const drive = via.value === 'drive'
      limitsBox.hidden = lead.hidden = drive
      // le dépôt sur Drive ne sait pas protéger par mot de passe : l'option n'est pas proposée (avant 0.3.9, elle était ignorée)
      pwRow.hidden = drive; driveNote.hidden = !drive
      if (drive) { pw.checked = false; pwBox.hidden = true; err.textContent = '' }
    }
    // mot de passe trop court : la fenêtre reste ouverte, avec l'erreur sous les options et le champ à corriger
    const validate = () => {
      if (pw.checked && pw1.value.length < 8) { err.textContent = 'Mot de passe trop court : au moins 8 caractères (ou clique 🎲 Proposer).'; pw1.focus(); return false }
      err.textContent = ''
      return true
    }
    // mot de passe choisi à la main et court : un essai en masse hors ligne reste possible (lien long) → conseil
    const hint = h('p', { class: 'muted small' })
    pwBox.append(hint)
    let proposed = ''
    const advise = () => { hint.textContent = pw1.value && pw1.value !== proposed && pw1.value.length < 14 ? 'Conseil : une phrase de 4 mots (🎲 Proposer) résiste bien mieux aux essais en masse qu’un mot de passe court.' : '' }
    pw1.oninput = () => { advise(); if (err.textContent) validate() }
    void dialog({ title: '🔗 Créer un lien', body, ok: 'Créer le lien', wide: true, validate }).then((r) => {
      if (r === null) return res(null)
      const ms = DURATIONS[+dur.value][1]
      res({ expires: ms === null ? null : Date.now() + ms, live: live.checked, pdf: pdf.checked, password: pw.checked && via.value !== 'drive' ? pw1.value : undefined, via: via.value === 'drive' ? 'drive' : 'p2p' })
    })
  })
}

/** Ce que la longueur du lien permet. */
export function fitsIn(chars: number): string {
  const ok = [chars <= 2000 && 'Discord', chars <= 65_536 && 'WhatsApp', chars <= 75_000 && 'Teams', 'le mail', chars <= 1_000_000 && 'tous les navigateurs'].filter(Boolean)
  return `${chars.toLocaleString('fr-FR')} caractères : passe dans ${ok.join(', ')}.` + (chars > 2000 ? ' Pour un SMS ou Discord, utilise le lien court (QR code).' : '')
}

export function qrSvg(text: string): string {
  const q = qrcode(0, 'L')
  q.addData(text)
  q.make()
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
}

export async function showCreated(c: Created, choice: LinkChoice) {
  const input = h('input', { class: 'dlg-in', value: c.url, readOnly: true })
  input.setAttribute('aria-label', 'Lien de partage') // audit 0.3.8 : le champ a un nom
  const copy = h('button', { class: 'btn small primary', textContent: '📋 Copier le lien' })
  copy.onclick = async () => { await navigator.clipboard.writeText(c.url); toast('Lien copié') }
  const copyShort = h('button', { class: 'btn small', textContent: '📋 Copier le lien court' })
  copyShort.onclick = async () => { await navigator.clipboard.writeText(c.short); toast('Lien court copié') }
  const qrOn = h('input', { type: 'checkbox' })
  const qr = h('div', { class: 'p2p-qr', hidden: true })
  qrOn.onchange = () => { qr.hidden = !qrOn.checked; if (qrOn.checked && !qr.firstChild) qr.innerHTML = qrSvg(c.short) }
  const l = c.lite
  const what = [`${l.images ? `${l.thumbs} aperçu${l.thumbs > 1 ? 's' : ''} d’image sur ${l.images}` : 'texte et schémas'}`, l.dropped ? `${l.dropped} note${l.dropped > 1 ? 's' : ''} trop longue${l.dropped > 1 ? 's' : ''} pour le lien (titre seul)` : ''].filter(Boolean).join(' ; ')
  await dialog({
    title: '🔗 Lien prêt', cancel: false, ok: 'Fermer', wide: true,
    body: h('div', {},
      h('p', { textContent: 'Envoie ce lien comme tu veux. La personne voit tout de suite la version allégée, puis la version complète arrive de ton appareil s’il est allumé.' }),
      input, h('div', { class: 'row' }, copy, copyShort),
      h('p', { class: 'muted small', textContent: fitsIn(c.chars) }),
      h('p', { class: 'muted small', textContent: `Dans le lien : ${what}.` }),
      choice.password ? h('p', { class: 'warn small', textContent: `Mot de passe : ${choice.password} (à donner par un autre moyen que le lien).` }) : null,
      h('label', {}, qrOn, ' Afficher un QR code (lien court : il ne s’ouvre que si ton appareil est allumé)'), qr,
      h('p', { class: 'muted small', textContent: c.link.expires ? `Valable jusqu’au ${new Date(c.link.expires).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })}. Tu peux le révoquer avant dans « Mes liens de partage ».` : 'Sans limite de durée : pense à le révoquer quand il ne sert plus.' })),
  })
}

export async function createAndShow(notes: Note[], title: string, base: string, choice: LinkChoice) {
  // audit 0.3.8 : le message n'apparaît que si la préparation dure, et s'efface dès qu'elle est finie
  const WAIT = 'Préparation du lien… (aperçus des images)'
  const later = setTimeout(() => toast(WAIT, 90_000), 500)
  const stop: { cancelled: boolean; committed?: boolean } = { cancelled: false }
  const making = createP2PLink(notes, { title, expires: choice.expires, live: choice.live, pdf: choice.pdf, password: choice.password, base, net: choice.net, stop })
  let c: Created | null
  try {
    c = await within(making, 90_000)
    // audit 0.3.8 : trop long, mais le lien est déjà en train d'être enregistré (moitié de clé envoyée) : on le
    // laisse finir et on le montre, plutôt que dire « réessaie » et laisser un lien inconnu derrière
    if (!c && stop.committed) c = await making
  } finally { clearTimeout(later); hideToast(WAIT) }
  // trop long avant tout enregistrement : la création s'arrêtera avant d'enregistrer quoi que ce soit
  if (!c) stop.cancelled = true
  if (!c) throw new Error('La préparation du lien a pris trop de temps (plus d’une minute et demie). Réessaie avec moins de notes ou d’images, ou envoie une page web (.html).')
  await showCreated(c, choice)
  return c
}
