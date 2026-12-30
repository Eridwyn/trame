/**
 * Écrans du coffre : création (mot de passe + clé de secours + PIN), ouverture, verrouillage
 * automatique, réglages.
 */
import { h, dialog, modal, toast, $ } from './dom'
import { setCritical, working } from './critical'
import { printHtml, printTarget } from './print'
import type { Vault } from '../store/vault'
import { PIN_TRIES, ReauthError } from '../store/vault'
import { tooNew } from '../crypto/keys'
import { joinExisting, forgetSyncPlace, type Where } from './sync'
import { folderSupported } from '../sync/folder'
import { isDesktop, defaultVaultHere, lieux, inTray, saveTextAs } from '../platform/desktop'
import { openDesktopDownload, REPO } from './desktop-download'
import { bioAvailable, bioSecret, enroll, BioError } from '../crypto/bio'
import { allow, askFirst, saveBlurPrefs } from '../secret/gate'
import { passphrase, bits } from '../crypto/passphrase'

const AUTOLOCK_KEY = 'trame-autolock'
export const autoLockMinutes = () => { const v = Number(localStorage.getItem(AUTOLOCK_KEY)); return Number.isFinite(v) && localStorage.getItem(AUTOLOCK_KEY) !== null ? v : 15 }

function screen(...kids: (Node | string | null | false)[]) {
  document.getElementById('lockScreen')?.remove()
  const card = h('div', { class: 'lock-card' }, h('div', { class: 'lock-brand' }, h('img', { src: 'icon.svg', width: 44, height: 44, alt: '' }), h('span', { textContent: 'Trame' })), ...kids)
  // liens publics (exigés par Google pour la connexion) : sur chaque écran d'accueil / de verrouillage
  const legal = h('p', { class: 'lock-legal' },
    h('a', { href: 'confidentialite', target: '_blank', rel: 'noopener', textContent: 'Confidentialité' }), ' · ',
    h('a', { href: 'conditions', target: '_blank', rel: 'noopener', textContent: 'Conditions d’utilisation' }),
    isDesktop() ? null : ' · ', isDesktop() ? null : h('a', { href: `${REPO}/releases/latest`, target: '_blank', rel: 'noopener', textContent: 'Version Windows', onclick: (e: Event) => { e.preventDefault(); openDesktopDownload() } }))
  const s = h('main', { id: 'lockScreen', class: 'lock-screen' }, card, legal) // repère principal (lecteurs d'écran)
  document.body.append(s)
  return card
}

const field = (label: string, input: HTMLInputElement) => h('label', { class: 'lock-field' }, h('span', { textContent: label }), input)
const pwInput = (ph = '', auto = 'current-password') => h('input', { type: 'password', placeholder: ph, autocomplete: auto } as Partial<HTMLInputElement>)
const pinInput = () => h('input', { type: 'password', inputMode: 'numeric', maxLength: 6, pattern: '\\d{6}', placeholder: '••••••', autocomplete: 'off', class: 'pin' } as Partial<HTMLInputElement>)
const msg = () => h('p', { class: 'lock-msg', role: 'alert' })

/** « 🎲 Proposer une phrase de passe » : remplit les deux champs et affiche la phrase pour la noter. */
function diceButton(p1: HTMLInputElement, p2: HTMLInputElement, after?: () => void) {
  const out = h('p', { class: 'lock-hint dice-out', hidden: true })
  const btn = h('button', {
    class: 'link', type: 'button', textContent: '🎲 Proposer une phrase de passe',
    onclick: async () => {
      const ph = await passphrase()
      p1.value = p2.value = ph
      p1.type = p2.type = 'text' // visible, pour la recopier (ou la laisser à Bitwarden)
      out.hidden = false
      out.replaceChildren(h('code', { textContent: ph }), h('br'), `${bits()} bits de hasard, faciles à taper. Note-la (ou range-la dans ton gestionnaire de mots de passe) avant de continuer.`)
      after?.()
    },
  })
  return h('div', { class: 'dice' }, btn, out)
}

const bioErr = (e: unknown) => (e instanceof BioError || e instanceof Error ? e.message : String(e))

function busy(btn: HTMLButtonElement, on: boolean, text?: string) {
  btn.disabled = on
  if (text) btn.textContent = text
}

/** Qualité du mot de passe, en clair (pas de règles absurdes : la longueur compte). */
function strength(pw: string): { ok: boolean; text: string } {
  if (pw.length < 8) return { ok: false, text: 'Au moins 8 caractères.' }
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length
  if (pw.length >= 16 || (pw.length >= 12 && kinds >= 3)) return { ok: true, text: '✓ Solide.' }
  return { ok: true, text: 'Acceptable. Une phrase de plusieurs mots est plus sûre et plus facile à retenir.' }
}

/** Montre l'écran qu'il faut (création ou ouverture) et rend la main quand le coffre est ouvert. */
export async function gate(v: Vault): Promise<void> {
  if (!v.exists) { if (isDesktop()) await setupFlow(v); else await welcomeFlow(v) }
  else await unlockFlow(v)
  document.getElementById('lockScreen')?.remove()
}

/** Clé posée à la création d'un coffre : l'appli proposera tout de suite la synchro. */
export const OFFER_SYNC = 'trame-offer-sync'

// ------------------------------------------------------------------ accueil (premier lancement)
/**
 * Premier lancement dans un navigateur : d'abord « où sont tes notes ? » (Drive, NAS, dossier),
 * pour retrouver un coffre existant ; créer un coffre neuf vient ensuite.
 */
async function welcomeFlow(v: Vault): Promise<void> {
  for (;;) {
    const pick = await new Promise<Where | 'new'>((res) => {
      const b = (label: string, w: Where | 'new', cls = 'btn') => h('button', { class: cls, type: 'button', textContent: label, onclick: () => res(w) })
      screen(
        h('h2', { textContent: 'Bienvenue dans Trame' }),
        h('p', { textContent: 'Tu as déjà un coffre Trame ? Retrouve tes notes là où il est rangé. Elles restent chiffrées : il faudra ton mot de passe.' }),
        // audit 0.3.8 : « Mon NAS » seul ne disait pas que kDrive ou Nextcloud passent par là
        h('div', { class: 'lock-btns left lock-where' },
          b('☁ Google Drive', 'drive'), b('🖧 Mon NAS ou mon cloud (kDrive, Nextcloud…)', 'nas'), folderSupported() ? b('📁 Un dossier (clé USB, SynologyDrive…)', 'folder') : null),
        h('p', { class: 'lock-sep', textContent: 'Première fois ?' }),
        h('div', { class: 'lock-btns' }, b('＋ Créer mon coffre', 'new', 'btn primary')),
      )
    })
    if (pick === 'new') { if (await setupFlow(v)) return; continue }
    const ok = await joinExisting(v, (title) => dialog({ title: 'Ouvrir mon coffre', input: '', placeholder: title, password: true, ok: 'Ouvrir' }), pick)
    // endroit vide : on crée le coffre, déjà rangé là (la synchro est réglée, rien d'autre à proposer)
    if (ok === 'new') { if (await setupFlow(v, true)) return; await forgetSyncPlace(); continue }
    if (ok) { await pinOffer(v); return }
  }
}

// ------------------------------------------------------------------ création
/** Rend false si l'utilisateur revient à l'accueil. */
async function setupFlow(v: Vault, placed = false): Promise<boolean> {
  const web = !isDesktop()
  return new Promise<boolean>((resolve) => {
    const done = () => resolve(true)
    const p1 = pwInput('', 'new-password'), p2 = pwInput('', 'new-password')
    const hint = h('p', { class: 'lock-hint', textContent: 'Au moins 8 caractères.' })
    const m = msg()
    const go = h('button', { class: 'btn primary', type: 'button', textContent: 'Créer mon coffre' })
    const bar = h('progress', { class: 'imp-bar', max: 1, value: 0, hidden: true })
    screen(
      h('h2', { textContent: 'Protège ton carnet' }),
      h('p', { textContent: 'Tes notes vont être chiffrées avec un mot de passe. Sans lui (ou sans la clé de secours qu’on va créer juste après), personne ne peut les lire : ni quelqu’un qui récupère ton PC ou ta clé USB, ni un service de stockage.' }),
      field('Mot de passe', p1), hint, field('Encore une fois', p2), diceButton(p1, p2, () => p1.dispatchEvent(new Event('input'))), m, bar, h('div', { class: 'lock-btns' }, go),
      h('div', { class: 'lock-links' }, h('button', {
        class: 'link', type: 'button', textContent: web ? '← J’ai déjà un coffre (Google Drive, NAS, dossier)' : 'J’ai déjà un coffre (clé USB, Google Drive, NAS, dossier)',
        onclick: async () => {
          if (web) { resolve(false); return }
          const ok = await joinExisting(v, (title) => dialog({ title: 'Ouvrir mon coffre', input: '', placeholder: title, password: true, ok: 'Ouvrir' }))
          if (ok !== true) return
          await pinOffer(v)
          done()
        },
      })),
    )
    p1.oninput = () => { const s = strength(p1.value); hint.textContent = s.text; hint.classList.toggle('good', s.ok) }
    p1.focus()
    // Trame.exe posé à côté d'un coffre existant (autre clé, Trame-donnees effacé…) : on le propose d'abord
    if (isDesktop()) void defaultVaultHere().then((here) => {
      if (!here) return
      const link = document.querySelector<HTMLButtonElement>('#lockScreen .lock-links .link')
      if (!link) return
      link.textContent = '🔑 Un coffre est déjà sur cette clé : l’ouvrir'
      link.className = 'btn primary'
    })
    const submit = async () => {
      m.textContent = ''
      if (!strength(p1.value).ok) { m.textContent = 'Mot de passe trop court.'; p1.focus(); return }
      if (p1.value !== p2.value) { m.textContent = 'Les deux mots de passe sont différents.'; p2.focus(); return }
      busy(go, true, 'Chiffrement en cours…')
      bar.hidden = false
      let code: string
      try {
        code = await v.create(p1.value, (d, t) => { bar.max = t; bar.value = d })
      } catch (e) {
        // l'en-tête est peut-être déjà écrit : au redémarrage, le mot de passe ouvre et reprend le chiffrement
        m.textContent = 'Erreur : ' + (e instanceof Error ? e.message : String(e)) + '. Rien n’est perdu : recharge la page et ouvre avec ce mot de passe.'
        busy(go, false, 'Créer mon coffre')
        return
      }
      await recoveryScreen(code)
      await pinOffer(v)
      if (web && !placed) localStorage.setItem(OFFER_SYNC, '1')
      done()
    }
    go.onclick = () => void submit()
    p2.onkeydown = p1.onkeydown = (e) => { if (e.key === 'Enter') void submit() }
  })
}

/** Clé de secours affichée par groupes (jamais coupée au milieu d'un groupe). */
function recoveryCode(code: string) {
  const parts = code.split('-')
  return h('code', { class: 'recovery' }, ...parts.map((g, i) => h('span', { class: 'rg', textContent: i < parts.length - 1 ? g + '-' : g })))
}

/**
 * La clé de secours avec ce qu'il faut pour la ranger : Copier, Imprimer, Enregistrer (« Enregistrer sous »),
 * et la mise en garde : jamais à côté du coffre.
 */
export function recoveryBox(code: string) {
  const text = `Trame — clé de secours\n\n${code}\n\nCréée le ${new Date().toLocaleString('fr-FR')}.\nElle permet d’ouvrir ton coffre si tu oublies ton mot de passe. Garde-la à l’abri, loin de ton coffre.\n`
  const btn = (label: string, run: () => void) => h('button', { class: 'btn small', type: 'button', textContent: label, onclick: run })
  const name = 'trame-cle-de-secours.txt'
  const save = async () => {
    const blob = new Blob([text], { type: 'text/plain' })
    try {
      if (isDesktop()) { const where = await saveTextAs(name, blob); if (where) toast(`Clé enregistrée dans ${where}`, 8000); return }
      if ('showSaveFilePicker' in window) {
        const pick = (window as unknown as { showSaveFilePicker(o: object): Promise<FileSystemFileHandle> }).showSaveFilePicker
        let fh: FileSystemFileHandle
        try { fh = await pick.call(window, { id: 'trame-cle', suggestedName: name, types: [{ description: 'Texte', accept: { 'text/plain': ['.txt'] } }] }) } catch (e) {
          if (e instanceof DOMException && e.name === 'AbortError') return
          throw e
        }
        const w = await fh.createWritable(); await w.write(blob); await w.close()
        toast(`Clé enregistrée dans « ${fh.name} »`, 6000); return
      }
      const a = h('a', { href: URL.createObjectURL(blob), download: name }); a.click()
      toast('Clé téléchargée dans ton dossier Téléchargements : déplace-la ailleurs que sur cet appareil.', 8000)
    } catch (e) { toast('Clé non enregistrée : ' + (e instanceof Error ? e.message : String(e))) }
  }
  return h('div', { class: 'rk-box' },
    recoveryCode(code),
    h('div', { class: 'lock-btns left' },
      btn('📋 Copier', () => void navigator.clipboard.writeText(code).then(() => toast('Clé copiée'))),
      btn('🖨 Imprimer', () => void printHtml(`<title>Trame - clé de secours</title><pre style="font:16px/1.6 monospace;white-space:pre-wrap;padding:24px">${text.replace(/</g, '&lt;')}</pre>`, printTarget())),
      btn('💾 Enregistrer…', () => void save())),
    h('p', { class: 'muted small', textContent: '⚠ Ne la range pas à côté de ton coffre (même dossier, même Drive ou NAS) : avec les deux, n’importe qui ouvrirait tes notes. Papier, gestionnaire de mots de passe ou clé USB rangée à part.' }))
}

/**
 * Fenêtre qui montre une clé de secours : « Je l’ai rangée » ne s’active qu’une fois la case cochée
 * (pas de fermeture par mégarde : elle ne sera plus affichée).
 */
async function recoveryDialog(title: string, intro: (Node | null)[], code: string, after: (Node | null)[] = []) {
  const check = h('input', { type: 'checkbox' })
  const p = dialog({ title, body: h('div', {}, ...intro, recoveryBox(code), ...after, h('label', { class: 'lock-check' }, check, ' Je l’ai rangée en lieu sûr')), ok: 'Je l’ai rangée', cancel: false, wide: true })
  const ok = [...document.querySelectorAll<HTMLButtonElement>('.overlay .dlg-btns .btn')].pop()
  if (ok) { ok.disabled = true; check.onchange = () => { ok.disabled = !check.checked } }
  await p
}

function recoveryScreen(code: string, title = 'Ta clé de secours'): Promise<void> {
  return new Promise((done) => {
    const ok = h('input', { type: 'checkbox' })
    const go = h('button', { class: 'btn primary', type: 'button', textContent: 'Continuer', disabled: true })
    screen(
      h('h2', { textContent: title }),
      h('p', { textContent: 'Si tu oublies ton mot de passe, cette clé est le SEUL moyen de retrouver tes notes. Imprime-la ou range-la ailleurs que sur cet appareil (gestionnaire de mots de passe, papier dans un tiroir…).' }),
      recoveryBox(code),
      h('label', { class: 'lock-check' }, ok, ' Je l’ai rangée en lieu sûr'),
      h('div', { class: 'lock-btns' }, go),
    )
    ok.onchange = () => { go.disabled = !ok.checked }
    go.onclick = () => done()
  })
}

function pinOffer(v: Vault): Promise<void> {
  return new Promise((done) => {
    const p = pinInput(), m = msg()
    const go = h('button', { class: 'btn primary', type: 'button', textContent: 'Activer le PIN' })
    const skip = h('button', { class: 'btn', type: 'button', textContent: 'Pas maintenant' })
    screen(
      h('h2', { textContent: 'Un PIN pour cet appareil ?' }),
      h('p', { textContent: `Pour rouvrir vite après un verrouillage automatique : 6 chiffres, valables seulement dans ce navigateur. Après ${PIN_TRIES} erreurs, le PIN est effacé et il faut le mot de passe.` }),
      field('PIN (6 chiffres)', p), m, h('div', { class: 'lock-btns' }, skip, go),
    )
    void portablePin(v).then((w) => { if (w) p.closest('.lock-box, #lockScreen')?.querySelector('h2')?.after(h('p', { class: 'muted small', textContent: w })) })
    p.focus()
    const submit = async () => {
      if (!/^\d{6}$/.test(p.value)) { m.textContent = 'Il faut exactement 6 chiffres.'; return }
      busy(go, true)
      try {
        await v.setPin(p.value)
      } catch (e) {
        // plus de 5 min depuis le mot de passe (clé de secours longue à ranger) : on ne bloque pas l'accueil
        if (!(e instanceof ReauthError)) throw e
        toast('PIN non activé (délai dépassé) : active-le depuis 🛡 Coffre et sécurité, avec ton mot de passe.', 8000)
      }
      done()
    }
    go.onclick = () => void submit()
    p.onkeydown = (e) => { if (e.key === 'Enter') void submit() }
    skip.onclick = () => { v.dropReauth(); done() }
  })
}

// ------------------------------------------------------------------ ouverture
async function unlockFlow(v: Vault) {
  if (v.header && tooNew(v.header)) return tooNewScreen()
  const bio = (await v.bioInfo()) && (await bioAvailable())
  let mode: 'bio' | 'pin' | 'pw' | 'rec' = bio ? 'bio' : (await v.hasPin()) ? 'pin' : 'pw'
  let autoBio = true // la demande d'empreinte part toute seule une fois, pas après un retour en arrière
  // verrouillé par Trame (minuteur ou bouton) : personne n'est forcément devant l'écran. On attend son retour
  // (fenêtre qui reprend la main, souris, clavier) au lieu de lancer Windows Hello dans le vide (délai dépassé).
  const waitReturn = takeLockMark()
  await new Promise<void>((done) => {
    const render = async () => {
      const m = msg()
      const go = h('button', { class: 'btn primary', type: 'button', textContent: 'Ouvrir' })
      const links = h('div', { class: 'lock-links' })
      let input: HTMLInputElement
      if (mode === 'bio') {
        const bioBtn = h('button', { class: 'btn primary', type: 'button', textContent: '🔐 Déverrouiller (empreinte, Windows Hello, passkey)' })
        screen(h('h2', { textContent: 'Trame est verrouillée' }), m, h('div', { class: 'lock-btns' }, bioBtn), links)
        if (await v.hasPin()) links.append(h('button', { class: 'link', type: 'button', textContent: 'Utiliser le PIN', onclick: () => { mode = 'pin'; void render() } }))
        links.append(h('button', { class: 'link', type: 'button', textContent: 'Utiliser le mot de passe', onclick: () => { mode = 'pw'; void render() } }))
        let pendingBio = false
        const tryBio = async () => {
          if (pendingBio) return
          pendingBio = true
          m.textContent = ''
          m.classList.remove('soft')
          busy(bioBtn, true, 'En attente de la confirmation…')
          try {
            const rec = await v.bioInfo()
            if (!rec) { mode = 'pw'; return void render() }
            const secret = await bioSecret(rec)
            const opened = await v.unlockBio(secret)
            secret.fill(0)
            if (opened) return done()
            m.textContent = 'Cette passkey n’ouvre pas ce coffre. Utilise le mot de passe (puis réactive l’empreinte dans 🛡 Coffre et sécurité).'
          } catch (e) {
            // simple annulation / délai dépassé (ou passkey absente : impossible à distinguer) : pas d'erreur rouge,
            // une indication discrète et le bouton « Réessayer »
            const soft = e instanceof BioError && e.cancelled
            m.classList.toggle('soft', soft)
            m.textContent = soft ? 'Annulé, ou passkey introuvable sur cet appareil : réessaie, ou utilise le mot de passe.' : bioErr(e) + ' Utilise le mot de passe.'
          }
          pendingBio = false
          busy(bioBtn, false, '🔐 Réessayer')
          // le bouton désactivé pendant l'attente a perdu le focus : on le lui rend pour réessayer au clavier
          if (bioBtn.isConnected) bioBtn.focus()
        }
        bioBtn.onclick = () => void tryBio()
        // focus de départ : Entrée ou Espace relance la demande d'empreinte, Tab mène au PIN / mot de passe
        bioBtn.focus()
        if (autoBio) {
          autoBio = false
          if (waitReturn) onReturn(() => { if (bioBtn.isConnected) void tryBio() })
          else void tryBio()
        }
        return
      }
      if (mode === 'pin') {
        input = pinInput()
        screen(h('h2', { textContent: 'Trame est verrouillée' }), field('PIN', input), m, h('div', { class: 'lock-btns' }, go), links)
        if (bio) links.append(h('button', { class: 'link', type: 'button', textContent: '🔐 Empreinte / passkey', onclick: () => { mode = 'bio'; void render() } }))
        links.append(h('button', { class: 'link', type: 'button', textContent: 'Utiliser le mot de passe', onclick: () => { mode = 'pw'; void render() } }))
        input.oninput = () => { if (input.value.length === 6) void submit() }
      } else if (mode === 'pw') {
        input = pwInput()
        screen(h('h2', { textContent: 'Trame est verrouillée' }), field('Mot de passe', input), m, h('div', { class: 'lock-btns' }, go), links)
        if (bio) links.append(h('button', { class: 'link', type: 'button', textContent: '🔐 Empreinte / passkey', onclick: () => { mode = 'bio'; void render() } }))
        if (await v.hasPin()) links.append(h('button', { class: 'link', type: 'button', textContent: 'Utiliser le PIN', onclick: () => { mode = 'pin'; void render() } }))
        links.append(h('button', { class: 'link', type: 'button', textContent: 'Mot de passe oublié ? Clé de secours', onclick: () => { mode = 'rec'; void render() } }))
      } else {
        input = h('input', { type: 'text', placeholder: 'XXXX-XXXX-…', autocomplete: 'off', spellcheck: false, class: 'mono' })
        screen(h('h2', { textContent: 'Clé de secours' }), h('p', { textContent: 'Saisis la clé de secours créée avec ton coffre (les tirets et les majuscules ne comptent pas).' }), field('Clé de secours', input), m, h('div', { class: 'lock-btns' }, go), links)
        links.append(h('button', { class: 'link', type: 'button', textContent: '← Retour', onclick: () => { mode = 'pw'; void render() } }))
      }
      input.focus()
      // une seule ouverture à la fois : 6e chiffre (validation automatique) puis Entrée ne coûte qu'un essai
      let pending = false
      const submit = async () => {
        if (pending) return
        if (mode === 'pin' && !/^\d{6}$/.test(input.value)) { if (input.value) m.textContent = 'Le PIN fait 6 chiffres.'; return } // Entrée sur un champ vidé : rien
        pending = true
        m.textContent = ''
        busy(go, true, 'Ouverture…')
        try {
          if (mode === 'pin') {
            const r = await v.unlockPin(input.value)
            if (r === 'ok') return done()
            if (r === 'blocked') { mode = 'pw'; await render(); $('.lock-msg').textContent = 'Trop d’erreurs : le PIN est effacé. Ouvre avec le mot de passe.'; return }
            m.textContent = `PIN incorrect. Encore ${await v.pinTriesLeft()} essai(s).`
            input.value = ''
          } else if (mode === 'pw') {
            if (await v.unlockPassword(input.value)) return done()
            m.textContent = 'Mot de passe incorrect.'
            input.select()
          } else {
            if (await v.unlockRecovery(input.value)) { await newPasswordScreen(v); return done() }
            m.textContent = 'Clé de secours incorrecte.'
          }
        } catch (e) {
          m.textContent = 'Erreur : ' + (e instanceof Error ? e.message : String(e))
        }
        pending = false
        busy(go, false, 'Ouvrir')
        input.focus()
      }
      go.onclick = () => void submit()
      input.onkeydown = (e) => { if (e.key === 'Enter') void submit() }
    }
    void render()
  })
}

/** Base écrite par une Trame plus récente (retour à une ancienne version) : on explique, on ne touche à rien. */
function tooNewScreen(): Promise<void> {
  const go = h('button', {
    class: 'btn primary', type: 'button',
    textContent: isDesktop() ? 'Télécharger la dernière version' : 'Recharger Trame',
    onclick: () => { if (isDesktop()) openDesktopDownload(); else location.reload() },
  })
  screen(
    h('h2', { textContent: 'Trame doit être mise à jour' }),
    h('p', { textContent: 'Ce coffre a été enregistré par une version plus récente de Trame. Cette version-ci ne sait pas encore le lire : elle n’y touche pas, pour ne rien abîmer.' }),
    h('p', { class: 'muted', textContent: 'Installe la dernière version de Trame, puis rouvre-la : tes notes sont intactes.' }),
    h('div', { class: 'lock-btns' }, go),
  )
  return new Promise<void>(() => { /* rien d'autre à faire ici */ })
}

/** Après une ouverture par clé de secours : on choisit un nouveau mot de passe, sans l'ancien. */
function newPasswordScreen(v: Vault): Promise<void> {
  return new Promise((done) => {
    const p1 = pwInput('', 'new-password'), p2 = pwInput('', 'new-password'), m = msg()
    const go = h('button', { class: 'btn primary', type: 'button', textContent: 'Enregistrer' })
    screen(h('h2', { textContent: 'Nouveau mot de passe' }), field('Nouveau mot de passe', p1), field('Encore une fois', p2), diceButton(p1, p2), m, h('div', { class: 'lock-btns' }, go))
    p1.focus()
    go.onclick = async () => {
      if (!strength(p1.value).ok) { m.textContent = 'Au moins 8 caractères.'; return }
      if (p1.value !== p2.value) { m.textContent = 'Les deux mots de passe sont différents.'; return }
      busy(go, true)
      await v.resetPassword(p1.value)
      toast('Mot de passe changé')
      done()
    }
  })
}

// ------------------------------------------------------------------ verrouillage
const LOCK_MARK = 'trame-verrouillee'

/** Lu (et effacé) à l'ouverture : vrai si la page vient d'être rechargée par un verrouillage. */
function takeLockMark(): boolean {
  try {
    // l'heure du verrouillage : une marque restée là (rechargement raté, onglet dupliqué) ne compte plus après 30 s
    const at = Number(sessionStorage.getItem(LOCK_MARK))
    sessionStorage.removeItem(LOCK_MARK)
    return at > 0 && Date.now() - at < 30_000
  } catch { return false }
}

/** Appelle `go` une fois, au retour de la personne : fenêtre qui reprend la main ou redevient visible, souris, clavier. */
export function onReturn(go: () => void, target: Window = window) {
  const doc = target.document
  let fired = false
  // au rechargement, la fenêtre déjà active peut annoncer un « focus » : on l'ignore les premiers instants
  const since = Date.now()
  const fire = () => {
    if (fired || Date.now() - since < 1200) return
    // fenêtre pas au premier plan (souris passée dessus depuis une autre appli) : Windows Hello échouerait aussitôt ;
    // on attend qu'elle ait vraiment la main (clic, Alt+Tab : l'événement « focus » suivra)
    if (!doc.hasFocus()) return
    fired = true
    target.removeEventListener('focus', fire)
    doc.removeEventListener('visibilitychange', onVis)
    doc.removeEventListener('pointerdown', onPointer, true)
    doc.removeEventListener('pointermove', onMove, true)
    doc.removeEventListener('keydown', onKey, true)
    go()
  }
  const onVis = () => { if (doc.visibilityState === 'visible') fire() }
  // un clic sur « Utiliser le PIN / le mot de passe » ne doit pas lancer Windows Hello à la place
  const onPointer = (e: Event) => { if (!(e.target instanceof Element && e.target.closest('.lock-links'))) fire() }
  // la souris qui bouge vraiment (pas un tremblement) : on additionne le chemin parcouru
  let moved = 0, last: { x: number; y: number } | null = null
  const onMove = (e: PointerEvent) => {
    if (last) moved += Math.hypot(e.clientX - last.x, e.clientY - last.y)
    last = { x: e.clientX, y: e.clientY }
    if (moved > 150) onPointer(e)
  }
  const onKey = (e: KeyboardEvent) => { if (e.key !== 'Tab' && e.key !== 'Shift') fire() }
  target.addEventListener('focus', fire)
  doc.addEventListener('visibilitychange', onVis)
  doc.addEventListener('pointerdown', onPointer, true)
  doc.addEventListener('pointermove', onMove, true)
  doc.addEventListener('keydown', onKey, true)
}

// audit 0.3.8 : la note ouverte et l'endroit où on en était, pour y revenir après le déverrouillage (pas le tableau de bord)
const LOCK_SPOT = 'trame-verrouillee-ici'
/** pos : place du curseur dans la note (audit 0.3.8 bis, M8), absente si le curseur n'y était pas */
export interface LockSpot { note: string; top: number; pos?: number }

/** Lu (et effacé) au démarrage de l'appli : la note à rouvrir si la page vient d'être rechargée par un verrouillage. */
export function takeLockSpot(): LockSpot | null {
  try {
    const raw = sessionStorage.getItem(LOCK_SPOT)
    sessionStorage.removeItem(LOCK_SPOT)
    if (!raw) return null
    const s = JSON.parse(raw) as { at?: unknown; note?: unknown; top?: unknown; pos?: unknown }
    // même garde-fou que la marque, mais le déverrouillage peut prendre longtemps (personne partie) : 12 h
    if (typeof s.note !== 'string' || typeof s.at !== 'number' || Date.now() - s.at > 12 * 3600_000) return null
    const pos = typeof s.pos === 'number' && Number.isInteger(s.pos) && s.pos >= 0 ? s.pos : undefined
    return { note: s.note, top: typeof s.top === 'number' && s.top > 0 ? s.top : 0, pos }
  } catch { return null }
}

type RotateStep = 'avant' | 'rechiffre' | 'remplace'

/**
 * Fenêtre d'avancement de « Changer toutes les clés » : les trois étapes, l'endroit en cours et le nombre de
 * fichiers. Elle ne se ferme pas d'elle-même (pas de bouton) : Trame la retire à la fin.
 */
function rotateProgress(places: string[]) {
  const steps: [RotateStep, string][] = [
    ['avant', places.length ? 'Synchroniser une dernière fois avec l’ancienne clé' : 'Préparer le coffre'],
    ['rechiffre', 'Rechiffrer tout le coffre sur cet appareil'],
    ['remplace', places.length ? `Remplacer le coffre dans : ${places.join(', ')}` : 'Terminer'],
  ]
  const items = steps.map(([id, label]) => { const li = h('li', { class: 'rk-step' }, h('span', { class: 'rk-dot' }), h('span', { textContent: label })); li.dataset.step = id; return li })
  const detail = h('p', { class: 'rk-detail muted small', textContent: ' ' })
  const bar = h('progress', { class: 'rk-bar', max: 1, value: 0 } as Partial<HTMLProgressElement>)
  const box = h('div', { class: 'dlg wide rk-prog', role: 'alertdialog' },
    h('h3', { textContent: '🔑 Changement des clés en cours' }),
    h('p', { textContent: 'Laisse Trame ouverte jusqu’à la fin : ta nouvelle clé de secours s’affichera ici. Si ça coupe quand même, rien n’est perdu : tout reprend à la prochaine ouverture.' }),
    h('ol', { class: 'rk-steps' }, ...items), bar, detail)
  const ov = h('div', { class: 'overlay' }, box)
  // 0.3.20 : la page derrière ne répond plus (ni clic, ni frappe, ni raccourci), et rien ne ferme cette fenêtre
  const release = modal(ov, box, () => {})
  box.setAttribute('role', 'alertdialog')
  const noKeys = (e: KeyboardEvent) => {
    const copy = (e.ctrlKey || e.metaKey) && !e.altKey && /^[ca]$/i.test(e.key)
    if (copy || !(e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key))) return
    e.preventDefault(); e.stopImmediatePropagation()
  }
  window.addEventListener('keydown', noKeys, true)
  let start = Date.now()
  const fmt = (n: number) => n.toLocaleString('fr-FR')
  return {
    step(s: RotateStep) {
      let past = true
      for (const li of items) {
        const id = li.dataset.step
        li.classList.toggle('on', id === s); li.classList.toggle('done', past && id !== s)
        if (id === s) past = false
      }
      bar.removeAttribute('value'); detail.textContent = s === 'rechiffre' ? 'Rechiffrement…' : 'Synchro…'
      start = Date.now()
    },
    files(done: number, total: number, text: string) {
      if (!total) return
      bar.max = total; bar.value = done
      const left = done > 5 ? Math.round((Date.now() - start) / done * (total - done) / 1000) : 0
      detail.textContent = `${text} : ${fmt(done)} / ${fmt(total)}` + (left > 20 ? ` · encore ~${left < 90 ? left + ' s' : Math.round(left / 60) + ' min'}` : '')
    },
    showKey(code: string) {
      box.append(h('div', { class: 'rk-key' },
        h('p', { textContent: 'Les clés sont changées sur cet appareil. Voici déjà ta nouvelle clé de secours (elle sera remontrée à la fin) :' }),
        recoveryBox(code)))
    },
    close() { window.removeEventListener('keydown', noKeys, true); release() },
  }
}

export interface Lockable {
  /** audit 0.3.8 v5 (données C1) : verse dans la note le dessin pas encore « Terminé » (voir drawing/bridge.ts finishDrawing) */
  finishDrawing?(): Promise<'none' | 'done' | 'draft' | 'lost'>
  /** 0.3.12, fenêtres de note séparées : enregistrées avant un verrouillage, fermées avant un changement de clés */
  collectWindows?(): Promise<void>
  closeWindows?(): Promise<void>
  /** depuis une fenêtre séparée : demande à la principale de tout verrouiller (faux : à faire ici) */
  lockElsewhere?(): Promise<boolean>
  commitEditor(): void; lockSpot?(): LockSpot | null; store: { flush(): Promise<void>; isDirty(): boolean; writeJournal(): Promise<boolean>; readOnly?: boolean }
  /** « Changer toutes les clés » : synchro avant / pendant / après (voir SyncManager.rotate) */
  sync?: {
    rotatePlaces(): string[]
    rotate<T>(fn: () => Promise<T>, step?: (s: RotateStep) => void): Promise<{ error: string } | { value: T; replaced: string[]; failed: string[] }>
    watch: ((w: { place: string; phase: 'efface' | 'synchro'; done: number; total: number }) => void) | null
  }
}

// audit 0.3.8 v4 (sécurité n°1) : verrouiller un onglet verrouille tous les onglets Trame de ce navigateur
const LOCK_CHANNEL = 'trame-verrou'
/** heure du dernier verrouillage (tous onglets) : un onglet en lecture seule ne reprend pas l'écriture d'un coffre qu'on vient de verrouiller */
const LOCKED_AT = 'trame-verrou-tous'
const LOCK_ALL_MS = 15_000
/** dernière activité de la personne, tous onglets confondus (horodatage) */
const ACTIVITY = 'trame-activite'

/** Un autre onglet vient-il de verrouiller le coffre ? (lu quand l'onglet qui écrivait lâche la main) */
export function lockedElsewhere(): boolean {
  try { const at = Number(localStorage.getItem(LOCKED_AT)); return at > 0 && Math.abs(Date.now() - at) < LOCK_ALL_MS } catch { return false }
}
/** Coffre ouvert à nouveau : la marque du dernier verrouillage ne sert plus. */
export function clearLockedElsewhere() { try { localStorage.removeItem(LOCKED_AT) } catch { /* rien */ } }

/** Prévient les autres onglets (même origine seulement) : ils se verrouillent aussi. */
function tellOtherTabs() {
  try { localStorage.setItem(LOCKED_AT, String(Date.now())) } catch { /* navigation privée stricte */ }
  if (typeof BroadcastChannel === 'undefined') return
  // par le canal qui écoute (s'il existe) : un canal ne reçoit pas ses propres messages, alors qu'un second canal
  // du même onglet les recevrait et verrouillerait CET onglet (« Changer toutes les clés » le garde ouvert)
  try {
    if (lockCh) lockCh.postMessage({ t: 'lock' })
    else { const ch = new BroadcastChannel(LOCK_CHANNEL); ch.postMessage({ t: 'lock' }); ch.close() }
  } catch { /* canal indisponible */ }
}
let lockCh: BroadcastChannel | null = null

let lockRetry: ReturnType<typeof setInterval> | undefined
/**
 * Verrouillage demandé par un autre onglet (ou reprise d'écriture refusée) : le contenu est masqué tout de suite,
 * puis cet onglet se verrouille sans prévenir les autres (pas de boucle). Si des modifications ne sont pas encore
 * enregistrables, on réessaie toutes les 2 s : rien n'est perdu (lockNow enregistre ou écrit le journal avant).
 */
export function lockFromOtherTab(app: Lockable, v: Vault) {
  if (!document.getElementById('lockVeil')) {
    // Le reste de la page devient inerte : ni Tab, ni Entrée, ni frappe ne passent sous le voile.
    for (const el of Array.from(document.body.children)) (el as HTMLElement).inert = true
    const active = document.activeElement as HTMLElement | null
    active?.blur?.()
    document.body.append(h('div', { id: 'lockVeil', class: 'lock-veil', role: 'alert', textContent: isDesktop() ? '🔒 Trame se verrouille…' : '🔒 Trame a été verrouillée dans un autre onglet…' }))
  }
  if (lockRetry) return
  let tries = 0
  const tryLock = async () => {
    if (await lockNow(app, v, false, true)) { clearInterval(lockRetry); lockRetry = undefined; return }
    if (++tries === 3) stuckVeil(v)
  }
  lockRetry = setInterval(() => void tryLock(), 2000)
  void tryLock()
}

/** 0.3.13 : le verrouillage n'aboutit pas (stockage plein…) : dire pourquoi, et laisser une issue au lieu d'un écran bloqué. */
function stuckVeil(v: Vault) {
  const veil = document.getElementById('lockVeil')
  if (!veil) return
  const go = h('button', { type: 'button', class: 'btn', textContent: 'Verrouiller sans les enregistrer' })
  go.onclick = () => { clearInterval(lockRetry); lockRetry = undefined; v.lock(); location.reload() }
  veil.replaceChildren(h('div', { class: 'lock-stuck' },
    h('p', { textContent: '🔒 Trame se verrouille, mais tes dernières modifications dans cette fenêtre n’ont pas encore pu être enregistrées (stockage plein ?).' }),
    h('p', { class: 'muted', textContent: 'Trame réessaie toute seule. Libère un peu de place sur cet appareil et patiente ; sinon, tu peux verrouiller en renonçant à ces dernières modifications.' }), go))
}

/** Écoute les verrouillages faits dans les autres onglets (appelé une fois, coffre ouvert). */
export function listenOtherTabsLock(app: Lockable, v: Vault) {
  if (typeof BroadcastChannel === 'undefined') return
  try {
    const ch = new BroadcastChannel(LOCK_CHANNEL)
    lockCh = ch
    ch.onmessage = (e: MessageEvent) => { if ((e.data as { t?: unknown } | null)?.t === 'lock' && v.unlocked) lockFromOtherTab(app, v) }
  } catch { /* canal indisponible : l'autre onglet se verrouillera tout seul (verrouillage automatique) */ }
}

let locking = false
/**
 * Verrouille : enregistre tout, oublie la clé, recharge la page (plus rien en mémoire).
 * relay : prévenir les autres onglets (faux quand la demande vient d'eux). quiet : pas de toast si c'est reporté.
 */
export async function lockNow(app: Lockable, v: Vault, relay = true, quiet = false): Promise<boolean> {
  if (locking) return false
  locking = true
  try {
    if (relay && (await app.lockElsewhere?.())) return true
    await app.collectWindows?.()
    // audit 0.3.8 v5 (données C1) : le dessin ouvert est d'abord versé dans la note (comme « Terminer »), sinon gardé
    // en copie de secours ; s'il n'a pu être ni l'un ni l'autre, on ne verrouille pas (on le perdrait sans un mot)
    const ink = app.finishDrawing ? await app.finishDrawing().catch(() => 'lost' as const) : 'none'
    if (ink === 'lost') {
      if (!quiet) toast('Verrouillage reporté : le dessin ouvert n’a pas pu être enregistré. Clique « Terminer » dans le dessin.')
      return false
    }
    if (ink === 'draft') toast('Le dessin ouvert est gardé en copie de secours : il te sera proposé au déverrouillage.')
    app.commitEditor()
    await app.store.flush()
    if (app.store.isDirty() && !(await app.store.writeJournal())) {
      if (!quiet) toast('Verrouillage reporté : des modifications ne sont pas encore enregistrées.')
      return false
    }
  } finally { locking = false }
  if (relay) tellOtherTabs()
  v.lock()
  try { sessionStorage.setItem(LOCK_MARK, String(Date.now())) } catch { /* navigation privée stricte : Windows Hello partira tout de suite */ }
  try {
    const spot = app.lockSpot?.()
    if (spot) sessionStorage.setItem(LOCK_SPOT, JSON.stringify({ at: Date.now(), ...spot }))
  } catch { /* tant pis : on rouvrira comme au démarrage */ }
  document.body.innerHTML = ''
  location.reload()
  return true
}

/** Verrouillage après X minutes sans clavier ni souris (y compris dans la fenêtre de dessin). */
export function startAutoLock(app: Lockable, v: Vault) {
  // audit 0.3.8 v4 : verrouiller un onglet les verrouille tous, donc l'inactivité est celle de la personne,
  // tous onglets confondus (sinon un onglet oublié derrière verrouillerait celui où l'on tape)
  let last = Date.now(), shared = 0
  const share = () => { if (last - shared > 5000) { shared = last; try { localStorage.setItem(ACTIVITY, String(last)) } catch { /* rien */ } } }
  const bump = () => { last = Date.now(); share() }
  share()
  const evs = ['pointerdown', 'keydown', 'wheel', 'pointermove']
  const watch = (w: Window) => evs.forEach((e) => w.addEventListener(e, bump, { capture: true, passive: true }))
  watch(window)
  const seen = new WeakSet<Window>()
  setInterval(() => {
    for (const f of document.querySelectorAll('iframe')) {
      try { const w = f.contentWindow; if (w && !seen.has(w)) { seen.add(w); watch(w) } } catch { /* autre origine */ }
    }
    const min = autoLockMinutes()
    let elsewhere = 0
    try { elsewhere = Number(localStorage.getItem(ACTIVITY)) || 0 } catch { /* rien */ }
    const seenLast = Math.max(last, elsewhere <= Date.now() ? elsewhere : 0)
    if (working()) return // sauvegarde, import ou changement des clés en cours : on verrouille juste après
    if (min > 0 && v.unlocked && Date.now() - seenLast > min * 60_000) void lockNow(app, v)
  }, 15_000)
}

// ------------------------------------------------------------------ réglages
/** Nouvelle clé de secours (mot de passe redemandé), montrée une fois. Aussi proposée après une synchro qui l'a annulée. */
export async function newRecoveryDialog(v: Vault): Promise<void> {
  if (v.isReadOnly()) { toast('Lecture seule : ferme l’autre onglet de Trame pour créer une nouvelle clé de secours.'); return }
  if (!(await reauth(v, 'Nouvelle clé de secours', 'L’ancienne clé n’ouvrira plus ce coffre. Mais une copie du coffre faite avant (sauvegarde, ancienne version gardée par Drive ou le NAS) s’ouvre encore avec elle : si elle a pu être vue, garde ces anciennes copies à l’abri.', 'Créer une nouvelle clé'))) return
  const code = await v.newRecovery()
  await showRecoveryDialog(code)
}

/**
 * « C'est bien toi ? » avant de montrer une donnée floutée : l'empreinte d'abord si elle est réglée ici, sinon le PIN,
 * sinon le mot de passe. Vrai une fois la personne reconnue.
 */
export async function askOwner(v: Vault): Promise<boolean> {
  let bio = await v.bioInfo(), pin = await v.canCheckPin(), said = ''
  const byBio = async (): Promise<boolean> => {
    try {
      const secret = await bioSecret(bio!), r = await v.isOwner({ bio: secret })
      secret.fill(0)
      if (r === 'ok') return true
      said = 'Cette passkey n’est pas celle de ce coffre.'
      bio = null
    } catch (e) { said = e instanceof BioError && e.cancelled ? '' : bioErr(e) }
    return false
  }
  if (bio && (await byBio())) return true
  for (;;) {
    const input = pin ? pinInput() : pwInput(), m = msg()
    m.textContent = said
    let other: 'bio' | 'pw' | null = null
    const go = (o: typeof other) => { other = o; input.closest('.dlg')?.querySelector<HTMLButtonElement>('.dlg-btns .primary')?.click() }
    const link = (text: string, o: 'bio' | 'pw') => h('button', { type: 'button', class: 'link', textContent: text, onclick: () => go(o) })
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(null) } })
    if (pin) input.addEventListener('input', () => { if (/^\d{6}$/.test(input.value)) go(null) })
    const body = h('div', { class: 'ask-owner' }, h('p', { textContent: 'Cette donnée est floutée. Confirme que c’est bien toi pour y accéder (valable deux minutes).' }),
      field(pin ? 'PIN (6 chiffres)' : 'Mot de passe du coffre', input), m,
      h('div', { class: 'lock-links' }, bio ? link('Empreinte ou passkey', 'bio') : null, pin ? link('Mot de passe', 'pw') : null))
    if (!(await dialog({ title: 'C’est bien toi ?', body, ok: 'Confirmer', focus: input }))) return false
    said = ''
    if (other === 'bio') { if (await byBio()) return true; continue }
    if (other === 'pw') { pin = false; continue }
    const r = await v.isOwner(pin ? { pin: input.value } : { password: input.value })
    input.value = ''
    if (r === 'ok') return true
    if (!pin) said = 'Mot de passe incorrect.'
    else if (r === 'blocked') { pin = false; said = 'Trop d’erreurs : le PIN est effacé. Tape ton mot de passe.' }
    else said = `PIN incorrect. Encore ${await v.pinTriesLeft()} essai(s).`
  }
}

export async function openVaultSettings(app: Lockable, v: Vault) {
  const hasPin = await v.hasPin()
  const bio = await v.bioInfo()
  const canBio = await bioAvailable()
  const sel = h('select', {}, ...[0, 1, 5, 15, 30, 60, 240].map((n) => h('option', { value: String(n), textContent: n ? `après ${n} min sans activité` : 'jamais', selected: n === autoLockMinutes() })))
  // audit 0.3.8 : Trame.exe reste ouverte dans la barre des tâches pour servir des partages ; sans verrouillage, le coffre reste ouvert
  const trayWarn = h('p', { class: 'warn-text', textContent: 'Attention : des partages sont en cours, Trame.exe reste ouverte dans la barre des tâches même fenêtre fermée. Avec « jamais », ton coffre reste ouvert sur ce PC tant que Trame tourne. Les partages continuent aussi coffre verrouillé : garde un verrouillage automatique.' })
  const showWarn = () => { trayWarn.hidden = !(sel.value === '0' && inTray()) }
  showWarn()
  sel.onchange = () => { localStorage.setItem(AUTOLOCK_KEY, sel.value); showWarn(); toast('Réglage enregistré') }
  const act = (label: string, f: () => Promise<void>) => h('button', { class: 'btn', type: 'button', textContent: label, onclick: () => { document.querySelector('.overlay')?.remove(); void f() } })
  // audit 0.3.8 : onglet en lecture seule : mot de passe, PIN, empreinte et clé de secours ne changent pas ici
  // (ils écrivent l'en-tête du coffre, que l'autre onglet garde en mémoire et renverrait tel quel). Le coffre refuse aussi.
  const ro = !!app.store.readOnly || v.isReadOnly()
  const write = (label: string, f: () => Promise<void>) => {
    const b = act(label, f)
    if (ro) { b.disabled = true; b.title = 'Lecture seule : ferme l’autre onglet de Trame pour changer ce réglage' }
    return b
  }
  const created = new Date(v.header!.created).toLocaleDateString('fr-FR')
  const row = (icon: string, title: string, text: string, ...end: (Node | null)[]) =>
    h('div', { class: 'sx-row' }, h('span', { class: 'sx-i', textContent: icon }), h('div', { class: 'sx-t' }, h('b', { textContent: title }), h('small', { textContent: text })), ...end)
  const state = (on: boolean, yes = 'Activé', no = 'Pas activé') => h('span', { class: 'sx-st' + (on ? ' on' : ''), textContent: on ? yes : no })
  const small = (b: HTMLButtonElement) => { b.classList.add('small'); return b }
  const link = (b: HTMLButtonElement) => { b.classList.add('small', 'ap-link'); return b }
  const pinRow = row('🔢', 'PIN à 6 chiffres', 'Pour rouvrir vite, sur cet appareil seulement.', state(hasPin),
    hasPin ? link(write('Retirer', async () => { await v.removePin(); toast('PIN supprimé') })) : null,
    small(write(hasPin ? 'Changer…' : 'Activer…', () => pinDialog(v))))
  const bioRow = bio || canBio ? row('👆', 'Empreinte, Windows Hello ou passkey', 'Sans taper de mot de passe, sur cet appareil seulement.', state(!!bio, 'Activée', 'Pas activée'),
    bio ? small(write('Retirer', async () => { await v.removeBio(); toast('Déverrouillage par empreinte retiré (la passkey reste dans ton gestionnaire : tu peux l’y supprimer)') }))
      : small(write('Activer…', () => bioDialog(v)))) : null
  const askB = h('input', { type: 'checkbox', checked: askFirst(), disabled: ro })
  askB.setAttribute('aria-label', 'Redemander avant de montrer une donnée floutée')
  askB.onchange = async () => {
    const on = askB.checked
    // l'enlever, c'est tout montrer : même vérification que pour une donnée
    if (!on && !(await allow())) { askB.checked = true; return }
    try { await saveBlurPrefs(on); toast(on ? 'Trame te redemandera avant de montrer une donnée floutée' : 'Un clic suffit de nouveau pour voir une donnée floutée') }
    catch (e) { askB.checked = askFirst(); toast('Réglage non enregistré : ' + (e instanceof Error ? e.message : String(e))) }
  }
  const about = h('button', { type: 'button', class: 'link', textContent: 'ℹ À propos', onclick: () => { document.querySelector('.overlay')?.remove(); void import('./commands').then((m) => m.openAbout(app as never)) } })
  const rotate = write('Changer toutes les clés…', () => rotateKeysDialog(app, v))
  rotate.classList.add('sx-red')
  const body = h('div', { class: 'vault-settings sx' },
    h('div', { class: 'sx-status' }, h('span', { class: 'sx-i', textContent: '🔒' }),
      h('div', { class: 'sx-t' }, h('b', { textContent: 'Ton coffre est chiffré' }), h('small', { textContent: `Créé le ${created} · chiffrement AES-256, mot de passe renforcé par Argon2id` })),
      h('span', { class: 'sx-st on', textContent: 'Protégé' })),
    ro ? h('p', { class: 'warn-text', textContent: 'Trame est ouverte dans un autre onglet : ferme-le pour changer le mot de passe, le PIN, l’empreinte ou la clé de secours.' }) : null,
    h('div', { class: 'tp-label', textContent: 'Déverrouillage' }),
    h('div', { class: 'sx-card' },
      row('🔑', 'Mot de passe', 'Toujours demandé au démarrage, et après 5 PIN faux.', small(write('Changer…', () => changePasswordDialog(v)))),
      pinRow, bioRow),
    h('div', { class: 'tp-label', textContent: 'Verrouillage' }),
    h('div', { class: 'sx-card' },
      row('⏱', 'Verrouillage automatique', 'Quand tu ne touches plus à Trame (tous onglets confondus).', sel),
      row('🔒', 'Verrouiller maintenant', 'Le coffre se ferme ; les partages en cours continuent.', small(act('Verrouiller', async () => { await lockNow(app, v) })))),
    trayWarn,
    h('div', { class: 'tp-label', textContent: 'Données floutées' }),
    h('div', { class: 'sx-card' },
      row('🫥', 'Redemander avant de montrer', `${bio ? 'Ton empreinte' : hasPin ? 'Ton PIN' : 'Ton mot de passe'} pour voir, copier ou retirer un flou, puis deux minutes de tranquillité. Arrête quelqu’un devant ton Trame ouvert ; ne remplace pas le verrouillage. Vaut sur tous tes appareils.`, askB)),
    h('div', { class: 'tp-label', textContent: 'Récupération' }),
    h('div', { class: 'sx-card' },
      row('🧾', 'Clé de secours', 'Ouvre le coffre si tu oublies ton mot de passe. Garde-la imprimée, loin de l’ordinateur. En créer une nouvelle rend l’ancienne inutile.', small(write('Nouvelle clé…', () => newRecoveryDialog(v))))),
    h('div', { class: 'sx-danger' }, h('span', { class: 'sx-i', textContent: '♻' }),
      h('div', {}, h('b', { textContent: 'En cas de doute : changer toutes les clés' }),
        h('ul', {},
          h('li', { textContent: 'À faire si ton mot de passe, ta clé de secours ou un appareil a pu tomber entre de mauvaises mains.' }),
          h('li', { textContent: 'Tout le coffre est chiffré de nouveau ; tes autres appareils devront retaper le mot de passe.' }),
          h('li', { textContent: 'Les anciennes copies (sauvegardes, corbeille Drive ou NAS) restent lisibles avec les anciennes clés.' })),
        rotate)),
    h('p', { class: 'muted small sx-foot' }, 'Version, dossier des données et mises à jour : dans ', about),
  )
  await dialog({ title: '🛡 Coffre et sécurité', body, ok: 'Fermer', cancel: false, wide: true })
}

/**
 * Redemande le mot de passe (pas le PIN, ni l'empreinte) avant d'ajouter un moyen d'ouverture : une session
 * laissée ouverte ne doit pas suffire à se créer un double des clés (audit 0.3.0). `extra` : champs en plus,
 * vérifiés par `check` (message d'erreur, ou null) avant le mot de passe. Rend false si on annule.
 */
async function reauth(v: Vault, title: string, intro: string | Node, ok: string, extra: Node[] = [], check?: () => string | null): Promise<boolean> {
  const pw = pwInput(), m = msg()
  const body = h('div', {}, typeof intro === 'string' ? h('p', { textContent: intro }) : intro, ...extra, field('Mot de passe du coffre', pw),
    h('p', { class: 'muted small', textContent: 'Par sécurité, Trame redemande ton mot de passe (pas le PIN ni l’empreinte) avant d’ajouter un moyen d’ouvrir le coffre.' }), m)
  for (;;) {
    if (!(await dialog({ title, body, ok }))) { v.dropReauth(); return false }
    const bad = check?.()
    if (bad) { m.textContent = bad; continue }
    if (await v.confirmPassword(pw.value)) { pw.value = ''; return true }
    m.textContent = 'Mot de passe incorrect.'
    pw.value = ''
  }
}

/** Relecture d'une passkey tout juste créée : annulée ou sans réponse, on propose de réessayer (sans en recréer une). */
async function retryBio<T>(f: () => Promise<T>): Promise<T> {
  for (;;) {
    try { return await f() } catch (e) {
      if (!(e instanceof BioError && e.cancelled)) throw e
      const again = await dialog({ title: 'Encore une étape', body: 'La passkey est créée, mais Trame n’a pas pu la relire pour vérifier qu’elle ouvre ton coffre. Si ton gestionnaire (Bitwarden, Google…) est verrouillé, déverrouille-le, puis réessaie.', ok: 'Réessayer', cancel: 'Abandonner' })
      if (!again) throw e
    }
  }
}

/** Enregistre une passkey pour ce coffre, sur cet appareil seulement (comme le PIN). */
async function bioDialog(v: Vault) {
  if (v.isReadOnly()) { toast('Lecture seule : ferme l’autre onglet de Trame pour régler l’empreinte.'); return }
  const kind = h('select', {},
    h('option', { value: 'any', textContent: 'Au choix (Windows Hello, empreinte, Bitwarden, clé de sécurité, téléphone)' }),
    h('option', { value: 'platform', textContent: 'Cet appareil seulement (empreinte, visage, Windows Hello)' }))
  const body = h('div', {},
    h('p', { textContent: 'Ouvre Trame avec ton empreinte, Windows Hello ou une passkey (Bitwarden…), sans taper ton mot de passe. Valable seulement sur cet appareil ; le mot de passe et la clé de secours marchent toujours.' }),
    h('p', { class: 'muted small', textContent: 'Ton empreinte peut être demandée deux ou trois fois : Trame crée la passkey, puis vérifie qu’elle rouvre bien ton coffre. Si ton gestionnaire ne convient pas, Trame te le dit et rien ne change.' }),
    h('label', { class: 'lock-field' }, h('span', { textContent: 'Passkey' }), kind))
  if (!(await reauth(v, 'Empreinte, Windows Hello ou passkey', body, 'Créer la passkey'))) return
  let saved = false
  try {
    const label = `Trame · ${new Date().toLocaleDateString('fr-FR')}`
    const r = await enroll(label, kind.value as 'any' | 'platform', retryBio)
    await v.setBio(r.cred, r.salt, r.secret, label, { how: r.how, transports: r.transports })
    saved = true
    r.secret.fill(0)
    // vérification immédiate : la passkey doit rouvrir le coffre, sinon on n'enregistre rien
    if (!r.checked) {
      const again = await retryBio(() => bioSecret(r))
      const same = await v.checkBio(again)
      again.fill(0)
      if (!same) throw new BioError('La passkey ne redonne pas la même clé : déverrouillage non activé.')
    }
    toast('Empreinte / passkey activée ✅ Au prochain verrouillage, Trame te la demandera.')
  } catch (e) {
    if (saved) await v.removeBio() // jamais de fiche non vérifiée (l'écran de verrouillage la proposerait pour rien)
    const pin = await v.hasPin()
    const body = h('div', {}, h('p', { textContent: bioErr(e) }), h('p', { class: 'muted small', textContent: 'Rien n’a changé dans ton coffre. Si une passkey « Trame » vient d’être créée dans ton gestionnaire, tu peux la supprimer.' + (pin ? '' : ' En attendant, un PIN permet aussi de rouvrir Trame vite.') }))
    if (pin) await dialog({ title: 'Empreinte non activée', body, ok: 'OK', cancel: false })
    else if (await dialog({ title: 'Empreinte non activée', body, ok: 'Choisir un PIN…', cancel: 'Fermer' })) await pinDialog(v)
  }
}

/**
 * « Changer toutes les clés » (0.3.10) : à faire si le mot de passe, la clé de secours ou un appareil ont pu
 * tomber entre de mauvaises mains. Tout le coffre est rechiffré avec une nouvelle clé maître ; les endroits de
 * synchro sont vidés puis remplis à nouveau ; les autres appareils devront retaper le mot de passe.
 */
export async function rotateKeysDialog(app: Lockable, v: Vault) {
  if (v.isReadOnly() || app.store.readOnly) { toast('Lecture seule : ferme l’autre onglet de Trame pour changer les clés.'); return }
  const old = pwInput(), p1 = pwInput('', 'new-password'), p2 = pwInput('', 'new-password'), m = msg()
  const places = app.sync?.rotatePlaces() ?? []
  const keep = h('input', { type: 'checkbox', checked: true } as Partial<HTMLInputElement>)
  const newPw = h('div', { hidden: true }, field('Nouveau mot de passe', p1), field('Encore une fois', p2), diceButton(p1, p2))
  keep.onchange = () => { newPw.hidden = keep.checked }
  const body = h('div', { class: 'rotate-keys' },
    h('p', { textContent: 'À faire si ton mot de passe, ta clé de secours ou un appareil ont pu tomber entre de mauvaises mains. Trame fabrique une toute nouvelle clé et rechiffre tout ton coffre avec : l’ancienne clé, l’ancien mot de passe et l’ancienne clé de secours n’ouvriront plus ce qui sera rangé ensuite.' }),
    h('ul', {},
      h('li', { textContent: places.length ? `Trame synchronise d’abord, puis remplace ton coffre dans : ${places.join(', ')}.` : 'Aucune synchro n’est réglée : seul ce navigateur est concerné.' }),
      h('li', { textContent: 'Une nouvelle clé de secours s’affiche à la fin : range-la à la place de l’ancienne.' }),
      h('li', { textContent: 'Le PIN et l’empreinte de cet appareil sont retirés (à refaire). Tes autres appareils te demanderont le mot de passe à leur prochaine synchro.' }),
      h('li', { textContent: 'Restent lisibles avec l’ancienne clé : les sauvegardes .zip faites avant, et les copies que Drive ou le NAS gardent dans leur corbeille ou leurs anciennes versions. Vide-les si besoin.' }),
    ),
    field('Mot de passe actuel', old),
    h('label', { class: 'check-line' }, keep, ' Garder le même mot de passe'),
    newPw, m)
  for (;;) {
    const ok = await dialog({ title: 'Changer toutes les clés', body, ok: 'Changer toutes les clés', wide: true })
    if (!ok) return
    if (!keep.checked) {
      if (!strength(p1.value).ok) { m.textContent = 'Nouveau mot de passe : au moins 8 caractères.'; continue }
      if (p1.value !== p2.value) { m.textContent = 'Les deux nouveaux mots de passe sont différents.'; continue }
    }
    if (!(await v.confirmPassword(old.value))) { v.dropReauth(); m.textContent = 'Mot de passe actuel incorrect.'; old.value = ''; continue }
    v.dropReauth()
    break
  }
  const ink = app.finishDrawing ? await app.finishDrawing().catch(() => 'lost' as const) : 'none'
  if (ink === 'lost') { toast('Le dessin ouvert n’a pas pu être enregistré : clique « Terminer » dans le dessin, puis recommence.'); return }
  await app.closeWindows?.()
  app.commitEditor()
  await app.store.flush()
  const WAIT = '🔑 Changement des clés en cours : attends la fin avant de fermer Trame (ta nouvelle clé de secours s’affichera).'
  const oldId = v.header?.id
  const ui = rotateProgress(places)
  setCritical(WAIT)
  let rotating = false
  const run = async () => {
    rotating = true
    const code = await v.rotate(old.value, keep.checked ? undefined : p1.value, (d, t) => ui.files(d, t, 'Éléments rechiffrés'))
    if (code) ui.showKey(code) // montrée dès maintenant : le remplacement ailleurs peut être long
    return code
  }
  if (app.sync) app.sync.watch = (w) => ui.files(w.done, w.total, w.phase === 'efface' ? `${cap(w.place)} : ancien coffre effacé` : `${cap(w.place)} : fichiers`)
  let r: { error: string } | { value: string | null; replaced: string[]; failed: string[] }
  try {
    r = app.sync ? await app.sync.rotate(run, (s) => ui.step(s)) : (ui.step('rechiffre'), { value: await run(), replaced: [], failed: [] })
  } catch (e) {
    ui.close(); setCritical(null)
    // coupé APRÈS le rechiffrement (rare : la synchro qui suit a planté) : les clés sont changées, la synchro reprendra
    const done = rotating && v.header?.id !== oldId
    await dialog({ title: done ? 'Clés changées, synchro à reprendre' : 'Clés non changées', body: h('p', { textContent: (done ? 'Le coffre est rechiffré ici ; le remplacement ailleurs reprendra à la prochaine synchro. ' : 'Rien n’a été changé : ') + (e instanceof Error ? e.message : String(e)) }), ok: 'OK', cancel: false })
    if (done) await offerPendingRecovery(v)
    return
  } finally {
    old.value = p1.value = p2.value = ''
    if (app.sync) app.sync.watch = null
  }
  ui.close(); setCritical(null)
  if ('error' in r) {
    await dialog({ title: 'Clés non changées', body: h('p', { textContent: `La synchro a échoué (${r.error}). Rien n’a été changé : sans elle, des notes écrites sur un autre appareil seraient perdues avec l’ancien coffre. Règle la synchro puis recommence.` }), ok: 'OK', cancel: false })
    return
  }
  if (!r.value) { toast('Mot de passe incorrect : rien n’a été changé.'); return }
  // les autres onglets gardent l'ancienne clé en mémoire : ils se verrouillent
  tellOtherTabs()
  await recoveryDialog('Clés changées ✅ Ta nouvelle clé de secours', [
    h('p', { textContent: 'Range-la en lieu sûr, à la place de l’ancienne (qui ne marche plus) : elle ne sera plus affichée.' }),
  ], r.value, [
    r.replaced.length ? h('p', { textContent: `Coffre remplacé dans : ${r.replaced.join(', ')}.` }) : null,
    r.failed.length ? h('p', { class: 'warn-text', textContent: `Pas encore remplacé dans : ${r.failed.join(', ')}. Trame le fera à la prochaine synchro réussie.` }) : null,
    h('p', { class: 'muted small', textContent: 'Sur tes autres appareils, Trame demandera le mot de passe (ou cette nouvelle clé de secours) à la prochaine synchro ; leurs notes seront ajoutées.' }),
  ])
  await v.clearPendingRecovery()
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

/**
 * « Changer toutes les clés » coupé avant la fin (Trame fermée, panne) : la nouvelle clé de secours n'a pas
 * été montrée. Elle l'est à l'ouverture suivante (une fois rangée, elle est oubliée).
 */
export async function offerPendingRecovery(v: Vault) {
  const code = await v.pendingRecovery()
  if (!code) return
  await recoveryDialog('🔑 Ta nouvelle clé de secours', [
    h('p', { textContent: 'Le changement des clés a été interrompu avant de te montrer ta nouvelle clé de secours. Le coffre est bien rechiffré ; la synchro termine le remplacement toute seule.' }),
    h('p', { textContent: 'Range cette clé en lieu sûr, à la place de l’ancienne (qui ne marche plus) :' }),
  ], code)
  await v.clearPendingRecovery()
}

async function showRecoveryDialog(code: string) {
  await recoveryDialog('Ta nouvelle clé de secours', [h('p', { textContent: 'Range-la en lieu sûr, à la place de l’ancienne (qui ne marche plus) : elle ne sera plus affichée.' })], code)
}

async function changePasswordDialog(v: Vault) {
  if (v.isReadOnly()) { toast('Lecture seule : ferme l’autre onglet de Trame pour changer le mot de passe.'); return }
  const old = pwInput(), p1 = pwInput('', 'new-password'), p2 = pwInput('', 'new-password'), m = msg()
  // audit 0.3.8 v4 (sécurité n°5) : la clé maître ne change pas, seul l'en-tête du coffre est refait
  const note = h('p', { class: 'muted small', textContent: 'L’ancien mot de passe n’ouvrira plus ce coffre. Mais une copie du coffre faite avant (sauvegarde, ancienne version gardée par Drive ou le NAS) s’ouvre encore avec lui.' })
  const body = h('div', {}, field('Mot de passe actuel', old), field('Nouveau mot de passe', p1), field('Encore une fois', p2), diceButton(p1, p2), note, m)
  for (;;) {
    const ok = await dialog({ title: 'Changer le mot de passe', body, ok: 'Changer' })
    if (!ok) return
    if (!strength(p1.value).ok) { m.textContent = 'Au moins 8 caractères.'; continue }
    if (p1.value !== p2.value) { m.textContent = 'Les deux nouveaux mots de passe sont différents.'; continue }
    if (await v.changePassword(old.value, p1.value)) { toast('Mot de passe changé ✅'); return }
    m.textContent = 'Mot de passe actuel incorrect.'
  }
}

async function pinDialog(v: Vault) {
  if (v.isReadOnly()) { toast('Lecture seule : ferme l’autre onglet de Trame pour régler le PIN.'); return }
  const p = pinInput()
  const warn = await portablePin(v)
  const intro = h('div', {}, h('p', { textContent: 'Valable seulement dans ce navigateur.' }), warn ? h('p', { class: 'muted small', textContent: warn }) : null)
  const ok = await reauth(v, 'PIN', intro, 'Enregistrer', [field('PIN (6 chiffres)', p)], () => (/^\d{6}$/.test(p.value) ? null : 'Il faut exactement 6 chiffres.'))
  if (!ok) return
  await v.setPin(p.value); toast('PIN enregistré ✅')
}

/**
 * Trame.exe sur clé USB : la copie de travail (et donc le PIN) voyage avec la clé. Quelqu'un qui la vole
 * peut essayer les PIN sur un autre PC, sans limite d'essais : on le dit, et chaque essai coûte plus cher.
 */
async function portablePin(v: Vault): Promise<string | null> {
  if (!isDesktop()) return null
  try {
    if (!(await lieux()).portable) return null
  } catch { return null }
  v.pinKdf = { m: 128 * 1024, t: 4, p: 1 }
  return '⚠ Trame est sur une clé USB : si on te la vole, le PIN peut être deviné sur un autre PC (le mot de passe, lui, non). Si la clé sort de chez toi, garde plutôt le mot de passe.'
}
