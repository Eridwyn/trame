/** Adresses du partage pair à pair, fixées à la fabrication. */
export const RDV = (import.meta.env.VITE_RDV_URL as string | undefined) || 'https://trame-rdv.markchavatte.workers.dev'
/** Clé publique VAPID du point de rendez-vous (notifications « Prévenez-moi ») ; vide = bouton masqué. */
export const VAPID_PUBLIC = (import.meta.env.VITE_VAPID_PUBLIC as string | undefined) || 'BOh9g4195Qc6kfaylkn-Nj6uD92xGekifsw-DHQKbkhgnh1ELaquj1uG39KFEzWf4H3bPTnvh5__Rt83HR5vPuI'
