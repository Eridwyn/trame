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
      expect(sanitize(p)).toBe(out) // le bloc « HTML brut » passe par le même nettoyeur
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
