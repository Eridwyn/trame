/**
 * Réglages d'apparence du graphe et valeurs par défaut des filtres : module léger, sans le dessin
 * (les réglages rangés dans le coffre en ont besoin sans charger tout le graphe).
 */
import type { Group, Filters } from './data'

export interface Look {
  groups: Group[]
  autoColor: boolean
  nodeSize: number
  linkWidth: number
  labels: 'zoom' | 'always' | 'hover' | 'never'
  arrows: boolean
  repel: number
  linkForce: number
  linkDist: number
  gravity: number
  clusters: boolean
}

export const DEFAULT_LOOK: Look = { groups: [], autoColor: true, nodeSize: 1, linkWidth: 1, labels: 'zoom', arrows: false, repel: 1, linkForce: 1, linkDist: 60, gravity: 0.5, clusters: false }

/** Couleurs des groupes automatiques (lisibles sur fond clair et sombre) ; la dernière = tags. */
export const PALETTE = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#8b5cf6', '#14b8a6', '#84cc16', '#f97316', '#a3a3a3']

export const DEFAULT_FILTERS: Filters = { search: '', folders: [], tags: [], orphans: true, showTags: false, attachments: false, equipment: false, depth: 0 }
