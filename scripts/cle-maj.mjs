#!/usr/bin/env node
// Clé de signature des mises à jour de Trame.exe (ed25519, avec node:crypto seulement).
//
//   node scripts/cle-maj.mjs generer
//       Crée une paire de clés et affiche :
//       - la clé PRIVÉE → secret GitHub du dépôt « TRAME_UPDATE_KEY »
//         (Settings › Secrets and variables › Actions › Secrets) ;
//       - la clé PUBLIQUE → variable GitHub du dépôt « TRAME_UPDATE_PUBKEY »
//         (même page, onglet Variables). Elle est compilée dans Trame.exe.
//       Rien n'est écrit sur le disque. Garde une copie de la clé privée hors ligne : si elle est
//       perdue, les exe déjà distribués refuseront toute mise à jour signée par une autre clé.
//
//   TRAME_UPDATE_KEY=… node scripts/cle-maj.mjs signer-version vX.Y.Z SHA256SUMS
//       Écrit SHA256SUMS.version.sig : signature ed25519 (base64) de « trame vX.Y.Z\n » suivi du
//       contenu de SHA256SUMS. Lue par Trame.exe 0.3.2 et suivants : la version est signée, une ancienne
//       version ne peut pas être republiée sous un numéro plus haut.
//
//   TRAME_UPDATE_KEY=… node scripts/cle-maj.mjs signer SHA256SUMS
//       Ancien format, sans la version : SHA256SUMS.sig. Publié encore pour que les Trame.exe 0.3.1 et
//       plus anciens (qui ne connaissent que lui) puissent passer à une version récente.
//
//   TRAME_UPDATE_PUBKEY=… node scripts/cle-maj.mjs verifier SHA256SUMS [SHA256SUMS.sig]
//   TRAME_UPDATE_PUBKEY=… node scripts/cle-maj.mjs verifier-version vX.Y.Z SHA256SUMS [SHA256SUMS.version.sig]
//       Vérifie la signature avec la clé publique (la CI le fait avant de publier).
//
//   TRAME_UPDATE_KEY=… node scripts/cle-maj.mjs publique
//       Affiche la clé publique qui correspond à la clé privée.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

// en-tête DER (SubjectPublicKeyInfo) d'une clé publique ed25519 : il précède les 32 octets de la clé
const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex')

function echec(message) {
  console.error(`cle-maj : ${message}`)
  process.exit(1)
}

function publiqueBrute(cle) {
  const der = createPublicKey(cle).export({ type: 'spki', format: 'der' })
  return der.subarray(der.length - 32).toString('base64')
}

function clePrivee() {
  const b64 = (process.env.TRAME_UPDATE_KEY || '').trim()
  if (!b64) echec('TRAME_UPDATE_KEY absente')
  try {
    return createPrivateKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'pkcs8' })
  } catch {
    echec('TRAME_UPDATE_KEY illisible (attendu : clé PKCS#8 ed25519 en base64, donnée par « generer »)')
  }
}

function clePublique() {
  const brute = Buffer.from((process.env.TRAME_UPDATE_PUBKEY || '').trim(), 'base64')
  if (brute.length !== 32) echec('TRAME_UPDATE_PUBKEY absente ou illisible (attendu : 32 octets en base64)')
  return createPublicKey({ key: Buffer.concat([SPKI_ED25519, brute]), format: 'der', type: 'spki' })
}

/** Message signé pour une version (même construction que message_signe dans src-tauri/src/maj.rs). */
function messageVersion(tag, sommes) {
  if (!/^v\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(tag)) echec(`tag attendu sous la forme vX.Y.Z : ${tag}`)
  return Buffer.concat([Buffer.from(`trame ${tag}\n`, 'utf8'), sommes])
}

const args = process.argv.slice(2)
const commande = args[0]
const tag = commande?.endsWith('-version') ? args[1] : undefined
const [fichier, sortie] = tag === undefined ? args.slice(1) : args.slice(2)
switch (commande) {
  case 'generer': {
    const { privateKey } = generateKeyPairSync('ed25519')
    const privee = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
    console.log('Secret GitHub TRAME_UPDATE_KEY (clé privée, à ne jamais publier) :')
    console.log(privee)
    console.log('')
    console.log('Variable GitHub TRAME_UPDATE_PUBKEY (clé publique, compilée dans Trame.exe) :')
    console.log(publiqueBrute(privateKey))
    break
  }
  case 'signer': {
    if (!fichier) echec('fichier à signer manquant')
    const sig = sign(null, readFileSync(fichier), clePrivee()).toString('base64')
    writeFileSync(sortie || `${fichier}.sig`, sig + '\n')
    console.log(`${sortie || `${fichier}.sig`} écrit`)
    break
  }
  case 'verifier': {
    if (!fichier) echec('fichier à vérifier manquant')
    const sig = Buffer.from(readFileSync(sortie || `${fichier}.sig`, 'utf8').trim(), 'base64')
    if (!verify(null, readFileSync(fichier), clePublique(), sig)) {
      echec(`signature de ${fichier} invalide pour TRAME_UPDATE_PUBKEY (secret et variable ne vont pas ensemble ?)`)
    }
    console.log(`signature de ${fichier} valide`)
    break
  }
  case 'signer-version': {
    if (!fichier) echec('usage : signer-version vX.Y.Z <fichier> [sortie]')
    const out = sortie || `${fichier}.version.sig`
    const sig = sign(null, messageVersion(tag, readFileSync(fichier)), clePrivee()).toString('base64')
    writeFileSync(out, sig + '\n')
    console.log(`${out} écrit (version ${tag})`)
    break
  }
  case 'verifier-version': {
    if (!fichier) echec('usage : verifier-version vX.Y.Z <fichier> [signature]')
    const sig = Buffer.from(readFileSync(sortie || `${fichier}.version.sig`, 'utf8').trim(), 'base64')
    if (!verify(null, messageVersion(tag, readFileSync(fichier)), clePublique(), sig)) {
      echec(`signature de ${fichier} pour ${tag} invalide pour TRAME_UPDATE_PUBKEY`)
    }
    console.log(`signature de ${fichier} pour ${tag} valide`)
    break
  }
  case 'publique':
    console.log(publiqueBrute(clePrivee()))
    break
  default:
    echec('usage : node scripts/cle-maj.mjs generer | signer-version vX.Y.Z <fichier> [sortie] | verifier-version vX.Y.Z <fichier> [signature] | signer <fichier> [sortie] | verifier <fichier> [signature] | publique')
}
