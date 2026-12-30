import { Editor } from '@tiptap/core'
import type { App } from './app'
import type { Note, Version } from '../model'
import { schemaExtensions } from '../editor/schema'
import { SecretView } from '../secret/view'
import { h, toast, modal } from './dom'
import { loadDoc } from '../editor/editor'
import { trimmedOf, type TrimmedVersion } from '../store/trimmed'

/**
 * Historique d'une note : liste des photos, aperçu, restauration (l'état actuel est photographié avant).
 * Les versions retirées de cet appareil (« Alléger l'historique ») sont listées aussi : ouvertes, elles sont
 * relues dans le stockage synchronisé.
 */
export async function openVersions(app: App, note: Note) {
  await app.store.flush()
  const here = await app.store.versions(note.id)
  const away = await trimmedOf(note.id).catch(() => [] as TrimmedVersion[])
  const list: (Version | (TrimmedVersion & { away: true }))[] = [...here, ...away.filter((a) => !here.some((v) => v.t === a.t)).map((a) => ({ ...a, away: true as const }))]
    .sort((a, b) => b.t - a.t)
  const preview = h('div', { class: 'ver-preview' })
  const restoreBtn = h('button', { class: 'btn primary', textContent: 'Restaurer cette version', disabled: true })
  const closeBtn = h('button', { class: 'btn', textContent: 'Fermer' })
  const items = h('div', { class: 'ver-list' })
  const box = h('div', { class: 'dlg wide ver' }, h('h3', { textContent: `Versions de «\u00a0${note.title || 'Sans titre'}\u00a0»` }),
    h('div', { class: 'ver-body' }, items, preview), h('div', { class: 'dlg-btns' }, closeBtn, restoreBtn))
  const ov = h('div', { class: 'overlay' }, box)
  const release = modal(ov, box, () => close())
  const ed = new Editor({ element: preview, extensions: [...schemaExtensions(), SecretView], editable: false, editorProps: { attributes: { class: 'editor', 'aria-label': 'Aperçu de la version', 'aria-readonly': 'true' } }, content: { type: 'doc', content: [{ type: 'paragraph' }] } })
  let closed = false
  const close = () => { if (closed) return; closed = true; ed.destroy(); release() }
  closeBtn.onclick = close
  let chosen: Version | null = null
  if (!list.length) items.append(h('p', { class: 'muted', textContent: 'Pas encore de version : une photo est prise avant ta première modification, puis toutes les 5 minutes.' }))
  const info = h('p', { class: 'muted small ver-away', hidden: true })
  info.setAttribute('role', 'status')
  box.querySelector('.ver-body')?.before(info)
  let seq = 0
  for (const v of list) {
    const away = 'away' in v
    const b = h('button', { class: 'ver-item' + (away ? ' away' : ''), type: 'button' }, h('b', { textContent: new Date(v.t).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) }),
      h('small', { textContent: (away ? '☁ retirée de cet appareil · ' : '') + v.why + (v.title !== note.title ? ` · « ${v.title} »` : '') }))
    b.onclick = async () => {
      const my = ++seq
      items.querySelectorAll('.on').forEach((x) => x.classList.remove('on'))
      b.classList.add('on')
      chosen = null
      restoreBtn.disabled = true
      info.hidden = true
      if (!away) { chosen = v; loadDoc(ed, v.doc); restoreBtn.disabled = false; return }
      // retirée d'ici pour libérer de la place : relue dans le stockage synchronisé
      loadDoc(ed, { type: 'doc', content: [{ type: 'paragraph' }] })
      info.hidden = false
      info.textContent = 'Version retirée de cet appareil : recherche dans le stockage synchronisé…'
      const r = await app.sync.fetchVersion(note.id, v.t)
      if (my !== seq || closed) return
      if ('error' in r) { info.textContent = r.error; return }
      info.textContent = 'Version relue dans le stockage synchronisé.'
      chosen = r.version
      loadDoc(ed, r.version.doc)
      restoreBtn.disabled = false
    }
    items.append(b)
  }
  const first = items.querySelector<HTMLElement>('.ver-item'); first?.click(); (first ?? closeBtn).focus()
  restoreBtn.onclick = async () => {
    if (!chosen) return
    await app.store.restore(chosen)
    close()
    const id = note.id
    app.current = null
    app.open(id)
    toast('Version restaurée (l’état précédent est gardé dans les versions)')
  }
}
