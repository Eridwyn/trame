/**
 * Blocs de code colorés : PowerShell, Cisco IOS, bash, cmd, Python, SQL, YAML…
 * - la couleur vient de lowlight (highlight.js), langages choisis un par un, CHARGÉS À LA DEMANDE (code-hl.ts) :
 *   tant qu'aucune note n'a de bloc de code, rien n'est chargé ; ensuite les blocs se colorent dès l'arrivée ;
 * - chaque bloc est recoloré seul (mémoire des blocs déjà colorés) : taper dans un bloc ne relit pas tous les autres ;
 * - en tête du bloc : le langage (choix « Auto » = deviné) et un bouton Copier.
 * Le schéma ne change pas (attribut `language` du bloc de code de Tiptap) : les notes déjà écrites restent lisibles partout.
 */
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { allow } from '../secret/gate'
import { hasSecret, spotsOf } from '../secret/spots'
import { hasVariables, hasVariablesWith, readPrefs, suggestName, textSum, type VarPrefs } from '../modules/braces'

/** Langages proposés, dans l'ordre du menu. Le premier nom est celui enregistré dans la note. */
export const LANGS: [id: string, label: string][] = [
  ['powershell', 'PowerShell'],
  ['cisco', 'Cisco IOS'],
  ['bash', 'Bash / shell'],
  ['dos', 'Invite de commandes (cmd)'],
  ['python', 'Python'],
  ['sql', 'SQL'],
  ['yaml', 'YAML'],
  ['json', 'JSON'],
  ['xml', 'HTML / XML'],
  ['css', 'CSS'],
  ['javascript', 'JavaScript'],
  ['typescript', 'TypeScript'],
  ['php', 'PHP'],
  ['ini', 'INI / conf'],
  ['nginx', 'Nginx'],
  ['apache', 'Apache'],
  ['dockerfile', 'Dockerfile'],
  ['plaintext', 'Texte brut'],
]

/** Autres noms acceptés (```ps1, ```sh…) → nom du menu. */
export const ALIASES: Record<string, string[]> = {
  powershell: ['ps', 'ps1', 'pwsh'],
  cisco: ['cisco-ios', 'ios', 'iosxe', 'ios-xe'],
  bash: ['sh', 'shell', 'zsh', 'console', 'linux'],
  dos: ['cmd', 'bat', 'batch'],
  python: ['py'],
  javascript: ['js'],
  typescript: ['ts'],
  yaml: ['yml'],
  xml: ['html', 'svg'],
  ini: ['conf', 'cfg', 'toml'],
  plaintext: ['text', 'txt', 'texte'],
}
const NAME = new Map<string, string>()
for (const [id] of LANGS) NAME.set(id, id)
for (const [id, al] of Object.entries(ALIASES)) for (const a of al) NAME.set(a, id)


/** Nom de langage tel que la note le porte (`ps1`, `Cisco-IOS`…) → id du menu, ou null (inconnu ou vide = auto). */
export function langId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return NAME.get(raw.trim().toLowerCase()) ?? null
}

/** Au-delà, pas de couleur (un journal collé de plusieurs Mo ne doit pas ralentir la frappe). */
export const MAX_COLOR = 60_000
/** Au-delà, la devinette du langage (qui essaie tous les langages) est coupée : texte brut. */
export const MAX_AUTO = 3_000

type Span = [from: number, to: number, cls: string]

// ------------------------------------------------------------------ chargement à la demande
let hl: typeof import('./code-hl') | null = null
let loading: Promise<void> | null = null
const waiting = new Set<EditorView>()
/** Les couleurs sont-elles chargées ? */
export const colorsReady = () => !!hl
/** Charge les couleurs (une fois) ; les éditeurs qui attendaient se recolorent. */
export function loadCodeColors(): Promise<void> {
  loading ??= import('./code-hl').then((m) => {
    hl = m
    for (const v of waiting) if (!v.isDestroyed) v.dispatch(v.state.tr.setMeta(colorKey, 'loaded').setMeta('addToHistory', false))
    waiting.clear()
  }, (e) => { loading = null; console.warn('Trame : couleurs du code non chargées', e) })
  return loading
}

/** Couleurs d'un texte de code : liste de [début, fin, classes], et le langage retenu (deviné si auto). Rien tant que pas chargé. */
export function colorize(text: string, language: unknown): { spans: Span[]; lang: string | null } {
  if (!text || text.length > MAX_COLOR) return { spans: [], lang: null }
  const id = langId(language)
  if (id === 'plaintext') return { spans: [], lang: id }
  if (!hl) { void loadCodeColors(); return { spans: [], lang: null } }
  try { return hl.highlight(text, id, text.length <= MAX_AUTO) } catch { return { spans: [], lang: null } }
}
/** Mémoire des derniers petits textes colorés (clé : langage + texte), pour la page partagée et les essais. */
const memo = new Map<string, { spans: Span[]; lang: string | null }>()
const MEMO_MAX = 50
const MEMO_TEXT = 4_000
export function colorizeCached(text: string, language: unknown) {
  if (text.length > MEMO_TEXT) return colorize(text, language) // pas de gros textes en mémoire
  const key = String(language ?? '') + '\u0000' + text
  let r = memo.get(key)
  if (r) { memo.delete(key); memo.set(key, r); return r } // récemment utilisé : passe en fin de file
  r = colorize(text, language)
  memo.set(key, r)
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!)
  return r
}

/** Langage deviné du dernier rendu d'un bloc en mode auto (affiché dans le menu : « Auto (PowerShell) »). */
export const guessed = new WeakMap<PMNode, string | null>()
/**
 * Couleurs de chaque bloc, par nœud : ProseMirror réutilise les nœuds qui n'ont pas changé,
 * donc un bloc intact ne coûte rien, et la mémoire est rendue toute seule quand le nœud disparaît.
 */
const byNode = new WeakMap<PMNode, Span[]>()
/** Blocs colorés « au plus vite » pendant la frappe : vraie coloration (ou devinette) un peu après, au repos. */
const provisional = new WeakSet<PMNode>()
/** En dessous, la coloration pendant la frappe est immédiate (quelques ms) ; au-dessus, elle attend le repos. */
export const LIVE_MAX = 5_000
/** Délai de repos avant la vraie coloration. */
export const IDLE_MS = 500

function full(node: PMNode): Span[] {
  if (!hl) return [] // pas encore chargé : rien en mémoire, recoloré à l'arrivée (meta « loaded »)
  let spans = byNode.get(node)
  if (!spans) {
    const r = colorize(node.textContent, node.attrs.language)
    spans = r.spans
    byNode.set(node, spans)
    guessed.set(node, r.lang)
    provisional.delete(node)
  }
  return spans
}

/** Pendant la frappe : rien de coûteux. null = garder les couleurs d'avant (décalées) jusqu'au repos. */
function live(node: PMNode, old: PMNode | null): Span[] | null {
  const text = node.textContent
  if (langId(node.attrs.language)) {
    if (text.length <= LIVE_MAX) return full(node)
    provisional.add(node)
    return null
  }
  // auto : on garde le langage deviné avant la frappe, la devinette (qui essaie 10 langages) attend le repos
  const prev = old ? guessed.get(old) : undefined
  if (prev === undefined) return full(node) // bloc neuf (collé, chargé) : tout de suite
  guessed.set(node, prev)
  provisional.add(node)
  if (!prev || text.length > LIVE_MAX) return null
  const spans = colorize(text, prev).spans
  return spans
}

function decoFor(spans: Span[], pos: number) {
  return spans.map(([a, b, cls]) => Decoration.inline(pos + 1 + a, pos + 1 + b, { class: cls }))
}

function decorate(doc: PMNode, name: string): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== name) return true
    decos.push(...decoFor(full(node), pos))
    return false
  })
  return DecorationSet.create(doc, decos)
}

interface ColorState { set: DecorationSet; pending: boolean }

export const colorKey = new PluginKey<ColorState>('trame-code-colors')

/**
 * Plugin de couleurs. À chaque changement, seuls les blocs modifiés sont recolorés (les autres gardent leurs
 * décorations, simplement décalées) ; les gros blocs et la devinette du langage attendent 500 ms de repos.
 */
export function codeColors(name: string) {
  return new Plugin<ColorState>({
    key: colorKey,
    state: {
      init: (_, { doc }) => ({ set: decorate(doc, name), pending: false }),
      apply: (tr, old) => {
        // couleurs arrivées (chargement à la demande) : tout le document est coloré d'un coup
        if (tr.getMeta(colorKey) === 'loaded') return { set: decorate(tr.doc, name), pending: false }
        const idle = tr.getMeta(colorKey) === 'idle'
        if (!tr.docChanged && !idle) return old
        // un document sans bloc de code (avant comme après) ne coûte qu'un parcours rapide
        if (!idle && !hasCode(tr.doc, name) && !hasCode(tr.before, name)) return { set: old.set.map(tr.mapping, tr.doc), pending: false }
        let set = tr.docChanged ? old.set.map(tr.mapping, tr.doc) : old.set
        let pending = false
        const inv = tr.docChanged ? tr.mapping.invert() : null
        tr.doc.descendants((node, pos) => {
          if (node.type.name !== name) return true
          const end = pos + node.nodeSize - 1
          const replace = (spans: Span[]) => { set = set.remove(set.find(pos + 1, end)).add(tr.doc, decoFor(spans, pos)) }
          if (idle) { if (provisional.has(node)) replace(full(node)); return false }
          const done = byNode.get(node)
          if (done) {
            // bloc intact : ses couleurs ont suivi ; si elles ont disparu (annulation qui remet un ancien bloc), on les remet
            if (done.length && !set.find(pos + 1, end).length) replace(done)
          } else if (provisional.has(node)) pending = true
          else {
            const o = inv ? tr.before.nodeAt(inv.map(pos, 1)) : null
            const spans = live(node, o && o.type === node.type ? o : null)
            if (spans) replace(spans)
            if (provisional.has(node)) pending = true
          }
          return false
        })
        return { set, pending }
      },
    },
    props: { decorations: (state) => colorKey.getState(state)?.set },
    view: (v) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      // un bloc de code dans la note, couleurs pas encore là : on les charge, la vue se recolore à l'arrivée
      const need = (view: EditorView) => { if (!hl && hasCode(view.state.doc, name)) { waiting.add(view); void loadCodeColors() } }
      need(v)
      return {
        update(view) {
          need(view)
          if (!colorKey.getState(view.state)?.pending) return
          clearTimeout(timer)
          timer = setTimeout(() => { if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(colorKey, 'idle').setMeta('addToHistory', false)) }, IDLE_MS)
        },
        destroy() { clearTimeout(timer); waiting.delete(v) },
      }
    },
  })
}

function hasCode(doc: PMNode, name: string) {
  let found = false
  doc.descendants((n) => { if (found) return false; if (n.type.name === name) found = true; return !found && n.isBlock })
  return found
}

/** Copie un texte dans le presse-papiers (avec repli pour les vues web sans accès au presse-papiers). */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* repli */ }
  const ta = document.createElement('textarea')
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.append(ta); ta.select()
  const ok = (() => { try { return document.execCommand('copy') } catch { return false } })()
  ta.remove()
  return ok
}

/**
 * Vue d'un bloc de code dans l'éditeur : barre (langage, Copier) au-dessus du <pre>.
 * La barre n'est pas du contenu : ProseMirror l'ignore (pas de saisie, pas de sélection dedans).
 */
export { hasVariables }

export function codeBlockView(opts: { toast: (m: string) => void; toCommand?: () => ((code: string, update: (text: string, id: string) => void) => void) | null; generate?: () => ((code: string, prefs: VarPrefs, save: (p: VarPrefs) => void) => void) | null; ask?: (title: string, value: string) => Promise<string | null> }) {
  return ({ node, editor, getPos }: { node: PMNode; editor: { isEditable: boolean; view: import('@tiptap/pm/view').EditorView }; getPos: () => number | undefined }) => {
    let cur = node
    const dom = document.createElement('div')
    dom.className = 'codeblock'
    const bar = document.createElement('div')
    bar.className = 'cb-bar'
    bar.contentEditable = 'false'
    const sel = document.createElement('select')
    sel.className = 'cb-lang'
    sel.title = 'Langage (pour les couleurs)'
    sel.setAttribute('aria-label', 'Langage du bloc de code')
    const auto = document.createElement('option')
    auto.value = ''
    sel.append(auto)
    for (const [id, label] of LANGS) { const o = document.createElement('option'); o.value = id; o.textContent = label; sel.append(o) }
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = 'cb-copy'
    copy.textContent = '⧉ Copier'
    copy.title = 'Copier le code'
    const cmd = document.createElement('button')
    cmd.type = 'button'
    cmd.className = 'cb-cmd'
    cmd.textContent = '⚡ En commande'
    cmd.title = 'Faire de ce bloc une commande à variables (IP, interfaces, VLAN… à remplir)'
    // 0.3.10 : bloc avec des {variables} : « ▶ Générer » (remplir, puis copier la commande complète)
    const gen = document.createElement('button')
    gen.type = 'button'
    gen.className = 'cb-gen'
    gen.textContent = '▶ Générer'
    gen.title = 'Remplir les {variables} de cette commande, puis la copier complète'
    // 0.3.10 : faire d'un texte choisi dans le bloc une variable (sans taper d'accolades)
    const mkVar = document.createElement('button')
    mkVar.type = 'button'
    mkVar.className = 'cb-var'
    mkVar.textContent = '{ } Variable'
    mkVar.title = 'Sélectionne un texte de ce bloc (une IP, un nom…), puis clique : il devient une variable à remplir avec ▶ Générer'
    const prefs = () => readPrefs(cur.attrs.vars)
    const savePrefs = (p: VarPrefs) => {
      const pos = getPos()
      if (pos === undefined || !editor.isEditable) return
      const v = p.off.length || p.pick.length ? JSON.stringify(p) : null
      editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...cur.attrs, vars: v }))
    }
    const showCmd = () => {
      const vars = !!opts.generate?.() && hasVariablesWith(cur.textContent, prefs())
      gen.hidden = !vars
      mkVar.hidden = !opts.generate?.() || !editor.isEditable
      // une commande déjà à variables n'a plus besoin d'« En commande » dans la barre
      cmd.hidden = !opts.toCommand?.() || vars
    }
    bar.append(sel, gen, mkVar, cmd, copy)
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    pre.append(code)
    dom.append(bar, pre)

    const paint = () => {
      const id = langId(cur.attrs.language)
      const g = guessed.get(cur)
      const label = (x: string | null | undefined) => LANGS.find(([i]) => i === x)?.[1]
      auto.textContent = !id && g ? `Auto (${label(g) ?? g})` : 'Auto'
      sel.value = id ?? ''
      code.className = id ? 'language-' + id : ''
      pre.classList.toggle('pkeep', !!cur.attrs.keep)
    }
    paint()
    showCmd()

    gen.addEventListener('mousedown', (e) => e.preventDefault())
    gen.addEventListener('click', () => { const f = opts.generate?.(); if (!f) showCmd(); else if (hasSecret(cur)) void allow().then((ok) => { if (ok) f(cur.textContent, prefs(), savePrefs) }); else f(cur.textContent, prefs(), savePrefs) })
    mkVar.addEventListener('mousedown', (e) => e.preventDefault()) // garde la sélection dans le bloc
    mkVar.addEventListener('click', async () => {
      const pos = getPos()
      if (pos === undefined) return
      const { from, to } = editor.view.state.selection
      const start = pos + 1, end = pos + 1 + cur.content.size
      const text = from >= start && to <= end && to > from ? editor.view.state.doc.textBetween(from, to) : ''
      if (spotsOf(editor.view.state.doc).some((s) => s.from < to && s.to > from)) { opts.toast('Ce passage est flouté : une variable le montrerait en clair.'); return }
      if (!text.trim() || text.includes('\n')) { opts.toast('Sélectionne d’abord, dans ce bloc, le texte à remplir (une IP, un nom de serveur…), sur une seule ligne'); return }
      const name = (await opts.ask?.(`« ${text.length > 40 ? text.slice(0, 40) + '…' : text} » devient une variable. Son nom :`, suggestName(text)))?.trim()
      if (!name) return
      if (!/^[A-Za-zÀ-ÿ_][\wÀ-ÿ .-]{0,40}$/.test(name)) { opts.toast('Nom invalide : lettres, chiffres, espace, - et _ (commence par une lettre)'); return }
      const p = prefs()
      savePrefs({ off: p.off, pick: [...p.pick.filter((x) => x.text !== text), { text, name }] })
      opts.toast(`« ${name} » est une variable : ▶ Générer pour la remplir`)
      showCmd()
    })
    sel.addEventListener('change', () => {
      const pos = getPos()
      if (pos === undefined || !editor.isEditable) { paint(); return }
      const tr = editor.view.state.tr.setNodeMarkup(pos, undefined, { ...cur.attrs, language: sel.value || null })
      editor.view.dispatch(tr)
      editor.view.focus()
    })
    dom.addEventListener('mouseenter', showCmd) // module coupé ou rallumé entre-temps
    cmd.addEventListener('mousedown', (e) => e.preventDefault())
    cmd.addEventListener('click', () => {
      const f = opts.toCommand?.()
      if (!f) { showCmd(); return }
      if (!cur.textContent.trim()) { opts.toast('Le bloc est vide'); return }
      if (hasSecret(cur)) { opts.toast('Ce bloc a un passage flouté : une commande le montrerait en clair. Retire-le d’abord (ou remplace-le par une {variable}).'); return }
      const before = cur.textContent
      // 0.3.10 : la note prend la même forme que la commande (mêmes {variables}, ▶ Générer) ; Ctrl+Z pour revenir
      f(before, (text, id) => {
        const pos = getPos()
        if (pos === undefined || !editor.isEditable || cur.textContent !== before) return
        const tr = editor.view.state.tr
        if (text !== before) tr.replaceWith(pos + 1, pos + 1 + cur.content.size, text ? editor.view.state.schema.text(text) : [])
        tr.setNodeMarkup(pos, undefined, { ...cur.attrs, vars: null, cmd: id, cmdSum: textSum(text) })
        editor.view.dispatch(tr)
      })
    })
    copy.addEventListener('mousedown', (e) => e.preventDefault()) // garde la sélection et le focus dans la note
    copy.addEventListener('click', async () => {
      if (hasSecret(cur) && !(await allow())) return
      void copyText(cur.textContent).then((ok) => {
        opts.toast(ok ? 'Code copié' : 'Copie impossible : sélectionne le code puis Ctrl+C')
        if (ok) { copy.textContent = '✓ Copié'; setTimeout(() => { copy.textContent = '⧉ Copier' }, 1500) }
      })
    })

    return {
      dom,
      contentDOM: code,
      update(n: PMNode) {
        if (n.type !== cur.type) return false
        cur = n
        paint()
        showCmd()
        return true
      },
      // un clic, une touche dans la barre ne vont pas à l'éditeur
      stopEvent: (e: Event) => bar.contains(e.target as Node),
      ignoreMutation: (m: { target: Node; type: string }) => m.type !== 'selection' && bar.contains(m.target),
    }
  }
}
