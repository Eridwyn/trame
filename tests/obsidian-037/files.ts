/** Coffres Obsidian importés par la 0.3.7 (notes figées dans notes.json, faites par le vrai folder.ts de v0.3.7). */
export const T0 = 1_700_000_000_000
const f = (rel: string, body: string, lastModified = T0) => ({ rel, file: new File([body], rel.split('/').pop()!, { lastModified }) })
export const vault037 = {
  // toutes les images montrées par les .md, sous leur nom : pas de note « Images »
  Vault: () => [
    f('Vault/Cours.md', '# Cours\n\n![[schema.png]]\n\n![[vlan.png]]\n'),
    f('Vault/TP.md', 'voir ![](attachments/capture%201.png)'),
    f('Vault/attachments/schema.png', 'P1'),
    f('Vault/attachments/vlan.png', 'P2'),
    f('Vault/attachments/capture 1.png', 'P3'),
  ],
  // une image montrée sous un autre nom (alt personnalisé) : Trame ne peut pas la reconnaître
  Vault2: () => [
    f('Vault2/Reseau.md', '![mon schéma](attachments/topo.png)\n\n![[plan.png]]\n'),
    f('Vault2/attachments/topo.png', 'T1'),
    f('Vault2/attachments/plan.png', 'T2'),
  ],
}
