import { Editor } from '@tiptap/core'
import type { App } from './app'
import type { Note, Version } from '../model'
import { schemaExtensions } from '../editor/schema'
import { h, toast } from './dom'
import { loadDoc } from '../editor/editor'

/** Historique d'une note : liste des photos, aperçu, restauration (l'état actuel est photographié avant). */
export async function openVersions(app: App, note: Note) {
  await app.store.flush()
  const list = await app.store.versions(note.id)
  const preview = h('div', { class: 'ver-preview' })
  const restoreBtn = h('button', { class: 'btn primary', textContent: 'Restaurer cette version', disabled: true })
  const closeBtn = h('button', { class: 'btn', textContent: 'Fermer' })
  const items = h('div', { class: 'ver-list' })
  const box = h('div', { class: 'dlg wide ver' }, h('h3', { textContent: `Versions de « ${note.title || 'Sans titre'} »` }),
    h('div', { class: 'ver-body' }, items, preview), h('div', { class: 'dlg-btns' }, closeBtn, restoreBtn))
  const ov = h('div', { class: 'overlay' }, box)
  document.body.append(ov)
  const ed = new Editor({ element: preview, extensions: schemaExtensions(), editable: false, editorProps: { attributes: { class: 'editor' } }, content: { type: 'doc', content: [{ type: 'paragraph' }] } })
  const close = () => { ed.destroy(); ov.remove() }
  closeBtn.onclick = close
  ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') close() })
  let chosen: Version | null = null
  if (!list.length) items.append(h('p', { class: 'muted', textContent: 'Pas encore de version : une photo est prise avant ta première modification, puis toutes les 5 minutes.' }))
  for (const v of list) {
    const b = h('button', { class: 'ver-item', type: 'button' }, h('b', { textContent: new Date(v.t).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) }), h('small', { textContent: v.why + (v.title !== note.title ? ` · « ${v.title} »` : '') }))
    b.onclick = () => {
      items.querySelectorAll('.on').forEach((x) => x.classList.remove('on'))
      b.classList.add('on')
      chosen = v
      loadDoc(ed, v.doc)
      restoreBtn.disabled = false
    }
    items.append(b)
  }
  ;(items.querySelector('.ver-item') as HTMLElement | null)?.click()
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
