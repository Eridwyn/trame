/** Failles trouvées par l'audit du 16/12 (v0.2.15) : un lien piégé ne doit jamais rien exécuter. */
import { describe, it, expect } from 'vitest'
import { cleanHtml, safeUrl } from '../src/sanitize'
import { sanitize } from '../src/editor/views'
import { ytUrl } from '../src/editor/views'
import { clean } from '../src/clip/web'

const PIEGES = [
  '<a href="java&#9;script:alert(1)">a</a>',
  '<a href="java&#10;script:alert(1)">a</a>',
  '<a href=" &#14; javascript:alert(1)">a</a>',
  '<a href="JaVaScRiPt:alert(1)">a</a>',
  '<a href="vbscript:msgbox(1)">a</a>',
  '<a href="data:text/html,<script>alert(1)</script>">a</a>',
  '<img src=x onerror="alert(1)">',
  '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
  '<svg><a><animate attributeName="href" values="javascript:alert(1)"/><text>x</text></a></svg>',
  '<details open ontoggle="alert(1)">x</details>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<form action="javascript:alert(1)"><button>x</button></form>',
  '<style>@import url(https://pisteur.example/x.css)</style>',
  '<p style="background:url(https://pisteur.example/x.gif)">x</p>',
  '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
]

describe('nettoyeur HTML', () => {
  for (const p of PIEGES) {
    it(`neutralise ${p.slice(0, 60)}`, () => {
      const out = cleanHtml(p)
      expect(out).not.toMatch(/javascript|vbscript|onerror|ontoggle|<script|<iframe|srcdoc|data:text|pisteur|<animate|http-equiv/i)
      expect(sanitize(p)).toBe(cleanHtml(p, { forbidTags: RAW_FORBID })) // le bloc « HTML brut » passe par le même nettoyeur (sans MathML ni SVG)
      const box = document.createElement('div'); box.innerHTML = p; clean(box)
      expect(box.innerHTML).not.toMatch(/javascript|vbscript|onerror|ontoggle|<script|<iframe|srcdoc|data:text|pisteur/i)
    })
  }
  it('garde le contenu normal : liens web, images, ancres, fichiers du coffre', () => {
    const ok = '<p>Voir <a href="https://exemple.fr/doc">la doc</a> et <a href="#plan">le plan</a></p><img src="asset:abc"><img src="data:image/png;base64,AAAA">'
    const out = cleanHtml(ok)
    for (const x of ['https://exemple.fr/doc', '#plan', 'asset:abc', 'data:image/png;base64,AAAA']) expect(out).toContain(x)
  })
  it('safeUrl : liste blanche de schémas', () => {
    expect(safeUrl('https://a.b')).toBeTruthy()
    expect(safeUrl('mailto:x@y.z')).toBeTruthy()
    expect(safeUrl('java\tscript:alert(1)')).toBeNull()
    expect(safeUrl('\u0001javascript:alert(1)')).toBeNull()
    expect(safeUrl('file:///C:/Windows/system32/calc.exe')).toBeNull()
  })
})

describe('vidéos YouTube', () => {
  it('l’adresse est reconstruite depuis l’identifiant ; javascript: refusé', () => {
    expect(ytUrl('javascript:alert(1)')).toBeNull()
    expect(ytUrl('javascript:alert(1)//?v=dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(ytUrl('https://youtu.be/dQw4w9WgXcQ?t=90')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90')
  })
})

// ---------------------------------------------------------------- audit du 16/12 (v0.2.17)
import { cleanStyle, cleanFragment, cleanPage, heldImages, RAW_FORBID } from '../src/sanitize'
import { rawNodes } from '../src/editor/views'
import { generateHTML, type JSONContent } from '@tiptap/core'
import { schemaExtensions } from '../src/editor/schema'
import { noteBodyNode } from '../src/share/render'
import { routeExternalLinks } from '../src/platform/desktop'
import { typeForName, safeType } from '../src/store/assets'
import { safeIds, webImagesToLinks, makePackage, readPackage } from '../src/share/package'
import { inflate, deflate, CorruptError } from '../src/crypto/envelope'
import type { Note } from '../src/model'

/** Charges utiles du rapport : mXSS (contenu qui change de sens à la 2ᵉ analyse) et redirection. */
const MXSS = [
  '<math><mtext><table><mglyph><xmp><img src=x onerror=alert(1)></xmp>',
  '<math><mtext><table><mglyph><xmp><meta http-equiv="refresh" content="0;url=https://evil.test/faux-verrou"></xmp>',
  '<math><mtext><table><mglyph><noembed><img src=x onerror=alert(1)></noembed>',
  '<math><mtext><table><mglyph><noframes><img src=x onerror=alert(1)></noframes>',
  '<math><mtext><table><mglyph><plaintext><img src=x onerror=alert(1)>',
  '<meta http-equiv="refresh" content="0;url=https://evil.test/faux-verrou">',
  '<svg><style><img src=x onerror=alert(1)></style></svg>',
]
const DANGER = /<(meta|xmp|noembed|noframes|plaintext|mglyph|malignmark|math|svg|base|link)\b|onerror|http-equiv/i

describe('styles en liste blanche', () => {
  it('garde l’apparence des notes', () => {
    const ok = 'color: rgb(220, 38, 38); background-color: #fef08a; font-size: 14px; font-weight: bold; font-style: italic; text-decoration: underline; text-align: center; line-height: 1.5; border: 1px solid #ccc; margin: 4px 0; padding: 2px 6px; width: 60%; display: inline-block; vertical-align: top; white-space: nowrap; font-family: "Segoe UI", sans-serif'
    expect(cleanStyle(ok).split('; ').length).toBe(ok.split('; ').length)
  })
  it('retire ce qui sort du cadre ou charge quelque chose', () => {
    for (const bad of ['position:fixed', 'position:absolute', 'inset:0', 'top:0', 'left:0', 'z-index:2147483647', 'transform:scale(9)', 'pointer-events:none', 'opacity:0', 'opacity:0.05',
      'background:url(https://evil.test/t.png)', 'background:u\\rl(https://evil.test/t.png)', "background-image:image-set('https://evil.test/t.png' 1x)", 'background:u/**/rl(https://evil.test/t)',
      'width:expression(alert(1))', '@import "x"', 'margin-top:-2000px', 'cursor:url(https://evil.test/c), auto', 'content:"x"', 'behavior:url(x.htc)']) {
      expect(cleanStyle(bad), bad).toBe('')
    }
    expect(cleanStyle('position:fixed;inset:0;color:red')).toBe('color: red')
  })
  it('le lien invisible posé sur toute l’appli perd sa position', () => {
    const f = cleanFragment('<a href="https://evil.test/faux-verrou" style="position:fixed;inset:0;z-index:2147483647;opacity:0">.</a>')
    const a = f.querySelector('a')!
    expect(a.getAttribute('style')).toBeNull()
  })
  it('attributs des nœuds recopiés dans style (largeur, fond de cellule, alignement) : filtrés', () => {
    const cell = (attrs: Record<string, string>, text: string, marks: { type: string; attrs: Record<string, string> }[]): JSONContent =>
      ({ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs, content: [{ type: 'paragraph', content: [{ type: 'text', text, marks }] }] }] }] })
    const doc = {
      type: 'doc', content: [
        { type: 'image', attrs: { src: 'asset:abc', width: 'red;background-image:url(https://evil.test/t)' } },
        { type: 'video', attrs: { src: 'asset:v', width: '1px;position:fixed;inset:0' } },
        cell({ background: 'red;background-image:url(https://evil.test/t)', valign: 'top;position:fixed' }, 'x', [{ type: 'textStyle', attrs: { color: 'url(https://evil.test/c)' } }, { type: 'highlight', attrs: { color: 'u\\rl(https://evil.test/h)' } }]),
        { type: 'image', attrs: { src: 'asset:ok', width: '60%' } },
        cell({ background: 'rgb(220, 252, 231)', valign: 'middle' }, 'y', [{ type: 'textStyle', attrs: { color: '#dc2626' } }]),
      ],
    }
    const html = generateHTML(doc, schemaExtensions())
    expect(html).not.toMatch(/style="[^"]*(evil|position|url\(|\\)/) // (data-color reste un simple attribut de données)
    for (const x of ['width:60%', 'background-color:rgb(220, 252, 231)', 'vertical-align:middle', '#dc2626']) expect(html.replace(/\s/g, '')).toContain(x.replace(/\s/g, ''))
  })
})

describe('mXSS : les nœuds nettoyés sont insérés tels quels', () => {
  for (const p of MXSS) {
    it(`bloc brut : ${p.slice(0, 70)}`, () => {
      const box = document.createElement('div')
      box.append(rawNodes(p))
      expect(box.innerHTML).not.toMatch(DANGER)
      // même réanalysé (page exportée), rien ne réapparaît : les éléments piégés sont partis
      const again = document.createElement('div'); again.innerHTML = box.innerHTML
      expect(again.querySelector('meta, img[onerror], math, svg, xmp')).toBeNull()
    })
    it(`aperçu de l’explorateur : ${p.slice(0, 60)}`, () => {
      const node = noteBodyNode({ type: 'doc', content: [{ type: 'rawHtml', attrs: { html: p } }] }, new Set())
      expect(node.innerHTML).not.toMatch(DANGER)
      expect((node.querySelector('div.raw') as HTMLElement | null)?.style.contain).toBe('paint')
    })
  }
  it('MathML et SVG retirés des blocs bruts, pas du reste', () => {
    expect(RAW_FORBID).toEqual(expect.arrayContaining(['math', 'svg']))
  })
})

describe('liens dans un bloc « HTML brut » (shadow DOM)', () => {
  it('composedPath : le lien est vu et part dans le navigateur, jamais dans la fenêtre', async () => {
    const opened: string[] = []
    ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke: async (cmd: string, a: { url: string }) => { if (cmd === 'lien_ouvrir') opened.push(a.url) }, transformCallback: () => 0 }
    const before = window.open
    routeExternalLinks(window)
    const host = document.createElement('div'); document.body.append(host)
    const root = host.attachShadow({ mode: 'open' })
    root.append(rawNodes('<p>x <a id="l" href="https://exemple.fr/page">lien</a></p>'))
    const e = new MouseEvent('click', { bubbles: true, cancelable: true, composed: true })
    root.getElementById('l')!.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    await new Promise((r) => setTimeout(r, 50))
    expect(opened).toContain('https://exemple.fr/page')
    window.open = before
    host.remove()
  })
})

describe('pièces jointes : type imposé', () => {
  it('selon l’extension ; sinon téléchargement (octet-stream)', () => {
    expect(typeForName('cours.pdf')).toBe('application/pdf')
    expect(typeForName('photo.JPG')).toBe('image/jpeg')
    expect(typeForName('notes.txt')).toMatch(/^text\/plain/)
    expect(typeForName('page.html')).toBe('application/octet-stream')
    expect(typeForName('sans-extension')).toBe('application/octet-stream')
    expect(safeType('text/html')).toBe('application/octet-stream')
    expect(safeType('image/png')).toBe('image/png')
    expect(safeType('application/pdf')).toBe('application/pdf')
  })
})

describe('lire.html : images du web au clic', () => {
  const page = '<body><img src="https://ailleurs.test/a.png" alt="Plan"><p><a href="https://site.test/">x<img src=" HTTPS://Ailleurs.test/b.png"></a></p><img src="http://vieux.test/c.png"><img src="data:image/png;base64,AAAA"><video poster="https://ailleurs.test/v.png"></video><p>&lt;a class="web-img"</p></body>'
  const dom = (s: string) => new DOMParser().parseFromString(s, 'text/html')
  it('retenues par défaut : plus aucune image d’un autre site, et la page interdit d’en charger', () => {
    const out = cleanPage(page), d = dom(out)
    expect([...d.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['data:image/png;base64,AAAA'])
    expect(d.querySelector('meta[http-equiv]')!.getAttribute('content')).toContain('img-src data:;')
    expect(heldImages(out)).toBe(2) // la troisième est en http : jamais affichée ici, et le texte qui ressemble à une carte ne compte pas
    const card = d.querySelector<HTMLAnchorElement>('a.web-img')!
    expect(card.textContent).toContain('Plan : image gardée sur ailleurs.test')
    expect([card.getAttribute('href'), card.target, card.rel]).toEqual(['https://ailleurs.test/a.png', '_blank', 'noopener noreferrer'])
    expect(d.querySelector('p > a')!.getAttribute('href')).toBe('https://site.test/') // image dans un lien : le lien reste entier
    expect(d.querySelector('p > a > span.web-img')).not.toBeNull()
  })
  it('à la demande : celles en https seulement', () => {
    const out = cleanPage(page, true), d = dom(out)
    expect(d.querySelectorAll('img').length).toBe(3)
    expect(heldImages(out)).toBe(0)
    expect(d.querySelector('a.web-img.seule')!.textContent).toContain('vieux.test')
    expect(d.querySelector('meta[http-equiv]')!.getAttribute('content')).toContain('img-src data: https:;')
  })
})

describe('lire.html : page reçue reconstruite', () => {
  it('sans meta refresh ni script, styles sans adresse gardés, notre CSP', () => {
    const page = '<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=https://evil.test/x"><title>Mes notes</title><style>.a{color:red}</style><style>body{background:url(https://evil.test/t)}</style></head><body><p class="a">ok</p><script>alert(1)</script><math><mtext><table><mglyph><xmp><meta http-equiv="refresh" content="0;url=https://evil.test/y"></xmp></body></html>'
    const out = cleanPage(page)
    expect(out).not.toMatch(/evil|<script|refresh|<math|<xmp/i)
    expect(out).toContain('.a{color:red}')
    expect(out).toContain('<title>Mes notes</title>')
    expect(out).toContain("default-src 'none'")
    expect(out).toContain('<p class="a">ok</p>')
  })
})

describe('partage reçu', () => {
  const note = (id: string, doc: Note['doc']): Note => ({ id, title: 't', folder: 'f', doc, created: 1, updated: 1, pinned: false })
  it('identifiant hors [\\w-]{1,64} renommé (liens et historique suivent), toujours de la même façon', () => {
    const bad = 'x"><img src=x onerror=alert(1)>'
    const notes = [note(bad, { type: 'doc' }), note('ok-1', { type: 'doc', content: [{ type: 'noteLink', attrs: { id: bad } }] })]
    const r = safeIds(notes, [{ noteId: bad, t: 1, title: 't', doc: { type: 'doc' }, why: '' }])
    expect(r.renamed).toBe(1)
    expect(r.notes[0].id).toMatch(/^[\w-]{1,64}$/)
    expect(r.notes[1].id).toBe('ok-1')
    expect(JSON.stringify(r.notes[1].doc)).toContain(r.notes[0].id)
    expect(r.versions[0].noteId).toBe(r.notes[0].id)
    expect(safeIds(notes).notes[0].id).toBe(r.notes[0].id)
  })
  it('images venues d’Internet ramenées à un lien (pisteur), y compris dans une rangée et un bloc brut', () => {
    const doc = webImagesToLinks({ type: 'doc', content: [
      { type: 'image', attrs: { src: 'https://evil.test/pixel.png' } },
      { type: 'image', attrs: { src: 'asset:abc' } },
      { type: 'imageRow', content: [{ type: 'image', attrs: { src: 'asset:x' } }, { type: 'image', attrs: { src: 'http://evil.test/b.png' } }] },
      { type: 'rawHtml', attrs: { html: '<p>x<img src="https://evil.test/r.gif" alt="logo"></p>' } },
    ] })
    const s = JSON.stringify(doc)
    expect(doc.content![0].type).toBe('paragraph')
    expect(doc.content![0].content![0].marks![0]).toEqual({ type: 'link', attrs: { href: 'https://evil.test/pixel.png' } })
    expect(doc.content![1].attrs!.src).toBe('asset:abc')
    expect(doc.content![2]).toEqual({ type: 'imageRow', content: [{ type: 'image', attrs: { src: 'asset:x' } }] })
    expect(doc.content![3].type).toBe('paragraph')
    expect(doc.content![4].attrs!.html).not.toMatch(/<img/)
    expect(s).not.toMatch(/"type":"image","attrs":\{"src":"https?:/)
  })
  it('readPackage : identifiants et images corrigés à l’ouverture', async () => {
    const FAST = { m: 64, t: 1, p: 1 }
    const { blob } = await makePackage([note('a b"<x>', { type: 'doc', content: [{ type: 'image', attrs: { src: 'https://evil.test/p.png' } }] })], 'P', 'motdepasse1', FAST, async () => undefined)
    const r = await readPackage(await blob.arrayBuffer(), 'motdepasse1')
    if (r === 'bad-password') throw new Error()
    expect(r.notes[0].id).toMatch(/^[\w-]{1,64}$/)
    expect(JSON.stringify(r.notes[0].doc)).not.toMatch(/"type":"image"/)
  })
  it('réglages Argon2 démesurés refusés (m > 256 Mio ou t > 8)', async () => {
    for (const kdf of [{ m: 1024 * 1024, t: 3, p: 1 }, { m: 64, t: 16, p: 1 }]) {
      const { blob } = await makePackage([note('a', { type: 'doc' })], 'P', 'motdepasse1', { m: 64, t: 1, p: 1 }, async () => undefined)
      // on réécrit l'en-tête en clair (partage.json) comme le ferait un expéditeur malveillant
      const { readZip, writeZip } = await import('../src/store/zip')
      const files = readZip(await blob.arrayBuffer())
      const head = JSON.parse(new TextDecoder().decode(files.find((f) => f.name === 'partage.json')!.data))
      head.kdf = { ...head.kdf, ...kdf }
      const piege = writeZip(files.map((f) => (f.name === 'partage.json' ? { name: f.name, data: new TextEncoder().encode(JSON.stringify(head)) } : f)))
      await expect(readPackage(await piege.arrayBuffer(), 'motdepasse1')).rejects.toThrow(/démesurés/)
    }
  })
  it('décompression plafonnée (bombe deflate)', async () => {
    const z = await deflate(new Uint8Array(3 * 1024 * 1024))
    expect(z.length).toBeLessThan(64 * 1024)
    await expect(inflate(z, 1024 * 1024)).rejects.toBeInstanceOf(CorruptError)
    expect((await inflate(z)).length).toBe(3 * 1024 * 1024)
  })
})

describe('relais du serveur local (scripts/webdav-proxy.mjs) : clip vers le réseau local', () => {
  it('image d’une page publique vers le réseau local : refusée ; adresse tapée ou page locale : permise', async () => {
    const http = await import('node:http')
    // @ts-expect-error module JS sans types
    const { handleProxy, localAddress } = await import('../scripts/webdav-proxy.mjs')
    const listen = (s: import('node:http').Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as import('node:net').AddressInfo).port)))
    const hits: string[] = []
    const box = http.createServer((req, res) => { hits.push(req.url!); res.writeHead(200, { 'content-type': 'image/png' }).end('x') })
    const relais = http.createServer((req, res) => { if (!handleProxy(req, res)) res.writeHead(404).end() })
    const [pb, pr] = [await listen(box), await listen(relais)]
    const get = (q: string) => new Promise<number>((r, j) => http.get({ host: '127.0.0.1', port: pr, path: '/__trame/clip?' + q, headers: { host: 'localhost', 'x-trame': '1' } }, (res) => { res.resume(); r(res.statusCode!) }).on('error', j))
    const img = encodeURIComponent(`http://127.0.0.1:${pb}/cgi-bin/reboot`)
    try {
      expect(await get(`url=${img}`)).toBe(403)
      expect(await get(`url=${img}&depuis=${encodeURIComponent('https://exemple.fr/article')}`)).toBe(403)
      expect(hits).toEqual([])
      expect(await get(`url=${img}&tapee=1`)).toBe(200)
      expect(await get(`url=${img}&depuis=${encodeURIComponent('http://nas/wiki')}`)).toBe(200)
    } finally { box.close(); relais.close() }
    expect(localAddress('192.168.1.1') && localAddress('[::1]') && localAddress('nas') && localAddress('x.local')).toBe(true)
    expect(localAddress('exemple.fr') || localAddress('93.184.216.34')).toBe(false)
  })
})
