#!/usr/bin/env node
// Version de Trame, partout à la fois :
//   node scripts/version.mjs            → vérifie que package.json, src-tauri/Cargo.toml et Cargo.lock
//                                          concordent et que tauri.conf.json lit bien package.json
//                                          (c'est ce que fait la CI ; code de sortie 1 sinon)
//   node scripts/version.mjs 0.2.16     → écrit 0.2.16 dans package.json, package-lock.json,
//                                          src-tauri/Cargo.toml et src-tauri/Cargo.lock
//
// La version vue par Trame.exe (et comparée pour les mises à jour) vient de package.json, via
// « "version": "../package.json" » dans tauri.conf.json ; Cargo.toml doit simplement dire la même chose.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const racine = join(dirname(fileURLToPath(import.meta.url)), '..')
const chemin = (p) => join(racine, p)
const lire = (p) => readFileSync(chemin(p), 'utf8')
const SEMVER = /^\d+\.\d+\.\d+$/

// la ligne « version = » de la section [package] de Cargo.toml (les lignes de la section ne commencent
// pas par « [ », mais peuvent en contenir : authors = ["…"])
const RE_CARGO = /^(\[package\]\r?\n(?:(?!\[)[^\n]*\n)*?version = ")([^"]*)(")/m
// le bloc [[package]] name = "trame" de Cargo.lock
const RE_LOCK = /(\[\[package\]\]\nname = "trame"\nversion = ")([^"]*)(")/

const nouvelle = process.argv[2]
if (nouvelle) {
  if (!SEMVER.test(nouvelle)) {
    console.error(`version invalide : ${nouvelle} (attendu : X.Y.Z)`)
    process.exit(1)
  }
  for (const p of ['package.json', 'package-lock.json']) {
    const j = JSON.parse(lire(p))
    j.version = nouvelle
    if (j.packages?.['']) j.packages[''].version = nouvelle
    writeFileSync(chemin(p), JSON.stringify(j, null, 2) + '\n')
  }
  for (const [p, re] of [['src-tauri/Cargo.toml', RE_CARGO], ['src-tauri/Cargo.lock', RE_LOCK]]) {
    const t = lire(p)
    if (!re.test(t)) {
      console.error(`version introuvable dans ${p}`)
      process.exit(1)
    }
    writeFileSync(chemin(p), t.replace(re, `$1${nouvelle}$3`))
  }
  console.log(`version ${nouvelle} écrite dans package.json, package-lock.json, Cargo.toml et Cargo.lock`)
}

const erreurs = []
const v = JSON.parse(lire('package.json')).version
if (!SEMVER.test(v)) erreurs.push(`package.json : version « ${v} » invalide (attendu : X.Y.Z, sans suffixe)`)
const conf = JSON.parse(lire('src-tauri/tauri.conf.json'))
if (conf.version !== '../package.json') {
  erreurs.push(`src-tauri/tauri.conf.json : "version" doit valoir "../package.json" (trouvé : ${JSON.stringify(conf.version)})`)
}
const cargo = lire('src-tauri/Cargo.toml').match(RE_CARGO)?.[2]
if (cargo !== v) erreurs.push(`src-tauri/Cargo.toml : version ${cargo}, package.json : ${v}`)
const lock = lire('src-tauri/Cargo.lock').match(RE_LOCK)?.[2]
if (lock !== v) erreurs.push(`src-tauri/Cargo.lock : version ${lock}, package.json : ${v}`)
const plock = JSON.parse(lire('package-lock.json')).version
if (plock !== v) erreurs.push(`package-lock.json : version ${plock}, package.json : ${v}`)

// version de Rust : rust-toolchain.toml et RUST_VERSION de bureau.yml (la CI) doivent dire la même chose
const rust = lire('rust-toolchain.toml').match(/^channel = "([^"]*)"/m)?.[1]
const rustCi = lire('.github/workflows/bureau.yml').match(/^\s+RUST_VERSION: (\S+)/m)?.[1]
if (!rust || rust !== rustCi) erreurs.push(`Rust : rust-toolchain.toml dit ${rust}, RUST_VERSION de .github/workflows/bureau.yml dit ${rustCi}`)

if (erreurs.length) {
  console.error('Les versions ne concordent pas :\n  - ' + erreurs.join('\n  - '))
  console.error(`Pour corriger : node scripts/version.mjs ${SEMVER.test(v) ? v : 'X.Y.Z'}`)
  process.exit(1)
}
console.log(`version ${v} : package.json, package-lock.json, Cargo.toml, Cargo.lock et tauri.conf.json concordent (Rust ${rust} partout)`)
