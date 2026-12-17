/**
 * Blocs de code colorés : PowerShell, Cisco IOS, bash, cmd, Python, SQL, YAML…
 * - la couleur vient de lowlight (highlight.js), langages choisis un par un (pas tout highlight.js) ;
 * - chaque bloc est recoloré seul (mémoire des blocs déjà colorés) : taper dans un bloc ne relit pas tous les autres ;
 * - en tête du bloc : le langage (choix « Auto » = deviné) et un bouton Copier.
 * Le schéma ne change pas (attribut `language` du bloc de code de Tiptap) : les notes déjà écrites restent lisibles partout.
 */
import { createLowlight } from 'lowlight'
import type { LanguageFn, HLJSApi, Mode } from 'highlight.js'
import bash from 'highlight.js/lib/languages/bash'
import powershell from 'highlight.js/lib/languages/powershell'
import dos from 'highlight.js/lib/languages/dos'
import python from 'highlight.js/lib/languages/python'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import json from 'highlight.js/lib/languages/json'
import yaml from 'highlight.js/lib/languages/yaml'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import sql from 'highlight.js/lib/languages/sql'
import ini from 'highlight.js/lib/languages/ini'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import nginx from 'highlight.js/lib/languages/nginx'
import apache from 'highlight.js/lib/languages/apache'
import php from 'highlight.js/lib/languages/php'
import plaintext from 'highlight.js/lib/languages/plaintext'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'

/** Cisco IOS / IOS-XE (et assez proche pour les commutateurs HP/Aruba) : invites, interfaces, adresses, « ! » de commentaire. */
export const ciscoIos: LanguageFn = (hljs: HLJSApi) => ({
  name: 'Cisco IOS',
  case_insensitive: true,
  keywords: {
    $pattern: '[a-z][a-z0-9-]*',
    keyword: 'interface router vlan hostname enable configure terminal no shutdown ip ipv6 address switchport mode access trunk allowed native encapsulation dot1q ' +
      'service password-encryption line vty console aux login local transport input output ssh telnet exit end write memory copy running-config startup-config ' +
      'show run banner motd username privilege secret password crypto key generate rsa domain-name domain-lookup access-list access-group permit deny ' +
      'standard extended nat inside outside overload pool ospf eigrp rip bgp network area default-gateway route description spanning-tree portfast bpduguard ' +
      'channel-group speed duplex dhcp excluded-address dns-server default-router lease version auto-summary passive-interface helper-address ' +
      'port-security maximum violation sticky mac-address vtp domain standby priority preempt track name do debug undebug reload erase clock ntp server logging snmp-server community',
    literal: 'any host eq gt lt established',
  },
  contains: [
    hljs.COMMENT(/!/, /$/),
    { className: 'meta', begin: /^[A-Za-z][\w.-]*(\([\w-]+\))?[#>]/ },
    { className: 'title', begin: /\b(?:fa|gi|te|twe|hu|fastethernet|gigabitethernet|tengigabitethernet|ethernet|eth|serial|se|vlan|loopback|lo|port-channel|po|tunnel)\s?\d+(?:\/\d+)*(?:\.\d+)?\b/i, relevance: 3 },
    { className: 'number', begin: /\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/, relevance: 0 },
    { className: 'number', begin: /\b(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}\b/i },
    { className: 'number', begin: /\b\d+\b/, relevance: 0 },
    hljs.QUOTE_STRING_MODE,
  ] as Mode[],
})

/** Langages proposés, dans l'ordre du menu. Le premier nom est celui enregistré dans la note. */
export const LANGS: [id: string, label: string, grammar: LanguageFn][] = [
  ['powershell', 'PowerShell', powershell],
  ['cisco', 'Cisco IOS', ciscoIos],
  ['bash', 'Bash / shell', bash],
  ['dos', 'Invite de commandes (cmd)', dos],
  ['python', 'Python', python],
  ['sql', 'SQL', sql],
  ['yaml', 'YAML', yaml],
  ['json', 'JSON', json],
  ['xml', 'HTML / XML', xml],
  ['css', 'CSS', css],
  ['javascript', 'JavaScript', javascript],
  ['typescript', 'TypeScript', typescript],
  ['php', 'PHP', php],
  ['ini', 'INI / conf', ini],
  ['nginx', 'Nginx', nginx],
  ['apache', 'Apache', apache],
  ['dockerfile', 'Dockerfile', dockerfile],
  ['plaintext', 'Texte brut', plaintext],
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

export const lowlight = createLowlight(Object.fromEntries(LANGS.map(([id, , g]) => [id, g])))

/** Nom de langage tel que la note le porte (`ps1`, `Cisco-IOS`…) → id du menu, ou null (inconnu ou vide = auto). */
export function langId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return NAME.get(raw.trim().toLowerCase()) ?? null
}

/** Au-delà, pas de couleur (un journal collé de plusieurs Mo ne doit pas ralentir la frappe). */
export const MAX_COLOR = 60_000
/** Au-delà, la devinette du langage (qui essaie tous les langages) est coupée : texte brut. */
export const MAX_AUTO = 8_000
/** Langages essayés en auto (les autres se trompent trop souvent sur une sortie de commande). */
const AUTO_SUBSET = ['powershell', 'cisco', 'bash', 'dos', 'python', 'sql', 'json', 'yaml', 'xml', 'javascript']

type Span = [from: number, to: number, cls: string]
interface Tree { type: string; value?: string; properties?: { className?: string[] }; children?: Tree[] }

function spansOf(nodes: Tree[], out: Span[] = [], pos = { at: 0 }, cls: string[] = []): Span[] {
  for (const n of nodes) {
    const c = n.properties?.className ? [...cls, ...n.properties.className] : cls
    if (n.type === 'text') {
      const len = n.value?.length ?? 0
      if (c.length && len) out.push([pos.at, pos.at + len, c.join(' ')])
      pos.at += len
    } else if (n.children) spansOf(n.children, out, pos, c)
  }
  return out
}

/** Couleurs d'un texte de code : liste de [début, fin, classes], et le langage retenu (deviné si auto). */
export function colorize(text: string, language: unknown): { spans: Span[]; lang: string | null } {
  if (!text || text.length > MAX_COLOR) return { spans: [], lang: null }
  const id = langId(language)
  if (id === 'plaintext') return { spans: [], lang: id }
  try {
    if (id) return { spans: spansOf(lowlight.highlight(id, text).children as Tree[]), lang: id }
    if (text.length > MAX_AUTO) return { spans: [], lang: null }
    const r = lowlight.highlightAuto(text, { subset: AUTO_SUBSET })
    const lang = (r.data?.language as string | undefined) ?? null
    // devinette peu sûre (quelques mots) : pas de couleurs au hasard sur une sortie de commande
    if (!lang || (r.data?.relevance ?? 0) < 5) return { spans: [], lang: null }
    return { spans: spansOf(r.children as Tree[]), lang }
  } catch { return { spans: [], lang: null } }
}

/** Mémoire des derniers blocs colorés (clé : langage + texte). */
const memo = new Map<string, { spans: Span[]; lang: string | null }>()
const MEMO_MAX = 300
export function colorizeCached(text: string, language: unknown) {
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

function decorate(doc: PMNode, name: string): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== name) return true
    const { spans, lang } = colorizeCached(node.textContent, node.attrs.language)
    guessed.set(node, lang)
    for (const [a, b, cls] of spans) decos.push(Decoration.inline(pos + 1 + a, pos + 1 + b, { class: cls }))
    return false
  })
  return DecorationSet.create(doc, decos)
}

export const colorKey = new PluginKey<DecorationSet>('trame-code-colors')

/** Plugin de couleurs : recalcule à chaque changement du document, mais chaque bloc inchangé sort de la mémoire. */
export function codeColors(name: string) {
  return new Plugin<DecorationSet>({
    key: colorKey,
    state: {
      init: (_, { doc }) => decorate(doc, name),
      apply: (tr, old) => {
        if (!tr.docChanged) return old
        // un document sans bloc de code (avant comme après) ne coûte qu'un parcours rapide
        if (!hasCode(tr.doc, name) && !hasCode(tr.before, name)) return old.map(tr.mapping, tr.doc)
        return decorate(tr.doc, name)
      },
    },
    props: { decorations: (state) => colorKey.getState(state) },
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
export function codeBlockView(opts: { toast: (m: string) => void }) {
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
    bar.append(sel, copy)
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
      sel.disabled = !editor.isEditable
    }
    paint()

    sel.addEventListener('change', () => {
      const pos = getPos()
      if (pos === undefined || !editor.isEditable) { paint(); return }
      const tr = editor.view.state.tr.setNodeMarkup(pos, undefined, { ...cur.attrs, language: sel.value || null })
      editor.view.dispatch(tr)
      editor.view.focus()
    })
    copy.addEventListener('mousedown', (e) => e.preventDefault()) // garde la sélection et le focus dans la note
    copy.addEventListener('click', () => {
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
        return true
      },
      // un clic, une touche dans la barre ne vont pas à l'éditeur
      stopEvent: (e: Event) => bar.contains(e.target as Node),
      ignoreMutation: (m: { target: Node; type: string }) => m.type !== 'selection' && bar.contains(m.target),
    }
  }
}
