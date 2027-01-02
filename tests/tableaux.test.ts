import { describe, expect, test } from 'vitest'
import { dress, filterNote, gridOf, rolesOf, statesOf } from '../src/editor/table/dress'
import { readOptions, writeOptions } from '../src/editor/table/options'
import { compare, eur, fullDate, num, series, toDate, writeDate } from '../src/editor/table/values'
import { readTable, writeTabs } from '../src/editor/table/text'

const grid = (rows: string[][], header = true) => gridOf(rows.map((r, i) => r.map((text) => ({ text, head: header && !i, rows: 1, cols: 1, plain: true }))))
const roles = (rows: string[][], cls = 'tr2') => rolesOf(grid(rows), readOptions(cls))
const NOW = new Date(2026, 11, 29) // un mardi
const nb = (s: string) => s.replace(/\u00a0/g, ' ')

describe('ce que veut dire une colonne', () => {
  test('le titre règle la colonne, seulement si le contenu suit', () => {
    expect(roles([['Article', 'Prix', 'Qté', 'Livraison', 'Reçu'], ['Câble', '12,50 €', '4', '14/01/2027', 'x']])).toEqual([null, 'prix', 'qte', 'date', 'fait'])
    expect(roles([['Prix', 'Date'], ['voir devis', 'plus tard'], ['à discuter', 'un jour']])).toEqual([null, null])
  })
  test('« État » avec des pays reste du texte', () => {
    expect(roles([['État', 'Capitale'], ['France', 'Paris'], ['Italie', 'Rome']])).toEqual([null, null])
    expect(roles([['Tâche', 'État'], ['Peindre', 'En cours'], ['Percer', 'À voir']])).toEqual([null, 'etat'])
    expect(roles([['Tâche', 'État'], ['', '']])).toEqual([null, 'etat'])
  })
  test('colonnes d’un tableau ordinaire jamais prises pour autre chose', () => {
    expect(roles([['Jour', 'Commande', 'Contact'], ['Lundi', '', 'a@b.fr'], ['Mardi', '', 'c@d.fr']])).toEqual([null, null, null])
    expect(roles([['Élève', 'Note'], ['PT-2', '12'], ['PC-Maths', '15']])).toEqual([null, null])
  })
  test('réseau : noms de machines reconnus seulement avec une adresse, un port ou un VLAN', () => {
    expect(roles([['Nom', 'Adresse', 'VLAN'], ['SRV-1', '10.0.0.1/24', '10']])).toEqual(['nom', 'ip', 'vlan'])
  })
  test('choix à la main : il gagne, et « texte » n’est jamais redeviné', () => {
    const rows = [['Tâche', 'État'], ['Peindre', 'Fait']], o = readOptions('tr2')
    o.roles.set('etat', 'texte')
    expect(roles(rows, writeOptions(o)!)).toEqual([null, 'texte'])
    expect(dress(grid(rows), writeOptions(o)).cells[1][1]).toEqual({ cls: [], text: [], data: {} })
  })
  test('ancien tableau : rien n’est habillé', () => {
    const d = dress(grid([['Prix'], ['12'], ['13']]), null)
    expect(d.cells.flat().every((c) => !c.cls.length && !c.text.length && !c.hide)).toBe(true)
    expect(d.foot.total).toBeNull()
  })
})

describe('affichage', () => {
  test('prix, dates, cases, totaux', () => {
    const d = dress(grid([['Article', 'Prix', 'Qté', 'Pour le', 'Reçu'], ['A', '1150', '2', '28/12/2026', ''], ['B', '12,5 €', '4', '30/12/2026', 'x']]), 'tr2', Math.round(Date.UTC(2026, 11, 29) / 864e5))
    expect(nb(d.cells[1][1].data['data-alt'])).toBe('1 150 €')
    expect(d.cells[1][3].text).toContain('tr-late')
    expect(d.cells[2][3].text).not.toContain('tr-late')
    expect(d.cells[2][4].data['data-on']).toBe('1')
    expect(nb(d.foot.total!)).toBe('Total 2 350 €, quantités comprises')
    expect(d.foot.progress).toEqual({ label: 'Reçu : 1 sur 2', part: 0.5 })
  })
  test('filtre : lignes masquées, ligne vide toujours visible, total des lignes visibles', () => {
    const o = readOptions('tr2'); o.hidden.set('site', ['Lyon'])
    const d = dress(grid([['Site', 'Prix'], ['Lyon', '5 €'], ['Metz', '6 €'], ['Metz', '7 €'], ['', '']]), writeOptions(o))
    expect(d.off).toEqual([false, true, false, false, false])
    expect(nb(d.foot.total!)).toBe('Total 13 €')
    expect(filterNote(d.foot)).toBe('2 lignes sur 3')
  })
  test('états proposés dans leur ordre', () => {
    expect(statesOf(grid([['État'], ['Fait'], ['En attente'], ['À faire']]), 0)).toEqual(['À faire', 'En attente', 'En cours', 'Fait'])
    expect(statesOf(grid([['Status'], ['up'], ['down']]), 0)).toEqual(['up', 'down'])
  })
})

describe('valeurs', () => {
  test('nombres et dates', () => {
    expect([num('3 600 lumens'), num('1.150 €'), num('1.150,50'), num('12.5'), num('abc')]).toEqual([3600, 1150, 1150.5, 12.5, null])
    expect(nb(eur(1150.5))).toBe('1 150,50 €')
    const say = (x: string) => { const n = toDate(x, NOW); return n === null ? null : writeDate(n) }
    expect(['demain', 'vendredi', 'mardi', '14/1', '14 janvier', '1er mars 2027', 'dans 2 semaines', '31/2', 'peut-être'].map(say)).toEqual(['30/12/2026', '01/01/2027', '05/01/2027', '14/01/2027', '14/01/2027', '01/03/2027', '12/01/2027', null, null])
    // un mot qui dépend du jour où on le lit n'est jamais une date sûre
    expect([fullDate('demain'), fullDate('14/1')]).toEqual([null, null])
  })
  const run = (list: string[], n = 2, title = '') => { const s = series(list, title); return Array.from({ length: n }, (_, k) => s.at(k)) }
  test('suites', () => {
    expect(run(['192.168.1.10'])).toEqual(['192.168.1.11', '192.168.1.12'])
    expect(run(['192.168.1.253/24'])).toEqual(['192.168.1.254/24', null])
    expect(run(['10.0.10.0/24'])).toEqual(['10.0.11.0/24', '10.0.12.0/24'])
    expect(run(['PC-09'])).toEqual(['PC-10', 'PC-11'])
    expect(run(['Gi0/1', 'Gi0/3'])).toEqual(['Gi0/5', 'Gi0/7'])
    expect(run(['10'], 2, 'VLAN')).toEqual(['20', '30'])
    expect(run(['30/12/2026'])).toEqual(['31/12/2026', '01/01/2027'])
    expect(run(['Lyon', 'Metz'], 3)).toEqual(['Lyon', 'Metz', 'Lyon'])
  })
  test('tri naturel', () => {
    expect(['PC10', 'PC2', 'PC1'].sort(compare)).toEqual(['PC1', 'PC2', 'PC10'])
    expect(['10.0.0.10', '10.0.0.9', '9.0.0.1'].sort(compare)).toEqual(['9.0.0.1', '10.0.0.9', '10.0.0.10'])
    expect(['02/01/2027', '30/12/2026'].sort(compare)).toEqual(['30/12/2026', '02/01/2027'])
  })
})

describe('texte collé', () => {
  const rows = (x: string) => readTable(x)?.rows ?? null
  test('Excel, CSV, Markdown', () => {
    expect(rows('A\tB\n1\t"deux\nlignes"\n')).toEqual([['A', 'B'], ['1', 'deux\nlignes']])
    expect(rows('nom;prix\ncâble;12')).toEqual([['nom', 'prix'], ['câble', '12']])
    expect(rows('| a | b |\n|---|---|\n| 1 | 2 |')).toEqual([['a', 'b'], ['1', '2']])
    expect(rows(writeTabs([['a "b"', 'c\nd'], ['e', 'f']]))).toEqual([['a "b"', 'c\nd'], ['e', 'f']])
    expect(rows('"Bonjour" dit-il\tA\nb\t"c"')).toEqual([['"Bonjour" dit-il', 'A'], ['b', 'c']])
    expect(rows('| a | b |\n|--|--|\n| - | - |')).toEqual([['a', 'b'], ['-', '-']])
  })
  test('sorties de console', () => {
    expect(rows('SW1#show ip int brief\nInterface       IP-Address      Status   Protocol\nVlan1           10.0.0.1        up       up\nGi0/1           unassigned      down     down')).toEqual([['Interface', 'IP-Address', 'Status', 'Protocol'], ['Vlan1', '10.0.0.1', 'up', 'up'], ['Gi0/1', 'unassigned', 'down', 'down']])
    expect(rows('   Adresse IPv4. . . . . . . : 192.168.1.5\n   Masque de sous-réseau. . : 255.255.255.0')).toEqual([['Réglage', 'Valeur'], ['Adresse IPv4', '192.168.1.5'], ['Masque de sous-réseau', '255.255.255.0']])
  })
  test('rien de ce qui est collé ne disparaît', () => {
    const r = readTable('Voici la sortie :\nInterface       Status\nVlan1           up\nGi0/1           down\nSW1#show version\nCisco IOS')!
    expect([r.before, r.rows.length, r.after]).toEqual([['Voici la sortie :'], 3, ['SW1#show version', 'Cisco IOS']])
    expect(readTable('Configuration IP de Windows\n\nCarte Ethernet Ethernet0 :\n   Adresse IPv4. . . . : 192.168.1.5\n   Serveurs DNS. . . . : 1.1.1.1\n                         8.8.4.4\n   Bail. . . . : 3 jours')).toEqual({ before: ['Configuration IP de Windows'], after: [], rows: [['Réglage', 'Valeur'], ['Carte Ethernet Ethernet0 :', ''], ['Adresse IPv4', '192.168.1.5'], ['Serveurs DNS', '1.1.1.1\n8.8.4.4'], ['Bail', '3 jours']] })
  })
  test('texte ordinaire et code : laissés tranquilles', () => {
    for (const x of ['une ligne', 'Bonjour,\nvoici le compte rendu.\nÀ demain.', 'let a = 1;\nlet b = 2;', 'if (x) {\n\treturn 1\n}', 'interface Gi0/1\n switchport mode access\n switchport access vlan 10', 'Nom : Karim\nRôle : réseau', 'def f():\n    x = 1    # un\n    return x', '- lait  frais\n- pain\n- œufs',
      'Il pleut ; je reste.\nIl fait beau ; je sors.', 'Nom :\tKarim', 'int a;\t// x\nint b;\t// y', 'Il pleut.  Je reste.\nIl vente.  Je sors.\nIl neige.  Je lis.']) expect(readTable(x), x).toBeNull()
  })
  test('dans un tableau, seules les tabulations répartissent', () => {
    expect(readTable('a;b\nc;d', true)).toBeNull()
    expect(readTable('zz\tyy', true)?.rows).toEqual([['zz', 'yy']])
  })
})

describe('montants et dates lus sans se tromper', () => {
  const foot = (rows: string[][]) => nb(dress(grid(rows), 'tr2', 20000).foot.total ?? '')
  const shown = (v: string) => nb(dress(grid([['Prix'], [v]]), 'tr2', 20000).cells[1][0].data['data-alt'] ?? v)
  test('décimales, milliers, écritures étrangères', () => {
    expect([shown('0.125'), shown('0,1952 €'), shown('1.150,00'), shown('1 150'), shown('1,150.00'), shown('12 14')]).toEqual(['0,125 €', '0,1952 €', '1 150 €', '1 150 €', '1,150.00', '12 14'])
  })
  test('total : une ligne « Total » ne compte pas deux fois, ce qui n’est pas compté est dit', () => {
    expect(foot([['Article', 'Prix'], ['A', '500'], ['B', '600'], ['Total', '1100']])).toBe('Total 1 100 €')
    expect(foot([['Article', 'Prix'], ['A', '10 €'], ['B', '20 €'], ['C', '30 $']])).toBe('Total 30 € (1 ligne non comptée)')
    expect(foot([['Article', 'Prix', 'Qté'], ['A', '10', '2'], ['B', '5', ''], ['C', '7', '1'], ['D', '9', 'deux']])).toBe('Total 32 €, quantités comprises (1 ligne non comptée)')
  })
  test('pas d’euros sur des heures, des points ou des dollars', () => {
    for (const t of ['Prix ($)', 'Budget (h)', 'Total heures', 'Dépense (kcal)', 'Total']) expect(roles([['Nom', t], ['A', '12'], ['B', '30']])[1], t).toBeNull()
    expect(roles([['Nom', 'Prix (kg)', 'Total'], ['A', '12', '3 €']])[2]).toBe('prix')
    expect(roles([['Nom', 'Prix au kg'], ['A', '12']])[1]).toBe('prix')
  })
  test('dates : siècle, heures, années impossibles', () => {
    expect(writeDate(fullDate('14/03/85')!)).toBe('14/03/1985')
    expect(writeDate(fullDate('14/03/27')!)).toBe('14/03/2027')
    expect(fullDate('01/01/0050')).toBeNull()
    expect([toDate('8.10', NOW), toDate('9-11', NOW)]).toEqual([null, null])
    expect(writeDate(toDate('14/1', NOW)!)).toBe('14/01/2027')
  })
  test('colonnes ordinaires jamais prises pour autre chose', () => {
    expect(roles([['Lu', 'Ma', 'Me'], ['', '', '']])).toEqual([null, null, null])
    expect(roles([['Livre', 'Contact'], ['', 'Au guichet']])).toEqual([null, null])
    expect(roles([['Logiciel', 'Version'], ['Trame', '1.2.3.4']])).toEqual([null, null])
  })
  test('une très longue suite de lettres ne fige rien', () => {
    const t = performance.now()
    roles([['Clé'], ['aB3'.repeat(40000) + '==']])
    expect(performance.now() - t).toBeLessThan(500)
  })
  test('un prix seul se recopie, une suite sans valeur possible ne vide rien', () => {
    expect([series(['12,50 €']).same, series(['PC-01']).same, series(['3', '2']).at(2)]).toEqual([true, false, null])
  })
})
