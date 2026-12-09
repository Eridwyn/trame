// Génère e2e/sample-backup.json à partir des échantillons de test (lancé à la main : npx vitest run e2e/make-sample.test.ts)
import { it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { RICH, backup } from '../tests/fixtures'
it('échantillon', () => {
  const b = backup([
    { id: 'abc 123', title: 'Routage statique', html: '<h2>Routes</h2><p>ip route 0.0.0.0 0.0.0.0 192.168.1.254</p>', updated: 2000 },
    { id: 'n1', title: 'Cours VLAN', html: RICH, updated: 3000 },
    { id: 'n2', title: 'Fiche incident', folder: 'Général', html: '<table><tbody><tr><th>N° ticket</th><td>INC-1</td></tr><tr><th>Priorité</th><td>P2</td></tr></tbody></table><p style="text-align: justify;">Texte justifié assez long pour voir que la justification fonctionne correctement sur plusieurs lignes de texte dans la nouvelle appli Trame, avec des mots de longueurs variées.</p>', updated: 1500 },
  ])
  writeFileSync('e2e/sample-backup.json', JSON.stringify(b))
})
