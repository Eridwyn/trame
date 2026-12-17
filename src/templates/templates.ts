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

/** Textes où chercher les champs : titre, texte du document (code compris), sauf le contenu des nœuds atomiques. */
function texts(doc: JSONContent, out: string[] = []): string[] {
  if (typeof doc.text === 'string') out.push(doc.text)
  doc.content?.forEach((c) => texts(c, out))
  return out
}

/** Champs d'un modèle, dans l'ordre d'apparition (titre d'abord). */
export function templateVars(t: Pick<TemplateDef, 'title' | 'doc'>): Variable[] {
  return parseVars([t.title, ...texts(t.doc)].join('\n'))
}

const VAR_RE = /\{\{|\}\}|\{([A-Za-zÀ-ÿ_][\wÀ-ÿ .-]*?)(?:=([^{}]*))?\}/g
/** Remplace les champs remplis ; un champ vide (ou inconnu) est laissé tel qu'il est écrit. */
export function fillText(s: string, values: Record<string, string>): string {
  return s.replace(VAR_RE, (all, name?: string) => {
    if (!name) return all // {{ et }} restent tels quels dans une note
    const v = values[name.trim()]
    return v === undefined || v === '' ? all : v
  })
}

/** Copie du document avec les champs remplis (le modèle n'est pas touché). */
export function fillDoc(doc: JSONContent, values: Record<string, string>): JSONContent {
  const walk = (n: JSONContent): JSONContent => {
    const c: JSONContent = { ...n }
    if (typeof n.text === 'string') c.text = fillText(n.text, values)
    if (n.content) c.content = n.content.map(walk).filter((x) => x.type !== 'text' || x.text)
    return c
  }
  return walk(structuredClone(doc))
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

/** Document d'une note créée depuis un modèle : ses champs remplis, sans jamais de document vide. */
export function instantiate(tpl: TemplateDef, values: Record<string, string>): { title: string; doc: JSONContent } {
  const title = fillText(tpl.title, values).trim()
  const d = fillDoc(tpl.doc, values)
  if (!d.content?.length) d.content = [{ type: 'paragraph' }]
  return { title, doc: d }
}
