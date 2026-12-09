/** « [[ » dans le texte : liste des notes pour insérer un lien (ou créer la note). */
import { Extension } from '@tiptap/core'
import { PluginKey } from '@tiptap/pm/state'
import Suggestion from '@tiptap/suggestion'
import { ctx, type NoteHit } from './context'

type Item = NoteHit | { create: string }

export const NoteLinkSuggest = Extension.create({
  name: 'noteLinkSuggest',
  addProseMirrorPlugins() {
    return [
      Suggestion<Item, Item>({
        editor: this.editor,
        pluginKey: new PluginKey('noteLinkSuggest'),
        char: '[[',
        allowSpaces: true,
        allowedPrefixes: null,
        items: ({ query }) => {
          const q = query.replace(/\]+$/, '')
          const hits: Item[] = ctx.searchNotes(q).slice(0, 12)
          const t = q.trim()
          if (t && !hits.some((h) => 'title' in h && h.title.toLowerCase() === t.toLowerCase())) hits.push({ create: t })
          return hits
        },
        command: async ({ editor, range, props }) => {
          let hit: NoteHit | null = 'create' in props ? await ctx.createNote(props.create) : props
          if (!hit) return
          editor.chain().focus().insertContentAt(range, [{ type: 'noteLink', attrs: { id: hit.id, title: hit.title } }, { type: 'text', text: ' ' }]).run()
          hit = null
        },
        render: () => {
          let box: HTMLDivElement | null = null
          let items: Item[] = []
          let i = 0
          let pick: (it: Item) => void = () => {}
          const paint = () => {
            if (!box) return
            box.innerHTML = ''
            if (!items.length) { box.innerHTML = '<div class="sg-none">Tape le nom d’une note…</div>'; return }
            items.forEach((it, k) => {
              const b = document.createElement('button')
              b.type = 'button'
              b.className = 'sg-item' + (k === i ? ' on' : '')
              if ('create' in it) b.textContent = `＋ Créer la note « ${it.create} »`
              else { b.textContent = it.title || 'Sans titre'; const s = document.createElement('small'); s.textContent = it.folder; b.append(s) }
              b.addEventListener('mousedown', (e) => { e.preventDefault(); pick(it) })
              box!.append(b)
            })
            ;(box.children[i] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' })
          }
          const place = (rect: DOMRect | null | undefined) => {
            if (!box || !rect) return
            box.style.left = Math.min(rect.left, innerWidth - 340) + 'px'
            box.style.top = rect.bottom + 6 + 'px'
          }
          return {
            onStart: (p) => {
              box = document.createElement('div')
              box.className = 'sg-box'
              document.body.append(box)
              items = p.items; i = 0; pick = (it) => p.command(it)
              paint(); place(p.clientRect?.())
            },
            onUpdate: (p) => { items = p.items; i = 0; pick = (it) => p.command(it); paint(); place(p.clientRect?.()) },
            onKeyDown: ({ event }) => {
              if (event.key === 'ArrowDown') { i = (i + 1) % Math.max(1, items.length); paint(); return true }
              if (event.key === 'ArrowUp') { i = (i - 1 + items.length) % Math.max(1, items.length); paint(); return true }
              if (event.key === 'Enter' || event.key === 'Tab') { if (items[i]) { pick(items[i]); return true } return false }
              if (event.key === 'Escape') { box?.remove(); box = null; return true }
              return false
            },
            onExit: () => { box?.remove(); box = null },
          }
        },
      }),
    ]
  },
})
