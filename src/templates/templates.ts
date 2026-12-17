/**
 * Modèles de note.
 *
 * Un modèle est une note comme les autres, rangée dans le dossier « Modèles » (ou un de ses sous-dossiers) :
 * on le modifie avec tout l'éditeur (tableaux, dessins, images…). Trame en fournit quelques-uns tout prêts
 * (compte rendu de TP, fiche équipement, procédure, journal), qui ne deviennent des notes que si on les
 * personnalise.
 *
 * Champs à remplir : même syntaxe que les commandes à variables, dans le titre et le texte du modèle.
 *   {hôte}                  → champ libre
 *   {salle=B204}            → valeur par défaut
 *   {état=En cours|Fait}    → liste de choix
 *   {date} {heure} {jour} {semaine} {année} → remplis d'office (modifiables)
 * Un champ laissé vide reste tel quel dans la note ({hôte}) : on voit ce qu'il reste à compléter, et un texte
 * qui ressemble à un champ sans en être un (code PowerShell {Get-Item}) n'est jamais effacé.
 */
import type { JSONContent } from '@tiptap/core'
import type { Note } from '../model'
import { parseVars, type Variable } from '../modules/commandes'

export const TEMPLATE_DIR = 'Modèles'
/** « Modèles » et ses sous-dossiers (séparateur des sous-dossiers : « / »). */
export const isTemplateFolder = (f: string) => f === TEMPLATE_DIR || f.startsWith(TEMPLATE_DIR + ' / ')

export interface TemplateDef {
  /** « builtin:tp » pour ceux de Trame, sinon l'id de la note */
  id: string
  name: string
  icon: string
  /** titre de la note créée (peut contenir des champs) */
  title: string
  doc: JSONContent
  /** dossier où ranger les notes créées (vide : le dossier en cours) */
  folder?: string
  builtin?: boolean
  desc?: string
}

/** Les modèles de l'utilisateur : notes actives du dossier « Modèles ». */
export function userTemplates(notes: Note[]): TemplateDef[] {
  return notes.filter((n) => !n.trashed && isTemplateFolder(n.folder))
    .map((n) => ({ id: n.id, name: n.title || 'Sans titre', icon: '📋', title: n.tplTitle ?? n.title, doc: n.doc, folder: n.tplFolder || undefined }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
}

// ------------------------------------------------------------------ champs

const pad = (n: number) => String(n).padStart(2, '0')
/** Numéro de semaine ISO 8601. */
export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  return Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7)
}

/** Valeurs remplies d'office (modifiables dans la fenêtre). */
export function autoValues(d = new Date()): Record<string, string> {
  return {
    date: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`,
    'date-iso': `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    heure: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    jour: d.toLocaleDateString('fr-FR', { weekday: 'long' }),
    semaine: String(isoWeek(d)),
    'année': String(d.getFullYear()),
    annee: String(d.getFullYear()),
    mois: d.toLocaleDateString('fr-FR', { month: 'long' }),
    // titre de la note du jour, tel que la note du jour le cherche (« 2026-12-17 · jeudi 17 décembre »)
    'note-du-jour': `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} · ${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}`,
  }
}
export const AUTO = new Set(Object.keys(autoValues()))

/** Le modèle de la note du jour : celui de l'utilisateur nommé « Journal du jour », s'il existe. */
export const JOURNAL_TPL = 'journal du jour'

const VAR_RE = /\{\{|\}\}|\{([A-Za-zÀ-ÿ_][\wÀ-ÿ .-]*?)(?:=([^{}]*))?\}/g

/**
 * Dans un bloc de code, ce qui ressemble à du code n'est pas un champ (audit 0.3.0, M7 b) : `${HOSTNAME}`,
 * `%{x}`, `@{a}` (précédés de $ % @ #), une commande PowerShell `{Get-Item}`, une variable en capitales `{PATH}`.
 * Sauf si le même nom est aussi un champ hors du code (titre ou texte) : `hostname {hôte}` dans la config.
 */
const codeLike = (prev: string, name: string) => /[$%@#]/.test(prev) || /^[A-Z][a-z]+-[A-Z]/.test(name) || /^[A-Z0-9_]{2,}$/.test(name)

/** Suites de nœuds texte d'un document (un « {hô » en gras suivi de « te} » forme une seule suite). */
function runs(doc: JSONContent, f: (nodes: JSONContent[], code: boolean) => void, code = false) {
  const kids = doc.content
  if (!kids) return
  const inCode = code || doc.type === 'codeBlock'
  let run: JSONContent[] = []
  const end = () => { if (run.length) f(run, inCode); run = [] }
  for (const c of kids) {
    if (typeof c.text === 'string') run.push(c)
    else { end(); runs(c, f, inCode) }
  }
  end()
}

/** Textes où chercher les champs : hors code et dans le code (les nœuds atomiques n'ont pas de texte). */
function texts(doc: JSONContent): { plain: string[]; code: string[] } {
  const out = { plain: [] as string[], code: [] as string[] }
  runs(doc, (nodes, code) => (code ? out.code : out.plain).push(nodes.map((n) => n.text).join('')))
  return out
}

/** Noms (en minuscules) des champs écrits hors des blocs de code. */
const plainNames = (title: string, plain: string[]) => new Set(parseVars([title, ...plain].join('\n')).map((v) => v.name.toLowerCase()))

/** Texte de code où ce qui ressemble à du code est neutralisé ({{…}}), pour n'y trouver que les vrais champs. */
function codeFields(code: string, outside: Set<string>): string {
  return code.replace(VAR_RE, (all, name: string | undefined, _d: unknown, i: number) =>
    !name || outside.has(name.trim().toLowerCase()) || !codeLike(code[i - 1] ?? '', name.trim()) ? all : '{' + all + '}')
}

/** Champs d'un modèle, dans l'ordre d'apparition (titre d'abord). */
export function templateVars(t: Pick<TemplateDef, 'title' | 'doc'>): Variable[] {
  const { plain, code } = texts(t.doc)
  const outside = plainNames(t.title, plain)
  return parseVars([t.title, ...plain, ...code.map((c) => codeFields(c, outside))].join('\n'))
}

/** Valeur d'un champ : son nom exact, sinon sans tenir compte des majuscules ({Date} = {date}). */
function lookup(values: Record<string, string>): (name: string) => string | undefined {
  let lower: Map<string, string> | null = null
  return (name) => {
    const n = name.trim()
    if (values[n] !== undefined && values[n] !== '') return values[n]
    lower ??= new Map(Object.entries(values).filter(([, v]) => v !== '').map(([k, v]) => [k.toLowerCase(), v]))
    return lower.get(n.toLowerCase())
  }
}

/** Remplace les champs remplis ; un champ vide (ou inconnu) est laissé tel qu'il est écrit. */
export function fillText(s: string, values: Record<string, string>): string {
  const get = lookup(values)
  return s.replace(VAR_RE, (all, name?: string) => {
    if (!name) return all // {{ et }} restent tels quels dans une note
    return get(name) ?? all
  })
}

/** Copie du document avec les champs remplis (le modèle n'est pas touché). `title` : titre du modèle (ses champs comptent hors code). */
export function fillDoc(doc: JSONContent, values: Record<string, string>, title = ''): JSONContent {
  const get = lookup(values)
  const d = structuredClone(doc)
  const outside = plainNames(title, texts(d).plain)
  runs(d, (nodes, code) => {
    const full = nodes.map((n) => n.text as string).join('')
    const reps: { s: number; e: number; v: string }[] = []
    for (const m of full.matchAll(VAR_RE)) {
      if (!m[1]) continue
      const name = m[1].trim()
      if (code && !outside.has(name.toLowerCase()) && codeLike(full[m.index! - 1] ?? '', name)) continue
      const v = get(name)
      if (v !== undefined) reps.push({ s: m.index!, e: m.index! + m[0].length, v })
    }
    if (!reps.length) return
    // un champ coupé par une mise en forme : la valeur prend la mise en forme du début du champ
    let off = 0
    for (const n of nodes) {
      const a = off, b = off + (n.text as string).length
      off = b
      let out = '', cur = a
      for (const r of reps) {
        if (r.e <= a || r.s >= b) continue
        out += full.slice(cur, Math.max(r.s, a))
        if (r.s >= a) out += r.v
        cur = Math.min(r.e, b)
      }
      n.text = out + full.slice(cur, b)
    }
  })
  // jamais de nœud texte vide (interdit par l'éditeur)
  const prune = (n: JSONContent) => { if (n.content) { n.content = n.content.filter((x) => x.type !== 'text' || x.text); n.content.forEach(prune) } }
  prune(d)
  return d
}

/** Valeurs de départ de la fenêtre : remplies d'office, sinon valeur par défaut du champ. */
export function initialValues(vars: Variable[], now = new Date()): Record<string, string> {
  const auto = autoValues(now)
  const out: Record<string, string> = {}
  for (const v of vars) out[v.name] = v.def || auto[v.name.toLowerCase()] || ''
  return out
}

// ------------------------------------------------------------------ modèles fournis
const t = (text: string): JSONContent => ({ type: 'text', text })
const b = (text: string): JSONContent => ({ type: 'text', text, marks: [{ type: 'bold' }] })
/** Paragraphe ; une chaîne vide donne un paragraphe vide (un nœud texte vide est interdit). */
const p = (...c: (string | JSONContent)[]): JSONContent => {
  const k = c.filter((x) => x !== '').map((x) => typeof x === 'string' ? t(x) : x)
  return k.length ? { type: 'paragraph', content: k } : { type: 'paragraph' }
}
const hd = (level: number, text: string): JSONContent => ({ type: 'heading', attrs: { level }, content: [t(text)] })
const ul = (...items: string[]): JSONContent => ({ type: 'bulletList', content: items.map((x) => ({ type: 'listItem', content: [p(x)] })) })
const ol = (...items: string[]): JSONContent => ({ type: 'orderedList', attrs: { start: 1 }, content: items.map((x) => ({ type: 'listItem', content: [p(x)] })) })
const tasks = (...items: string[]): JSONContent => ({ type: 'taskList', content: items.map((x) => ({ type: 'taskItem', attrs: { checked: false }, content: [p(x)] })) })
const code = (language: string, text: string): JSONContent => ({ type: 'codeBlock', attrs: { language }, ...(text ? { content: [t(text)] } : {}) })
const callout = (kind: string, ...c: JSONContent[]): JSONContent => ({ type: 'callout', attrs: { kind }, content: c })
const cell = (s: string, head = false): JSONContent => ({ type: head ? 'tableHeader' : 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [s ? p(s) : p()] })
const table = (head: string[], rows: string[][]): JSONContent => ({
  type: 'table',
  content: [{ type: 'tableRow', content: head.map((x) => cell(x, true)) }, ...rows.map((r) => ({ type: 'tableRow', content: r.map((x) => cell(x)) }))],
})
const doc = (...c: JSONContent[]): JSONContent => ({ type: 'doc', content: c })

export const BUILTINS: TemplateDef[] = [
  {
    id: 'builtin:tp', name: 'Compte rendu de TP', icon: '🧪', builtin: true,
    desc: 'Objectif, matériel, étapes, résultats, problèmes rencontrés.',
    title: 'TP {sujet} · {date}',
    doc: doc(
      p(b('Date : '), t('{date}'), t('   '), b('Module : '), t('{module}')),
      hd(2, 'Objectif'), p('{objectif}'),
      hd(2, 'Matériel et logiciels'), ul('', ''),
      hd(2, 'Schéma / adressage'),
      table(['Équipement', 'Interface', 'Adresse IP', 'Masque', 'VLAN'], [['', '', '', '', ''], ['', '', '', '', '']]),
      hd(2, 'Étapes'), ol('', ''),
      hd(2, 'Vérifications'), code('bash', ''),
      hd(2, 'Résultats'), p(),
      hd(2, 'Problèmes rencontrés et solutions'), p(),
      hd(2, 'À retenir'), callout('ok', p()),
    ),
  },
  {
    id: 'builtin:equipement', name: 'Fiche équipement', icon: '🖧', builtin: true,
    desc: 'Identité, interfaces avec IP et VLAN, accès, configuration, historique.',
    title: '{hôte}',
    doc: doc(
      table(['Champ', 'Valeur'], [
        ['Nom d’hôte', '{hôte}'], ['Type', '{type=Switch|Routeur|Pare-feu|Serveur|Point d’accès|Poste}'], ['Modèle', '{modèle}'],
        ['N° de série', ''], ['Emplacement', '{emplacement}'], ['Système / version', ''], ['Mise en service', '{date}'],
      ]),
      hd(2, 'Interfaces'),
      table(['Interface', 'Adresse IP', 'Masque', 'VLAN', 'Relié à', 'Description'], [['{interface=GigabitEthernet0/1}', '{ip}', '{masque=255.255.255.0}', '{vlan}', '', ''], ['', '', '', '', '', '']]),
      hd(2, 'Accès'),
      ul('Administration : {accès=SSH|HTTPS|Console|RDP}', 'Compte : (dans le gestionnaire de mots de passe)'),
      hd(2, 'Configuration'), code('cisco', ''),
      hd(2, 'Historique'),
      table(['Date', 'Intervention', 'Par'], [['{date}', 'Mise en service', ''], ['', '', '']]),
    ),
  },
  {
    id: 'builtin:procedure', name: 'Procédure', icon: '📘', builtin: true,
    desc: 'But, prérequis, étapes numérotées, vérification, retour arrière.',
    title: 'Procédure : {sujet}',
    doc: doc(
      callout('info', p(b('But : '), t('{but}'))),
      p(b('Concerne : '), t('{concerne}'), t('   '), b('Mise à jour : '), t('{date}')),
      hd(2, 'Prérequis'), tasks('', ''),
      hd(2, 'Étapes'), ol('', '', ''),
      hd(2, 'Vérification'), p(),
      hd(2, 'En cas de problème / retour arrière'), callout('warn', p()),
    ),
  },
  {
    id: 'builtin:journal', name: 'Journal du jour', icon: '📅', builtin: true, folder: 'Journal',
    desc: 'Priorités, à faire, notes et bilan de la journée.',
    title: '{note-du-jour}',
    doc: doc(
      hd(2, 'Priorités'), tasks('', ''),
      hd(2, 'À faire'), tasks(''),
      hd(2, 'Notes'), p(),
      hd(2, 'Bilan'), p(),
    ),
  },
  {
    id: 'builtin:reunion', name: 'Réunion', icon: '👥', builtin: true,
    desc: 'Participants, ordre du jour, décisions, actions.',
    title: 'Réunion {sujet} · {date}',
    doc: doc(
      p(b('Date : '), t('{date} {heure}'), t('   '), b('Participants : '), t('{participants}')),
      hd(2, 'Ordre du jour'), ul(''),
      hd(2, 'Échanges'), p(),
      hd(2, 'Décisions'), ul(''),
      hd(2, 'Actions'), tasks(''),
    ),
  },
]

/**
 * Titre d'une note créée depuis un modèle : un champ laissé vide n'y reste pas en accolades (« {hôte} ») ;
 * il est retiré, et un titre qui n'a plus rien devient « Sans titre — Fiche équipement ».
 */
export function noteTitle(tpl: Pick<TemplateDef, 'title' | 'name'>, values: Record<string, string>): string {
  const t = fillText(tpl.title, values)
    .replace(VAR_RE, (all, name?: string) => (name ? '' : all))
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s·:,;–—-]+|[\s·:,;–—-]+$/g, '')
    .trim()
  return /[\p{L}\p{N}]/u.test(t) ? t : `Sans titre — ${tpl.name}`
}

/** Document d'une note créée depuis un modèle : ses champs remplis, sans jamais de document vide. */
export function instantiate(tpl: TemplateDef, values: Record<string, string>): { title: string; doc: JSONContent } {
  const title = noteTitle(tpl, values)
  const d = fillDoc(tpl.doc, values, tpl.title)
  if (!d.content?.length) d.content = [{ type: 'paragraph' }]
  return { title, doc: d }
}
