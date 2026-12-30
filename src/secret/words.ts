/** Ce qu'est une donnée confidentielle, et ce qu'on met à sa place quand elle ne doit pas sortir. */
import { fold } from '../editor/table/values'

/** barre pleine, toujours de la même longueur : elle ne dit rien de ce qu'elle remplace */
export const BAR = '██████'
export const MARK = 'secret'

const WORDS = /\b(mots? de passe|mdp|passwords?|passwd|passphrase|phrase de passe)\b/
const STARTS = /^(code (pin|secret|d'acces|porte|wi-?fi)|pin\/|cles? (wi-?fi|wpa\d?|psk|secretes?|privees?|api|d'api|de secours|de recuperation)|psk|api key|digicode)\b/
/** « Date du mot de passe », « Mdp changé ? » parlent d'un mot de passe, sans le contenir */
const ABOUT = /\?\s*$|\b(date|change[er]?s?|modifie|expir\w*|gestionnaire|politique|longueur|regles?|oublie|dernier|dernieres?|depuis)\b/
/** une colonne qui porte ce titre se floute toute seule */
export const isSecretTitle = (title: string) => { const t = fold(title); return (WORDS.test(t) || STARTS.test(t)) && !ABOUT.test(t) }
