import type { JSONContent } from '@tiptap/core'

/** Une note telle qu'elle est stockée. Le contenu est le document Tiptap (JSON), jamais du HTML. */
export interface Note {
  id: string
  title: string
  folder: string
  doc: JSONContent
  created: number
  updated: number
  pinned: boolean
  /**
   * Heure du dernier rangement « discret » (dossier changé par « Ranger mes notes ») : `updated` reste
   * l'heure de la dernière modification du texte (affichée, ordre « Reprendre »), et ce champ dit à la
   * synchro et aux autres onglets que la note a changé.
   */
  moved?: number
  /** Date de mise à la corbeille (absent = note active). */
  trashed?: number
  /** Provenance : id de la note dans l'ancien carnet, pour pouvoir réimporter sans doublon. */
  legacyId?: string
  /** Date du dernier import depuis l'ancien carnet (pour savoir si la note a été modifiée depuis dans Trame). */
  imported?: number
  /** Provenance d'un import de dossier (« dossier:<chemin> »), pour réimporter sans doublon. */
  origin?: string
  /**
   * Import de dossier : fichiers repris dans cette note, « chemin|taille|date de modification »
   * (le fichier de la note et les images qu'elle montre, ou ceux d'une note « Images » / « Fichiers »).
   * Au réimport, seuls ceux-là sont sautés. Absent (import d'avant 0.3.8) : on se fie à `origin`.
   */
  parts?: string[]
  /** Modèle (note du dossier « Modèles ») : dossier où ranger les notes créées avec lui. */
  tplFolder?: string
  /** Modèle : titre des notes créées (avec ses champs, ex. « TP {sujet} · {date} »). Absent : le titre du modèle. */
  tplTitle?: string
}

/** Photo d'une note à un instant donné (historique des versions). */
export interface Version {
  noteId: string
  t: number
  title: string
  doc: JSONContent
  why: string
  /** Date d'enregistrement de la version, quand `t` est une heure plus ancienne (celle de la note sauvée). Absent : `t`. */
  saved?: number
}

export const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] }

export const uid = (): string =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
