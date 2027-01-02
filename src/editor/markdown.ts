/**
 * Saisie rapide façon Markdown / Obsidian, en plus de celle de Tiptap
 * (# titres, - listes, 1. listes, > citation, [] tâche, ``` code, --- ligne, **gras**, *italique*,
 * `code`, ~~barré~~, ==surligné== sont déjà fournis par les extensions).
 *
 * Ajouté ici :
 * - ```powershell, ```cisco-ios, ```c# : bloc de code avec un nom de langage contenant - # + .
 * - « > [!warning] » : encadré (comme les callouts d'Obsidian)
 * - « - [ ] » : liste à puces changée en liste de tâches (style Obsidian)
 * - [texte](https://…) : lien web
 * - « | a | b | » puis Entrée : tableau avec ces en-têtes
 */
import { Extension, InputRule } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'

/** Types d'encadrés d'Obsidian rangés dans nos trois encadrés. */
export function calloutKind(t: string): 'info' | 'warn' | 'ok' {
  const k = t.toLowerCase()
  if (/^(warn|warning|caution|attention|danger|error|bug|fail|failure|missing|important)$/.test(k)) return 'warn'
  if (/^(ok|success|check|done|tip|hint)$/.test(k)) return 'ok'
  return 'info'
}

/** « | a | b | » → ['a', 'b'] ; null si la ligne n'est pas une ligne de tableau. */
export function tableCells(line: string): string[] | null {
  const m = /^\s*\|(.*)\|\s*$/.exec(line)
  if (!m) return null
  const cells = m[1].split('|').map((c) => c.trim())
  if (cells.length < 2 && !cells[0]) return null
  return cells
}

export const MARKDOWN_LINK = /(?<![!\w])\[([^\][]+)\]\(((?:https?:\/\/|mailto:|www\.)[^)\s]+)\)$/

export const MarkdownExtras = Extension.create({
  name: 'markdownExtras',
  priority: 120, // avant les règles de base (tâche, code)

  addInputRules() {
    return [
      // ```cisco-ios, ```c#… : bloc de code (la règle de base n'accepte que a-z)
      new InputRule({
        find: /^```([\w#+.-]+)\s$/,
        handler: ({ range, match, chain }) => {
          chain().deleteRange(range).setCodeBlock({ language: match[1].toLowerCase() }).run()
        },
      }),
      // [!type] au début d'une citation : encadré
      new InputRule({
        find: /^\[!(\w+)\][-+]?\s$/,
        handler: ({ state, range, match }) => {
          const $f = state.doc.resolve(range.from)
          if ($f.depth < 2 || $f.node(-1).type.name !== 'blockquote' || $f.index(-1) !== 0) return null
          const callout = state.schema.nodes.callout
          if (!callout) return null
          const pos = $f.before(-1)
          state.tr.delete(range.from, range.to).setNodeMarkup(pos, callout, { kind: calloutKind(match[1]) })
        },
      }),
      // « - [ ] » : la liste à puces devient une liste de tâches
      new InputRule({
        find: /^\[([ xX]?)\]\s$/,
        handler: ({ state, range, match, chain }) => {
          const $f = state.doc.resolve(range.from)
          if ($f.depth < 3 || $f.node(-1).type.name !== 'listItem' || $f.node(-2).type.name !== 'bulletList') return null
          const done = match[1].toLowerCase() === 'x'
          chain().deleteRange(range).toggleTaskList().updateAttributes('taskItem', { checked: done }).run()
        },
      }),
      // [texte](https://…) : lien
      new InputRule({
        find: MARKDOWN_LINK,
        handler: ({ state, range, match }) => {
          const link = state.schema.marks.link
          if (!link) return null
          let href = match[2]
          if (href.startsWith('www.')) href = 'https://' + href
          const marks = state.doc.resolve(range.from).marks().filter((m) => m.type !== link)
          state.tr.replaceWith(range.from, range.to, state.schema.text(match[1], [...marks, link.create({ href })])).removeStoredMark(link)
        },
      }),
    ]
  },

  addKeyboardShortcuts() {
    return {
      // « | Nom | IP | » puis Entrée : tableau
      Enter: ({ editor }) => {
        const { state } = editor
        const { $from, empty } = state.selection
        if (!empty || $from.parent.type.name !== 'paragraph' || $from.parentOffset !== $from.parent.content.size) return false
        if (editor.isActive('table') || editor.isActive('codeBlock')) return false
        const cells = tableCells($from.parent.textContent)
        if (!cells) return false
        const { tableHeader, tableCell, tableRow, table, paragraph } = state.schema.nodes
        if (!table) return false
        const cell = (type: typeof tableCell, t: string) => type.create(null, paragraph.create(null, t ? state.schema.text(t) : null))
        const node = table.create({ cls: 'tr2' }, [
          tableRow.create(null, cells.map((t) => cell(tableHeader, t))),
          tableRow.create(null, cells.map(() => cell(tableCell, ''))),
        ])
        const start = $from.before(), end = $from.after()
        const tr = state.tr.replaceWith(start, end, node)
        // curseur dans la 1re cellule de la 2e ligne
        const firstRow = node.child(0).nodeSize
        tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1 + firstRow + 3)))
        editor.view.dispatch(tr.scrollIntoView())
        return true
      },
    }
  },
})
