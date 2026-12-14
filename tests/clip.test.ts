import 'fake-indexeddb/auto'
import { describe, it, expect } from 'vitest'
import { clipHtml, absolutize, clean, bookmarklet, relayError, isBotWall, BOT_MSG } from '../src/clip/web'

const ARTICLE = `<!doctype html><html><head><title>Le VLAN expliqué | Blog Réseau</title><meta property="og:site_name" content="Blog Réseau"></head>
<body><nav><a href="/">Accueil</a> <a href="/contact">Contact</a> MENU MENU</nav>
<div class="pub">PUBLICITÉ achetez maintenant</div>
<article><h1>Le VLAN expliqué</h1><p class="auteur">Par Alice</p>
${'<p>Un VLAN découpe un switch en plusieurs réseaux logiques isolés. Les trames sont étiquetées avec 802.1Q sur les liens trunk entre commutateurs, ce qui permet de transporter plusieurs VLAN sur un même câble physique. </p>'.repeat(6)}
<p><img data-src="/img/schema.png" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Schéma"></p>
<p><a href="voisin.html" onclick="alert(1)">page voisine</a> <a href="javascript:alert(2)">piège</a></p>
<script>alert(3)</script><table><tr><th>VLAN</th><th>Nom</th></tr><tr><td>10</td><td>Admin</td></tr></table>
</article><footer>© 2026 footer liens</footer></body></html>`

const text = (d: unknown) => JSON.stringify(d)

describe('clipper web', () => {
  it('garde l’article, jette menus, pub, pied de page et scripts ; tableau gardé', async () => {
    const c = await clipHtml(ARTICLE, 'https://blog.exemple/cours/vlan.html', { getImage: async () => null })
    expect(c.title).toBe('Le VLAN expliqué')
    const t = text(c.doc)
    expect(t).toContain('802.1Q')
    expect(t).not.toMatch(/PUBLICITÉ|MENU MENU|footer liens|alert/)
    expect(t).toContain('"type":"table"')
    // en-tête : source + date
    expect(c.doc.content![0].type).toBe('callout')
    expect(t).toContain('https://blog.exemple/cours/vlan.html')
  })
  it('liens rendus absolus, javascript: retirés ; image paresseuse retrouvée et téléchargée', async () => {
    const asked: string[] = []
    const c = await clipHtml(ARTICLE, 'https://blog.exemple/cours/vlan.html', { getImage: async (u) => { asked.push(u); return new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }) } })
    expect(asked).toEqual(['https://blog.exemple/img/schema.png'])
    const t = text(c.doc)
    expect(t).toMatch(/"src":"asset:[0-9a-f]{40}"/)
    expect(t).toContain('https://blog.exemple/cours/voisin.html')
    expect(t).not.toContain('javascript:')
    expect(c.images).toEqual({ ok: 1, failed: 0 })
  })
  it('image impossible à récupérer : un lien, jamais une image chargée depuis Internet', async () => {
    const c = await clipHtml(ARTICLE, 'https://blog.exemple/a', { getImage: async () => null })
    expect(text(c.doc)).not.toMatch(/"type":"image"/)
    expect(text(c.doc)).toContain('🖼 image : Schéma')
    expect(c.images.failed).toBe(1)
  })
  it('seulement le passage sélectionné', async () => {
    const c = await clipHtml(ARTICLE, 'https://blog.exemple/a', { title: 'T', selection: '<p>juste <b>ça</b></p>' })
    const t = text(c.doc)
    expect(t).toContain('juste'); expect(t).not.toContain('802.1Q')
  })
  it('nettoyage et adresses', () => {
    const d = new DOMParser().parseFromString('<div><img srcset="a.png 1x, big.png 2x" src="data:image/gif;base64,x"><a href="#top">haut</a><p style="color:red" onmouseover="x()">t</p></div>', 'text/html')
    absolutize(d, 'https://s.ex/d/p')
    expect(d.querySelector('img')!.getAttribute('src')).toBe('https://s.ex/d/big.png')
    expect(d.querySelector('a')!.hasAttribute('href')).toBe(false)
    clean(d.body)
    expect(d.body.innerHTML).not.toMatch(/style|onmouseover/)
  })
  it('favori : un lien javascript: qui vise l’adresse de Trame', () => {
    const b = bookmarklet('http://localhost:5317')
    expect(b.startsWith('javascript:')).toBe(true)
    expect(decodeURIComponent(b)).toContain('"http://localhost:5317"')
    expect(decodeURIComponent(b)).toContain("trame:'clip'")
  })
})

import { readFileSync } from 'node:fs'
import { docxToDoc } from '../src/clip/docs'
import { generateHTML } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
describe('import Word et commentaires', () => {
  it('Word (.docx) → note modifiable : titre, gras, tableau', async () => {
    const f = readFileSync('e2e/test.docx')
    const r = await docxToDoc(new Blob([f]), 'proc.docx')
    expect(r.title).toBe('Procédure de sauvegarde')
    const t = JSON.stringify(r.doc)
    expect(t).toContain('"type":"heading"'); expect(t).toContain('"type":"bold"'); expect(t).toContain('"type":"table"'); expect(t).toContain('SRV-AD')
  })
  it('commentaire en marge : gardé dans le document et relu depuis le HTML', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'passage', marks: [{ type: 'comment', attrs: { text: 'à vérifier' } }] }] }] }
    const html = generateHTML(doc, schemaExtensions())
    expect(html).toContain('data-comment="à vérifier"')
    const back = generateJSON(html, schemaExtensions())
    expect(JSON.stringify(back)).toContain('"comment"')
  })
})
import { generateJSON } from '@tiptap/core'

const CF = `<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title><meta http-equiv="refresh" content="390"></head><body><div class="main-wrapper"><noscript>Enable JavaScript and cookies to continue</noscript></div><script>window._cf_chl_opt={cvId:'3'};</script><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script></body></html>`
describe('erreurs de capture', () => {
  it('protection anti-robot : message court, jamais le HTML', () => {
    expect(isBotWall(CF)).toBe(true)
    expect(isBotWall(ARTICLE)).toBe(false)
    const m = relayError(403, 'text/html; charset=UTF-8', CF)
    expect(m).toBe(BOT_MSG)
    expect(m).not.toContain('<')
    expect(relayError(429, 'text/html', '<html>trop</html>')).toBe(BOT_MSG)
  })
  it('autres erreurs : courtes et compréhensibles', () => {
    expect(relayError(404, 'text/html', '<html><body>' + 'x'.repeat(5000) + '</body></html>')).toMatch(/introuvable/)
    expect(relayError(500, 'text/html', '<html>' + 'x'.repeat(5000) + '</html>')).toBe('le site a répondu par une erreur (500)')
    expect(relayError(502, 'text/plain', 'Site injoignable : ENOTFOUND')).toMatch(/injoignable/)
    expect(relayError(403, 'text/plain', 'Relais réservé à Trame')).toBe('Relais réservé à Trame')
  })
})
describe('coller une page', () => {
  it('garde la mise en forme et les images d’un passage collé', async () => {
    const html = '<meta charset="utf-8"><!--StartFragment--><h2>Le routage</h2><p>Un <strong>routeur</strong> relie des réseaux.</p><ul><li>statique</li><li>dynamique</li></ul><img src="https://site.exemple/r.png" alt="schéma"><!--EndFragment-->'
    const asked: string[] = []
    const c = await clipHtml(html, 'about:blank', { title: '', selection: html, getImage: async (u) => { asked.push(u); return null } })
    const t = text(c.doc)
    expect(t).toContain('"type":"bold"')
    expect(t).toContain('"type":"bulletList"')
    expect(t).toContain('routeur')
    expect(asked).toEqual(['https://site.exemple/r.png'])
  })
})
