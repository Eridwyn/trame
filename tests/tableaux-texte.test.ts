/** « Texte en tableau » : des notes prises à la volée, dans n'importe quel ordre. */
import { describe, expect, it } from 'vitest'
import { readAny } from '../src/editor/table/rough'

describe('texte en tableau', () => {
  it('une machine par ligne, dans le désordre', () => {
    const r = readAny('salle b204, tout est sur sw-b204\npc1 192.168.10.11/24 gi0/1 vlan 10 poste formateur\n- pc2 : v10, port fa0/2 ; 192.168.10.12 /24\nimp-b204 gi0/12 v20 192.168.20.50/24\npas fini')!
    expect(r.rows).toEqual([['Équipement', 'Adresse IP', 'Port SW-B204', 'VLAN', 'Notes'], ['PC1', '192.168.10.11/24', 'Gi0/1', '10', 'Poste formateur'], ['PC2', '192.168.10.12/24', 'Fa0/2', '10', ''], ['IMP-B204', '192.168.20.50/24', 'Gi0/12', '20', '']])
    expect(r.before).toEqual(['salle b204, tout est sur sw-b204', 'pas fini'])
  })
  it('ce qui n’est pas reconnu reste dans les notes : rien ne se perd', () => {
    const r = readAny('srv1 10.0.0.300 vlan 5000 gi0/1\nsrv2 10.0.0.2 deux cartes 10.0.0.3 gi0/2')!
    expect(r.rows[1].at(-1)).toMatch(/10\.0\.0\.300 vlan 5000/)
    expect(r.rows[2].at(-1)).toMatch(/Deux cartes 10\.0\.0\.3/)
  })
  it('des phrases, une seule ligne ou une liste de courses : rien', () => {
    expect(readAny('Hier le serveur 10.0.0.1 a redémarré.\nEnsuite on a changé la route vers 10.0.0.2.\nEt voilà.')).toBeNull()
    expect(readAny('pc1 10.0.0.1')).toBeNull()
    expect(readAny('du pain\ndu lait\ndes œufs')).toBeNull()
  })
  it('un collage déjà en colonnes passe par la lecture habituelle', () => expect(readAny('Nom;Prix\nA;3\nB;4')!.rows).toEqual([['Nom', 'Prix'], ['A', '3'], ['B', '4']]))
})
