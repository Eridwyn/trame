/**
 * « Libérer de la place » : ce qu'on montre quand le stockage du navigateur est presque plein ou plein.
 * Trois solutions : alléger l'historique (place gagnée affichée AVANT de valider), les notes les plus lourdes,
 * et Trame.exe (pas de limite du navigateur). Plein : les notes sont en lecture seule tant que la place n'est pas revenue.
 */
import type { App } from './app'
import { h, dialog, toast } from './dom'
import { fmtBytes } from '../store/persist'
import { planLighten, applyLighten, heaviestNotes, planBytes, freeAssets, assetsOf, type LightenPlan } from '../store/lighten'
import { isDesktop } from '../platform/desktop'
import { SETUP_URL, openDesktopDownload } from './desktop-download'

const KEEPS = [3, 5, 10, 20]

function usage(app: App): string {
  const i = app.space.info
  if (i.usage == null || !i.quota) return ''
  return `${fmtBytes(i.usage)} utilisés sur ${fmtBytes(i.quota)} permis (${Math.min(100, Math.round((i.usage / i.quota) * 100))} %)`
}

let open = false

/** Fenêtre « Libérer de la place ». `typing` : ouverte parce qu'on a essayé d'écrire dans une note. */
export async function openSpace(app: App, why: 'typing' | 'menu' = 'menu'): Promise<void> {
  if (open) return
  open = true
  try { await show(app, why) } finally { open = false }
}

async function show(app: App, why: 'typing' | 'menu') {
  await app.space.check().catch((e) => console.warn('Trame : lecture de la place', e))
  const full = app.space.full
  const u = usage(app)
  // audit 0.3.8 : onglet en lecture seule : il n'écrit rien, donc ni « Alléger » ni « Supprimer… » (l'onglet qui
  // écrit synchronise, lui : alléger ici effacerait des versions sans savoir si elles sont envoyées)
  const ro = app.readOnly
  // synchro RÉGLÉE (pas seulement démarrée dans cet onglet)
  const synced = await app.sync.configured()
  const intro = h('div', { class: 'space-intro' })
  if (full) {
    intro.append(
      h('p', { class: 'warn-text', textContent: (why === 'typing' ? 'Impossible d’écrire : ' : '') + 'le stockage est plein' + (u ? ` (${u})` : '') + '. Pour ne rien perdre, tes notes sont en lecture seule : rien de ce qui est déjà enregistré n’est touché.' }),
      app.store.isDirty() ? h('p', { textContent: 'Tes toutes dernières modifications sont gardées en mémoire et dans le journal de secours : elles seront enregistrées dès que la place sera revenue. Ne ferme pas Trame d’ici là.' }) : '',
      h('p', { textContent: 'Libère de la place avec une des solutions ci-dessous, puis « Réessayer ».' }),
    )
  } else {
    intro.append(h('p', { textContent: (u ? `Stockage : ${u}. ` : '') + (app.space.level === 'near' ? 'Il sera bientôt plein : au-delà, les notes passeront en lecture seule pour ne rien perdre.' : 'Il reste de la place.') }))
  }
  if (ro) intro.append(h('p', { class: 'warn-text space-ro', textContent: 'Trame est ouverte dans un autre onglet : celui-ci est en lecture seule. Ferme l’autre onglet de Trame (ou libère la place depuis celui-là) pour alléger l’historique ou supprimer une note.' }))

  // 1. alléger l'historique
  const keepSel = h('select', { class: 'dlg-in small' })
  keepSel.setAttribute('aria-label', 'Nombre de versions gardées par note')
  for (const k of KEEPS) keepSel.append(h('option', { value: String(k), textContent: `les ${k} dernières versions de chaque note` }))
  keepSel.value = '5'
  const planOut = h('p', { class: 'muted small space-gain', textContent: 'Calcul de la place gagnée…' })
  planOut.setAttribute('aria-live', 'polite')
  const waitOut = h('p', { class: 'muted small space-waiting', hidden: true })
  const lightenB = h('button', { type: 'button', class: 'btn primary', textContent: 'Alléger', disabled: true })
  let plan: LightenPlan | null = null
  let seq = 0
  const compute = async () => {
    const my = ++seq
    plan = null; lightenB.disabled = true; planOut.textContent = 'Calcul de la place gagnée…'; waitOut.hidden = true
    if (ro) { planOut.textContent = 'Impossible depuis un onglet en lecture seule.'; return }
    try {
      // synchro réglée : seules les versions déjà envoyées au stockage synchronisé peuvent être retirées d'ici
      const p = await planLighten(Number(keepSel.value), app.store.memoryDocs(), await app.sync.sentTest())
      if (my !== seq) return
      plan = p
      const kept = p.rescued ? ` Les ${p.rescued} versions de sauvetage (conflits, journal de secours, avant restauration…) sont toujours gardées.` : ' Les versions de sauvetage (conflits, journal de secours…) sont toujours gardées.'
      planOut.textContent = p.versions
        ? `${p.versions} version(s) retirée(s)${p.assets.length ? ` et ${p.assets.length} fichier(s) joint(s) qu’elles seules utilisaient` : ''} : environ ${fmtBytes(planBytes(p))} gagnés.${kept}`
        : p.waiting ? `Rien à retirer pour l’instant.${kept}` : `Rien à retirer : aucune note n’a plus de ${p.keep} versions.${kept}`
      waitOut.textContent = p.waiting ? `${p.waiting} version(s) attendent d’être synchronisées : elles ne sont encore que sur cet appareil, elles restent donc ici (non comptées). Synchronise (☁) puis reviens ici pour les alléger aussi.` : ''
      waitOut.hidden = !p.waiting
      lightenB.textContent = p.versions ? `Alléger (gagner ${fmtBytes(planBytes(p))})` : 'Alléger'
      lightenB.disabled = !p.versions
    } catch (e) {
      if (my !== seq) return
      planOut.textContent = 'Calcul impossible : ' + (e instanceof Error ? e.message : String(e))
    }
  }
  keepSel.onchange = () => void compute()
  lightenB.onclick = async () => {
    const p = plan
    if (!p?.versions || app.readOnly) return
    const body = synced
      ? `${p.versions} ancienne(s) version(s) seront retirées de cet appareil seulement (environ ${fmtBytes(planBytes(p))} gagnés ici). Ton stockage synchronisé (Google Drive, NAS ou dossier) garde tout l’historique, et tes autres appareils aussi : si tu ouvres une de ces versions, Trame ira la chercher là-bas. Tes notes ne changent pas, et les versions de sauvetage restent.`
      : `${p.versions} ancienne(s) version(s) seront supprimées de cet appareil (environ ${fmtBytes(planBytes(p))}). Aucune synchro n’est réglée : elles n’existent nulle part ailleurs, impossible de les retrouver ensuite. Tes notes ne changent pas, et les versions de sauvetage restent.`
    const ok = await dialog({ title: synced ? 'Alléger l’historique sur cet appareil ?' : 'Alléger l’historique ?', body, ok: 'Alléger', danger: !synced })
    if (!ok) return
    lightenB.disabled = true
    try {
      // audit 0.3.8 : synchro en pause le temps d'alléger (un passage qui la croise ne doit rien effacer ailleurs)
      const r = await app.sync.paused(() => applyLighten(p, app.store.memoryDocs(), app.store))
      toast(`Historique allégé sur cet appareil : ${r.versions} version(s)${r.assets ? `, ${r.assets} fichier(s) joint(s)` : ''} retirés`)
      await after()
    } catch (e) { toast('Allègement impossible : ' + (e instanceof Error ? e.message : String(e))) }
    void compute()
  }

  // 2. notes les plus lourdes
  const heavy = h('div', { class: 'space-heavy' }, h('p', { class: 'muted small', textContent: 'Recherche des notes les plus lourdes…' }))
  const listHeavy = async () => {
    const list = await heaviestNotes([...app.store.notes.values()], 8)
    heavy.replaceChildren()
    if (!list.length) { heavy.append(h('p', { class: 'muted small', textContent: 'Aucune note.' })); return }
    const ul = h('ul', { class: 'space-list' })
    for (const n of list) {
      const openB = h('button', { type: 'button', class: 'btn small', textContent: 'Ouvrir' })
      openB.onclick = () => { closeDlg(); app.open(n.id, true) }
      const delB = h('button', { type: 'button', class: 'btn small danger', textContent: 'Supprimer…', disabled: ro })
      delB.setAttribute('aria-label', `Supprimer définitivement ${n.title}`)
      delB.onclick = async () => {
        const ok = await dialog({ title: 'Supprimer définitivement ?', body: `« ${n.title} » (${fmtBytes(n.bytes)}), ses versions et les fichiers joints que plus rien n’utilise seront effacés. Impossible d’annuler.`, ok: 'Supprimer', danger: true })
        if (!ok || app.readOnly) return
        const note = app.store.get(n.id)
        const files = note ? assetsOf(note.doc) : []
        try {
          await app.purgeNote(n.id)
          const freed = await freeAssets(files, app.store.memoryDocs(), app.store)
          toast(`Note supprimée${freed ? `, ${freed} fichier(s) joint(s) libéré(s)` : ''}`)
          await after()
        } catch (e) { toast('Suppression impossible : ' + (e instanceof Error ? e.message : String(e))) }
        void listHeavy(); void compute()
      }
      ul.append(h('li', {},
        h('span', { class: 'space-t' }, h('b', { textContent: n.title }), h('span', { class: 'muted small', textContent: ` · ${n.trashed ? '🗑 corbeille' : n.folder} · ${fmtBytes(n.bytes)}${n.files ? ` dont ${n.files} fichier(s) joint(s)` : ''}` })),
        h('span', { class: 'space-acts' }, openB, delB)))
    }
    heavy.append(ul, h('p', { class: 'muted small', textContent: 'Une image partagée par plusieurs notes compte pour chacune.' }))
  }

  // 3. Trame.exe
  const exe = isDesktop() ? null : h('div', {},
    h('h4', { textContent: '3. Installer Trame pour Windows' }),
    h('p', { class: 'muted small', textContent: 'Trame.exe range ton coffre sur le disque, sans la limite de place du navigateur. Synchronise d’abord ce coffre (☁) pour le retrouver là-bas.' }),
    h('div', { class: 'lock-btns left' },
      h('a', { class: 'btn', href: SETUP_URL, target: '_blank', rel: 'noopener', textContent: '⬇ Télécharger Trame.exe' }),
      (() => { const b = h('button', { type: 'button', class: 'btn', textContent: 'En savoir plus' }); b.onclick = () => { closeDlg(); openDesktopDownload() }; return b })()))

  const retry = h('button', { type: 'button', class: 'btn' + (full ? ' primary' : ''), textContent: '↻ Réessayer' })
  retry.onclick = async () => { await after(true) }
  const body = h('div', { class: 'space-dlg' },
    intro,
    h('h4', { textContent: '1. Alléger l’historique (sur cet appareil)' }),
    h('p', { class: 'muted small', textContent: synced
      ? 'Seulement ici : ton stockage synchronisé et tes autres appareils gardent tout l’historique ; une version retirée d’ici s’y relit quand tu l’ouvres.'
      : 'Aucune synchro n’est réglée : les versions retirées n’existeront plus nulle part.' }),
    h('label', { class: 'gp-field' }, h('span', { textContent: 'Garder ' }), keepSel),
    planOut, waitOut, h('div', { class: 'lock-btns left' }, lightenB),
    h('h4', { textContent: '2. Notes les plus lourdes' }), heavy,
    exe,
    full ? h('div', { class: 'lock-btns left space-retry' }, retry) : null)

  /** Après un ménage : relit la place ; si elle est revenue, les notes redeviennent modifiables. */
  const after = async (asked = false) => {
    const before = app.space.full
    await app.retrySpace()
    if (!app.space.full) {
      if (before) { toast('Place libérée : tu peux de nouveau écrire'); closeDlg() }
    } else if (asked) toast('Toujours plein : libère encore un peu de place')
    const now = usage(app)
    if (now) intro.querySelector('.warn-text')?.replaceChildren(document.createTextNode(`Le stockage est plein (${now}). Pour ne rien perdre, tes notes sont en lecture seule : rien de ce qui est déjà enregistré n’est touché.`))
  }

  let closeDlg = () => {}
  const p = dialog({ title: full ? '⛔ Stockage plein' : '🗄 Libérer de la place', body, ok: 'Fermer', cancel: false, wide: true, plain: full })
  closeDlg = () => (body.closest('.dlg')?.querySelector('.dlg-btns .btn') as HTMLButtonElement | null)?.click()
  void compute(); void listHeavy().catch((e) => { heavy.replaceChildren(h('p', { class: 'muted small', textContent: 'Liste impossible : ' + (e instanceof Error ? e.message : String(e)) })) })
  await p
}
