#!/usr/bin/env node
/**
 * Extrait le module de dessin de l'ancien carnet (notesTSSR.html) TEL QUEL, et l'emballe dans une page
 * autonome (public/legacy/dessin.html) que Trame ouvre dans un cadre.
 *
 * Usage : node scripts/extract-dessin.mjs chemin/vers/notesTSSR.html
 *
 * Rien n'est réécrit : on copie le CSS, le HTML et le script du dessin, plus les quelques petites fonctions
 * communes dont il se sert (boîtes de dialogue, messages…). Les liens avec l'éditeur de l'ancien carnet
 * sont remplacés par des « cales » (legacy/dessin-shim.js) qui renvoient le résultat à Trame.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = process.argv[2]
if (!src) { console.error('Usage : node scripts/extract-dessin.mjs notesTSSR.html'); process.exit(1) }
const html = readFileSync(src, 'utf8')
const lines = html.split('\n')

function between(startRe, endRe, from = 0) {
  const i = lines.findIndex((l, k) => k >= from && startRe.test(l))
  if (i < 0) throw new Error('Introuvable : ' + startRe)
  const j = lines.findIndex((l, k) => k > i && endRe.test(l))
  if (j < 0) throw new Error('Fin introuvable après : ' + startRe)
  return { text: lines.slice(i, j + 1).join('\n'), i, j }
}
/** une déclaration d'une ligne, ou une fonction sur plusieurs lignes (jusqu'à « } » en début de ligne) */
function decl(startRe) {
  const i = lines.findIndex((l) => startRe.test(l))
  if (i < 0) throw new Error('Introuvable : ' + startRe)
  if (/^function /.test(lines[i]) && !/}\s*$/.test(lines[i])) return between(startRe, /^}/, i).text
  return lines[i]
}

const styleMain = between(/^<style>$/, /^<\/style>$/).text
// règles CSS complètes (sélecteur { … }) de premier niveau, même écrites sur plusieurs lignes
const cssRules = [...styleMain.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }))
const pickCss = (re) => cssRules.filter((r) => re.test(r.sel)).map((r) => `${r.sel}{${r.body}}`).join('\n')
const rootVars = /:root\{[\s\S]*?\n\}/.exec(styleMain)[0]
const darkVars = /\[data-theme="dark"\]\{[\s\S]*?\n\}/.exec(styleMain)[0]
const baseCss = pickCss(/^(\*$|html,body$|button$|\.modal|\.mbox|\.mhead|\.mclose|\.minput|\.mfoot|\.mbtn|\.dlg|\.toast)/)

const inkCss = between(/^<style id="inkcss">/, /^<\/style>/).text
const inkHtml = between(/^<div class="inkov" id="inkOv"/, /^<script id="inkjs">/).text.replace(/<script id="inkjs">\s*$/, '')
const inkJs = between(/^<script id="inkjs">/, /^<\/script>/).text
const toastHtml = lines.find((l) => /id="toast"/.test(l))
const dlgHtml = lines.find((l) => /id="dlg"/.test(l))

const helpers = [
  /^const uid=/, /^const esc=/, /^function toast\(/, /^function uiDialog\(/, /^const uiConfirm=/,
  /^function fileToDataURL\(/, /^const kb=/, /^const fold=/, /^function toastAct\(/, /^const noteHref=/, /^const noteIdOf=/, /^function textOf\(/,
].map(decl).join('\n')

const shim = readFileSync(join(root, 'legacy', 'dessin-shim.js'), 'utf8')
const shimEnd = readFileSync(join(root, 'legacy', 'dessin-shim-end.js'), 'utf8')

const out = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dessin</title>
<!-- Généré par scripts/extract-dessin.mjs depuis ${src.split(/[\\/]/).pop()} — ne pas modifier à la main. -->
<style>
${rootVars}
${darkVars}
${baseCss}
html,body{background:transparent;overflow:hidden}
#editor{display:none}
html,body{font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif;font-size:15px}
</style>
${inkCss}
</head><body>
<div id="editor"></div><div id="toolbar" hidden></div>
${toastHtml}
${dlgHtml}
${inkHtml}
<script>
${helpers}
${shim}
</script>
${inkJs}
<script>
${shimEnd}
</script>
</body></html>
`
const dest = join(root, 'public', 'legacy', 'dessin.html')
mkdirSync(dirname(dest), { recursive: true })
writeFileSync(dest, out)
console.log(`OK : ${dest} (${Math.round(out.length / 1024)} Ko)`)
