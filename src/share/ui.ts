/** Fenêtre « Partager » et ouverture d'un partage reçu (.trame). */
import type { App } from '../ui/app'
import { h, toast, dialog, modal } from '../ui/dom'
import { downloadBlob, restoreParts } from '../store/backup'
import type { Note } from '../model'
import { hasNet } from './net'
import { KEEP, KEEP_NAMES, type Keep } from '../drawing/net/fiche'
import { collect, linksOf, cleanForShare } from './collect'
import { makePage } from './render'
import { solidNotes } from '../secret/redact'
import { makePackage, readPackage, withNewIds } from './package'
import { sealPage, makeLink, linkHosts, publicBase } from './link'
import { fileSig, maintainFileLinks } from './file-live'
import { DriveLinkHost } from './drive-host'
import { printTarget, printHtml } from '../ui/print'
import { isDesktop } from '../platform/desktop'
import { DesktopGoogleAuth, DESKTOP_CLIENT, desktopGoogleAvailable } from '../platform/desktop-google'
import { loadLinks, addLink, revoke, forget, purgeExpired, isActive, setFileErr } from './links'
// audit 0.3.8 : fenêtre du lien, QR code et création (version allégée) chargés à l'ouverture de « Partager »
const linkUi = () => import('./p2p/ui-link')
import { sharingStatus, onSharing } from './p2p/service'
import { pendingRevokes } from './p2p/served'

type Mode = 'note' | 'cited' | 'linked' | 'folder'
const fileName = (s: string) => (s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'partage').slice(0, 80)

/** Bouton occupé pendant l'action : pas de second départ, focus rendu à la fin. */
const busy = async (b: HTMLButtonElement, f: () => Promise<void>) => {
  b.disabled = true; b.classList.add('busy')
  // une petite note part en un clin d'œil : le bouton attend quand même que les clics rapprochés soient passés
  const calm = new Promise((r) => setTimeout(r, 800))
  try { await f(); await calm } catch (e) { await dialog({ title: 'Partage impossible', body: String(e instanceof Error ? e.message : e), cancel: false }) } finally {
    b.disabled = false; b.classList.remove('busy')
    // bouton désactivé pendant l'action : le focus rendu par la fenêtre fille s'est perdu, on le reprend
    if ((document.activeElement === document.body || !document.activeElement) && b.isConnected) b.focus()
  }
}

/** « Mes liens de partage » : état, copie, QR code, révocation. */
async function renderLinks(app: App, mine: HTMLElement) {
  const all = (await loadLinks()).list.filter((l) => !l.hidden).sort((a, b) => b.created - a.created)
  const waiting = new Set((await pendingRevokes().catch(() => [])).map((r) => r.share))
  mine.innerHTML = ''
  if (!all.length) return
  const active = all.filter((l) => isActive(l))
  const st = sharingStatus()
  const svc = active.some((l) => l.p2p)
    ? h('p', { class: 'muted small sh-svc', textContent: st.elsewhere ? '✅ Un autre onglet Trame ouvert dans ce navigateur sert tes liens en direct.' : st.state === 'online' ? `✅ Cet appareil sert tes liens en direct${st.served ? ` (${st.served} ouverture${st.served > 1 ? 's' : ''} depuis le lancement)` : ''}.` : st.state === 'connecting' ? '⏳ Connexion au point de rendez-vous…' : '⚠ Point de rendez-vous injoignable : tes liens n’affichent que leur version allégée pour l’instant.' })
    : null
  mine.append(h('div', { class: 'section-label', textContent: `Mes liens de partage (${active.length} actif${active.length > 1 ? 's' : ''})` }), svc ?? '')
  const ul = h('div', { class: 'sh-linklist' })
  const trashed = (ids: string[]) => { const N = ids.map((id) => app.store.get(id)).filter((n) => !!n); return N.length > 0 && N.every((n) => n.trashed) }
  for (const l of all) {
    const on = isActive(l)
    const state = l.removed ? (l.expires && l.removed >= l.expires ? `expiré le ${fmt(l.removed)}` : `révoqué le ${fmt(l.removed)}` + (l.p2p && waiting.has(l.p2p.share) ? ' (révocation en attente de connexion)' : ''))
      : !on ? 'expiré, en attente de purge' : l.expires ? `jusqu’au ${fmt(l.expires)}` : 'sans limite'
    const kind = l.p2p ? (l.p2p.live ? 'direct, à jour' : 'direct, figé') + (l.p2p.password ? ', 🔒' : '') + (l.p2p.pdf ? ', PDF' : '')
      : l.file ? (l.file.live ? 'Drive, à jour' : 'Drive, figé') + (l.file.pdf ? ', PDF' : '') + (l.file.live && l.file.at ? `, redéposé le ${fmt(l.file.at)}` : '')
      : 'Drive, figé (créé avant 0.3.9)'
    const row = h('div', { class: 'sh-link' + (on ? '' : ' off') },
      h('span', { class: 'sh-link-txt' }, h('b', { textContent: l.title }), h('small', { textContent: ` · ${l.notes} note${l.notes > 1 ? 's' : ''} · ${kind} · créé le ${fmt(l.created)} · ${state}` }),
        on && l.file?.live && l.file.err ? h('small', { class: 'warn', textContent: ` · ⚠ Mise à jour pas déposée : ${l.file.err}` }) : '',
        on && l.file?.live && trashed(l.file.noteIds) ? h('small', { class: 'warn', textContent: ' · Notes à la corbeille : le lien dit que le contenu a été retiré' }) : ''))
    if (on) {
      const cp = h('button', { class: 'btn small', textContent: '📋', title: 'Copier le lien' })
      cp.setAttribute('aria-label', 'Copier le lien') // audit 0.3.8 : nom lu clair, pas l'emoji
      cp.onclick = async () => { await navigator.clipboard.writeText(l.url); toast('Lien copié') }
      row.append(cp)
      if (l.file?.live) {
        // redépose tout de suite (et refait la connexion Google si elle a expiré : c'est un clic, la fenêtre peut s'ouvrir)
        const up = h('button', { class: 'btn small', textContent: '↻', title: 'Redéposer maintenant la dernière version sur le Drive' })
        up.setAttribute('aria-label', 'Redéposer maintenant')
        up.onclick = () => busy(up, async () => {
          const host = linkHosts.find((x) => x.id === l.host)
          await host?.prepare?.()
          await setFileErr(l.id, null)
          await maintainFileLinks((id) => app.store.get(id), linkHosts, { now: true, force: l.id })
          const after = (await loadLinks()).list.find((x) => x.id === l.id)
          toast(after?.file?.err ? 'Pas déposé : ' + after.file.err : 'Dernière version déposée sur le Drive', 5000)
          void renderLinks(app, mine)
        })
        row.append(up)
      }
      if (l.p2p) {
        const qr = h('button', { class: 'btn small', textContent: '▦', title: 'QR code (lien court)' })
        qr.setAttribute('aria-label', 'QR code (lien court)')
        qr.onclick = async () => void dialog({ title: '▦ ' + l.title, cancel: false, ok: 'Fermer', body: h('div', {}, h('div', { class: 'p2p-qr', innerHTML: (await linkUi()).qrSvg(l.p2p!.short) }), h('p', { class: 'muted small', textContent: 'Lien court : il ne s’ouvre que si ton appareil est allumé (pas de version allégée dedans).' })) })
        row.append(qr)
      }
      const rv = h('button', { class: 'btn small', textContent: 'Révoquer', title: l.p2p ? 'Le lien ne s’ouvrira plus, version allégée comprise' : 'Le lien ne s’ouvrira plus : le fichier est supprimé de ton stockage' })
      rv.onclick = async () => {
        if (!(await dialog({ title: 'Révoquer ce lien ?', body: l.p2p ? (l.p2p.half ? `« ${l.title} » ne s’ouvrira plus pour personne, version allégée comprise, et aucun de tes appareils ne le servira plus (même Trame.exe resté ouvert et verrouillé ailleurs). Une page déjà ouverte chez quelqu’un garde ce qu’elle affiche jusqu’à ce qu’elle soit rechargée.` : `« ${l.title} » : la version complète ne sera plus servie, par aucun de tes appareils. Ce lien d’essai est d’avant la clé coupée en deux : sa version allégée reste lisible.`) : `« ${l.title} » ne s’ouvrira plus pour personne.`, ok: 'Révoquer', danger: true }))) return
        try { toast(await revoke(l.id, linkHosts) ? 'Lien révoqué' : 'Lien révoqué ici. Pas de connexion : la révocation partira dès que possible (tant qu’elle n’est pas partie, le lien s’ouvre encore).', 7000) } catch (e) { toast(String(e instanceof Error ? e.message : e)) }
        void renderLinks(app, mine)
      }
      row.append(rv)
    } else {
      const del = h('button', { class: 'btn small', textContent: '✕', title: 'Retirer de la liste', ariaLabel: `Retirer « ${l.title} » de la liste` })
      del.onclick = async () => { await forget(l.id); void renderLinks(app, mine) }
      row.append(del)
    }
    ul.append(row)
  }
  mine.append(ul)
}

export function openShare(app: App, id?: string) {
  // fenêtre séparée : le partage (liens, synchro) se fait dans la fenêtre principale
  if (app.solo) { const { solo } = app; void solo.saveAll().then(() => solo.ask('share', solo.note)); return }
  const cur = id ? app.store.get(id) : app.current
  if (!cur) { toast('Ouvre d’abord une note'); return }
  void linkUi().catch(() => undefined) // chargé pendant qu'on choisit
  app.commitEditor()
  const all = app.store.notes as Map<string, Note>
  const folderIds = app.store.active.filter((n) => n.folder === cur.folder).map((n) => n.id)
  const sets: Record<Mode, Note[]> = {
    note: collect(all, [cur.id], 0),
    cited: collect(all, [cur.id], 1),
    linked: collect(all, [cur.id], Infinity),
    folder: collect(all, folderIds, 0),
  }
  let mode: Mode = sets.cited.length > 1 ? 'cited' : 'note'
  const excluded = new Set<string>()

  const modes = h('div', { class: 'sh-modes' })
  const list = h('div', { class: 'sh-list' })
  const warn = h('p', { class: 'muted small' })
  // schémas réseau : ce qui part avec eux (tes remarques restent chez toi tant que tu ne les coches pas)
  const net: Keep = { ...KEEP }
  const nets = h('div', { class: 'sh-net' }, h('div', { class: 'section-label', textContent: 'Avec les schémas' }),
    h('div', { class: 'sh-net-ck' }, ...KEEP_NAMES.map(([k, name]) => { const c = h('input', { type: 'checkbox', checked: net[k] }); c.onchange = () => { net[k] = c.checked }; return h('label', {}, c, ' ', name) })),
    h('p', { class: 'muted small', textContent: 'Au survol d’un équipement sur l’écran, en tableau dans le PDF. Ce qui n’est pas coché n’est pas caché : c’est absent de ce que tu envoies (sauf les textes écrits à la main sur le dessin). Le paquet .trame garde tout, pour rester modifiable.' }))
  const title = h('input', { class: 'dlg-in', value: cur.title || 'Partage', id: 'sh-title' })
  const btn = (icon: string, name: string, desc: string) => h('button', { type: 'button', class: 'sh-out' }, h('span', { class: 'sh-ic', textContent: icon }), h('span', {}, h('b', { textContent: name }), h('small', { textContent: desc })))
  const bHtml = btn('🌐', 'Page web (.html)', 'Un seul fichier, lisible dans n’importe quel navigateur, même sans Trame. Liens [[ ]] cliquables, images et dessins compris.')
  const bPkg = btn('🔒', 'Paquet chiffré (.trame)', 'Protégé par un mot de passe. S’ouvre dans Trame (⇪ Importer), dessins toujours modifiables.')
  const bLink = btn('🔗', 'Lien à envoyer', 'Un lien qui ouvre la page directement. Chiffré : la clé n’est que dans le lien, ton stockage ne voit rien.')
  const bPdf = btn('🖨', 'PDF', 'Ouvre l’impression : choisis « Enregistrer au format PDF ». Les liens et le sommaire renvoient aux bonnes pages (pas avec « Microsoft Print to PDF »).')
  const close = h('button', { class: 'btn', textContent: 'Fermer' })
  const mine = h('div', { class: 'sh-links' })
  const box = h('div', { class: 'dlg wide share' },
    h('h3', { textContent: '📤 Partager' }),
    h('div', { class: 'section-label', textContent: 'Quoi ?' }), modes, list, warn,
    h('label', { class: 'section-label', textContent: 'Titre du partage', htmlFor: 'sh-title' }), title, nets,
    h('div', { class: 'section-label', textContent: 'Sous quelle forme ?' }), h('div', { class: 'sh-outs' }, bLink, bHtml, bPkg, bPdf),
    mine,
    h('div', { class: 'dlg-btns' }, close))
  modes.setAttribute('role', 'radiogroup'); modes.setAttribute('aria-label', 'Quoi partager')
  const ov = h('div', { class: 'overlay' }, box)
  // fenêtre modale : Échap ferme, Tab reste dedans, focus rendu au bouton 📤 à la fermeture
  const done = modal(ov, box, () => done())
  close.onclick = done

  const chosen = () => sets[mode].filter((n) => !excluded.has(n.id)).map(cleanForShare)
  function render() {
    modes.innerHTML = ''
    // audit 0.3.8 : on compte les notes EN PLUS de celle-ci (« (1) » faisait croire à une note liée) ;
    // aucune autre note : le choix est grisé
    const more = (n: number) => n > 1 ? `+ ${n - 1} note${n > 2 ? 's' : ''}` : 'aucune autre note'
    const opts: [Mode, string][] = [
      ['note', `Cette note seule`],
      ['cited', `Cette note et les notes qu’elle cite (${more(sets.cited.length)})`],
      ['linked', `Cette note et tout ce qui y est relié, de lien en lien (${more(sets.linked.length)})`],
      ['folder', `Tout le dossier « ${cur!.folder} » (${sets.folder.length} note${sets.folder.length > 1 ? 's' : ''})`],
    ]
    for (const [m, label] of opts) {
      const r = h('input', { type: 'radio', name: 'shm', checked: mode === m, disabled: (m === 'cited' || m === 'linked') && sets[m].length <= 1 })
      r.onchange = () => { mode = m; excluded.clear(); if (m === 'folder') title.value = cur!.folder; else if (title.value === cur!.folder) title.value = cur!.title || 'Partage'; render() }
      modes.append(h('label', {}, r, ' ', label))
    }
    list.innerHTML = ''
    for (const n of sets[mode]) {
      const cb = h('input', { type: 'checkbox', checked: !excluded.has(n.id), disabled: n.id === cur!.id && mode !== 'folder' })
      cb.onchange = () => { if (cb.checked) excluded.delete(n.id); else excluded.add(n.id); count() }
      list.append(h('label', {}, cb, ' ', h('span', { textContent: n.title || 'Sans titre' }), h('small', { textContent: ' · ' + n.folder })))
    }
    count()
  }
  function count() {
    const c = chosen()
    nets.hidden = !hasNet(c)
    const ids = new Set(c.map((n) => n.id))
    const out = new Set(c.flatMap((n) => linksOf(n.doc)).filter((id) => !ids.has(id) && all.get(id) && !all.get(id)!.trashed))
    warn.textContent = `${c.length} note${c.length > 1 ? 's' : ''} partagée${c.length > 1 ? 's' : ''}.` + (out.size ? ` ${out.size} lien${out.size > 1 ? 's' : ''} vers des notes non incluses : ils s’afficheront en texte simple.` : ' Tous les liens [[ ]] restent cliquables.')
    for (const b of [bLink, bHtml, bPkg, bPdf]) b.disabled = !c.length
  }
  render()
  ;(modes.querySelector<HTMLInputElement>('input:checked') ?? title).focus()

  // fenêtre fermée : on ne suit plus l'état du service
  const offSharing = onSharing(() => { if (!mine.isConnected) offSharing(); else void renderLinks(app, mine) })
  void renderLinks(app, mine)

  // audit 0.3.8 bis (M11) : « 30 Ko » plutôt que « 0.0 Mo », virgule décimale
  const taille = (n: number) => n < 1048576 ? `${Math.max(1, Math.ceil(n / 1024))} Ko` : `${(n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`
  bHtml.onclick = () => busy(bHtml, async () => {
    const html = await makePage(chosen(), { title: title.value.trim() || 'Partage' }, undefined, net)
    downloadBlob(fileName(title.value) + '.html', new Blob([html], { type: 'text/html' }))
    toast(`Page téléchargée (${taille(html.length)}) : envoie-la par mail, clé USB… Elle s’ouvre dans n’importe quel navigateur.`, 6000)
  })
  bLink.onclick = () => busy(bLink, async () => {
    const base = publicBase()
    if (!base) {
      await dialog({ title: '🔗 Lien à envoyer', cancel: false, body: 'Cette version de Trame a été fabriquée sans l’adresse de Trame en ligne, qui ouvre les liens. En attendant : page web (.html) ou paquet chiffré (.trame).' })
      return
    }
    const drive = linkHosts.find((x) => x.ready()) ?? null
    const { askLinkOptions, createAndShow } = await linkUi()
    const choice = await askLinkOptions(drive ? drive.name : null)
    if (!choice) return
    const t = title.value.trim() || 'Partage'
    if (choice.via === 'p2p' || !drive) { await createAndShow(chosen(), t, base, { ...choice, net }); void renderLinks(app, mine); return }
    // ancien mode : fichier chiffré déposé sur le Drive
    const host = drive
    await host.prepare?.() // tout de suite après le clic : la fenêtre Google n'est pas bloquée
    const expires = choice.expires
    const notes = chosen()
    const html = await makePage(notes, { title: t }, undefined, net)
    const { data, key } = await sealPage(html, expires, choice.pdf)
    const sig = await fileSig(notes, t, expires, choice.pdf)
    // nom neutre : le titre de la note ne doit pas se lire dans le Drive (ni chez Google)
    const src = await host.upload(data, `Trame-partage-${crypto.getRandomValues(new Uint32Array(2)).reduce((s, x) => s + x.toString(16).padStart(8, '0'), '')}.trame-lien`)
    const url = makeLink(base, src, key)
    await addLink({ title: t, notes: notes.length, host: host.id, src, url, expires, file: { key, live: choice.live, pdf: choice.pdf, noteIds: notes.map((n) => n.id), net, sig } })
    void renderLinks(app, mine)
    const input = h('input', { class: 'dlg-in', value: url, readOnly: true })
    const copy = h('button', { class: 'btn small', textContent: '📋 Copier le lien' })
    copy.onclick = async () => { await navigator.clipboard.writeText(url); toast('Lien copié') }
    await dialog({ title: '🔗 Lien prêt', cancel: false, ok: 'Fermer', wide: true, body: h('div', {}, h('p', { textContent: `Déposé sur ${host.name}. Toute personne qui a ce lien peut lire le partage (et seulement elle) : envoie-le comme tu veux. Il se lit même quand ton PC est éteint.` }), input, copy,
      h('p', { class: 'muted', textContent: choice.live ? 'Toujours à jour : quand tu modifies ces notes, Trame redépose le partage sur ton Drive (quelques secondes après, Trame ouverte sur un de tes appareils). La personne qui lit recharge la page pour voir la nouvelle version.' : 'Version figée : le lien montre les notes telles qu’aujourd’hui.' }),
      h('p', { class: 'muted', textContent: expires ? `Valable jusqu’au ${fmt(expires)}. Tu peux le révoquer avant dans « Mes liens de partage ».` : 'Sans limite de durée : pense à le révoquer quand il ne sert plus (« Mes liens de partage »).' })) })
  })
  bPdf.onclick = () => busy(bPdf, async () => {
    const w = printTarget() // tout de suite au clic : sinon le navigateur bloque l'onglet
    const html = await makePage(chosen(), { title: title.value.trim() || 'Partage' }, undefined, net)
    await printHtml(html, w)
  })
  bPkg.onclick = () => busy(bPkg, async () => {
    const pw = await askNewPassword()
    if (!pw) return
    const { blob, missing } = await makePackage(await solidNotes(chosen()), title.value.trim() || 'Partage', pw)
    downloadBlob(fileName(title.value) + '.trame', blob)
    toast(`Partage chiffré téléchargé (${(blob.size / 1048576).toFixed(1)} Mo). Donne le mot de passe par un autre moyen que le fichier (SMS, de vive voix…).` + (missing ? ` ⚠ ${missing} fichier(s) joint(s) introuvable(s).` : ''), 8000)
  })
}

const fmt = (t: number) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/**
 * Google Drive pour les liens. Dans Trame.exe, la connexion Google passe par l'exe (jeton permanent) :
 * la connexion Web (fenêtre Google dans la page) n'y marche pas.
 */
async function addDriveHost() {
  if (linkHosts.some((x) => x.id === 'drive')) return
  if (!isDesktop()) { linkHosts.push(new DriveLinkHost()); return }
  if (await desktopGoogleAvailable()) linkHosts.push(new DriveLinkHost({ auth: new DesktopGoogleAuth(), clientId: () => DESKTOP_CLIENT }))
}

/** Liens Drive « toujours à jour » : redéposés quand leurs notes changent (appelé avec l'entretien des partages). */
export function keepFileLinks(getNote: Parameters<typeof maintainFileLinks>[0], now = false) {
  return maintainFileLinks(getNote, linkHosts, { now })
}

/** Purge des liens expirés : au démarrage puis toutes les heures. */
export function startLinkPurge() {
  void addDriveHost()
  const run = () => void purgeExpired(linkHosts).then((r) => { if (r.purged) toast(`${r.purged} lien${r.purged > 1 ? 's' : ''} de partage expiré${r.purged > 1 ? 's' : ''} : fichier${r.purged > 1 ? 's' : ''} supprimé${r.purged > 1 ? 's' : ''} de ton stockage`) }).catch((e) => console.warn('Trame : purge des partages', e))
  setTimeout(run, 20_000)
  setInterval(run, 3600_000)
}

/** Mot de passe du partage, saisi deux fois. */
export function askNewPassword(): Promise<string | null> {
  return new Promise((res) => {
    const a = h('input', { class: 'dlg-in', type: 'password', placeholder: 'Mot de passe du partage', autocomplete: 'new-password' })
    const b = h('input', { class: 'dlg-in', type: 'password', placeholder: 'Le même, encore une fois', autocomplete: 'new-password' })
    a.setAttribute('aria-label', 'Mot de passe du partage'); b.setAttribute('aria-label', 'Mot de passe du partage, encore une fois')
    const err = h('p', { class: 'warn small', role: 'alert' })
    const ok = h('button', { class: 'btn primary', type: 'button', textContent: 'Créer le partage' })
    const no = h('button', { class: 'btn', type: 'button', textContent: 'Annuler' })
    const box = h('div', { class: 'dlg' }, h('h3', { textContent: '🔒 Mot de passe du partage' }),
      h('p', { class: 'muted', textContent: 'Choisis un mot de passe rien que pour ce partage (pas celui de ton coffre). La personne en aura besoin pour l’ouvrir.' }), a, b, err, h('div', { class: 'dlg-btns' }, no, ok))
    const ov = h('div', { class: 'overlay' }, box)
    let ended = false
    const end = (v: string | null) => { if (ended) return; ended = true; release(); res(v) }
    const release = modal(ov, box, () => end(null))
    no.onclick = () => end(null)
    ok.onclick = () => {
      if (a.value.length < 8) { err.textContent = 'Au moins 8 caractères.'; a.focus(); return }
      if (a.value !== b.value) { err.textContent = 'Les deux mots de passe sont différents.'; b.focus(); return }
      end(a.value)
    }
    // Entrée ne valide que depuis les champs : sur « Annuler », c'est le bouton lui-même qui agit (annule)
    for (const x of [a, b]) x.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ok.click() } })
    a.focus()
  })
}

/** Ouvre un partage reçu (.trame) : mot de passe, aperçu, puis import sans rien écraser. */
export async function importPackage(app: App, file: File) {
  let bytes: ArrayBuffer
  try { bytes = await file.arrayBuffer() } catch {
    await dialog({ title: 'Partage illisible', body: 'Ce fichier n’a pas pu être lu : il a été déplacé, ou il est trop gros pour la mémoire de cet appareil. Essaie sur un ordinateur, ou demande un partage avec moins de notes.', cancel: false })
    return
  }
  let r: Awaited<ReturnType<typeof readPackage>> = 'bad-password'
  let first = true
  while (r === 'bad-password') {
    const pw = await dialog({ title: '🔒 Partage Trame', body: first ? 'Saisis le mot de passe que la personne t’a donné avec ce partage.' : 'Mot de passe incorrect. Réessaie.', input: '', password: true, placeholder: 'Mot de passe du partage', ok: 'Ouvrir' })
    if (pw === null) return
    first = false
    try { r = await readPackage(bytes, pw) } catch (e) { await dialog({ title: 'Partage illisible', body: String(e instanceof Error ? e.message : e), cancel: false }); return }
  }
  const pkg = r
  const folder = 'Partage : ' + pkg.title
  const own = h('input', { type: 'checkbox', checked: true })
  const body = h('div', {},
    h('p', { innerHTML: '' }, h('b', { textContent: `« ${pkg.title} »` }), ` : ${pkg.notes.length} note(s), ${pkg.assets.length} fichier(s) joint(s).`),
    h('ul', { class: 'imp-list' }, ...pkg.notes.slice(0, 30).map((n) => h('li', { textContent: n.title || 'Sans titre' }))),
    h('label', { class: 'cm-opt' }, own, ` Ranger dans un nouveau dossier « ${folder} » (conseillé si ça vient de quelqu’un d’autre)`),
    h('p', { class: 'muted small', textContent: 'Décoché : les notes vont dans leurs dossiers d’origine et remplacent une version plus ancienne de la même note (l’ancienne reste dans l’historique). Pratique pour passer des notes d’un de tes coffres à un autre.' }),
    pkg.rejected ? h('p', { class: 'warn', textContent: `⚠ ${pkg.rejected} fichier(s) abîmé(s) dans le partage : ignorés.` }) : null)
  if (!(await dialog({ title: 'Ouvrir un partage', body, ok: `Importer ${pkg.notes.length} note(s)`, wide: true }))) return
  app.commitEditor(); await app.store.flush()
  const notes = own.checked ? withNewIds(pkg.notes).map((n) => ({ ...n, folder })) : pkg.notes
  await restoreParts({ notes, versions: [], assets: pkg.assets, folders: own.checked ? [folder] : pkg.folders, meta: {} })
  await app.store.load()
  app.renderSide()
  if (notes[0]) app.open(notes[0].id)
  toast(`${notes.length} note(s) importée(s) ✅`)
}
