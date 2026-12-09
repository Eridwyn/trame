/** Échantillons représentatifs de ce que contient l'ancien carnet (HTML produit par notesTSSR.html). */
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg'.padEnd(2000, 'A')
const SVG_INK = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><text x="5" y="20">R1</text><metadata>{"els":[]}</metadata></svg>')

export const RICH = `
<h1>Cours VLAN</h1>
<p style="text-align: justify;">Un <b>VLAN</b> permet de <i>segmenter</i> un réseau <u>physique</u> en plusieurs <s>réseaux</s> logiques.<br>Deuxième ligne.</p>
<p style="text-align: center;">Centré <span style="color: rgb(220, 38, 38);">rouge</span> et <span style="background-color: rgb(254, 240, 138);">surligné</span> et <mark>marqué</mark>.</p>
<div style="text-align: right;">Un div aligné à droite</div>
<h2>Tableau</h2>
<table><tbody>
<tr><th>VLAN</th><th colspan="2">Réseau / masque</th></tr>
<tr><td rowspan="2">10</td><td>192.168.10.0</td><td>/24</td></tr>
<tr><td style="background-color: rgb(220, 252, 231);">192.168.11.0</td><td class="nw">/24</td></tr>
</tbody></table>
<div class="callout info">💡 <b>Astuce :</b> le VLAN natif n'est pas tagué.</div>
<div class="callout warn"><p>Attention</p><p>deux paragraphes</p></div>
<ul class="checklist"><li class="checked">Créer les VLAN</li><li>Configurer le trunk</li></ul>
<ul><li>Puce 1<ul><li>Sous-puce</li></ul></li><li>Puce 2</li></ul>
<ol><li>Étape 1</li><li>Étape 2</li></ol>
<pre><code>switchport mode trunk
switchport trunk allowed vlan 10,20</code></pre>
<pre class="pkeep"><code>gardé</code></pre>
<blockquote>Citation</blockquote>
<p>Voir <a href="#note=abc%20123" data-nt="Ancien titre">Ancien titre</a> et <a href="https://cisco.com">le site Cisco</a>. Touche <kbd>Ctrl</kbd>, H<sub>2</sub>O, x<sup>2</sup>, <code>show vlan</code>.</p>
<figure><img src="${PNG}" alt="capture" class="center" style="width: 60%;"><figcaption>Légende de la capture</figcaption></figure>
<p><img src="${PNG}" alt="collée dans un paragraphe"></p>
<div class="imgrow rs-md center"><figure><img src="${PNG}"><figcaption>A</figcaption></figure><figure><img src="${PNG}"><figcaption>B</figcaption></figure></div>
<p><img class="ink" src="${SVG_INK}" alt="Dessin"></p>
<p><a class="yt" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ" contenteditable="false"><img src="https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg" alt=""><span class="play"><b>▶</b></span><span class="cap">▶ Vidéo YouTube — clic pour ouvrir</span></a></p>
<p>PDF : <a class="pdfatt" href="data:application/pdf;base64,${'JVBERi0xLjQK'.padEnd(2400, 'A')}" data-name="cours.pdf" contenteditable="false" title="Ouvrir le PDF d'origine">📎 cours.pdf <small>(12 Ko)</small></a></p>
<video src="data:video/mp4;base64,${'AAAA'.repeat(600)}" controls></video>
<details><summary>Détail repliable</summary>Contenu caché</details>
<hr>
<table class="inkplan"><tbody><tr><th>Équipement</th><th>IP</th></tr><tr><td>R1</td><td>10.0.0.1</td></tr></tbody></table>
<p><br></p>
`

export const backup = (notes: { id: string; title: string; html: string; folder?: string; updated?: number }[]) => ({
  version: 2,
  saved: Date.now(),
  folders: ['Général', 'Réseaux IP'],
  deleted: ['gone'],
  notes: [
    ...notes.map((n) => ({ created: 1, updated: n.updated ?? 1000, pinned: false, folder: 'Réseaux IP', ...n })),
    { id: 'gone', title: 'Supprimée', html: '<p>x</p>', folder: 'Général', created: 1, updated: 1, pinned: false },
  ],
})
