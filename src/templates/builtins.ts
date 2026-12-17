/**
 * Modèles fournis par Trame (compte rendu de TP, fiche équipement, procédure, journal, réunion).
 * À part de templates.ts : ils ne sont chargés qu'avec la fenêtre des modèles, pas au démarrage.
 */
import type { JSONContent } from '@tiptap/core'
import type { TemplateDef } from './templates'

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
