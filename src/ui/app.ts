import type { Editor } from '@tiptap/core'
import { showWhatsNew, whatsNewLater, appVersion, lateBadge } from './whatsnew'
import type { Node as PMNode } from '@tiptap/pm/model'
import { isPhone, phoneQuery, setView, view } from './phone'
import { NoteStore, sameJSON } from '../store/notes'
import * as media from '../store/media'
import { migrateInlineFiles } from '../store/migrate-assets'
import { canRead, createEditor, loadDoc, onDocLoaded } from '../editor/editor'
import { Toc } from './toc'
import { watchTables, refitAfter } from './tablefit'
import { closeThread, wireThread } from '../thread/watch'
import { ctx, repaintNoteLinks } from '../editor/context'
import { inkBlurred } from '../secret/ink'
import { hasDrawing, leaveDrawing, twinOf, type Placer } from '../editor/place-drawing'
import { commitCaption } from '../editor/views'
import { dress, ic, setIcon } from '../icons/icon'
import { wireStitches } from '../icons/thread'
import { buildToolbar, askComment } from './toolbar'
import { wireComments, closeComment } from './comment-pop'
import { newNoteFolder } from './newfolder'
import { Search, snippet } from './search'
import { AfterPaint, appendInChunks } from './later'
import { FindBar } from './findbar'
import { $, h, toast, dialog, fold, fmtDate, popMenu } from './dom'
import { critical } from './critical'
import { syncCommandNotes } from './cmd-sync'
import { openImport } from './import'
import { openVersions } from './versions'
import { showLost, tellLost } from './lost'
import { openDrawing, drawingPending, finishDrawing, backupDrawing, readDrafts, forgetDrafts, type Draft } from '../drawing/bridge'
import { storedForm } from '../store/externalize'
import { sealLooseMeta } from '../drawing/ink-prefs'
import type { Note } from '../model'
import { Vault } from '../store/vault'
import { Solo } from './solo'
import { Windows } from './windows'
import { soloNote, windowsOk, WINDOW_ICON } from './solo-state'
import { gate, lockNow, startAutoLock, OFFER_SYNC, newRecoveryDialog, offerPendingRecovery, takeLockSpot, listenOtherTabsLock, lockedElsewhere, clearLockedElsewhere, lockFromOtherTab, type LockSpot } from './lock'
import { SyncManager } from './sync'
import { loadModules } from '../modules/modules'
import { loadBlurPrefs, setAsker } from '../secret/gate'
import { startThemes } from './themes'
import { isDesktop } from '../platform/desktop'
import { fmtBytes } from '../store/persist'
import { Space, flushWhenFreed } from '../store/space'
import * as db from '../store/db'
import { onQuota, onOtherTabWrite } from '../store/db'
import { openSpace } from './space'
import { openClipper, watchClips, type Pending } from '../clip/ui'
import { watchGuides } from '../aide/from-site'
import { isOn, onModules } from '../modules/modules'
import { forgetTemplates } from '../modules/commandes'
import { renderTemplateBar, openTemplatePicker, openOrganize, openAI } from './lazy'
import { openCodeToCommand, openGenerate } from '../modules/ui'
import { isTemplateFolder, userTemplates, instantiate, autoValues, JOURNAL_TPL } from '../templates/templates'
import { openShare, startLinkPurge, keepFileLinks } from '../share/ui'
import { openExplorer, wireSide } from './explorer'
import { wireShortcuts } from './shortcuts'
import { wireSideKeys, rekeyFocus } from './sidekeys'
import { letter, ctrlKey, altKey, deleteNoteKey } from './keys'
import { Dashboard, settingsBlock, dayTitle, JOURNAL } from './dashboard'
import { attachPalette, openPalette, setCommands, wirePalette } from './palette'
import { appCommands, soloCommands } from './commands'
import { loadGraphPrefsFromVault, setGraphPrefsWritable } from '../graph/prefs'
import { peekUndo } from '../ai/organize-undo'
import { folderTree, inFolder, normFolder, leafName, parentName, withParents, moveTarget, renamedIn, SEP } from '../clip/folder'

import { sideProjects } from '../projets/side'
import { file, FOLDER, pickPlace, wireOffer } from '../projets/offer'
import { projectPage, sortPage, type SortTab } from '../projets/page'
import { active, addProject, canBeProject, dropProject, isInbox, nameOf, placeForNew, project, projectOf, renameProjects, sameScope } from '../projets/projets'
import { loadProjects, strays } from '../projets/store'
import { loadUndo } from '../projets/undo'
import { LOG_KEY, type FolderLog } from '../store/folder-log'

const ALL = '__all', TRASH = '__trash'
const OPEN_KEY = 'trame-folders-open'
function openFolders(): Set<string> { try { return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]')) } catch { return new Set() } }
const LIST_PAGE = 400
/** audit 0.3.8 : hauteur du titre selon son texte, là où `field-sizing:content` n'existe pas (Firefox, anciens Safari). */
function fitTitle() {
  if (CSS.supports?.('field-sizing', 'content')) return
  const t = $('#title') as HTMLTextAreaElement | null
  if (!t) return
  t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'
}
/** Message dans la liste des notes (listbox) : une option désactivée, pas un élément sans rôle. */
function noneMsg(text: string) { const d = h('div', { class: 'none', textContent: text }); d.setAttribute('role', 'option'); d.setAttribute('aria-disabled', 'true'); return d }
function toggleFolder(f: string) { const s = openFolders(); if (s.has(f)) s.delete(f); else s.add(f); localStorage.setItem(OPEN_KEY, JSON.stringify([...s])) }

export class App {
  /** 0.3.12 : cette fenêtre est une note ouverte à part (Trame.exe) ; null dans la fenêtre principale */
  readonly solo = soloNote ? new Solo(soloNote) : null
  /** fenêtre principale de Trame.exe : les notes ouvertes à part */
  windows: Windows | null = null
  store: NoteStore = this.solo?.store ?? new NoteStore()
  /** Place disponible : presque plein (alerte), plein (lecture seule, rien n'est perdu). */
  space = new Space()
  vault = new Vault()
  sync = new SyncManager(this)
  search = new Search()
  /** rendu de la liste après une frappe dans la recherche (différé d'une image) */
  private typed = new AfterPaint(() => { this.renderSide(); if (this.find.el.classList.contains('from-search')) this.searchMarksInNote() })
  private stopList: (() => void) | null = null
  /** notes montrées dans la liste (par paquets de LIST_PAGE), et la vue (dossier, recherche) à laquelle ça s'applique */
  private listShown = LIST_PAGE
  private listView = ''
  /** rendu de la liste différé pendant la frappe d'un titre */
  private sideTimer: ReturnType<typeof setTimeout> | null = null
  private typingTitle = false
  find!: FindBar
  toc!: Toc
  /** tableau de bord (page d'accueil) */
  home = new Dashboard(this)
  atHome = false
  editor!: Editor
  /** le projet où on est (barre latérale, nouvelles notes, recherche d'abord ici) */
  scope: string | null = null
  pageKey: string | null = null
  private offer?: ReturnType<typeof wireOffer>
  private caretInNote = false
  current: Note | null = null
  folder = ALL
  query = ''
  readOnly = false
  private toolbar?: { setOff(off: boolean): void }
  private roToast = 0
  /** téléphone : la note s'ouvre en lecture, ✏️ passe en modification */
  editing = false
  private editTimer: ReturnType<typeof setTimeout> | null = null
  /** La note affichée vient d'une version plus récente de Trame : lecture seule, jamais réenregistrée. */
  /** la note affichée vient d'une version plus récente : jamais modifiée ici */
  newer = false
  /** Copies de secours de dessin « jetées » dont l'effacement attend encore (« Annuler » possible). */
  private draftsDropping = new Set<string>()
  draftDropMs = 8000
  /** Le document tel qu'affiché à l'ouverture (ou au dernier enregistrement) : s'il n'a pas bougé, rien à enregistrer. */
  private shownDoc: PMNode | null = null
  /** Notes ouvertes avant / après celle-ci (précédent / suivant, comme Notion). */
  private history: string[] = []
  private fwd: string[] = []
  private navigating = false

  async start(clip: Pending | null = null, guide: string | null = null) {
    // rien n'est lu avant l'ouverture du coffre (création au premier lancement)
    startThemes()
    const solo = this.solo
    let existed = true
    if (solo) await solo.connect(this.vault)
    else {
      await this.vault.init()
      // coffre déjà là avant ce lancement (pas un tout premier lancement) : sert à « Quoi de neuf »
      existed = this.vault.exists
      await gate(this.vault)
      clearLockedElsewhere()
      this.store.crypt = this.vault
    }
    this.layout()
    $('#banners').append(...this.waiting.splice(0)); lateBadge()
    this.wireSpace()
    this.store.onOrphan = () => this.banner('⚠ Un journal de secours n’a pas pu être lu (il vient d’un autre coffre, ou il est abîmé). Il est gardé à part dans ce navigateur (« trame-journal-orphelin ») : rien n’est effacé.', 'warn', 'journalOrphan')
    // une fenêtre séparée n'écrit pas elle-même : elle confie ses modifications à la principale (solo-store.ts)
    this.readOnly = !solo && !(await this.takeWriterLock())
    this.store.readOnly = this.readOnly
    // audit 0.3.8 : le coffre (mot de passe, PIN, clé de secours, synchro) suit la lecture seule du magasin
    this.vault.isReadOnly = () => !!solo || this.store.readOnly
    if (!solo && !this.readOnly && windowsOk()) {
      this.windows = new Windows(this)
      await this.windows.start().catch((e) => console.warn('Trame : fenêtres séparées', e))
    }
    this.store.onReadOnly = () => {
      if (Date.now() - this.roToast < 3000) return
      this.roToast = Date.now()
      toast('Lecture seule : Trame est déjà ouverte dans un autre onglet')
    }
    // une fois : les fichiers encore intégrés au texte des notes partent dans le magasin de fichiers
    if (!this.readOnly && !solo) await migrateInlineFiles().catch((e) => console.warn('Trame : migration des fichiers', e))
    // audit 0.3.8 v4 (données I1) : réglages du dessin laissés en clair par Trame ≤ 0.3.8 → chiffrés
    if (!this.readOnly && !solo) await sealLooseMeta().catch((e) => console.warn('Trame : réglages du dessin', e))
    await this.store.load()
    await this.readProjects()
    if (!this.readOnly && !solo) await loadUndo()
    // audit 0.3.8 bis : « Annuler le dernier rangement par l'IA » reste proposé après un rechargement
    await peekUndo(!this.readOnly && !solo).catch((e) => console.warn('Trame : annulation du rangement', e))
    await loadModules()
    await loadBlurPrefs()
    setAsker(async () => (await import('./lock')).askOwner(this.vault))
    setGraphPrefsWritable(!this.readOnly && !solo)
    await loadGraphPrefsFromVault().catch((e) => console.warn('Trame : réglages du graphe', e))
    this.wireContext()
    this.editor = createEditor($('#editorHost'), () => this.onEdit())
    this.store.isEditing = (id) => this.isEditing(id)
    this.store.onReplaced = (id, t) => void this.tellLost([{ id, t, title: this.store.get(id)?.title || 'Sans titre', here: false }]).catch((e) => console.warn('Trame : textes remplacés', e))
    this.store.onTaken = (id, f) => {
      const n = this.store.get(id)
      if (!n || this.current?.id !== id) return
      if (f.includes('title')) { ($('#title') as HTMLTextAreaElement).value = n.title; fitTitle() }
      if (f.includes('doc') && !this.isEditing(id)) { const sc = $('#scroll'), top = sc.scrollTop; this.showDoc(n.doc, true); sc.scrollTop = top }
    }
    this.store.unreadable = (d) => !canRead(this.editor.schema, d)
    this.toc = new Toc(() => this.editor)
    // le sommaire suit tout changement du texte (frappe, collage, IA, synchro…)
    this.editor.on('update', () => this.toc.schedule())
    // audit 0.3.8 bis (M8) : le curseur était-il dans la note (pour l'y remettre après un verrouillage) ?
    this.editor.on('focus', () => { this.caretInNote = true })
    document.addEventListener('focusin', (e) => {
      const t = e.target as HTMLElement | null
      if (t && !t.closest('.ProseMirror') && t.matches('input,textarea,select,[contenteditable="true"]')) this.caretInNote = false
    })
    onDocLoaded.add((ed) => { if (ed === this.editor) this.toc.refresh(true) })
    // tableaux : mots entiers si possible, coupés seulement s'ils ne tiennent pas (tablefit.ts)
    const fit = watchTables($('#scroll'), $('#editorHost'))
    // audit 0.3.8 : seulement les tableaux que la transaction touche (la frappe ailleurs ne remesure rien)
    this.editor.on('update', ({ transaction }) => refitAfter(this.editor.view, transaction, fit))
    onDocLoaded.add((ed) => { if (ed === this.editor) fit() })
    this.toolbar = buildToolbar($('#toolbar'), this.editor)
    wireStitches() // après la barre d'écriture : elle aussi se dessine au lancement
    if (!solo) { wireThread(this); this.offer = wireOffer(this) }
    wireComments(this.editor, () => askComment(this.editor))
    this.find = new FindBar(() => this.editor, () => this.canEdit())
    $('#findHost').append(this.find.el)
    this.editor.setEditable(!this.readOnly, false)
    this.wirePhone()
    if (this.readOnly) {
      this.banner('Trame est déjà ouverte dans un autre onglet : celui-ci est en lecture seule pour éviter d’écraser tes notes. Ce que tu modifies là-bas s’affiche ici tout de suite.', 'warn', 'readOnlyTab')
      this.followWriterTab()
    }
    if (solo) this.followWrites()

    this.store.onChange(() => {
      solo?.title()
      // frappe dans le titre : seul l'élément de la liste change tout de suite, la liste entière un peu après
      if (this.typingTitle) { this.renderSideSoon(); return }
      this.renderSide(); repaintNoteLinks()
      this.home.refreshSoon()
    })
    this.sync.onRender = () => this.home.refreshState()
    onModules(() => { if (this.atHome) { if (isOn('tableau')) this.home.render(); else this.showEmpty() } })
    this.store.onState(() => { this.renderStatus(); if (this.store.state.kind === 'saved') this.space.checkSoon() })
    this.renderSide()
    this.renderStatus()
    if (!solo && this.store.damaged.length) this.damagedBanner(this.store.damaged.length)

    this.windows?.ready()
    let last: string | null = null
    try { last = localStorage.getItem('trame-last') } catch { /* stockage illisible : première note */ }
    const free = (id: string | null | undefined): id is string => !!id && !!this.store.get(id) && !this.store.get(id)!.trashed && !this.windows?.has(id)
    const first = solo ? solo.note : free(last) ? last : this.sorted(this.store.active).find((n) => free(n.id))?.id
    // audit 0.3.8 : après un verrouillage, on revient à la note où on était, au même endroit
    const spot = takeLockSpot()
    const back = spot && free(spot.note) && (!solo || spot.note === solo.note) ? spot : null
    if (back) this.open(back.note)
    else if (solo) { if (free(solo.note)) this.open(solo.note); else this.showEmpty() }
    else if (isOn('tableau') && (this.home.startOnHome || !first)) this.showHome()
    else if (first) this.open(first)
    else this.showEmpty()
    // sur téléphone, on arrive sur la liste (sauf lien direct vers une note, ou retour après verrouillage)
    const direct = solo ? null : /^#note=(.+)$/.exec(location.hash)
    if (direct && this.store.get(decodeURIComponent(direct[1]))) this.open(decodeURIComponent(direct[1]))
    else if (back) this.restoreScroll(back.top, back.pos)
    else if (isPhone()) setView('list')

    // garanties à la fermeture / mise en arrière-plan
    // le journal est écrit tout de suite (texte chiffré préparé d'avance), puis mis à jour si la page vit encore
    const keep = () => {
      this.commitEditor()
      if (!this.store.isDirty()) return false
      this.store.writeJournalNow(); void this.store.writeJournal(); void this.store.flush()
      return true
    }
    // audit 0.3.8 v5 (données C1) : un dessin pas encore « Terminé » : le navigateur demande avant de fermer l'onglet,
    // et une copie de secours est rangée (proposée à la prochaine ouverture si l'onglet se ferme quand même)
    addEventListener('beforeunload', (e) => {
      const ink = drawingPending()
      if (ink) void backupDrawing()
      if (keep() || ink || critical()) e.preventDefault()
    })
    addEventListener('pagehide', () => { if (drawingPending()) void backupDrawing(); keep() })
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { if (drawingPending()) void backupDrawing(); keep() } })
    if (!this.readOnly && !solo) setTimeout(() => void this.offerDrafts(), 800)
    // « Changer toutes les clés » coupé avant la fin : la nouvelle clé de secours n'a pas encore été montrée
    if (!this.readOnly && !solo) setTimeout(() => void offerPendingRecovery(this.vault), 1200)
    const clipVis = () => { $('#clipBtn').hidden = !isOn('web') }
    clipVis(); onModules(clipVis)
    if (solo) solo.attach(this)
    else if (!this.readOnly) watchClips(this, clip)
    else if (clip) toast('Trame est déjà ouverte dans un autre onglet : la capture se fait là-bas')
    if (!solo) watchGuides(this, guide, !this.readOnly)
    startAutoLock(this, this.vault)
    // audit 0.3.8 v4 (sécurité n°1) : un verrouillage fait dans un autre onglet verrouille aussi celui-ci
    listenOtherTabsLock(this, this.vault)
    if (!this.readOnly && !solo) this.startWriting()
    // 0.3.13 : Trame mise à jour depuis un autre onglet, celui-ci garde l'ancien code et ne trouve plus ses morceaux :
    // le dire, au lieu d'un bouton qui ne fait rien
    addEventListener('vite:preloadError', () => this.banner('Un morceau de Trame n’a pas pu se charger : elle a été mise à jour dans un autre onglet, ou la connexion est coupée. Recharge la page si ça continue.', 'warn', 'staleApp', { label: 'Recharger', run: () => { this.commitEditor(); void this.store.flush().then(() => location.reload()) } }))
    // premier lancement après une mise à jour : ce qui a changé, en quelques lignes (une seule fois)
    if (!this.readOnly && !solo) { const later = whatsNewLater(existed); setTimeout(() => void later(), 1500) }
    addEventListener('hashchange', () => { const m = /^#note=(.+)$/.exec(location.hash); if (m) this.open(decodeURIComponent(m[1])) })
  }

  /** Ce que seul l'onglet qui écrit fait : synchro, ménage des liens partagés. */
  private startWriting() {
    void showLost(this).catch((e) => console.warn('Trame : textes remplacés', e))
    void this.sync.start().then(() => {
      // coffre tout neuf : proposer tout de suite où le ranger (Drive, NAS, dossier)
      if (localStorage.getItem(OFFER_SYNC)) { localStorage.removeItem(OFFER_SYNC); void this.sync.offerFirstSync() }
    })
    startLinkPurge()
    // partages pair à pair : versions « toujours à jour » refaites, liens révoqués ailleurs retirés
    // un seul entretien à la fois ; chaque enregistrement (frappe, dossier, corbeille) ou synchro venue d'un autre
    // appareil le relance 1 s après, pour qu'un lien « toujours à jour » serve aussitôt la nouvelle version
    // audit 0.3.8 : module chargé à la demande ; un lien déjà refait il y a moins de 20 s attend la fin de
    // l'intervalle (relance prévue) ; page cachée ou fermée : tout part tout de suite (now)
    let running: Promise<void> | null = null, again = false, force = false
    let later: ReturnType<typeof setTimeout> | undefined
    const keepServed = (now = false) => {
      force ||= now
      if (running) { again = true; return }
      const f = force; force = false
      const get = (id: string) => this.store.get(id)
      running = import('../share/p2p/maintain').then((m) => m.maintainServed(get, { now: f }))
        // liens déposés sur le Drive « toujours à jour » : redéposés après les modifications
        .then(async (due) => { const d2 = await keepFileLinks(get, f).catch((e) => { console.warn('Trame : liens Drive', e); return null }); return due === null ? d2 : d2 === null ? due : Math.min(due, d2) })
        .then((due) => { clearTimeout(later); if (due !== null) later = setTimeout(() => keepServed(), due + 200) })
        .catch((e) => console.warn('Trame : partages servis', e))
        .finally(() => { running = null; if (again) { again = false; keepServed() } })
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') keepServed(true) })
    this.servedSoon = () => { clearTimeout(this.servedTimer); this.servedTimer = setTimeout(() => keepServed(), 1000) }
    setTimeout(() => keepServed(), 3000)
    setInterval(() => keepServed(), 60_000)
    this.store.onState(() => { if (this.store.state.kind === 'saved') this.servedSoon() })
    this.store.onChange(() => this.servedSoon())
  }
  /** relance l'entretien des partages servis (après un enregistrement ou une synchro) */
  private servedSoon = () => {}
  private servedTimer: ReturnType<typeof setTimeout> | undefined

  /**
   * Onglet en lecture seule : il suit l'onglet qui écrit. Chaque enregistrement fait là-bas (frappe,
   * synchro venue d'un autre appareil, dossiers…) est relu ici aussitôt. Cet onglet n'écrit jamais :
   * il ne peut rien écraser. Quand l'onglet qui écrivait se ferme, celui-ci prend le relais.
   */
  private followWriterTab() {
    const { stop, settled } = this.followWrites()
    if (!navigator.locks) return
    // en file d'attente : le verrou arrive quand l'onglet qui écrit se ferme (ou se recharge)
    void navigator.locks.request('trame-writer', async () => {
      // audit 0.3.8 v4 : l'onglet qui écrivait a lâché la main parce qu'il se verrouillait : on se verrouille
      // aussi, sans jamais reprendre l'écriture d'un coffre verrouillé (le message du canal peut arriver après)
      if (lockedElsewhere() || !this.vault.unlocked) {
        stop()
        lockFromOtherTab(this, this.vault)
        return new Promise<void>(() => {})
      }
      stop()
      await settled()
      await this.becomeWriter()
      return new Promise<void>(() => {}) // garde le verrou tant que l'onglet vit
    })
  }

  /** Relit ici ce qu'une autre fenêtre (ou un autre onglet) vient d'enregistrer. */
  private followWrites() {
    const pending = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | null = null
    let busy: Promise<void> = Promise.resolve()
    // audit 0.3.8 : onglet caché, rien n'est réaffiché ; tout est relu d'un coup quand il revient au premier plan
    const flush = () => {
      timer = null
      if (document.hidden || !pending.size) return
      const ids = [...pending]; pending.clear()
      busy = busy.then(() => this.refreshAfterSync(ids)).catch((e) => console.warn('Trame : relecture après un autre onglet', e))
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden && pending.size) timer ??= setTimeout(flush, 0) })
    const stop = onOtherTabWrite((ids) => {
      for (const id of ids) pending.add(id)
      // plusieurs enregistrements rapprochés (frappe continue) : une seule relecture (au plus ≈ 4 par seconde)
      timer ??= setTimeout(flush, 250)
    })
    /** arrête d'attendre d'autres écritures, et finit la relecture en cours */
    const settled = () => { if (timer) { clearTimeout(timer); timer = null } return busy }
    return { stop, settled }
  }

  /** L'onglet qui écrivait s'est fermé : celui-ci relit tout depuis la base, puis devient modifiable. */
  private async becomeWriter() {
    // l'écriture est à nous : la relecture complète rejoue aussi le journal de secours laissé par l'autre onglet
    this.store.readOnly = false
    try {
      await this.refreshAfterSync(this.current ? [this.current.id] : [], true)
    } catch (e) {
      this.store.readOnly = true
      console.warn('Trame : reprise de l’écriture', e)
      this.banner('L’autre onglet de Trame est fermé, mais celui-ci n’a pas pu relire tes notes : recharge la page pour les modifier.', 'warn', 'readOnlyTab', { label: 'Recharger', run: () => location.reload() })
      return
    }
    this.readOnly = false
    document.getElementById('readOnlyTab')?.remove()
    setGraphPrefsWritable(true)
    await this.readProjects(); await loadUndo()
    await migrateInlineFiles().catch((e) => console.warn('Trame : migration des fichiers', e))
    await sealLooseMeta().catch((e) => console.warn('Trame : réglages du dessin', e))
    this.applyEditable()
    this.renderTop()
    this.renderStatus()
    watchClips(this, null)
    watchGuides(this, null, true)
    this.startWriting()
    toast('L’autre onglet de Trame est fermé : celui-ci peut maintenant modifier tes notes.')
  }

  /** Un seul onglet écrit à la fois (sinon deux onglets s'écrasent l'un l'autre). */
  private takeWriterLock(): Promise<boolean> {
    if (!navigator.locks) return Promise.resolve(true)
    return new Promise((res) => {
      void navigator.locks.request('trame-writer', { ifAvailable: true }, (lock) => {
        res(!!lock)
        return lock ? new Promise<void>(() => {}) : undefined // garde le verrou tant que l'onglet vit
      })
    })
  }

  private wireContext() {
    ctx.noteTitle = (id) => { const n = this.store.get(id); return n && !n.trashed ? (n.id === this.current?.id ? ($('#title') as HTMLTextAreaElement).value : n.title) || 'Sans titre' : null }
    ctx.openNote = (id) => this.open(id, true)
    ctx.searchNotes = (q) => {
      const notes = this.store.active.filter((n) => n.id !== this.current?.id)
      const qq = fold(q.trim())
      const scored = notes.map((n) => {
        const t = fold(n.title || '')
        const s = !qq ? 0 : t.startsWith(qq) ? 0 : t.includes(qq) ? 1 : fold(n.folder).includes(qq) ? 2 : -1
        return [s, n] as const
      }).filter(([s]) => s >= 0).sort((a, b) => a[0] - b[0] || b[1].updated - a[1].updated)
      return scored.slice(0, 30).map(([, n]) => ({ id: n.id, title: n.title || 'Sans titre', folder: n.folder }))
    }
    ctx.createNote = async (title) => {
      const n = this.store.create(this.current?.folder ?? 'Général', title)
      toast(`Note « ${title} » créée`)
      return { id: n.id, title: n.title, folder: n.folder }
    }
    ctx.displayUrl = async (src) => media.displayUrl(inkBlurred(src) ? await (await import('../secret/redact')).shownInk(src) : src)
    ctx.toast = toast
    ctx.ask = (title, value) => dialog({ title: 'Nouvelle variable', body: title, input: value, ok: 'Créer la variable' })
    ctx.openAI = () => { closeThread(); openAI(this) }
    // tout de suite : la commande de l'éditeur attend l'image suivante, et les lettres tapées entre-temps se perdraient
    ctx.focusEditor = () => { if (this.current) this.editor.view.focus() }
    ctx.readOnly = () => this.store.readOnly
    ctx.codeToCommand = null
    const syncCodeCmd = () => {
      ctx.codeToCommand = isOn('commandes') ? (code, update) => void openCodeToCommand(code, { noteId: this.current?.id, title: this.current?.title }, update) : null
      ctx.syncCommandNotes = isOn('commandes') ? (id, body) => syncCommandNotes({
        notes: () => [...this.store.notes.values()],
        commitEditor: () => this.commitEditor(),
        update: (nid, doc) => this.store.update(nid, { doc }),
        refresh: async (ids) => {
          await this.store.flush()
          await this.refreshAfterSync(ids)
          // la note ouverte est redessinée même si on y tapait (sinon l'éditeur réécrirait l'ancien bloc)
          const cur = this.current
          if (cur && ids.includes(cur.id)) { const sc = $('#scroll'), top = sc.scrollTop; this.showDoc(this.store.get(cur.id)!.doc, true); sc.scrollTop = top }
        },
      }, id, body) : null
      ctx.generateCommand = isOn('commandes') ? (code, prefs, save) => void openGenerate(code, prefs, save) : null
    }
    syncCodeCmd(); onModules(syncCodeCmd)
    ctx.isMainEditor = (e) => e === this.editor
    ctx.goToHeading = (i) => { this.toc.refresh(); return this.toc.go(i) }
    ctx.keepVersion = async (why) => { this.commitEditor(); if (this.current) await this.store.snapshot(this.current.id, why) }
    ctx.editDrawing = (src, done, view) => {
      if (this.readOnly) { toast('Lecture seule'); return }
      // audit 0.3.8 v6 (données M1) : la note ne serait pas enregistrée (commitEditor l'ignore), le dessin serait perdu
      if (this.newer) { toast('Cette note vient d’une version plus récente de Trame : mets Trame à jour pour modifier ce dessin.'); return }
      if (this.current?.trashed) { toast('Note dans la corbeille : restaure-la pour la modifier'); return }
      if (!this.roomToWrite()) return
      this.commitEditor()
      // une copie de secours d'un dessin précédent attend encore : la reproposer (bandeau)
      if (!document.getElementById('inkDraft')) void this.offerDrafts()
      const start = this.current
      let into = start?.id ?? null
      // audit 0.3.8 v6 (données M1, M2) : au « Terminer » (ou au verrouillage), la note du départ n'est plus à l'écran
      // (mise à la corbeille ou supprimée ailleurs, devenue plus récente, autre note ouverte) : le dessin va dans une
      // note à part au lieu d'être versé dans un éditeur qui ne l'enregistrerait pas (ou dans une autre note)
      const there = () => { const n = this.current; return !!start && !!n && n.id === start.id && !n.trashed && !this.newer && !!this.store.get(n.id) }
      const safe = async (s: string, plan: string | null) => {
        if (there()) {
          try { await done(s, plan) } catch (e) { console.warn('Trame : dessin pas remis à sa place', e) }
          // vérifié, pas supposé : un dessin absent de la note au retour va dans une note à part
          if (there() && hasDrawing(this.editor.state.doc, s)) { leaveDrawing(this.editor, true); ctx.focusEditor(); if (src) ctx.drawingChanged?.(src, s); return }
        }
        into = null // pas de note où il soit enregistré : la copie de secours reste si la note à part échoue
        try { into = this.rescueDrawing(s, start?.folder ?? 'Général') } catch (e) { toast('Dessin pas enregistré : ' + (e instanceof Error ? e.message : e)) }
      }
      const persist = async () => {
        this.commitEditor()
        this.store.writeJournalNow() // audit v6 ciblé : filet si la fermeture coupe avant la fin de l'enregistrement
        await this.store.flush()
        const st = this.store.state
        return !!into && !this.store.readOnly && !!this.store.get(into) && !(st.kind === 'error' && st.ids.includes(into))
      }
      void openDrawing(src, safe, this.store.active.map((n) => ({ id: n.id, title: n.title || 'Sans titre', folder: n.folder })), start?.id ?? null, persist, view, (done as Placer).twin, (done as Placer).zones)
        // refermé sans rien changer : le dessin rouvert ne reste pas sélectionné non plus
        .then(() => { if (there()) leaveDrawing(this.editor, false) })
    }
  }

  // ------------------------------------------------------------------ mise en page
  private layout() {
    document.body.innerHTML = `
<div class="app">
  <header class="sr-only"><h1>Trame</h1></header>
  <div class="side" role="complementary" aria-label="Dossiers et notes">
    <div class="sgrip" id="sgrip" title="Glisser pour élargir · double-clic : largeur normale / large"></div>
    <div class="brand"><button class="brand-home" id="homeBtn" title="Accueil : tableau de bord" aria-label="Trame : accueil"><img src="icon.svg" alt="" width="30" height="30"><span>Trame</span></button><button class="beta" id="verBtn" type="button" title="Quoi de neuf dans cette version de Trame" aria-label="Version ${appVersion} : quoi de neuf">v${appVersion}</button><span class="brand-tools"><button id="sideTog" class="desk-only" title="Masquer la barre latérale (Ctrl+²)" aria-label="Masquer la barre latérale">⟨⟨</button><button id="syncBtn" class="off" title="Synchronisation" aria-label="Synchronisation">${ic('cloud')}</button><button id="lockBtn" title="Verrouiller maintenant (Ctrl+L)" aria-label="Verrouiller maintenant">${ic('lock')}</button></span></div>
    <div class="search"><span aria-hidden="true">⌕</span><input id="q" type="search" aria-label="Rechercher dans toutes les notes, ou / pour une commande" placeholder="Rechercher (Ctrl+Maj+F)…" title="Mots dans n'importe quel ordre, fautes tolérées. &quot;phrase exacte&quot;, -mot pour exclure, tag:vlan ou #vlan, dossier:linux, titre:mot. / en tête : les commandes (/synchro, /theme…)" autocomplete="off"><div class="pal-list side-pal" id="qPal" hidden></div></div>
    <div class="newrow"><button class="newbtn" id="newNote" title="Nouvelle note (Ctrl+Alt+N)" aria-label="Nouvelle note">＋<span class="lbl"> Nouvelle note</span></button><button class="newbtn clipbtn desk-only" id="xpBtn" title="Explorer mes notes en pleine page (Alt+E)" aria-label="Explorateur pleine page">${ic('files')}</button><button class="newbtn clipbtn" id="clipBtn" title="Capturer une page web, un document Word ou un PDF" aria-label="Capturer une page web ou un document">${ic('inbox')}</button></div>
    <div id="projets"></div>
    <div class="section-title" id="foldersTitle">Dossiers <button id="addFolder" title="Nouveau dossier" aria-label="Nouveau dossier">＋</button></div>
    <div class="folders" id="folders"></div>
    <div class="section-title" id="listTitle">Notes</div>
    <div class="notes" id="notes"></div>
    <button class="maj-badge" id="majBadge" type="button" hidden></button>
    <div class="side-foot">
      <button id="settingsBtn" title="Réglages et outils : synchro, coffre, modules, thème, import, sauvegarde" aria-label="Réglages et outils">⚙<span class="lbl"> Réglages et outils</span></button>
      <button id="paletteBtn" title="Chercher une note ou lancer une commande (Ctrl+K)" aria-label="Chercher une note ou lancer une commande" aria-keyshortcuts="Control+K"><span class="keys-only">⌘<span class="lbl"> Ctrl+K</span></span><span class="touch-only">🔍<span class="lbl"> Chercher</span></span></button>
      <button id="helpBtn" title="Aide : comment faire, avec un guide pas à pas" aria-label="Aide">?</button>
    </div>
  </div>
  <button class="sideopen" id="sideOpen" title="Afficher la barre latérale (Ctrl+²)" aria-label="Afficher la barre latérale">⟩⟩</button>
  <main class="main">
    <div id="banners"></div>
    <div class="topbar">
      <button class="iconbtn phone-only" id="listBtn" title="Liste des notes" aria-label="Liste des notes">${ic('menu')}</button>
      <button class="iconbtn navbtn" id="backBtn" title="Note précédente (Alt+←, bouton Précédent de la souris)" aria-label="Note précédente" disabled>${ic('back')}</button><button class="iconbtn navbtn desk-only" id="fwdBtn" title="Note suivante (Alt+→, bouton Suivant de la souris)" aria-label="Note suivante" disabled>${ic('next')}</button>
      <span class="fold-ic">${ic('folder')}</span><select id="noteFolder" title="Dossier de la note" aria-label="Dossier de la note"></select>
      <button class="iconbtn" id="pinBtn" title="Épingler en haut de la liste" aria-label="Épingler en haut de la liste">${ic('pin')}</button>
      <button class="iconbtn" id="findBtn" title="Chercher dans la note (Ctrl+F), remplacer (Ctrl+H)" aria-label="Chercher dans la note">${ic('find')}</button>
      <button class="iconbtn" id="tocBtn" title="Sommaire" aria-label="Sommaire" hidden>${ic('toc')}<span class="lbl"> Sommaire</span></button>
      <button class="iconbtn" id="versionsBtn" title="Versions précédentes de la note" aria-label="Versions">${ic('versions')}<span class="lbl"> Versions</span></button>
      <button class="iconbtn" id="detachBtn" title="Ouvrir dans une nouvelle fenêtre" aria-label="Ouvrir dans une nouvelle fenêtre" hidden>${ic('window')}</button>
      <button class="iconbtn" id="shareBtn" title="Partager cette note, ses notes liées ou son dossier : page web, paquet chiffré ou PDF" aria-label="Partager">${ic('share')}<span class="lbl"> Partager</span></button>
      <button class="iconbtn trashbtn" id="delBtn" title="Supprimer la note : mise à la corbeille, annulable (Ctrl+Maj+Suppr)" aria-label="Supprimer la note"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9zm4 2v8h1.6v-8H10zm2.4 0v8H14v-8h-1.6z"/></svg><span class="lbl"> Supprimer</span></button>
      <span class="status" id="status" aria-live="off"></span>
      <button class="iconbtn" id="backBtnMain" title="Fermer cette fenêtre et rouvrir la note dans la fenêtre principale" hidden>↙<span class="lbl-back"> Ramener dans Trame</span></button>
      <button class="iconbtn phone-only" id="moreBtn" title="Plus d’actions sur la note" aria-label="Plus d’actions sur la note" aria-haspopup="menu">${ic('more')}</button>
      <button class="iconbtn phone-only" id="editBtn" title="Modifier la note" aria-label="Modifier la note">${ic('edit')}</button>
    </div>
    <div class="toolbar" id="toolbar" role="toolbar" aria-label="Mise en forme"></div>
    <div id="findHost"></div>
    <div class="toc-pop" id="tocPop" hidden></div>
    <div class="scroll" id="scroll">
      <div class="docrow">
      <div class="paper">
        <textarea class="title" id="title" rows="1" placeholder="Titre de la note" aria-label="Titre de la note" autocomplete="off" spellcheck="false"></textarea>
        <div class="meta" id="meta"></div>
        <div class="tplbar" id="tplbar" hidden></div>
        <div id="editorHost"></div>
      </div>
      <nav class="toc" id="toc" aria-label="Sommaire de la note"></nav>
      </div>
      <div id="homeHost"></div>
      <div class="empty" id="empty" hidden><p>Aucune note ici.</p><button class="btn primary" id="emptyNew">＋ Nouvelle note</button><button class="btn" id="emptyImport">⇪ Importer des notes</button></div>
    </div>
  </main>
</div>`
    document.body.classList.toggle('solo', !!this.solo)
    dress(document.body)
    $('#backBtnMain').hidden = !this.solo
    $('#backBtnMain').onclick = () => void this.solo?.back()
    $('#detachBtn').hidden = !!this.solo || !windowsOk()
    $('#detachBtn').onclick = () => { if (this.current) void this.windows?.detach(this.current.id) }
    $('#newNote').onclick = $('#emptyNew').onclick = () => this.newNote()
    $('#emptyImport').onclick = () => void openImport(this)
    $('#addFolder').onclick = () => void this.addFolder()
    $('#homeHost').replaceWith(this.home.el)
    $('#homeBtn').onclick = () => this.showHome()
    $('#settingsBtn').onclick = () => this.openSettings()
    $('#verBtn').onclick = () => void showWhatsNew()
    $('#paletteBtn').onclick = () => openPalette(this)
    $('#helpBtn').onclick = () => this.run('aide')
    setCommands(this.solo ? soloCommands(this.solo) : appCommands())
    wirePalette(this)
    $('#clipBtn').onclick = () => void openClipper(this)
    $('#xpBtn').onclick = () => openExplorer(this)
    wireSide(this)
    wireShortcuts()
    wireSideKeys()
    $('#moreBtn').onclick = () => this.moreMenu()
    $('#syncBtn').onclick = () => void this.sync.openPanel()
    $('#lockBtn').onclick = () => void lockNow(this, this.vault)
    const q = $('#q') as HTMLInputElement
    // pas de raccourci clavier à afficher sur un téléphone
    const qPh = () => { q.placeholder = isPhone() ? 'Rechercher…' : 'Rechercher (Ctrl+Maj+F)…' }
    qPh(); phoneQuery?.addEventListener('change', qPh)
    // la lettre tapée s'affiche d'abord ; la liste suit juste après (la dernière frappe gagne)
    const qPal = attachPalette(this, q, $('#qPal'), { notes: false })
    q.oninput = () => { if (qPal.active()) return; this.query = q.value; if (!q.value && this.current && !this.atHome) this.scope = projectOf(this.current.folder); this.typed.schedule() }
    q.onkeydown = (e) => {
      if (qPal.active()) return // « / » : la palette gère Tab, flèches, Entrée
      if (e.key === 'Escape' && q.value) { e.preventDefault(); this.typed.cancel(); q.value = ''; this.query = ''; this.renderSide(); this.searchMarksInNote() }
      else if (e.key === 'Enter') { e.preventDefault(); this.typed.flush(); const first = this.visibleNotes()[0]; if (first) this.open(first.id); else this.searchMarksInNote() }
    }
    $('#findBtn').onclick = () => { if (this.current) this.find.open() }
    document.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey
      const k = letter(e)
      if (mod && k === 'f' && !e.altKey) {
        e.preventDefault()
        // Ctrl+F : dans la note ; Ctrl+Maj+F, ou Ctrl+F une 2e fois : dans toutes les notes
        const inFind = this.find.el.contains(document.activeElement)
        if (this.solo && e.shiftKey) this.solo.ask('search')
        else if (!this.solo && (e.shiftKey || inFind || !this.current || (isPhone() && view() === 'list'))) { q.focus(); q.select() } else this.find.open()
      }
      if (mod && k === 'h' && !e.shiftKey && !e.altKey && this.current) { e.preventDefault(); this.find.open(true) }
      if (mod && !e.altKey && k === 's') { e.preventDefault(); this.commitEditor(); void this.store.flush() }
      if (ctrlKey(e, 'l')) { e.preventDefault(); void lockNow(this, this.vault) }
      if (mod && e.altKey && !e.shiftKey && k === 'n') { e.preventDefault(); this.newNote() }
      if (altKey(e, 'g') && isOn('graphe') && !document.querySelector('.overlay:not(.gp-ov)')) { e.preventDefault(); if (this.solo) this.solo.ask('command', 'graphe'); else void import('../graph/page').then((m) => m.openGraph(this)) }
    })
    // audit 0.3.8 : le titre est une zone d'une seule ligne logique qui passe à la ligne au lieu d'être coupée net
    const title = $('#title') as HTMLTextAreaElement
    title.oninput = () => {
      if (/[\r\n]/.test(title.value)) title.value = title.value.replace(/[\r\n]+/g, ' ') // collé sur plusieurs lignes
      fitTitle()
      if (!this.current || this.readOnly) return
      this.typingTitle = true
      try { this.store.update(this.current.id, { title: title.value }) } finally { this.typingTitle = false }
      this.patchListTitle(this.current)
      repaintNoteLinks()
    }
    title.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); this.editor.commands.focus('start'); ctx.focusEditor() } } // tout de suite, sinon les premières lettres restent dans le titre
    ;($('#noteFolder') as HTMLSelectElement).onchange = (e) => { if (this.current) { this.store.update(this.current.id, { folder: (e.target as HTMLSelectElement).value }); toast('Note déplacée') } }
    $('#pinBtn').onclick = () => { if (this.current) { this.store.update(this.current.id, { pinned: !this.current.pinned }); this.renderTop() } }
    $('#shareBtn').onclick = () => openShare(this)
    $('#delBtn').onclick = () => void this.trashCurrent()
    // 0.3.10 : Ctrl+Maj+Suppr (partout) ou Ctrl+Suppr (hors du texte) : supprimer la note ouverte, après confirmation
    document.addEventListener('keydown', (e) => {
      const el = document.activeElement as HTMLElement | null
      const inText = !!el && (el.matches('input,textarea,select') || el.isContentEditable)
      if (!deleteNoteKey(e, inText) || document.querySelector('.overlay')) return
      const del = $('#delBtn') as HTMLButtonElement
      if (!this.current || del.disabled) return
      e.preventDefault()
      void this.trashCurrent(true)
    })
    $('#versionsBtn').onclick = () => { if (this.current) { this.commitEditor(); void openVersions(this, this.current) } }
    $('#backBtn').onclick = () => this.go(-1)
    $('#fwdBtn').onclick = () => this.go(1)
    // Alt+← / Alt+→, Ctrl+[ / Ctrl+] (place des touches : ^ et $ en AZERTY), boutons Précédent / Suivant de la souris
    document.addEventListener('keydown', (e) => {
      const alt = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !/Mac|iPhone|iPad/.test(navigator.platform) // sur Mac, Option+← saute un mot
      const ctl = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
      const dir = (alt && e.key === 'ArrowLeft') || (ctl && e.code === 'BracketLeft') ? -1 : (alt && e.key === 'ArrowRight') || (ctl && e.code === 'BracketRight') ? 1 : 0
      if (!dir || document.querySelector('.overlay')) return
      e.preventDefault(); this.go(dir)
    })
    const mouse = (e: MouseEvent) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); if (e.type === 'mouseup' && !document.querySelector('.overlay')) this.go(e.button === 3 ? -1 : 1) } }
    addEventListener('mousedown', mouse); addEventListener('mouseup', mouse) // empêche le navigateur de quitter Trame
  }

  /** « Nouvelle clé de secours » (proposée quand une synchro a annulé celle créée ici). */
  newRecovery() {
    newRecoveryDialog(this.vault).catch((e) => toast('Nouvelle clé de secours impossible : ' + (e instanceof Error ? e.message : String(e))))
  }

  /** Des notes ne se lisent plus : les autres s'ouvrent, et on dit quoi faire pour celles-là. */
  private damagedBanner(n: number) {
    this.banner(`⚠ ${n > 1 ? `${n} notes sont illisibles` : 'Une note est illisible'} (enregistrement abîmé ou rangé avec une ancienne clé). Les autres notes vont bien. ${n > 1 ? 'Elles sont gardées telles quelles' : 'Elle est gardée telle quelle'} : pour ${n > 1 ? 'les' : 'la'} retrouver, restaure une sauvegarde (⚙ Réglages et outils).`, 'error', 'damagedNotes')
  }

  tellLost(lost: Parameters<typeof tellLost>[1]) { return tellLost(this, lost) }

  private waiting: HTMLElement[] = []
  banner(msg: string, kind: 'warn' | 'error', id?: string, action?: { label: string; run: () => void }) {
    if (id) document.getElementById(id)?.remove()
    const b = h('div', { class: 'banner ' + kind, textContent: msg })
    if (action) { const x = h('button', { type: 'button', class: 'btn small', textContent: action.label }); x.onclick = action.run; b.append(x) }
    if (kind === 'error') b.setAttribute('role', 'alert') // arrêt de synchro, échec d'enregistrement : annoncés tout de suite
    if (id) b.id = id
    const box = document.getElementById('banners')
    if (box) box.append(b); else this.waiting.push(b) // Trame encore verrouillée : montré dès qu'elle s'ouvre
    return b
  }

  // ------------------------------------------------------------------ notes
  sorted(list: Note[]) {
    return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated)
  }

  /** Pour le verrouillage : la note ouverte et sa position de défilement (rien depuis le tableau de bord). */
  lockSpot(): LockSpot | null {
    if (!this.current || this.atHome) return null
    // audit 0.3.8 bis (M8) : le curseur aussi, s'il était dans la note
    // (le clic sur 🔒 a pu prendre le focus : on retient si le dernier champ utilisé était la note)
    const pos = this.caretInNote || this.editor.view.hasFocus() ? this.editor.state.selection.from : undefined
    return { note: this.current.id, top: $('#scroll').scrollTop, pos }
  }

  /** Rend la position de défilement une fois la note mise en page (tableaux ajustés, images posées). */
  private restoreScroll(top: number, pos?: number) {
    // audit 0.3.8 bis (M8) : le curseur revient dans la note, là où il était, pour reprendre la frappe tout
    // de suite (pas sur téléphone en lecture : le clavier s'ouvrirait)
    const caret = () => {
      if (pos === undefined || !this.canEdit() || document.activeElement?.closest('input,textarea,select,dialog')) return
      const at = Math.min(pos, this.editor.state.doc.content.size)
      this.editor.commands.focus(at, { scrollIntoView: false })
    }
    const put = () => { if (top) $('#scroll').scrollTop = top }
    requestAnimationFrame(() => { caret(); put(); setTimeout(put, 300) })
  }

  open(id: string, fromLink = false) {
    // une fenêtre séparée ne montre que sa note ; les autres s'ouvrent dans la principale (une fois rangées)
    if (this.solo && id !== this.solo.note) { void this.store.flush().then(() => this.solo!.ask('open', id)); return }
    if (this.windows?.has(id)) { void this.windows.front(id); return }
    const n = this.store.get(id)
    if (!n) { toast('Note introuvable'); return }
    if (this.current?.id === id && !this.atHome) { this.showNoteView(); if (this.query.trim()) this.searchMarksInNote(); return }
    this.commitEditor(); this.offer?.leave(this.current)
    closeComment()
    if (this.current && !this.navigating) { // ouverture normale : la note quittée devient « précédente »
      if (this.history[this.history.length - 1] !== this.current.id) this.history.push(this.current.id)
      if (this.history.length > 100) this.history.shift()
      this.fwd = []
    }
    void fromLink
    if (n.trashed && !fromLink) { /* consultation depuis la corbeille */ }
    this.current = n
    this.leaveHome()
    // on entre dans le projet de la note (pas pendant une recherche : la liste ne doit pas changer d'ordre)
    if (!this.query.trim()) { const p = projectOf(n.folder); if (p !== this.scope) { this.scope = p; this.folder = ALL } }
    $('#empty').hidden = true
    ;($('.paper') as HTMLElement).hidden = false
    ;($('#title') as HTMLTextAreaElement).value = n.title
    fitTitle()
    this.showDoc(n.doc)
    // après l'affichage, et sans jamais bloquer l'ouverture (stockage plein : tant pis pour « dernière note »)
    try { if (!this.solo) localStorage.setItem('trame-last', id) } catch (e) { console.warn('Trame : dernière note non retenue', e) }
    if (this.query.trim()) this.searchMarksInNote()
    else this.find.refresh()
    this.editing = false
    this.applyEditable()
    this.showNoteView()
    this.renderTop()
    this.renderSide()
    this.renderNav()
    $('#scroll').scrollTop = 0
    if (!n.title && !isPhone() && !projectOf(n.folder) && !isInbox(n.folder)) ($('#title') as HTMLTextAreaElement).focus()
    this.offer?.hide(); this.offer?.check(isInbox(n.folder) ? 250 : 0)
  }

  /** Note précédente (-1) ou suivante (1) ; saute les notes supprimées entre-temps. */
  go(dir: -1 | 1) {
    const from = dir < 0 ? this.history : this.fwd, to = dir < 0 ? this.fwd : this.history
    let id: string | undefined
    while ((id = from.pop()) !== undefined && (!this.store.get(id) || id === this.current?.id)) { /* note disparue */ }
    if (id === undefined) { this.renderNav(); return }
    if (this.current) to.push(this.current.id)
    this.navigating = true
    try { this.open(id) } finally { this.navigating = false }
    this.renderNav()
  }

  renderNav() {
    ;($('#backBtn') as HTMLButtonElement).disabled = !this.history.length
    ;($('#fwdBtn') as HTMLButtonElement).disabled = !this.fwd.length
  }

  /** Modifiable ? Sur téléphone, seulement après ✏️ (pas de clavier qui surgit à la lecture). */
  /** Affiche le document ; s'il vient d'une version plus récente de Trame, la note passe en lecture seule. */
  private showDoc(doc: Note['doc'], stay = false) {
    this.newer = !loadDoc(this.editor, doc, stay)
    this.shownDoc = this.editor.state.doc
    if (this.newer) this.banner('Cette note vient d’une version plus récente de Trame : mets Trame à jour pour la modifier.', 'warn', 'newerNote')
    else document.getElementById('newerNote')?.remove()
  }

  canEdit() { return !this.readOnly && !this.newer && !this.space.full && !!this.current && !this.current.trashed && (!isPhone() || this.editing) }

  applyEditable() {
    const ok = this.canEdit()
    // sans événement « update » : passer en lecture / écriture ne modifie pas la note
    this.editor.setEditable(ok, false)
    ;($('#title') as HTMLTextAreaElement).readOnly = !ok
    document.body.classList.toggle('editing', ok)
    const b = $('#editBtn') as HTMLButtonElement
    b.classList.toggle('on', this.editing)
    setIcon(b, this.editing ? 'done' : 'edit')
    b.title = this.editing ? 'Terminer (lecture)' : 'Modifier la note'
    b.setAttribute('aria-label', b.title)
    // sans note modifiable, la barre de mise en forme est grisée et ignorée au clavier
    const tb = $('#toolbar'); tb.inert = !ok; tb.classList.toggle('off', !ok)
    this.toolbar?.setOff(!ok)
    b.disabled = this.readOnly || this.newer || this.space.full || !this.current || !!this.current.trashed
  }

  // ------------------------------------------------------------------ place
  /** Stockage presque plein / plein : bandeau, lecture seule, message si on essaie d'écrire. */
  private wireSpace() {
    this.space.estimate = !isDesktop()
    onQuota(() => this.space.hit())
    this.store.paused = () => this.space.full
    this.space.on(() => this.applySpace())
    flushWhenFreed(this.space, this.store)
    void this.space.check().catch((e) => console.warn('Trame : lecture de la place', e))
    // relue de temps en temps (une synchro, un import peuvent remplir sans qu'on tape)
    setInterval(() => this.space.checkSoon(60_000), 60_000)
    // plein : toute tentative d'écrire dans la note explique pourquoi (au lieu de ne rien faire)
    const typing = (e: KeyboardEvent | ClipboardEvent | DragEvent) => {
      if (!this.space.full || !this.current || this.atHome) return
      const t = e.target as HTMLElement | null
      if (t?.closest('.overlay, .dlg, .ctxmenu, #findHost, .search, .side')) return
      if (e instanceof KeyboardEvent) {
        if (e.ctrlKey || e.metaKey || e.altKey) { if (!(letter(e) === 'v' && !e.altKey)) return }
        else if (e.key.length !== 1 && !['Enter', 'Backspace', 'Delete', 'Tab'].includes(e.key)) return
        if (e.key === 'Tab' && !t?.closest('.paper')) return
        if (!t?.closest('.paper') && t !== document.body) return
      } else if (!t?.closest('.paper')) return
      e.preventDefault()
      void openSpace(this, 'typing')
    }
    document.addEventListener('keydown', typing, true)
    document.addEventListener('paste', typing, true)
    document.addEventListener('drop', typing, true)
  }

  private applySpace() {
    const l = this.space.level
    document.body.classList.toggle('storage-full', l === 'full')
    const i = this.space.info
    const pct = i.usage != null && i.quota ? ` (${fmtBytes(i.usage)} sur ${fmtBytes(i.quota)}, ${Math.min(100, Math.round((i.usage / i.quota) * 100))} %)` : ''
    const act = { label: 'Libérer de la place…', run: () => void openSpace(this) }
    if (l === 'full') this.banner(`⛔ Stockage plein${pct} : tes notes sont en lecture seule pour ne rien perdre. Rien de ce qui est enregistré n’est touché.`, 'error', 'storageFull', act)
    else if (l === 'near') this.banner(`⚠ Le stockage de ce navigateur est presque plein${pct}. Au-delà de 97 %, les notes passeront en lecture seule.`, 'warn', 'storageFull', act)
    else document.getElementById('storageFull')?.remove()
    if (this.editor) { this.applyEditable(); this.renderStatus() }
  }

  freeSpace() { void openSpace(this) }
  spaceLevel() { return this.space.level }

  /** Après un ménage : relit la place, et enregistre ce qui attendait si elle est revenue. */
  async retrySpace() {
    await this.space.retry()
    if (!this.space.full && this.store.isDirty()) await this.store.flush()
  }

  /** Suppression définitive d'une note (depuis « Libérer de la place »). */
  async purgeNote(id: string) {
    this.commitEditor()
    await this.store.purge(id)
    this.history = this.history.filter((x) => x !== id); this.fwd = this.fwd.filter((x) => x !== id)
    if (this.current?.id === id) this.showEmpty()
    this.renderSide(); this.renderNav()
  }

  /** focusBody faux : ne pas donner le focus au texte (nouvelle note : c'est le titre qui le reçoit). */
  setEditing(on: boolean, focusBody = true) {
    if (!on) this.commitEditor()
    this.editing = on
    this.applyEditable()
    if (on && focusBody && isPhone()) this.editor.commands.focus()
  }

  private showNoteView() {
    if (!isPhone()) return
    if (view() === 'list') history.pushState({ trame: 'note' }, '')
    setView('note')
  }

  showList() {
    this.commitEditor()
    if (this.editing) this.setEditing(false)
    setView('list')
  }

  private wirePhone() {
    $('#listBtn').onclick = () => { if (history.state?.trame === 'note') history.back(); else this.showList() }
    $('#editBtn').onclick = () => this.setEditing(!this.editing)
    // bouton « retour » du téléphone : revient à la liste
    addEventListener('popstate', () => { if (isPhone() && view() === 'note') this.showList() })
    phoneQuery?.addEventListener('change', () => { if (!isPhone()) setView('note'); this.applyEditable() })
  }

  showEmpty() {
    if (this.solo) { this.current = null; void this.solo.gone(); return }
    if (isOn('tableau')) { this.showHome(); return }
    this.leaveHome()
    this.current = null
    this.newer = false
    document.getElementById('newerNote')?.remove()
    ;($('.paper') as HTMLElement).hidden = true
    $('#empty').hidden = false
    this.toc?.refresh(true)
    this.applyEditable()
    this.renderTop()
  }

  // ------------------------------------------------------------------ accueil
  /** Tableau de bord : la note ouverte est enregistrée et devient « précédente » (← y revient). */
  showHome() { if (active()) { this.scope = null; this.folder = ALL } this.toHome(null, null) }
  /** la page d'un projet, ou le tri : à la place du tableau de bord */
  showProject(f: string) { this.scope = f; this.folder = ALL; this.toHome('p:' + f, (el) => projectPage(this, f, el)) }
  showSort(tab: SortTab) { this.scope = null; this.folder = ALL; this.toHome('tri', (el) => sortPage(this, tab, el)) }
  /** la barre latérale entre dans un projet (ou en sort), sans rien ouvrir */
  enter(f: string | null) { this.scope = f; this.folder = ALL; this.renderSide(); if (!isPhone() && !f && this.pageKey) this.showHome() }
  async makeProject(f: string) {
    if (this.store.readOnly) { this.store.onReadOnly?.(); return }
    await this.firstProject(f); this.showProject(f)
    toast(`${nameOf(f)} est maintenant un projet. Ses notes n’ont pas bougé.`, 5000)
  }
  async firstProject(f: string) { if (!active()) this.home.addProjects(); await addProject(f); await this.readProjects(); this.afterFiling() }
  /** Les projets du coffre (au démarrage, après une synchro) ; ils suivent un dossier renommé sur un autre appareil. */
  private async readProjects() {
    const log = await db.get<FolderLog>('meta', LOG_KEY).catch(() => undefined)
    await loadProjects(!this.readOnly && !this.solo, log, this.store.active)
    if (log && !this.readOnly && !this.solo) await this.store.move(strays(log, this.store.active, (f) => projectOf(f) !== null))
    if (!this.scope || project(this.scope)) return
    // le projet où on était a changé de nom ou n'en est plus un
    const was = this.pageKey === 'p:' + this.scope
    this.scope = this.current && !this.atHome ? projectOf(this.current.folder) : null
    if (was && this.atHome) this.showHome()
  }
  afterFiling() {
    if (this.current && !this.atHome) this.scope = projectOf(this.current.folder) ?? null
    this.renderSide(); this.renderTop()
    if (this.current && !this.atHome) { const t = $('#title') as HTMLTextAreaElement; if (t.value !== this.current.title) { t.value = this.current.title; fitTitle() } this.offer?.check(0) }
    if (this.atHome) this.home.render()
  }
  private toHome(key: string | null, page: ((el: HTMLElement) => void) | null) {
    this.pageKey = key; this.home.page = page
    this.offer?.hide()
    if (this.solo) { this.solo.ask('command', 'accueil'); return }
    if (!this.editor) return // démarrage pas fini (clic sur « Trame » pendant le chargement)
    if (!isOn('tableau') && !page) { if (!this.current) this.showEmpty(); else this.renderSide(); return }
    closeThread()
    this.commitEditor(); this.offer?.leave(this.current)
    if (this.current && !this.current.trashed) {
      if (this.history[this.history.length - 1] !== this.current.id) this.history.push(this.current.id)
      if (this.history.length > 100) this.history.shift()
      this.fwd = []
    }
    this.current = null
    this.newer = false
    document.getElementById('newerNote')?.remove()
    ;($('.paper') as HTMLElement).hidden = true
    $('#empty').hidden = true
    this.atHome = true
    document.body.classList.add('at-home')
    $('#homeBtn').setAttribute('aria-current', 'page')
    if (this.find?.isOpen) this.find.close()
    this.toc?.refresh(true)
    this.applyEditable()
    this.renderTop()
    this.renderSide()
    this.renderNav()
    this.home.render()
    if (isPhone()) this.showNoteView()
    $('#scroll').scrollTop = 0
  }

  private leaveHome() {
    if (!this.atHome) return
    this.atHome = false; this.pageKey = null
    document.body.classList.remove('at-home')
    $('#homeBtn').removeAttribute('aria-current')
    this.home.hide()
  }

  /** Dernière note ouverte (graphe local, mini-graphe). */
  lastNoteId(): string | null {
    const id = this.current?.id ?? localStorage.getItem('trame-last')
    const n = id ? this.store.get(id) : null
    return n && !n.trashed ? n.id : null
  }

  /** Lance une recherche dans la barre latérale (clic sur un tag du graphe…). */
  searchFor(text: string) {
    if (this.solo) { this.solo.ask('search', text); return }
    const q = $('#q') as HTMLInputElement
    q.value = text; this.query = text
    if (document.body.classList.contains('sidecol')) $('#sideOpen').click()
    if (isPhone()) this.showList()
    this.renderSide()
    q.focus()
  }

  /** Note du jour (dossier Journal) : ouverte, ou créée. */
  dailyNote(day = new Date()) {
    const title = dayTitle(day)
    // créée hors ligne sur deux appareils : deux notes du jour. On ouvre la plus récente du dossier Journal
    // (sinon la plus récente tout court) et on signale le doublon (rien n'est fusionné ni effacé tout seul)
    const same = this.store.active.filter((x) => x.title === title)
      .sort((a, b) => Number(b.folder === JOURNAL) - Number(a.folder === JOURNAL) || b.updated - a.updated)
    const n = same[0]
    if (n) {
      this.open(n.id)
      if (same.length > 1) toast(`${same.length} notes du jour portent ce titre (créées sur deux appareils hors ligne) : la plus récente est ouverte. Les autres sont dans « ${same[1].folder} » ; copie ce qu’il te faut puis mets-les à la corbeille.`, 9000)
      return
    }
    if (this.readOnly) { toast('Lecture seule'); return }
    if (!this.roomToWrite()) return
    if (!this.store.folders.includes(JOURNAL)) void this.store.setFolders([...this.store.folders, JOURNAL]).catch((e) => console.warn('Trame : dossier Journal', e))
    this.commitEditor()
    // modèle « Journal du jour » de l'utilisateur : ses champs automatiques ({date}…) sont remplis, les autres restent à compléter
    const tpl = isOn('modeles') ? userTemplates(this.store.active).find((t) => fold(t.name) === JOURNAL_TPL) : undefined
    const created = this.store.create(JOURNAL, title, tpl ? instantiate(tpl, autoValues(day)).doc : undefined)
    this.open(created.id)
    if (isPhone()) this.setEditing(true)
    this.editor.commands.focus('end')
  }

  /** Réglages et outils : sur le tableau de bord quand il est affiché, sinon dans une fenêtre (la note reste ouverte). */
  openSettings() {
    if (this.solo) { this.solo.ask('command', 'reglages'); return }
    // au téléphone, depuis la liste, le tableau de bord n'est pas à l'écran : la fenêtre s'ouvre par-dessus
    if (this.atHome && !(isPhone() && view() === 'list') && this.home.focusSettings()) return
    if (document.querySelector('.settings-dlg')) return
    let close = () => {}
    const body = settingsBlock(this, () => close())
    body.classList.add('settings-dlg')
    void dialog({ title: '⚙ Réglages et outils', body, ok: 'Fermer', cancel: false })
    close = () => (body.closest('.dlg')?.querySelector('.dlg-btns .btn') as HTMLButtonElement | null)?.click()
  }

  /** Lance une commande de la palette par son nom (boutons du tableau de bord). */
  run(name: string, arg = '') {
    const c = appCommands().find((x) => x.name === name)
    if (c) c.run(this, arg)
  }

  private onEdit() {
    if (!this.current || this.readOnly || this.newer) return
    // le document est lu (getJSON) au plus toutes les 200 ms, et toujours avant de changer de note ou de fermer :
    // avec l'enregistrement (SAVE_DELAY), une frappe est en base environ une demi-seconde après
    if (this.editTimer) return
    this.editTimer = setTimeout(() => this.commitEditor(), 200)
    this.renderStatus('…')
  }

  /** Une note est affichée (la synchro relit alors l'endroit plus souvent). */
  noteOpen() { return !!this.current && !this.atHome }

  /** La note est-elle en train d'être tapée (pas encore copiée dans la mémoire) ? */
  isEditing(id: string) { return !!this.editTimer && this.current?.id === id }

  /**
   * Après une synchro : relit les notes changées (`full` : toutes, après une restauration ou en rejoignant
   * un coffre) ; `''` dans `ids` = dossiers et réglages. La note affichée est rechargée si elle a changé ailleurs.
   */
  async refreshAfterSync(ids: string[], full = false) {
    // la frappe en cours passe d'abord dans la mémoire : la note devient « à enregistrer », n'est pas
    // remplacée, et son enregistrement versera la version venue d'ailleurs dans l'historique
    this.commitEditor()
    if (full) await this.store.load()
    else await this.store.reload(ids)
    this.servedSoon()
    if (full || ids.includes('')) {
      forgetTemplates()
      await loadModules()
      await loadBlurPrefs()
      await loadGraphPrefsFromVault().catch((e) => console.warn('Trame : réglages du graphe', e))
      await this.readProjects()
    } else if (ids.length && active()) await this.readProjects() // une note rangée là-bas dans un projet renommé ici
    if (!this.store.damaged.length && document.getElementById('damagedNotes')) {
      document.getElementById('damagedNotes')!.remove()
      toast('Les notes illisibles ont été retrouvées')
    }
    this.renderSide()
    const cur = this.current
    if (!cur) return
    const fresh = this.store.get(cur.id)
    if (!fresh || fresh.trashed) { this.showEmpty(); return }
    this.current = fresh
    if (ids.includes(cur.id) && !this.isEditing(cur.id) && !this.store.isDirty(cur.id)) {
      ;($('#title') as HTMLTextAreaElement).value = fresh.title
      fitTitle()
      // la lecture reste où elle en était (la note change sous les yeux, la page ne saute pas en haut)
      const sc = $('#scroll'), top = sc.scrollTop
      // texte inchangé (dossier, épingle, ou retour de ce qu'on vient d'enregistrer d'une fenêtre séparée) : le curseur reste
      if (fresh.doc !== cur.doc && !sameJSON(fresh.doc, cur.doc)) { this.showDoc(fresh.doc, true); sc.scrollTop = top }
      this.applyEditable()
      this.renderTop()
    }
  }

  /** Verrouillage, fermeture de Trame.exe : le dessin ouvert est versé dans la note (audit 0.3.8 v5, données C1). */
  finishDrawing(ms?: number, settle?: number) { return finishDrawing(ms, settle) }
  /** Verrouillage : ce qui est tapé dans les fenêtres séparées est enregistré d'abord. */
  async collectWindows() { await this.windows?.collect() }
  /** Quitter, mise à jour, clés changées : les fenêtres séparées se ferment, enregistrées. */
  async closeWindows() { await this.windows?.closeAll() }
  /** Verrouiller depuis une fenêtre séparée : la principale verrouille tout. Faux : elle ne répond pas. */
  async lockElsewhere(): Promise<boolean> {
    if (!this.solo) return false
    return this.solo.call('lock').then(() => true, () => false)
  }

  /** Un dessin dont la note n'est plus là : rangé dans une note « Dessin récupéré » (rend son identifiant). */
  rescueDrawing(src: string, folder: string): string {
    const f = this.store.folders.includes(folder) ? folder : 'Général'
    const r = this.store.create(f, 'Dessin récupéré', { type: 'doc', content: [{ type: 'drawing', attrs: { src } }] })
    this.renderSide()
    toast('La note du dessin n’est plus modifiable ici (retirée ou changée entre-temps) : dessin rangé dans « Dessin récupéré »')
    return r.id
  }

  /**
   * Dessins pas « Terminés » gardés en copie de secours (verrouillage ou fermeture qui n'a pas pu les verser dans la
   * note) : proposés à l'ouverture du coffre, et remis dans leur note sur demande.
   */
  async offerDrafts() {
    const list = (await readDrafts().catch(() => [] as Draft[])).filter((x) => !this.draftsDropping.has(x.id))
    if (!list.length || this.readOnly) return
    const d = list[0]
    const n = d.note ? this.store.get(d.note) : undefined
    const when = new Date(d.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
    const where = n && !n.trashed ? `de la note « ${n.title || 'Sans titre'} »` : 'd’une note qui n’existe plus'
    const more = list.length > 1 ? ` (et ${list.length - 1} autre${list.length > 2 ? 's' : ''})` : ''
    const b = this.banner(`✏️ Un dessin non terminé ${where}${more}, du ${when}, a été gardé quand Trame s’est verrouillée ou fermée. `, 'warn', 'inkDraft', {
      label: 'Le remettre dans la note', run: () => { b.remove(); void this.restoreDrafts(list) },
    })
    const drop = h('button', { type: 'button', class: 'btn small ghost', textContent: 'Jeter' })
    drop.onclick = () => {
      b.remove()
      // audit 0.3.8 v6 (interface m2) : « Annuler » pendant quelques secondes ; la copie n'est effacée qu'ensuite (Trame
      // fermée ou verrouillée avant : elle reste, et sera reproposée)
      const ids = list.map((x) => x.id)
      ids.forEach((x) => this.draftsDropping.add(x))
      const release = () => ids.forEach((x) => this.draftsDropping.delete(x))
      const timer = setTimeout(() => {
        if (!this.vault.unlocked) { release(); return }
        // audit 0.3.8 v6 (code-perfs M3) : un échec (stockage plein, lecture seule) est dit, pas avalé
        forgetDrafts(ids).then(release, (e) => { release(); toast('Pas pu jeter le dessin : ' + (e instanceof Error ? e.message : e)) })
      }, this.draftDropMs)
      toast('Dessin non terminé jeté', this.draftDropMs, { label: 'Annuler', run: () => { clearTimeout(timer); release(); void this.offerDrafts() } })
    }
    b.append(drop)
  }

  /**
   * Remet chaque copie de secours dans sa note (à la place du dessin qu'elle modifiait, sinon à la fin).
   * audit 0.3.8 v6 : sans doublon. Les dessins sont comparés sous leur forme enregistrée (données M3 : la note relue
   * a ses images sorties dans le magasin de fichiers, la copie gardait la forme de l'éditeur) ; une copie déjà dans
   * sa note (remise une première fois sans avoir pu être oubliée, ou versée juste avant une fermeture) n'est pas
   * ajoutée une deuxième fois ; chaque copie est oubliée dès que sa note est enregistrée (code-perfs M1, M3).
   */
  async restoreDrafts(list: Draft[]) {
    if (!this.roomToWrite()) return
    let back = 0, failed = 0, apart = 0
    for (const d of [...list].reverse()) {
      let n = d.note ? this.store.get(d.note) : undefined
      if (!n || n.trashed) n = this.store.create(this.current?.folder ?? 'Général', 'Dessin récupéré')
      await this.windows?.close(n.id) // ouverte à part : ramenée ici, le dessin s'insère dans l'éditeur
      this.open(n.id)
      const want = await storedForm(d.src)
      const orig = d.orig ? await storedForm(d.orig) : null
      const found: { pos: number; size: number; src: string; attrs: Record<string, unknown>; same?: boolean; orig?: boolean }[] = []
      this.editor.state.doc.descendants((x, pos) => {
        if ((x.type.name === 'drawing' || x.type.name === 'image') && typeof x.attrs.src === 'string') found.push({ pos, size: x.nodeSize, src: x.attrs.src, attrs: x.attrs })
        return true
      })
      for (const f of found) {
        const s = await storedForm(f.src)
        f.same = s === want
        f.orig = !!orig && s === orig
      }
      if (!found.some((f) => f.same)) {
        const { state } = this.editor
        // deux dessins identiques dans la note : celui qui était ouvert, ou aucun si on n'en est pas sûr
        const at = twinOf(found.filter((f) => f.orig), d)
        if (!at && orig) apart++
        // audit 0.3.8 v6 (cible M6) : la photo annotée garde sa légende, sa largeur et son alignement (comme au « Terminer »)
        const keep = at ? { caption: at.attrs.caption, width: at.attrs.width, align: at.attrs.align, alt: at.attrs.alt } : {}
        const node = state.schema.nodes.drawing.create({ ...keep, src: d.src })
        this.editor.view.dispatch(at ? state.tr.replaceWith(at.pos, at.pos + at.size, node) : state.tr.insert(state.doc.content.size, node))
        this.commitEditor()
      }
      await this.store.flush()
      const st = this.store.state
      if (this.store.readOnly || (st.kind === 'error' && st.ids.includes(n.id))) { failed++; continue }
      try { await forgetDrafts([d.id]); back++ } catch (e) {
        failed++
        console.warn('Trame : copie de secours du dessin', e)
      }
    }
    if (failed) toast(`${failed > 1 ? `${failed} dessins` : 'Un dessin'} : copie de secours pas oubliée (${this.store.state.kind === 'error' ? this.store.state.message : 'stockage'}) ; elle sera reproposée`)
    if (back) toast(back > 1 ? `${back} dessins remis dans leurs notes ✅` : 'Dessin remis ' + (apart ? 'à la fin de la note (sa place d’origine n’est pas sûre, rien n’est remplacé) ✅' : 'dans la note ✅ : double-clic dessus pour le continuer'))
  }

  /** Copie le contenu de l'éditeur dans la note (mémoire) ; l'enregistrement suit automatiquement. */
  commitEditor() {
    commitCaption()
    if (this.editTimer) { clearTimeout(this.editTimer); this.editTimer = null } else return
    if (!this.current || this.readOnly || this.newer) return
    // contenu identique à celui affiché (passage lecture / écriture, frappe annulée…) : la note n'est pas modifiée
    const doc = this.editor.state.doc
    if (this.shownDoc && doc.eq(this.shownDoc)) return
    this.store.update(this.current.id, { doc: this.editor.getJSON() })
    this.shownDoc = doc
  }

  /** Stockage plein : rien de nouveau n'est écrit (la fenêtre explique pourquoi). Vrai si on peut écrire. */
  roomToWrite(): boolean {
    if (this.readOnly) { this.store.onReadOnly?.(); return false }
    if (!this.space.full) return true
    void openSpace(this, 'typing')
    return false
  }

  newNote(title = '') {
    if (this.solo) { this.solo.ask('new', title); return }
    if (!this.roomToWrite()) return
    this.commitEditor()
    // choisi exprès, sinon (dès qu'il y a des projets) celui où on est ou « À ranger », sinon comme toujours
    const picked = this.folder !== ALL && this.folder !== TRASH ? this.folder : null
    const folder = picked ?? placeForNew(this) ?? newNoteFolder(null, this.current?.folder, this.store.folders)
    const n = this.store.create(folder, title)
    this.query = ''; ($('#q') as HTMLInputElement).value = ''
    this.open(n.id)
    if (active()) { if (isPhone()) this.setEditing(true, true); else this.editor.commands.focus('start') } // le titre viendra tout seul
    else if (isPhone()) { this.setEditing(true, false); ($('#title') as HTMLTextAreaElement).focus() }
  }

  private async trashCurrent(askFirst = false) {
    const n = this.current
    if (!n) return
    this.commitEditor()
    // au clavier : une confirmation (une touche ratée ne supprime rien) ; la corbeille reste annulable ensuite
    if (askFirst && !n.trashed && !(await dialog({ title: 'Supprimer cette note ?', body: `« ${n.title || 'Sans titre'} » part dans la corbeille. Tu pourras l’annuler juste après (Ctrl+Z) ou la restaurer depuis la corbeille.`, ok: '🗑 Supprimer', danger: true }))) return
    if (this.current?.id !== n.id) return
    if (n.trashed) {
      const ok = await dialog({ title: 'Supprimer définitivement ?', body: `« ${n.title || 'Sans titre'} » et ses versions seront effacées. Impossible d'annuler.`, ok: 'Supprimer', danger: true })
      if (!ok) return
      await this.store.purge(n.id)
      this.showEmpty(); this.renderSide()
      return
    }
    if (this.solo) { // sa fenêtre se ferme avec elle ; « Annuler » est proposé dans la principale
      if (await this.solo.saveAll()) this.solo.ask('trash', n.id)
      return
    }
    await this.trashNote(n.id)
    const next = this.visibleNotes().find((x) => x.id !== n.id)
    if (next) this.open(next.id); else this.showEmpty()
    this.renderSide()
  }

  /** Met une note à la corbeille, annulable (sa fenêtre séparée se ferme). */
  async trashNote(id: string) {
    await this.windows?.close(id)
    this.store.update(id, { trashed: Date.now() })
    await this.store.flush()
    toast('Note mise à la corbeille', 8000, { label: 'Annuler', anywhere: true, run: () => { const n = this.store.get(id); if (n?.trashed) this.restoreFromTrash(n) } })
  }

  /** Clic droit (ou touche Menu) sur une note de la liste. */
  noteMenu(id: string, x: number, y: number) {
    const n = this.store.get(id)
    if (!n) return
    const ro = this.readOnly
    if (n.trashed) {
      popMenu(x, y, [{ label: '↗ Ouvrir', act: () => this.open(id) }, ro ? null : { label: '↺ Restaurer', act: () => this.restoreFromTrash(n) }])
      return
    }
    popMenu(x, y, [
      ...(this.windows
        ? this.windows.has(id)
          ? [{ label: 'Montrer sa fenêtre', icon: WINDOW_ICON, act: () => void this.windows!.front(id) }, { label: '↙ Ramener ici', act: () => void this.windows!.close(id).then(() => this.open(id)) }, null]
          : [{ label: 'Ouvrir dans une nouvelle fenêtre', icon: WINDOW_ICON, act: () => void this.windows!.detach(id) }, null]
        : [{ label: '↗ Ouvrir', act: () => this.open(id) }, null]),
      ro ? null : { label: n.pinned ? 'Désépingler' : 'Épingler en haut de la liste', icon: ic('pin'), act: () => { this.store.update(id, { pinned: !this.store.get(id)?.pinned }); this.renderTop() } },
      { label: 'Partager', icon: ic('share'), act: () => openShare(this, id) },
      ...(ro ? [] : [null, { label: '🗑 Mettre à la corbeille', danger: true, act: () => void this.trashFromList(id) }]),
    ])
  }
  private async trashFromList(id: string) {
    if (this.current?.id === id) { await this.trashCurrent(); return }
    await this.trashNote(id)
    this.renderSide()
  }

  restoreFromTrash(n: Note) {
    this.store.update(n.id, { trashed: undefined })
    toast('Note restaurée')
    this.open(n.id)
  }

  /** Téléphone : les actions de la note qui ne tiennent pas dans la barre du haut, dans un menu ⋯. */
  private moreMenu() {
    const n = this.current
    if (!n) return
    const can = (id: string) => !($(id) as HTMLButtonElement).disabled
    const click = (id: string) => () => $(id).click()
    const r = $('#moreBtn').getBoundingClientRect()
    popMenu(r.right - 240, r.bottom + 4, [
      can('#pinBtn') ? { label: n.pinned ? 'Désépingler' : 'Épingler en haut de la liste', icon: ic('pin'), act: click('#pinBtn') } : null,
      can('#noteFolder') ? { label: 'Changer de dossier…', icon: ic('folder'), act: () => void this.pickNoteFolder() } : null,
      can('#versionsBtn') ? { label: 'Versions précédentes', icon: ic('versions'), act: click('#versionsBtn') } : null,
      can('#shareBtn') ? { label: 'Partager', icon: ic('share'), act: click('#shareBtn') } : null,
      { label: '❔ Aide', act: () => this.run('aide') },
      ...(can('#delBtn') ? [null, { label: n.trashed ? '🗑 Supprimer définitivement' : '🗑 Mettre à la corbeille', act: click('#delBtn'), danger: true }] : []),
    ])
  }

  private async pickNoteFolder() {
    const src = $('#noteFolder') as HTMLSelectElement
    const sel = h('select', { class: 'dlg-in' })
    sel.setAttribute('aria-label', 'Dossier')
    for (const o of src.options) sel.append(h('option', { value: o.value, textContent: o.textContent ?? '' }))
    sel.value = src.value
    if (!(await dialog({ title: 'Changer de dossier', body: sel, ok: 'Déplacer' })) || sel.value === src.value) return
    src.value = sel.value
    src.dispatchEvent(new Event('change'))
  }

  // ------------------------------------------------------------------ dossiers
  /** Nouveau dossier, ou sous-dossier de `parent`. « A / B » tapé à la main crée aussi « A » s'il manque. */
  async addFolder(parent?: string, typed = ''): Promise<string | null> {
    if (this.store.readOnly) { this.store.onReadOnly?.(); return null }
    const raw = await dialog({
      title: parent ? `Nouveau sous-dossier dans « ${leafName(parent)} »` : 'Nouveau dossier',
      body: parent ? undefined : 'Astuce : « Réseau / VLAN » crée VLAN dans Réseau.',
      input: typed, placeholder: 'Nom du dossier', ok: 'Créer',
    })
    const leaf = normFolder(raw ?? '')
    if (!leaf) return null
    const name = parent ? parent + SEP + leaf : leaf
    if (this.allFolders().includes(name)) { toast('Ce dossier existe déjà'); return null }
    await this.store.setFolders(withParents([...this.store.folders, name]))
    if (parent) { const o = openFolders(); if (!o.has(parent)) toggleFolder(parent) }
    this.folder = name; this.renderSide(); this.renderTop()
    return name
  }

  /** Dossiers connus : ceux enregistrés, ceux des notes, et leurs parents. */
  allFolders(): string[] {
    return withParents([...new Set([...this.store.folders, ...this.store.active.map((n) => n.folder)])])
  }

  async renameFolder(f: string) {
    if (this.store.readOnly) { this.store.onReadOnly?.(); return }
    const raw = await dialog({ title: 'Renommer le dossier', input: leafName(f), ok: 'Renommer' })
    const leaf = normFolder(raw ?? '')
    if (!leaf) return
    const p = parentName(f)
    await this.relocateFolder(f, p ? p + SEP + leaf : leaf)
  }

  /** Déplace `f` (avec ses sous-dossiers et leurs notes) dans `dest`, ou au premier niveau si null. */
  async moveFolder(f: string, dest: string | null): Promise<string | null> {
    if (this.store.readOnly) { this.store.onReadOnly?.(); return null }
    const r = moveTarget(f, dest, this.allFolders())
    if ('error' in r) { if (r.error) toast(r.error); return null }
    if (!(await this.relocateFolder(f, r.to))) return null
    toast(dest ? `Dossier déplacé dans « ${leafName(dest)} »` : 'Dossier déplacé au premier niveau')
    return r.to
  }

  /** Renomme `f` en `to` : ses sous-dossiers (« f / … ») et toutes leurs notes suivent. */
  private async relocateFolder(f: string, to: string): Promise<boolean> {
    if (!to || to === f) return false
    if (this.allFolders().includes(to)) { toast('Ce dossier existe déjà'); return false }
    const open = openFolders()
    // audit 0.3.8 (M3 de 0.3.4) : un déplacement, pas une modification (ni version par note, ni nouvelle date)
    await this.store.move([...this.store.notes.values()].filter((n) => inFolder(n.folder, f)).map((n) => ({ id: n.id, folder: renamedIn(n.folder, f, to) })))
    const known = new Set(this.store.folders)
    const list = this.allFolders().filter((x) => known.has(x) || inFolder(x, f))
    await this.store.setFolders(withParents(list.map((x) => renamedIn(x, f, to))))
    localStorage.setItem(OPEN_KEY, JSON.stringify([...open].map((x) => renamedIn(x, f, to))))
    const p = parentName(to); if (p && !open.has(p)) toggleFolder(p)
    this.folder = renamedIn(this.folder, f, to)
    await renameProjects(f, to); if (this.scope) { this.scope = renamedIn(this.scope, f, to); if (this.pageKey?.startsWith('p:')) this.showProject(this.scope) }
    rekeyFocus((k) => renamedIn(k, f, to)) // au clavier : le focus suit le dossier sous son nouveau nom
    await this.store.flush(); this.renderSide(); this.renderTop()
    return true
  }

  folderMenu(f: string, e: MouseEvent) {
    e.preventDefault()
    const p = parentName(f)
    popMenu(e.clientX, e.clientY, [
      canBeProject(f) && !this.readOnly ? { label: '⭐ En faire un projet', act: () => void this.makeProject(f) } : null,
      { label: '📁 Nouveau sous-dossier…', act: () => void this.addFolder(f) },
      { label: '📝 Nouvelle note ici', act: () => { this.folder = f; void this.newNote() } },
      isOn('modeles') && !isTemplateFolder(f) ? { label: '📋 Nouvelle note depuis un modèle ici…', act: () => void openTemplatePicker(this, f) } : null,
      isOn('ia') && !isTemplateFolder(f) && f !== JOURNAL && !projectOf(f) && !this.readOnly ? { label: '✨ Ranger ce dossier avec l’IA…', act: () => void openOrganize(this, f) } : null,
      null,
      { label: '✎ Renommer…', act: () => void this.renameFolder(f) },
      { label: '↪ Déplacer dans…', act: () => void this.pickMoveFolder(f) },
      p ? { label: '⤒ Remonter au premier niveau', act: () => void this.moveFolder(f, null) } : null,
      null,
      { label: '× Supprimer (si vide)', act: () => void this.deleteFolder(f), danger: true },
    ].filter((x, i, a) => x || (i > 0 && a[i - 1])))
  }

  /** « Déplacer dans… » : choix du dossier d'arrivée dans une liste (alternative au glisser-déposer). */
  private async pickMoveFolder(f: string) {
    if (this.store.readOnly) { this.store.onReadOnly?.(); return }
    const sel = h('select', { class: 'dlg-in' })
    sel.append(h('option', { value: '', textContent: '(premier niveau)' }))
    for (const r of folderTree(this.allFolders())) {
      if (inFolder(r.key, f)) continue
      sel.append(h('option', { value: r.key, textContent: '\u00a0\u00a0'.repeat(r.depth) + '📁 ' + r.label }))
    }
    const p = parentName(f); sel.value = p ?? ''
    const ok = await dialog({ title: `Déplacer « ${leafName(f)} »`, body: h('div', {}, h('p', { textContent: 'Avec ses sous-dossiers et ses notes, dans :' }), sel), ok: 'Déplacer' })
    if (ok) await this.moveFolder(f, sel.value || null)
  }

  async deleteFolder(f: string) {
    if (this.store.readOnly) { this.store.onReadOnly?.(); return }
    const count = this.store.active.filter((n) => n.folder === f).length
    if (count) { toast(`Le dossier contient ${count} note(s) : déplace-les d'abord`); return }
    if (this.allFolders().some((x) => x !== f && inFolder(x, f))) { toast('Le dossier contient des sous-dossiers : supprime-les d\'abord'); return }
    await this.store.setFolders(this.store.folders.filter((x) => x !== f))
    if (project(f)) { await dropProject(f); if (this.scope === f) this.showHome() }
    if (this.folder === f) this.folder = ALL
    this.renderSide()
  }

  // ------------------------------------------------------------------ affichage
  private visibleNotes(): Note[] {
    // en recherche, l'index doit être complet ; sinon il se complète par lots (les aperçus suivent)
    if (this.query.trim()) this.search.sync([...this.store.notes.values()])
    else this.search.syncSoon([...this.store.notes.values()], () => this.renderSide())
    if (this.query.trim()) {
      // une recherche fouille TOUS les dossiers (dossier:nom pour restreindre) ; la corbeille à part
      const inTrash = this.folder === TRASH
      const L = (this.search.run(this.query)?.hits ?? []).filter((r) => r.trashed === inTrash).map((r) => this.store.get(r.id)!).filter(Boolean)
      // même recherche, mêmes résultats : dans un projet, les siens d'abord, puis ceux des projets liés
      const s = this.scope
      return s && !inTrash ? [0, 1, 2].flatMap((k) => L.filter((n) => this.near(n) === k)) : L
    }
    if (this.folder === TRASH) return [...this.store.trash].sort((a, b) => (b.trashed ?? 0) - (a.trashed ?? 0))
    let list = this.store.active
    if (this.folder !== ALL) list = list.filter((n) => n.folder === this.folder)
    else if (this.scope) list = list.filter((n) => projectOf(n.folder) === this.scope)
    return this.sorted(list)
  }

  /** 0 : dans le projet où on est ; 1 : dans un projet lié ; 2 : ailleurs */
  near(n: Note) { return projectOf(n.folder) === this.scope ? 0 : this.scope && projectOf(n.folder) && sameScope(this.scope, n.folder) ? 1 : 2 }

  /** Glisser-déposer d'un dossier sur un autre (ou sur « Toutes les notes » pour le remonter au premier niveau). */
  private dragFolder: string | null = null
  private dragNote: string | null = null
  private folderDrag(d: HTMLElement, key: string, editable: boolean) {
    const clear = () => document.querySelectorAll('#folders .drop').forEach((x) => x.classList.remove('drop'))
    if (editable) {
      d.draggable = true
      d.addEventListener('dragstart', (e) => {
        this.dragFolder = key; d.classList.add('dragging')
        e.dataTransfer!.effectAllowed = 'move'
        try { e.dataTransfer!.setData('text/plain', key) } catch { /* rien */ }
      })
      d.addEventListener('dragend', () => { this.dragFolder = null; d.classList.remove('dragging'); clear() })
    }
    if (key === TRASH) return
    const dest = key === ALL ? null : key
    // une note de la liste se dépose sur un vrai dossier (pas sur « Toutes les notes »)
    const noteOk = () => { const n = this.dragNote ? this.store.get(this.dragNote) : null; return !!n && dest !== null && n.folder !== dest }
    const can = () => { if (this.dragNote) return noteOk(); const f = this.dragFolder; return !!f && !(dest !== null && inFolder(dest, f)) && parentName(f) !== dest }
    d.addEventListener('dragover', (e) => {
      if (!can()) return
      e.preventDefault(); e.dataTransfer!.dropEffect = 'move'
      if (!d.classList.contains('drop')) { clear(); d.classList.add('drop') }
    })
    d.addEventListener('dragleave', (e) => { if (!d.contains(e.relatedTarget as Node)) d.classList.remove('drop') })
    d.addEventListener('drop', (e) => {
      if (!can()) return
      e.preventDefault(); clear()
      if (this.dragNote) {
        const id = this.dragNote; this.dragNote = null
        this.store.update(id, { folder: dest! })
        void this.store.flush(); this.renderSide(); this.renderTop()
        toast(`Note déplacée dans « ${leafName(dest!)} »`)
        return
      }
      const f = this.dragFolder!; this.dragFolder = null
      void this.moveFolder(f, dest)
    })
  }

  /** Rendu complet de la liste dans ~150 ms (les frappes rapprochées n'en font qu'un). */
  private renderSideSoon() {
    if (this.sideTimer) clearTimeout(this.sideTimer)
    this.sideTimer = setTimeout(() => { this.sideTimer = null; this.renderSide() }, 150)
  }

  /** Met à jour, sans rien reconstruire, le titre de la note dans la liste. */
  private patchListTitle(n: Note) {
    const t = document.querySelector<HTMLElement>('#notes .note-item.active .t')
    if (!t || this.query.trim()) return // en recherche, le surlignage attend le rendu complet
    t.textContent = (n.pinned ? '📌 ' : '') + (n.title || 'Sans titre')
  }

  renderSide() {
    if (this.sideTimer) { clearTimeout(this.sideTimer); this.sideTimer = null }
    const fBox = $('#folders')
    fBox.innerHTML = ''
    const counts = new Map<string, number>()
    for (const n of this.store.active) counts.set(n.folder, (counts.get(n.folder) ?? 0) + 1)
    const scope = this.scope
    sideProjects(this, $('#projets'))
    // les projets ont leur place au-dessus : ils ne sont plus dans l'arbre
    const folders = this.allFolders().filter((f) => !isInbox(f) && (scope ? f !== scope && inFolder(f, scope) : !projectOf(f)))
    $('#foldersTitle').hidden = !!scope && !folders.length
    $('#foldersTitle').firstChild!.textContent = scope ? 'Dans ce projet ' : 'Dossiers '
    const item = (key: string, label: string, count: number, editable: boolean) => {
      const d = h('div', { class: 'folder' + (this.folder === key ? ' active' : '') }, h('span', { class: 'fname', textContent: label }))
      if (editable) {
        const sub = h('button', { class: 'fact', textContent: '＋', title: 'Nouveau sous-dossier' })
        sub.onclick = (e) => { e.stopPropagation(); void this.addFolder(key) }
        const ren = h('button', { class: 'fact', textContent: '✎', title: 'Renommer (clic droit : plus d\'options)' })
        ren.onclick = (e) => { e.stopPropagation(); void this.renameFolder(key) }
        const del = h('button', { class: 'fact', textContent: '×', title: 'Supprimer le dossier (vide)' })
        del.onclick = (e) => { e.stopPropagation(); void this.deleteFolder(key) }
        d.append(sub, ren, del)
      }
      d.append(h('span', { class: 'count', textContent: String(count) }))
      d.onclick = () => { this.folder = key; this.renderSide() }
      if (editable) d.oncontextmenu = (e) => this.folderMenu(key, e)
      this.folderDrag(d, key, editable)
      fBox.append(d)
    }
    if (!scope) item(ALL, '📚 Toutes les notes', this.store.active.length, false)
    else if (folders.length) item(ALL, 'Tout le projet', this.store.active.filter((n) => projectOf(n.folder) === scope).length, false)
    // sous-dossiers (« A / B ») rangés sous leur parent, repliables
    const rows = folderTree(folders)
    const open = openFolders()
    for (let p: string | null = this.folder; p; p = rows.find((r) => r.key === p)?.parent ?? null) if (p !== this.folder) open.add(p)
    const hidden = new Set<string>()
    for (const r of rows) {
      if (r.parent && (hidden.has(r.parent) || !open.has(r.parent))) { hidden.add(r.key); continue }
      item(r.key, '📁 ' + (scope && inFolder(r.label, scope) ? r.label.slice(scope.length + SEP.length) : r.label), counts.get(r.key) ?? 0, true)
      const d = fBox.lastElementChild as HTMLElement
      d.style.paddingLeft = 10 + r.depth * 14 + 'px'
      d.title = r.key
      const tw = h('button', { class: 'ftwist' + (r.hasChildren ? '' : ' none'), textContent: open.has(r.key) ? '▾' : '▸', title: r.hasChildren ? (open.has(r.key) ? 'Replier' : 'Déplier') : '' })
      if (r.hasChildren) tw.onclick = (e) => { e.stopPropagation(); toggleFolder(r.key); this.renderSide() }
      d.prepend(tw)
    }
    if (this.store.trash.length && !scope) item(TRASH, '🗑 Corbeille', this.store.trash.length, false)

    const list = this.visibleNotes()
    const searching = !!this.query.trim()
    const res = searching ? this.search.run(this.query) : null
    $('#listTitle').textContent = searching ? `Résultats (${list.length})${this.folder === TRASH ? ' dans la corbeille' : ''}` : `Notes (${list.length})`
    const nBox = $('#notes')
    nBox.innerHTML = ''
    if (res?.approx && list.length) nBox.append(noneMsg('Aucune note ne contient tous les mots : notes qui en contiennent une partie.'))
    const marks = searching ? this.search.marks(this.query) : { terms: [], phrases: [] }
    const noteItem = (n: Note) => {
      const text = this.search.text(n.id)
      const s = h('div', { class: 's' + (searching ? ' hit' : '') })
      for (const [t, on] of snippet(text, marks)) s.append(on ? h('mark', { textContent: t }) : t)
      const title = h('div', { class: 't' }, n.pinned ? '📌 ' : '')
      const tparts = searching ? snippet(n.title || 'Sans titre', marks, 200) : [[n.title || 'Sans titre', false] as [string, boolean]]
      for (const [t, on] of tparts) title.append(on ? h('mark', { textContent: t }) : t.replace(/^…|…$/g, ''))
      const it = h('div', { class: 'note-item' + (n.id === this.current?.id ? ' active' : '') + (n.trashed && this.folder !== TRASH ? ' trashed' : '') },
        title, s,
        h('div', { class: 'd' }, h('span', { textContent: fmtDate(n.updated) }), this.folder === ALL || searching ? h('span', { class: 'tag', textContent: n.trashed ? '🗑 corbeille' : n.folder }) : null),
      )
      if (n.trashed) {
        const r = h('button', { class: 'btn small', textContent: '↺ Restaurer' })
        r.onclick = (e) => { e.stopPropagation(); this.restoreFromTrash(n) }
        it.append(r)
      }
      it.onclick = () => this.open(n.id)
      it.oncontextmenu = (e) => { e.preventDefault(); this.noteMenu(n.id, e.clientX, e.clientY) }
      if (this.windows?.has(n.id)) {
        it.classList.add('detached')
        const mark = h('span', { class: 'win-mark', title: 'Ouverte dans sa fenêtre : un clic la ramène devant', innerHTML: WINDOW_ICON })
        mark.setAttribute('role', 'img'); mark.setAttribute('aria-label', 'Ouverte dans sa fenêtre')
        it.prepend(mark)
      }
      if (!n.trashed && !this.readOnly) {
        it.draggable = true
        it.addEventListener('dragstart', (e) => {
          this.dragNote = n.id; it.classList.add('dragging')
          e.dataTransfer!.effectAllowed = 'move'
          try { e.dataTransfer!.setData('text/plain', n.title || 'Sans titre') } catch { /* rien */ }
        })
        it.addEventListener('dragend', () => { this.dragNote = null; it.classList.remove('dragging'); document.querySelectorAll('#folders .drop').forEach((x) => x.classList.remove('drop')) })
      }
      return it
    }
    if (!list.length) nBox.append(noneMsg(searching ? 'Aucun résultat' : 'Aucune note'))
    // les premières notes tout de suite, la suite par morceaux (la saisie n'attend jamais la liste entière)
    this.stopList?.()
    // hors recherche, la liste s'allonge par paquets (bouton en bas) ; le nombre montré survit aux rendus
    // tant qu'on reste dans le même dossier (renommer une note ne referme pas la liste)
    const view = `${this.folder}\u0000${searching}`
    if (view !== this.listView) { this.listView = view; this.listShown = LIST_PAGE }
    const limit = searching ? LIST_PAGE : Math.max(LIST_PAGE, this.listShown)
    const moreButton = (from: number) => {
      const rest = list.length - from
      if (searching || rest <= 0) return
      const b = h('button', { class: 'btn small more-notes', type: 'button', textContent: `Afficher ${Math.min(LIST_PAGE, rest)} notes de plus (${rest} restantes)` })
      b.onclick = () => {
        const hadFocus = document.activeElement === b
        b.remove()
        this.listShown = from + LIST_PAGE
        const before = nBox.querySelectorAll('.note-item').length
        this.stopList?.()
        this.stopList = appendInChunks(nBox, list.slice(from, from + LIST_PAGE), noteItem, { done: () => { this.stopList = null; moreButton(from + LIST_PAGE) } })
        // au clavier : le focus va à la première des notes ajoutées
        if (hadFocus) { const first = nBox.querySelectorAll<HTMLElement>('.note-item')[before]; if (first) { first.tabIndex = -1; first.focus() } }
      }
      nBox.append(b)
    }
    let part = -1
    const grouped = (n: Note) => {
      const k = searching && scope ? this.near(n) : -1
      if (k === part) return noteItem(n)
      part = k
      return h('div', { class: 'pj-grp' }, h('h4', { textContent: ['Dans ' + nameOf(scope!), 'Projets liés', 'Ailleurs dans Trame'][k] }), noteItem(n))
    }
    this.stopList = appendInChunks(nBox, list.slice(0, limit), grouped, {
      done: () => {
        this.stopList = null
        moreButton(limit)
        // la corbeille n'est jamais mélangée aux résultats, mais on dit qu'elle contient quelque chose
        if (res && this.folder !== TRASH) {
          const tr = res.hits.filter((x) => x.trashed)
          if (tr.length) {
            const more = h('details', { class: 'trash-hits' }, h('summary', { textContent: `🗑 Aussi dans la corbeille (${tr.length})` }))
            for (const x of tr.slice(0, 50)) { const n = this.store.get(x.id); if (n) more.append(noteItem(n)) }
            nBox.append(more)
          }
        }
        if (searching && list.length > LIST_PAGE) nBox.append(noneMsg(`… et ${list.length - LIST_PAGE} autres : précise ta recherche`))
      },
    })
  }

  /** Surligne dans la note ouverte les mots de la recherche (ou retire le surlignage). */
  searchMarksInNote() {
    if (!this.current || !this.find) return
    if (!this.query.trim()) { if (this.find.isOpen && this.find.el.classList.contains('from-search')) this.find.close(); return }
    if (this.find.isOpen && !this.find.el.classList.contains('from-search')) return // une recherche tapée dans la note garde la main
    this.find.showSearch(this.query.trim(), this.search.marks(this.query, this.current.id))
  }

  renderTop() {
    const n = this.current
    const sel = $('#noteFolder') as HTMLSelectElement
    sel.innerHTML = ''
    for (const f of [...new Set([...this.store.folders, ...(n ? [n.folder] : [])])]) sel.append(h('option', { value: f, textContent: f }))
    if (n) sel.value = n.folder
    $('#detachBtn').toggleAttribute('disabled', !n || !!n.trashed || this.readOnly)
    for (const id of ['#noteFolder', '#pinBtn', '#versionsBtn', '#delBtn']) ($(id) as HTMLButtonElement).disabled = !n || this.readOnly
    ;($('#shareBtn') as HTMLButtonElement).disabled = !n || !!n.trashed
    $('#pinBtn').classList.toggle('on', !!n?.pinned)
    $('#pinBtn').setAttribute('aria-pressed', String(!!n?.pinned))
    $('#delBtn').title = n?.trashed ? 'Supprimer définitivement (Ctrl+Maj+Suppr)' : 'Supprimer la note : mise à la corbeille, annulable (Ctrl+Maj+Suppr)'
    $('#delBtn').setAttribute('aria-label', $('#delBtn').title)
    ;($('#moreBtn') as HTMLButtonElement).disabled = !n
    renderTemplateBar(this, $('#tplbar'))
    $('#meta').textContent = !n ? '' : `Créée le ${new Date(n.created).toLocaleDateString('fr-FR')} · modifiée ${fmtDate(n.updated)}${n.trashed ? ' · dans la corbeille' : ''}`
    if (n && !n.trashed && !this.solo && active()) {
      const p = projectOf(n.folder), b = h('button', { type: 'button', class: 'pj-where' + (p ? '' : ' none'), title: p ? 'Ouvrir la page du projet' : 'Ranger cette note', innerHTML: FOLDER }, p ? nameOf(p) : n.folder)
      b.onclick = () => { if (p) this.showProject(p); else if (this.readOnly) this.store.onReadOnly?.(); else void pickPlace(this, 'Ranger cette note').then((f) => { if (f) void file(this, [{ id: n.id, folder: f }]) }) }
      $('#meta').replaceChildren(b, h('span', { textContent: $('#meta').textContent ?? '' }))
    }
  }

  renderStatus(pending?: string) {
    const s = this.store.state
    const el = $('#status')
    el.className = 'status ' + s.kind
    if (this.space.full) {
      // le bandeau « stockage plein » explique déjà tout (et ce qui attend est gardé en mémoire et dans le journal)
      el.className = 'status error'
      el.textContent = this.store.isDirty() ? '⛔ Plein : en attente' : '⛔ Stockage plein'
      document.getElementById('saveErr')?.remove()
    } else if (s.kind === 'error') {
      el.textContent = '⚠ Non enregistré'
      this.banner(`⚠ L'enregistrement a échoué (${s.message}). Tes modifications sont gardées en mémoire et dans un journal de secours ; ne ferme pas l'onglet. Nouvel essai automatique à la prochaine modification.`, 'error', 'saveErr')
    } else {
      document.getElementById('saveErr')?.remove()
      el.textContent = pending ?? (s.kind === 'saving' ? 'Enregistrement…' : s.kind === 'saved' ? '✓ Enregistré' : '')
    }
  }
}
