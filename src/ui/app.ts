import type { Editor } from '@tiptap/core'
import { isPhone, phoneQuery, setView, view } from './phone'
import { NoteStore } from '../store/notes'
import * as media from '../store/media'
import { migrateInlineFiles } from '../store/migrate-assets'
import { createEditor, loadDoc } from '../editor/editor'
import { ctx, repaintNoteLinks } from '../editor/context'
import { buildToolbar } from './toolbar'
import { Search } from './search'
import { $, h, toast, dialog, fold, fmtDate } from './dom'
import { openImport, exportBackup } from './import'
import { openVersions } from './versions'
import { openDrawing } from '../drawing/bridge'
import type { Note } from '../model'
import { Vault } from '../store/vault'
import { gate, lockNow, openVaultSettings, startAutoLock, OFFER_SYNC } from './lock'
import { SyncManager } from './sync'
import { loadModules } from '../modules/modules'
import { openModules } from '../modules/ui'
import { openClipper, watchClips, type Pending } from '../clip/ui'
import { isOn, onModules } from '../modules/modules'
import { forgetTemplates } from '../modules/commandes'
import { openShare, startLinkPurge } from '../share/ui'
import { openExplorer, wireSide } from './explorer'

const ALL = '__all', TRASH = '__trash'

export class App {
  store = new NoteStore()
  vault = new Vault()
  sync = new SyncManager(this)
  search = new Search()
  editor!: Editor
  current: Note | null = null
  folder = ALL
  query = ''
  readOnly = false
  /** téléphone : la note s'ouvre en lecture, ✏️ passe en modification */
  editing = false
  private editTimer: ReturnType<typeof setTimeout> | null = null
  private history: string[] = []

  async start(clip: Pending | null = null) {
    // rien n'est lu avant l'ouverture du coffre (création au premier lancement)
    document.documentElement.dataset.theme = localStorage.getItem('trame-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    await this.vault.init()
    await gate(this.vault)
    this.store.crypt = this.vault
    this.layout()
    this.readOnly = !(await this.takeWriterLock())
    // une fois : les fichiers encore intégrés au texte des notes partent dans le magasin de fichiers
    if (!this.readOnly) await migrateInlineFiles().catch((e) => console.warn('Trame : migration des fichiers', e))
    await this.store.load()
    await loadModules()
    this.wireContext()
    this.editor = createEditor($('#editorHost'), () => this.onEdit())
    buildToolbar($('#toolbar'), this.editor)
    this.editor.setEditable(!this.readOnly)
    this.wirePhone()
    if (this.readOnly) this.banner('Trame est déjà ouverte dans un autre onglet : celui-ci est en lecture seule pour éviter d’écraser tes notes.', 'warn')

    this.store.onChange(() => { this.renderSide(); repaintNoteLinks() })
    this.store.onState(() => this.renderStatus())
    this.renderSide()
    this.renderStatus()

    const last = localStorage.getItem('trame-last')
    const first = (last && this.store.get(last) && !this.store.get(last)!.trashed) ? last : this.sorted(this.store.active)[0]?.id
    if (first) this.open(first)
    else this.showEmpty()
    // sur téléphone, on arrive sur la liste (sauf lien direct vers une note)
    const direct = /^#note=(.+)$/.exec(location.hash)
    if (direct && this.store.get(decodeURIComponent(direct[1]))) this.open(decodeURIComponent(direct[1]))
    else if (isPhone()) setView('list')

    // garanties à la fermeture / mise en arrière-plan
    addEventListener('beforeunload', (e) => {
      this.commitEditor()
      if (this.store.isDirty()) { void this.store.writeJournal(); void this.store.flush(); e.preventDefault() }
    })
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { this.commitEditor(); void this.store.flush() } })
    const clipVis = () => { $('#clipBtn').hidden = !isOn('web') }
    clipVis(); onModules(clipVis)
    if (!this.readOnly) watchClips(this, clip)
    else if (clip) toast('Trame est déjà ouverte dans un autre onglet : la capture se fait là-bas')
    startAutoLock(this, this.vault)
    if (!this.readOnly) {
      void this.sync.start().then(() => {
        // coffre tout neuf : proposer tout de suite où le ranger (Drive, NAS, dossier)
        if (localStorage.getItem(OFFER_SYNC)) { localStorage.removeItem(OFFER_SYNC); void this.sync.offerFirstSync() }
      })
      startLinkPurge()
    }
    addEventListener('hashchange', () => { const m = /^#note=(.+)$/.exec(location.hash); if (m) this.open(decodeURIComponent(m[1])) })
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
    ctx.noteTitle = (id) => { const n = this.store.get(id); return n && !n.trashed ? (n.id === this.current?.id ? ($('#title') as HTMLInputElement).value : n.title) || 'Sans titre' : null }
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
    ctx.displayUrl = (src) => media.displayUrl(src)
    ctx.toast = toast
    ctx.editDrawing = (src, done) => {
      if (this.readOnly) { toast('Lecture seule'); return }
      this.commitEditor()
      void openDrawing(src, done, this.store.active.map((n) => ({ id: n.id, title: n.title || 'Sans titre', folder: n.folder })))
    }
  }

  // ------------------------------------------------------------------ mise en page
  private layout() {
    document.body.innerHTML = `
<div class="app">
  <aside class="side">
    <div class="sgrip" id="sgrip" title="Glisser pour élargir · double-clic : largeur normale / large"></div>
    <div class="brand"><img src="icon.svg" alt="" width="30" height="30"><span>Trame</span><small class="beta">aperçu</small><span class="brand-tools"><button id="sideTog" class="desk-only" title="Masquer la barre latérale (Ctrl+²)">⟨⟨</button><button id="syncBtn" class="off" title="Synchronisation">☁</button><button id="vaultBtn" title="Coffre et sécurité : mot de passe, PIN, clé de secours, verrouillage automatique">🛡</button><button id="lockBtn" title="Verrouiller maintenant (Ctrl+L)">🔒</button></span></div>
    <div class="search"><span>⌕</span><input id="q" type="search" placeholder="Rechercher (Ctrl+F)…" autocomplete="off"></div>
    <div class="newrow"><button class="newbtn" id="newNote">＋ Nouvelle note</button><button class="newbtn clipbtn desk-only" id="xpBtn" title="Explorer mes notes en pleine page (Ctrl+Maj+E)">🗂</button><button class="newbtn clipbtn" id="clipBtn" title="Capturer une page web, un document Word ou un PDF">📥</button></div>
    <div class="section-title">Dossiers <button id="addFolder" title="Nouveau dossier">＋</button></div>
    <div class="folders" id="folders"></div>
    <div class="section-title" id="listTitle">Notes</div>
    <div class="notes" id="notes"></div>
    <div class="side-foot">
      <button id="importBtn" title="Importer la sauvegarde de l'ancien carnet (.json), ou restaurer une sauvegarde Trame (.zip ou .json)">⇪ Importer</button>
      <button id="exportBtn" title="Télécharger une sauvegarde complète et chiffrée de Trame (.zip : notes, dessins, images, versions)">💾 Sauvegarder</button>
      <button id="modulesBtn" title="Modules : choisir les outils affichés (profils)">🧩</button>
      <button id="themeBtn" title="Thème clair / sombre">◐</button>
    </div>
  </aside>
  <button class="sideopen" id="sideOpen" title="Afficher la barre latérale (Ctrl+²)">⟩⟩</button>
  <main class="main">
    <div id="banners"></div>
    <div class="topbar">
      <button class="iconbtn phone-only" id="listBtn" title="Liste des notes">☰</button>
      <button class="iconbtn" id="backBtn" title="Revenir à la note précédente" hidden>← Retour</button>
      <select id="noteFolder" title="Dossier de la note"></select>
      <button class="iconbtn" id="pinBtn" title="Épingler en haut de la liste">📌</button>
      <button class="iconbtn" id="versionsBtn" title="Versions précédentes de la note">🕘<span class="lbl"> Versions</span></button>
      <button class="iconbtn" id="shareBtn" title="Partager cette note, ses notes liées ou son dossier : page web, paquet chiffré ou PDF">📤<span class="lbl"> Partager</span></button>
      <button class="iconbtn danger" id="delBtn" title="Mettre à la corbeille">🗑</button>
      <span class="status" id="status"></span>
      <button class="iconbtn phone-only" id="editBtn" title="Modifier la note">✏️</button>
    </div>
    <div class="toolbar" id="toolbar"></div>
    <div class="scroll" id="scroll">
      <div class="paper">
        <input class="title" id="title" placeholder="Titre de la note" autocomplete="off">
        <div class="meta" id="meta"></div>
        <div id="editorHost"></div>
      </div>
      <div class="empty" id="empty" hidden><p>Aucune note ici.</p><button class="btn primary" id="emptyNew">＋ Nouvelle note</button><button class="btn" id="emptyImport">⇪ Importer l'ancien carnet</button></div>
    </div>
  </main>
</div>`
    const theme = localStorage.getItem('trame-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    document.documentElement.dataset.theme = theme
    $('#themeBtn').onclick = () => {
      const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
      document.documentElement.dataset.theme = t
      localStorage.setItem('trame-theme', t)
    }
    $('#newNote').onclick = $('#emptyNew').onclick = () => this.newNote()
    $('#importBtn').onclick = $('#emptyImport').onclick = () => void openImport(this)
    $('#addFolder').onclick = () => void this.addFolder()
    $('#exportBtn').onclick = () => void exportBackup(this)
    $('#modulesBtn').onclick = () => openModules()
    $('#clipBtn').onclick = () => void openClipper(this)
    $('#xpBtn').onclick = () => openExplorer(this)
    wireSide(this)
    $('#syncBtn').onclick = () => void this.sync.openPanel()
    $('#vaultBtn').onclick = () => void openVaultSettings(this, this.vault)
    $('#lockBtn').onclick = () => void lockNow(this, this.vault)
    const q = $('#q') as HTMLInputElement
    q.oninput = () => { this.query = q.value; this.renderSide() }
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !e.shiftKey) { e.preventDefault(); q.focus(); q.select() }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); this.commitEditor(); void this.store.flush() }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); void lockNow(this, this.vault) }
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); this.newNote() }
    })
    const title = $('#title') as HTMLInputElement
    title.oninput = () => { if (this.current && !this.readOnly) { this.store.update(this.current.id, { title: title.value }); repaintNoteLinks() } }
    title.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); this.editor.commands.focus('start') } }
    ;($('#noteFolder') as HTMLSelectElement).onchange = (e) => { if (this.current) { this.store.update(this.current.id, { folder: (e.target as HTMLSelectElement).value }); toast('Note déplacée') } }
    $('#pinBtn').onclick = () => { if (this.current) { this.store.update(this.current.id, { pinned: !this.current.pinned }); this.renderTop() } }
    $('#shareBtn').onclick = () => openShare(this)
    $('#delBtn').onclick = () => void this.trashCurrent()
    $('#versionsBtn').onclick = () => { if (this.current) { this.commitEditor(); void openVersions(this, this.current) } }
    $('#backBtn').onclick = () => { const id = this.history.pop(); if (id) this.open(id); $('#backBtn').hidden = !this.history.length }
  }

  banner(msg: string, kind: 'warn' | 'error', id?: string) {
    if (id) document.getElementById(id)?.remove()
    const b = h('div', { class: 'banner ' + kind, textContent: msg })
    if (id) b.id = id
    $('#banners').append(b)
    return b
  }

  // ------------------------------------------------------------------ notes
  sorted(list: Note[]) {
    return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated)
  }

  open(id: string, fromLink = false) {
    const n = this.store.get(id)
    if (!n) { toast('Note introuvable'); return }
    if (this.current?.id === id) { this.showNoteView(); return }
    this.commitEditor()
    if (fromLink && this.current) { this.history.push(this.current.id); $('#backBtn').hidden = false }
    if (n.trashed && !fromLink) { /* consultation depuis la corbeille */ }
    this.current = n
    localStorage.setItem('trame-last', id)
    $('#empty').hidden = true
    ;($('.paper') as HTMLElement).hidden = false
    ;($('#title') as HTMLInputElement).value = n.title
    loadDoc(this.editor, n.doc)
    this.editing = false
    this.applyEditable()
    this.showNoteView()
    this.renderTop()
    this.renderSide()
    $('#scroll').scrollTop = 0
    if (!n.title && !isPhone()) ($('#title') as HTMLInputElement).focus()
  }

  /** Modifiable ? Sur téléphone, seulement après ✏️ (pas de clavier qui surgit à la lecture). */
  canEdit() { return !this.readOnly && !!this.current && !this.current.trashed && (!isPhone() || this.editing) }

  applyEditable() {
    const ok = this.canEdit()
    this.editor.setEditable(ok)
    ;($('#title') as HTMLInputElement).readOnly = !ok
    document.body.classList.toggle('editing', ok)
    const b = $('#editBtn') as HTMLButtonElement
    b.classList.toggle('on', this.editing)
    b.textContent = this.editing ? '✓' : '✏️'
    b.title = this.editing ? 'Terminer (lecture)' : 'Modifier la note'
    b.disabled = this.readOnly || !this.current || !!this.current.trashed
  }

  setEditing(on: boolean) {
    if (!on) this.commitEditor()
    this.editing = on
    this.applyEditable()
    if (on && isPhone()) this.editor.commands.focus()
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
    this.current = null
    ;($('.paper') as HTMLElement).hidden = true
    $('#empty').hidden = false
    this.applyEditable()
    this.renderTop()
  }

  private onEdit() {
    if (!this.current || this.readOnly) return
    // le document est lu (getJSON) au plus toutes les 300 ms, et toujours avant de changer de note
    if (this.editTimer) return
    this.editTimer = setTimeout(() => this.commitEditor(), 300)
    this.renderStatus('…')
  }

  /** La note est-elle en train d'être tapée (pas encore copiée dans la mémoire) ? */
  isEditing(id: string) { return !!this.editTimer && this.current?.id === id }

  /** Après une synchro : relit les notes ; la note affichée est rechargée si elle a changé ailleurs. */
  async refreshAfterSync(ids: string[]) {
    await this.store.load()
    forgetTemplates()
    await loadModules()
    this.renderSide()
    const cur = this.current
    if (!cur) return
    const fresh = this.store.get(cur.id)
    if (!fresh || fresh.trashed) { this.showEmpty(); return }
    this.current = fresh
    if (ids.includes(cur.id) && !this.isEditing(cur.id) && !this.store.isDirty(cur.id)) {
      ;($('#title') as HTMLInputElement).value = fresh.title
      loadDoc(this.editor, fresh.doc)
      this.renderTop()
    }
  }

  /** Copie le contenu de l'éditeur dans la note (mémoire) ; l'enregistrement suit automatiquement. */
  commitEditor() {
    if (this.editTimer) { clearTimeout(this.editTimer); this.editTimer = null } else return
    if (!this.current || this.readOnly) return
    this.store.update(this.current.id, { doc: this.editor.getJSON() })
  }

  newNote(title = '') {
    this.commitEditor()
    const folder = this.folder !== ALL && this.folder !== TRASH ? this.folder : this.current?.folder ?? this.store.folders[0] ?? 'Général'
    const n = this.store.create(folder, title)
    this.query = ''; ($('#q') as HTMLInputElement).value = ''
    this.open(n.id)
    if (isPhone()) { this.setEditing(true); ($('#title') as HTMLInputElement).focus() }
  }

  private async trashCurrent() {
    const n = this.current
    if (!n) return
    this.commitEditor()
    if (n.trashed) {
      const ok = await dialog({ title: 'Supprimer définitivement ?', body: `« ${n.title || 'Sans titre'} » et ses versions seront effacées. Impossible d'annuler.`, ok: 'Supprimer', danger: true })
      if (!ok) return
      await this.store.purge(n.id)
      this.showEmpty(); this.renderSide()
      return
    }
    this.store.update(n.id, { trashed: Date.now() })
    await this.store.flush()
    toast('Note mise à la corbeille (récupérable)')
    const next = this.visibleNotes().find((x) => x.id !== n.id)
    if (next) this.open(next.id); else this.showEmpty()
    this.renderSide()
  }

  restoreFromTrash(n: Note) {
    this.store.update(n.id, { trashed: undefined })
    toast('Note restaurée')
    this.open(n.id)
  }

  // ------------------------------------------------------------------ dossiers
  async addFolder(): Promise<string | null> {
    const name = await dialog({ title: 'Nouveau dossier', input: '', placeholder: 'Nom du dossier', ok: 'Créer' })
    if (!name?.trim()) return null
    if (this.store.folders.includes(name.trim())) { toast('Ce dossier existe déjà'); return null }
    await this.store.setFolders([...this.store.folders, name.trim()])
    this.folder = name.trim(); this.renderSide()
    return name.trim()
  }

  async renameFolder(f: string) {
    const name = (await dialog({ title: 'Renommer le dossier', input: f, ok: 'Renommer' }))?.trim()
    if (!name || name === f) return
    if (this.store.folders.includes(name)) { toast('Ce dossier existe déjà'); return }
    for (const n of this.store.notes.values()) if (n.folder === f) this.store.update(n.id, { folder: name })
    await this.store.setFolders(this.store.folders.map((x) => (x === f ? name : x)))
    if (this.folder === f) this.folder = name
    await this.store.flush(); this.renderSide(); this.renderTop()
  }

  async deleteFolder(f: string) {
    const count = this.store.active.filter((n) => n.folder === f).length
    if (count) { toast(`Le dossier contient ${count} note(s) : déplace-les d'abord`); return }
    await this.store.setFolders(this.store.folders.filter((x) => x !== f))
    if (this.folder === f) this.folder = ALL
    this.renderSide()
  }

  // ------------------------------------------------------------------ affichage
  private visibleNotes(): Note[] {
    this.search.sync(this.store.active)
    if (this.folder === TRASH) return [...this.store.trash].sort((a, b) => (b.trashed ?? 0) - (a.trashed ?? 0))
    let list = this.store.active
    if (this.folder !== ALL) list = list.filter((n) => n.folder === this.folder)
    if (this.query.trim()) {
      const ids = new Set(list.map((n) => n.id))
      return this.search.query(this.query).filter((r) => ids.has(r.id)).map((r) => this.store.get(r.id)!)
    }
    return this.sorted(list)
  }

  renderSide() {
    const fBox = $('#folders')
    fBox.innerHTML = ''
    const counts = new Map<string, number>()
    for (const n of this.store.active) counts.set(n.folder, (counts.get(n.folder) ?? 0) + 1)
    const folders = [...new Set([...this.store.folders, ...counts.keys()])]
    const item = (key: string, label: string, count: number, editable: boolean) => {
      const d = h('div', { class: 'folder' + (this.folder === key ? ' active' : '') }, h('span', { class: 'fname', textContent: label }))
      if (editable) {
        const ren = h('button', { class: 'fact', textContent: '✎', title: 'Renommer' })
        ren.onclick = (e) => { e.stopPropagation(); void this.renameFolder(key) }
        const del = h('button', { class: 'fact', textContent: '×', title: 'Supprimer le dossier (vide)' })
        del.onclick = (e) => { e.stopPropagation(); void this.deleteFolder(key) }
        d.append(ren, del)
      }
      d.append(h('span', { class: 'count', textContent: String(count) }))
      d.onclick = () => { this.folder = key; this.renderSide() }
      fBox.append(d)
    }
    item(ALL, '📚 Toutes les notes', this.store.active.length, false)
    for (const f of folders) item(f, '📁 ' + f, counts.get(f) ?? 0, true)
    if (this.store.trash.length) item(TRASH, '🗑 Corbeille', this.store.trash.length, false)

    const list = this.visibleNotes()
    $('#listTitle').textContent = this.query.trim() ? `Résultats (${list.length})` : `Notes (${list.length})`
    const nBox = $('#notes')
    nBox.innerHTML = ''
    const terms = this.query.trim() ? this.search.query(this.query).flatMap((r) => r.terms) : []
    for (const n of list.slice(0, 400)) {
      const text = this.search.text(n.id)
      const snippet = makeSnippet(text, terms)
      const it = h('div', { class: 'note-item' + (n.id === this.current?.id ? ' active' : '') },
        h('div', { class: 't', textContent: (n.pinned ? '📌 ' : '') + (n.title || 'Sans titre') }),
        h('div', { class: 's', textContent: snippet }),
        h('div', { class: 'd' }, h('span', { textContent: fmtDate(n.updated) }), this.folder === ALL || this.query ? h('span', { class: 'tag', textContent: n.folder }) : null),
      )
      if (n.trashed) {
        const r = h('button', { class: 'btn small', textContent: '↺ Restaurer' })
        r.onclick = (e) => { e.stopPropagation(); this.restoreFromTrash(n) }
        it.append(r)
      }
      it.onclick = () => this.open(n.id)
      nBox.append(it)
    }
    if (!list.length) nBox.append(h('div', { class: 'none', textContent: this.query ? 'Aucun résultat' : 'Aucune note' }))
  }

  renderTop() {
    const n = this.current
    const sel = $('#noteFolder') as HTMLSelectElement
    sel.innerHTML = ''
    for (const f of [...new Set([...this.store.folders, ...(n ? [n.folder] : [])])]) sel.append(h('option', { value: f, textContent: '📁 ' + f }))
    if (n) sel.value = n.folder
    for (const id of ['#noteFolder', '#pinBtn', '#versionsBtn', '#delBtn']) ($(id) as HTMLButtonElement).disabled = !n || this.readOnly
    ;($('#shareBtn') as HTMLButtonElement).disabled = !n || !!n.trashed
    $('#pinBtn').classList.toggle('on', !!n?.pinned)
    $('#delBtn').title = n?.trashed ? 'Supprimer définitivement' : 'Mettre à la corbeille'
    $('#meta').textContent = n ? `Créée le ${new Date(n.created).toLocaleDateString('fr-FR')} · modifiée ${fmtDate(n.updated)}${n.trashed ? ' · dans la corbeille' : ''}` : ''
  }

  renderStatus(pending?: string) {
    const s = this.store.state
    const el = $('#status')
    el.className = 'status ' + s.kind
    if (s.kind === 'error') {
      el.textContent = '⚠ Non enregistré'
      this.banner(`⚠ L'enregistrement a échoué (${s.message}). Tes modifications sont gardées en mémoire et dans un journal de secours ; ne ferme pas l'onglet. Nouvel essai automatique à la prochaine modification.`, 'error', 'saveErr')
    } else {
      document.getElementById('saveErr')?.remove()
      el.textContent = pending ?? (s.kind === 'saving' ? 'Enregistrement…' : s.kind === 'saved' ? '✓ Enregistré' : '')
    }
  }
}

function makeSnippet(text: string, terms: string[]) {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (terms.length) {
    const f = fold(flat)
    const i = Math.min(...terms.map((t) => f.indexOf(fold(t))).filter((i) => i >= 0), Infinity)
    if (i !== Infinity) return (i > 30 ? '…' : '') + flat.slice(Math.max(0, i - 30), i + 90)
  }
  return flat.slice(0, 110)
}
