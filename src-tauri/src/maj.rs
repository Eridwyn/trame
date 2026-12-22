//! Mise à jour de Trame.exe, sur place (sur la clé) : on regarde la dernière version publiée sur
//! GitHub, on télécharge son zip, on en sort Trame.exe et on remplace l'exe en cours.
//!
//! Garde-fous :
//! - l'adresse reçue de l'interface est analysée strictement (dépôt, `releases/download`, tag
//!   `vX.Y.Z`, nom de fichier connu) puis RECONSTRUITE : on ne télécharge jamais l'adresse telle quelle ;
//! - chaque version publie `SHA256SUMS` : l'empreinte SHA-256 du fichier téléchargé doit y figurer ;
//! - si une clé publique a été compilée dans l'exe (`TRAME_UPDATE_PUBKEY`, fournie par la CI, qui
//!   refuse de publier une version sans elle), `SHA256SUMS.version.sig` est exigée et vérifiée : c'est
//!   la signature ed25519 de « trame vX.Y.Z\n » suivi de `SHA256SUMS`. Elle lie les empreintes au
//!   numéro de version : une ancienne version signée republiée sous un tag plus haut est refusée
//!   (retour en arrière). L'ancien `SHA256SUMS.sig` (sans version) n'est plus lu ; la CI le publie
//!   encore pour que les exe 0.3.1 et plus anciens puissent se mettre à jour ;
//! - téléchargement lu en flux, avec une taille maximale vérifiée avant et pendant la lecture.
//!
//! Windows ne laisse pas écraser un exe qui tourne, mais il laisse le RENOMMER : l'exe en cours
//! devient « Trame.exe.old », le nouveau prend sa place, puis on relance. Si une étape rate,
//! l'ancien exe est remis : la clé n'est jamais laissée sans Trame qui démarre. « Trame.exe.old »
//! n'est effacé qu'après une minute de fonctionnement du nouvel exe : s'il ne démarre pas, il
//! suffit de renommer « Trame.exe.old » en « Trame.exe » pour revenir en arrière.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, State};

use crate::lieux::Lieux;

const PROPRIETAIRE: &str = "Eridwyn";
const DEPOT: &str = "trame";
const ZIP: &str = "Trame-windows.zip";
const SETUP: &str = "Trame-setup.exe";
const SOMMES: &str = "SHA256SUMS";
/// signature liée à la version (format 2) ; l'ancien `SHA256SUMS.sig` n'est plus lu
const SIGNATURE: &str = "SHA256SUMS.version.sig";
const MAX: u64 = 200 * 1024 * 1024;
const MAX_SOMMES: u64 = 64 * 1024;
const MAX_SIGNATURE: u64 = 4 * 1024;
/// argument donné à l'exe relancé : il attend que l'ancien soit bien fermé
pub const APRES_MAJ: &str = "--apres-maj";
/// temps de fonctionnement après lequel la nouvelle version est jugée bonne (et l'ancienne effacée)
const DELAI_CONFIRMATION: Duration = Duration::from_secs(60);

/// Clé publique ed25519 (32 octets, en base64) qui signe `SHA256SUMS`, donnée à la compilation
/// par la CI (variable GitHub `TRAME_UPDATE_PUBKEY`, exigée pour publier). Absente (fabrication
/// locale) : seul SHA-256 est vérifié.
fn cle_publique() -> Option<&'static str> {
    option_env!("TRAME_UPDATE_PUBKEY")
        .map(str::trim)
        .filter(|c| !c.is_empty())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InfoMaj {
    actuelle: String,
    derniere: String,
    plus_recente: bool,
    notes: String,
    url: Option<String>,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

/// « v1.2.3 » → (1, 2, 3) ; ce qui n'est pas un nombre compte pour 0.
pub fn version(s: &str) -> (u64, u64, u64) {
    let mut it = s
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['.', '-', '+'])
        .map(|p| p.parse::<u64>().unwrap_or(0));
    (
        it.next().unwrap_or(0),
        it.next().unwrap_or(0),
        it.next().unwrap_or(0),
    )
}

/// Trame.exe d'essai (aperçu d'une PR ou de main) : fabriquée avec TRAME_APERCU=1. Elle porte déjà le numéro
/// de la version à venir : la version publiée sous ce même numéro doit pourtant lui être proposée.
fn est_apercu() -> bool {
    matches!(option_env!("TRAME_APERCU"), Some(v) if !v.is_empty())
}

/// La version publiée `tag` remplace-t-elle `actuelle` ? Plus haute ; ou la même, pour un exe d'essai.
pub fn depasse(tag: &str, actuelle: &str, apercu: bool) -> bool {
    if apercu {
        version(tag) >= version(actuelle)
    } else {
        version(tag) > version(actuelle)
    }
}

/// « v1.2.3 » strict (chiffres seulement, aucun suffixe) → (1, 2, 3).
fn tag_strict(tag: &str) -> Option<(u64, u64, u64)> {
    let reste = tag.strip_prefix('v')?;
    let parties: Vec<&str> = reste.split('.').collect();
    if parties.len() != 3 {
        return None;
    }
    let mut n = [0u64; 3];
    for (i, p) in parties.iter().enumerate() {
        if p.is_empty() || p.len() > 9 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        n[i] = p.parse().ok()?;
    }
    Some((n[0], n[1], n[2]))
}

/// Ce qu'une adresse de mise à jour désigne : une version publiée et l'un de ses fichiers.
#[derive(Debug, PartialEq, Eq)]
pub struct Cible {
    pub tag: String,
    pub fichier: String,
}

impl Cible {
    fn base(&self) -> String {
        format!(
            "https://github.com/{PROPRIETAIRE}/{DEPOT}/releases/download/{}/",
            self.tag
        )
    }
    fn url(&self, fichier: &str) -> String {
        format!("{}{fichier}", self.base())
    }
}

/// Analyse stricte de l'adresse de téléchargement : `https://github.com/Eridwyn/trame/releases/
/// download/vX.Y.Z/<Trame-windows.zip|Trame-setup.exe>`, rien d'autre (ni `..`, ni `%`, ni
/// requête, ni port, ni pré-version `apercu-*`).
pub fn analyser_url(url: &str) -> Result<Cible, String> {
    let refus = || "adresse de mise à jour refusée".to_string();
    if url
        .bytes()
        .any(|b| matches!(b, b'%' | b'?' | b'#' | b'\\' | b'@') || !b.is_ascii_graphic())
    {
        return Err(refus());
    }
    let reste = url.strip_prefix("https://").ok_or_else(refus)?;
    let (hote, chemin) = reste.split_once('/').ok_or_else(refus)?;
    if hote != "github.com" {
        return Err(refus());
    }
    let segments: Vec<&str> = chemin.split('/').collect();
    if segments
        .iter()
        .any(|s| s.is_empty() || *s == "." || *s == "..")
    {
        return Err(refus());
    }
    let [proprio, depot, "releases", "download", tag, fichier] = segments.as_slice() else {
        return Err(refus());
    };
    if *proprio != PROPRIETAIRE || *depot != DEPOT {
        return Err(refus());
    }
    if tag_strict(tag).is_none() {
        return Err("seules les versions publiées (vX.Y.Z) sont proposées en mise à jour".into());
    }
    if *fichier != ZIP && *fichier != SETUP {
        return Err(refus());
    }
    Ok(Cible {
        tag: tag.to_string(),
        fichier: fichier.to_string(),
    })
}

fn hex(octets: &[u8]) -> String {
    octets.iter().map(|o| format!("{o:02x}")).collect()
}

/// Vérifie que l'empreinte SHA-256 de `donnees` est celle que `SHA256SUMS` donne pour `fichier`
/// (format de `sha256sum` : « <64 hex>  <nom> », nom éventuellement précédé de `*`).
pub fn verifier_sommes(sommes: &str, fichier: &str, donnees: &[u8]) -> Result<(), String> {
    let attendues: Vec<&str> = sommes
        .lines()
        .filter_map(|l| {
            let mut it = l.split_whitespace();
            let somme = it.next()?;
            let nom = it.next()?.trim_start_matches('*');
            (it.next().is_none() && nom == fichier).then_some(somme)
        })
        .collect();
    let [attendue] = attendues.as_slice() else {
        return Err(format!(
            "empreinte de {fichier} absente (ou en double) dans {SOMMES}"
        ));
    };
    if attendue.len() != 64 || !attendue.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!("empreinte de {fichier} illisible dans {SOMMES}"));
    }
    if !attendue.eq_ignore_ascii_case(&hex(&Sha256::digest(donnees))) {
        return Err(format!(
            "{fichier} est abîmé ou modifié : son empreinte SHA-256 ne correspond pas"
        ));
    }
    Ok(())
}

/// Vérifie la signature ed25519 (base64, 64 octets) de `message` avec la clé publique (base64, 32 octets).
pub fn verifier_signature(
    message: &[u8],
    signature_b64: &str,
    cle_b64: &str,
) -> Result<(), String> {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD;
    let cle = b64
        .decode(cle_b64.trim())
        .map_err(|_| "clé publique de mise à jour illisible".to_string())?;
    let sig = b64
        .decode(signature_b64.trim())
        .map_err(|_| "signature de mise à jour illisible".to_string())?;
    if cle.len() != 32 || sig.len() != 64 {
        return Err("signature de mise à jour illisible".into());
    }
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, &cle)
        .verify(message, &sig)
        .map_err(|_| "signature de la mise à jour invalide : mise à jour refusée".into())
}

/// Message signé pour la version `tag` : « trame vX.Y.Z\n » puis le contenu exact de `SHA256SUMS`
/// (même construction que `node scripts/cle-maj.mjs signer-version`).
pub fn message_signe(tag: &str, sommes: &[u8]) -> Vec<u8> {
    let mut m = format!("trame {tag}\n").into_bytes();
    m.extend_from_slice(sommes);
    m
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent("Trame (mise a jour)")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        // GitHub redirige les téléchargements vers son stockage : https uniquement
        .redirect(reqwest::redirect::Policy::custom(|a| {
            if a.url().scheme() != "https" {
                a.error("redirection non https refusée")
            } else if a.previous().len() > 5 {
                a.stop()
            } else {
                a.follow()
            }
        }))
        .build()
        .expect("client HTTP")
}

/// Télécharge `url` en flux, sans jamais dépasser `max` octets (taille annoncée vérifiée avant).
async fn telecharger(client: &reqwest::Client, url: &str, max: u64) -> Result<Vec<u8>, String> {
    let mut r = client.get(url).send().await.map_err(|e| {
        format!(
            "téléchargement impossible : {}",
            crate::relais::message_erreur(&e)
        )
    })?;
    if !r.status().is_success() {
        return Err(format!("téléchargement impossible ({})", r.status()));
    }
    let annoncee = r.content_length();
    if annoncee.is_some_and(|n| n > max) {
        return Err("fichier trop gros".into());
    }
    let mut out = Vec::with_capacity(annoncee.unwrap_or(0).min(max) as usize);
    while let Some(morceau) = r
        .chunk()
        .await
        .map_err(|e| format!("téléchargement interrompu : {e}"))?
    {
        if out.len() as u64 + morceau.len() as u64 > max {
            return Err("fichier trop gros".into());
        }
        out.extend_from_slice(&morceau);
    }
    if annoncee.is_some_and(|n| n != out.len() as u64) {
        return Err("téléchargement incomplet".into());
    }
    Ok(out)
}

#[tauri::command]
pub async fn maj_verifier(app: AppHandle, lieux: State<'_, Lieux>) -> Result<InfoMaj, String> {
    let actuelle = app.package_info().version.to_string();
    let r = client()
        .get(format!(
            "https://api.github.com/repos/{PROPRIETAIRE}/{DEPOT}/releases/latest"
        ))
        .header("accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("GitHub injoignable : {}", crate::relais::message_erreur(&e)))?;
    if r.status().as_u16() == 404 {
        return Err("Aucune version publiée pour l’instant (le dépôt est encore privé ?)".into());
    }
    if !r.status().is_success() {
        return Err(format!("GitHub a répondu {}", r.status()));
    }
    let rel: Release = serde_json::from_slice(&r.bytes().await.map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    // installé : on passe par l'installeur ; portable (clé USB) : on remplace l'exe
    let voulu = if lieux.installe { SETUP } else { ZIP };
    let url = rel
        .assets
        .iter()
        .find(|a| a.name == voulu)
        .map(|a| a.browser_download_url.clone())
        .filter(|u| analyser_url(u).is_ok_and(|c| c.tag == rel.tag_name));
    Ok(InfoMaj {
        plus_recente: depasse(&rel.tag_name, &actuelle, est_apercu()) && url.is_some(),
        derniere: rel.tag_name.trim_start_matches('v').to_string(),
        actuelle,
        notes: rel.body.unwrap_or_default(),
        url,
    })
}

/// Sort Trame.exe du zip téléchargé (vérifie que c'est bien un programme Windows).
pub fn extraire_exe(zip: &[u8]) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut a = zip::ZipArchive::new(std::io::Cursor::new(zip))
        .map_err(|e| format!("zip illisible : {e}"))?;
    for i in 0..a.len() {
        let f = a.by_index(i).map_err(|e| e.to_string())?;
        // zip 9 : le nom peut être illisible (non UTF-8) ; on ne cherche que Trame.exe, on passe
        let Ok(nom) = f.name() else { continue };
        if nom.to_ascii_lowercase().ends_with("trame.exe") {
            let mut out = Vec::new();
            f.take(MAX + 1)
                .read_to_end(&mut out)
                .map_err(|e| e.to_string())?;
            if out.len() as u64 > MAX {
                return Err("Trame.exe trop gros".into());
            }
            if !out.starts_with(b"MZ") || out.len() < 1024 {
                return Err("le fichier téléchargé n’est pas un programme Windows".into());
            }
            return Ok(out);
        }
    }
    Err("Trame.exe absent du zip".into())
}

fn avec_suffixe(exe: &Path, suffixe: &str) -> PathBuf {
    let mut n = exe.file_name().unwrap_or_default().to_os_string();
    n.push(suffixe);
    exe.with_file_name(n)
}

fn ancien(exe: &Path) -> PathBuf {
    avec_suffixe(exe, ".old")
}

fn provisoire(exe: &Path) -> PathBuf {
    avec_suffixe(exe, ".new")
}

/// Écrit `contenu` dans un fichier neuf (jamais un fichier existant) et le force sur le disque.
/// En cas d'échec, le fichier partiel est effacé.
fn ecrire_sur_disque(chemin: &Path, contenu: &[u8], neuf: bool) -> std::io::Result<()> {
    let ecrit = (|| {
        let mut o = std::fs::OpenOptions::new();
        o.write(true);
        if neuf {
            o.create_new(true);
        } else {
            o.create(true).truncate(true);
        }
        let mut f = o.open(chemin)?;
        f.write_all(contenu)?;
        f.sync_all()
    })();
    if ecrit.is_err() {
        let _ = std::fs::remove_file(chemin);
    }
    ecrit
}

/// Remplace `exe` par `nouveau` ; l'ancien reste en « .old ». En cas d'échec, tout est remis en place
/// et le « .new » partiel est effacé.
pub fn remplacer(exe: &Path, nouveau: &[u8]) -> std::io::Result<()> {
    let tmp = provisoire(exe);
    ecrire_sur_disque(&tmp, nouveau, false)?;
    let old = ancien(exe);
    let _ = std::fs::remove_file(&old);
    if let Err(e) = std::fs::rename(exe, &old) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    if let Err(e) = std::fs::rename(&tmp, exe) {
        let _ = std::fs::rename(&old, exe);
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    // les renommages eux-mêmes sur le disque (possible hors Windows ; Windows les écrit en sortant)
    #[cfg(unix)]
    if let Some(dossier) = exe.parent() {
        let _ = std::fs::File::open(dossier).and_then(|d| d.sync_all());
    }
    Ok(())
}

/// Identité d'un fichier (taille, date) : on n'efface « .old » que s'il n'a pas changé entre-temps.
fn identite(p: &Path) -> Option<(u64, Option<SystemTime>)> {
    let m = std::fs::metadata(p).ok()?;
    m.is_file().then(|| (m.len(), m.modified().ok()))
}

/// Efface `old` s'il est toujours le même fichier (il peut encore être tenu un instant par Windows).
fn effacer_si_inchange(old: &Path, avant: (u64, Option<SystemTime>)) {
    for _ in 0..10 {
        match identite(old) {
            None => return,
            Some(i) if i != avant => return,
            Some(_) => {
                if std::fs::remove_file(old).is_ok() {
                    return;
                }
            }
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// Au lancement : un « .new » abandonné (coupure pendant une mise à jour) est effacé ; l'ancien exe
/// laissé par la dernière mise à jour n'est effacé qu'une fois que cet exe a tourné une minute
/// (démarrage réussi). Si Trame se ferme ou plante avant, « Trame.exe.old » reste : retour arrière possible.
pub fn menage_au_lancement() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let tmp = provisoire(&exe);
    let abandonne = std::fs::metadata(&tmp)
        .and_then(|m| m.modified())
        .is_ok_and(|t| t.elapsed().is_ok_and(|d| d > Duration::from_secs(600)));
    if abandonne {
        let _ = std::fs::remove_file(&tmp);
    }
    let old = ancien(&exe);
    let Some(avant) = identite(&old) else { return };
    std::thread::spawn(move || {
        std::thread::sleep(DELAI_CONFIRMATION);
        effacer_si_inchange(&old, avant);
    });
}

/// Nom de fichier imprévisible pour l'installeur déposé dans le dossier temporaire.
fn nom_installeur() -> Result<String, String> {
    let mut alea = [0u8; 16];
    ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut alea)
        .map_err(|_| "aléa indisponible".to_string())?;
    Ok(format!("Trame-setup-{}.exe", hex(&alea)))
}

/// Télécharge `cible` et vérifie son intégrité (SHA256SUMS de la même version, et sa signature
/// liée au tag si une clé publique est compilée dans l'exe).
async fn telecharger_verifie(cible: &Cible) -> Result<Vec<u8>, String> {
    let c = client();
    let sommes = telecharger(&c, &cible.url(SOMMES), MAX_SOMMES)
        .await
        .map_err(|e| {
            format!(
                "empreintes ({SOMMES}) de la version {} introuvables : {e}",
                cible.tag
            )
        })?;
    if let Some(cle) = cle_publique() {
        let sig = telecharger(&c, &cible.url(SIGNATURE), MAX_SIGNATURE)
            .await
            .map_err(|e| format!("signature de la version {} introuvable : {e}", cible.tag))?;
        let sig =
            String::from_utf8(sig).map_err(|_| "signature de mise à jour illisible".to_string())?;
        // la version signée doit être celle de l'adresse (déjà jugée plus récente que l'exe)
        verifier_signature(&message_signe(&cible.tag, &sommes), &sig, cle)?;
    }
    let sommes = String::from_utf8(sommes).map_err(|_| format!("{SOMMES} illisible"))?;
    let donnees = telecharger(&c, &cible.url(&cible.fichier), MAX).await?;
    verifier_sommes(&sommes, &cible.fichier, &donnees)?;
    Ok(donnees)
}

#[tauri::command]
pub async fn maj_installer(
    app: AppHandle,
    lieux: State<'_, Lieux>,
    url: String,
) -> Result<(), String> {
    let cible = analyser_url(&url)?;
    let voulu = if lieux.installe { SETUP } else { ZIP };
    if cible.fichier != voulu {
        return Err("adresse de mise à jour refusée".into());
    }
    if !depasse(
        &cible.tag,
        &app.package_info().version.to_string(),
        est_apercu(),
    ) {
        return Err("cette version n’est pas plus récente que celle-ci".into());
    }
    let donnees = telecharger_verifie(&cible).await?;
    if lieux.installe {
        // l'installeur, en mode « passif » (barre de progression, aucune question), remplace le
        // programme puis relance Trame (/R) ; les notes sont ailleurs, il n'y touche pas
        if !donnees.starts_with(b"MZ") {
            return Err("le fichier téléchargé n’est pas un installeur Windows".into());
        }
        let setup = std::env::temp_dir().join(nom_installeur()?);
        ecrire_sur_disque(&setup, &donnees, true).map_err(|e| e.to_string())?;
        if let Err(e) = std::process::Command::new(&setup)
            .args(["/P", "/R", "/ARGS", APRES_MAJ])
            .spawn()
        {
            let _ = std::fs::remove_file(&setup);
            return Err(format!("installeur impossible à lancer : {e}"));
        }
        app.exit(0);
        return Ok(());
    }
    let neuf = extraire_exe(&donnees)?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    remplacer(&exe, &neuf)
        .map_err(|e| format!("remplacement impossible (clé en lecture seule ?) : {e}"))?;
    std::process::Command::new(&exe)
        .arg(APRES_MAJ)
        .spawn()
        .map_err(|e| format!("relance impossible : {e}"))?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn essai_remplace_par_la_version_du_meme_numero() {
        // exe d'essai 0.3.11 : la 0.3.11 publiée lui est proposée ; une plus ancienne, jamais
        assert!(depasse("v0.3.11", "0.3.11", true));
        assert!(!depasse("v0.3.10", "0.3.11", true));
        assert!(depasse("v0.3.12", "0.3.11", true));
        // exe publié : seulement une version plus haute
        assert!(!depasse("v0.3.11", "0.3.11", false));
        assert!(depasse("v0.3.12", "0.3.11", false));
    }

    #[test]
    fn comparaison_des_versions() {
        assert!(version("v0.2.0") > version("0.1.9"));
        assert!(version("1.0.0") > version("0.99.99"));
        assert_eq!(version("v0.1.0"), version("0.1.0"));
        assert!(version("0.1.0-beta") <= version("0.1.0"));
    }

    fn zip_avec(nom: &str, contenu: &[u8]) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            z.start_file(nom, zip::write::SimpleFileOptions::default())
                .unwrap();
            z.write_all(contenu).unwrap();
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn extraction_verifiee() {
        let mut exe = b"MZ".to_vec();
        exe.resize(4096, 7);
        assert_eq!(
            extraire_exe(&zip_avec("Trame/Trame.exe", &exe)).unwrap(),
            exe
        );
        assert!(extraire_exe(&zip_avec("Trame/Trame.exe", b"pas un exe")).is_err());
        assert!(extraire_exe(&zip_avec("Trame/LISEZ-MOI.txt", b"x")).is_err());
        assert!(extraire_exe(b"n'importe quoi").is_err());
    }

    #[test]
    fn extraction_dans_un_zip_a_plusieurs_entrees() {
        // comme Compress-Archive : un dossier, un LISEZ-MOI, puis l'exe (parfois avec « \\ »)
        let mut exe = b"MZ".to_vec();
        exe.resize(4096, 9);
        for nom in ["Trame/Trame.exe", "Trame\\Trame.exe", "TRAME.EXE"] {
            let mut buf = std::io::Cursor::new(Vec::new());
            {
                let mut z = zip::ZipWriter::new(&mut buf);
                let o = zip::write::SimpleFileOptions::default();
                z.add_directory("Trame/", o).unwrap();
                z.start_file("Trame/LISEZ-MOI.txt", o).unwrap();
                z.write_all(b"lisez-moi").unwrap();
                z.start_file(nom, o).unwrap();
                z.write_all(&exe).unwrap();
                z.finish().unwrap();
            }
            assert_eq!(extraire_exe(&buf.into_inner()).unwrap(), exe, "{nom}");
        }
    }

    #[test]
    fn remplacement_garde_l_ancien() {
        let d = tempfile::tempdir().unwrap();
        let exe = d.path().join("Trame.exe");
        std::fs::write(&exe, b"ancien").unwrap();
        remplacer(&exe, b"nouveau").unwrap();
        assert_eq!(std::fs::read(&exe).unwrap(), b"nouveau");
        assert_eq!(
            std::fs::read(d.path().join("Trame.exe.old")).unwrap(),
            b"ancien"
        );
        assert!(!d.path().join("Trame.exe.new").exists());
        // une deuxième mise à jour remplace le vieil « .old »
        remplacer(&exe, b"encore").unwrap();
        assert_eq!(
            std::fs::read(d.path().join("Trame.exe.old")).unwrap(),
            b"nouveau"
        );
    }

    #[test]
    fn echec_du_remplacement_rien_ne_bouge() {
        let d = tempfile::tempdir().unwrap();
        let exe = d.path().join("absent.exe");
        assert!(remplacer(&exe, b"nouveau").is_err());
        assert!(!d.path().join("absent.exe.new").exists());
    }

    #[test]
    fn echec_d_ecriture_pas_de_new_partiel() {
        let d = tempfile::tempdir().unwrap();
        // le dossier n'existe pas : l'écriture du « .new » échoue, rien ne reste
        let exe = d.path().join("manque").join("Trame.exe");
        assert!(remplacer(&exe, b"nouveau").is_err());
        assert!(!provisoire(&exe).exists());
        // fichier neuf exigé : un fichier déjà là n'est pas réutilisé
        let p = d.path().join("setup.exe");
        std::fs::write(&p, b"piege").unwrap();
        assert!(ecrire_sur_disque(&p, b"x", true).is_err());
    }

    #[test]
    fn ancien_efface_seulement_s_il_n_a_pas_change() {
        let d = tempfile::tempdir().unwrap();
        let old = d.path().join("Trame.exe.old");
        std::fs::write(&old, b"ancien").unwrap();
        let avant = identite(&old).unwrap();
        std::fs::write(&old, b"remplace par une autre mise a jour").unwrap();
        effacer_si_inchange(&old, avant);
        assert!(old.exists());
        let avant = identite(&old).unwrap();
        effacer_si_inchange(&old, avant);
        assert!(!old.exists());
    }

    #[test]
    fn nom_d_installeur_imprevisible() {
        let (a, b) = (nom_installeur().unwrap(), nom_installeur().unwrap());
        assert_ne!(a, b);
        assert!(
            a.starts_with("Trame-setup-")
                && a.ends_with(".exe")
                && a.len() == "Trame-setup-.exe".len() + 32
        );
    }

    const BASE: &str = "https://github.com/Eridwyn/trame/releases/download";

    #[test]
    fn adresses_acceptees() {
        assert_eq!(
            analyser_url(&format!("{BASE}/v0.2.16/Trame-windows.zip")).unwrap(),
            Cible {
                tag: "v0.2.16".into(),
                fichier: ZIP.into()
            }
        );
        let c = analyser_url(&format!("{BASE}/v10.0.3/Trame-setup.exe")).unwrap();
        assert_eq!(c.url(SOMMES), format!("{BASE}/v10.0.3/SHA256SUMS"));
    }

    #[test]
    fn adresses_refusees() {
        for u in [
            // remontée de dossier (normalisée par le client HTTP) : sortirait du dépôt
            format!("{BASE}/../../../autre/depot/releases/download/v1.0.0/Trame-windows.zip"),
            format!(
                "{BASE}/v1.0.0/../../../../../evil/x/releases/download/v1.0.0/Trame-windows.zip"
            ),
            format!("{BASE}/./v1.0.0/Trame-windows.zip"),
            format!("{BASE}/v1.0.0/%2e%2e/Trame-windows.zip"),
            format!("{BASE}/v1.0.0/Trame-windows.zip?x=1"),
            format!("{BASE}/v1.0.0/Trame-windows.zip#x"),
            format!("{BASE}//v1.0.0/Trame-windows.zip"),
            format!("{BASE}/v1.0.0/Trame-windows.zip/"),
            format!("{BASE}/v1.0.0/autre.exe"),
            format!("{BASE}/v1.0.0/SHA256SUMS"),
            // pré-versions et tags non stricts
            format!("{BASE}/apercu-pr12/Trame-windows.zip"),
            format!("{BASE}/apercu-main/Trame-setup.exe"),
            format!("{BASE}/v1.0.0-beta/Trame-windows.zip"),
            format!("{BASE}/v1.0/Trame-windows.zip"),
            format!("{BASE}/1.0.0/Trame-windows.zip"),
            format!("{BASE}/v1.0.+1/Trame-windows.zip"),
            // autre hôte, port, identifiants, schéma
            "https://github.com.evil.fr/Eridwyn/trame/releases/download/v1.0.0/Trame-windows.zip"
                .into(),
            "https://github.com:443/Eridwyn/trame/releases/download/v1.0.0/Trame-windows.zip"
                .into(),
            "https://x@github.com/Eridwyn/trame/releases/download/v1.0.0/Trame-windows.zip".into(),
            "http://github.com/Eridwyn/trame/releases/download/v1.0.0/Trame-windows.zip".into(),
            "https://GITHUB.com/Eridwyn/trame/releases/download/v1.0.0/Trame-windows.zip".into(),
            "https://github.com/autre/trame/releases/download/v1.0.0/Trame-windows.zip".into(),
            "https://github.com/Eridwyn/trame/releases/download/v1.0.0/Trame-windows.zip ".into(),
            String::new(),
        ] {
            assert!(analyser_url(&u).is_err(), "aurait dû être refusée : {u}");
        }
    }

    #[test]
    fn empreintes_sha256() {
        let donnees = b"abc";
        // SHA-256("abc")
        let h = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        let sommes = format!("{h}  Trame-windows.zip\n0000000000000000000000000000000000000000000000000000000000000000 *Trame-setup.exe\n");
        assert!(verifier_sommes(&sommes, ZIP, donnees).is_ok());
        assert!(verifier_sommes(
            &sommes.to_uppercase().replace("TRAME-WINDOWS.ZIP", ZIP),
            ZIP,
            donnees
        )
        .is_ok());
        assert!(verifier_sommes(&sommes, ZIP, b"abd").is_err());
        assert!(verifier_sommes(&sommes, SETUP, donnees).is_err());
        assert!(verifier_sommes(&sommes, "autre", donnees).is_err());
        assert!(
            verifier_sommes(&format!("{sommes}{h}  Trame-windows.zip\n"), ZIP, donnees).is_err()
        );
        assert!(
            verifier_sommes(&format!("{}  Trame-windows.zip", &h[..60]), ZIP, donnees).is_err()
        );
        assert!(verifier_sommes("", ZIP, donnees).is_err());
    }

    // Paire produite par `node scripts/cle-maj.mjs generer` puis `signer` (même format qu'en CI).
    const CLE_TEST: &str = "r1IlI/2J8A+XA+zO0iCl0Q4i1iUWxYmYpotl+AMcRPk=";
    const MESSAGE_TEST: &[u8] =
        b"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  Trame-windows.zip\n";
    const SIG_TEST: &str =
        "i1WtnU8rixJxcn6QJ1PgEdy7rrrJZ3sOMAW5pnvCG6TpwptBqSoedtGqy93g9NSNmbhnTG8ip5bWTKd4ZVe7BQ==";

    #[test]
    fn signature_ed25519() {
        assert!(verifier_signature(MESSAGE_TEST, SIG_TEST, CLE_TEST).is_ok());
        assert!(verifier_signature(MESSAGE_TEST, &format!("{SIG_TEST}\n"), CLE_TEST).is_ok());
        let mut autre = MESSAGE_TEST.to_vec();
        autre[0] = b'c';
        assert!(verifier_signature(&autre, SIG_TEST, CLE_TEST).is_err());
        assert!(verifier_signature(MESSAGE_TEST, "pas du base64 !", CLE_TEST).is_err());
        assert!(verifier_signature(MESSAGE_TEST, SIG_TEST, "AAAA").is_err());
        let autre_cle = "xV1EDu+iVZBAEGH1ivMLICtc11TPlqZTZzMpqrowmag=";
        assert!(verifier_signature(MESSAGE_TEST, SIG_TEST, autre_cle).is_err());
    }

    // Produits par `node scripts/cle-maj.mjs generer` puis `signer-version v1.2.3 SHA256SUMS`
    // (SHA256SUMS = MESSAGE_TEST) : la construction du message est la même côté CI et côté exe.
    const CLE_V2: &str = "sAXBqLZwUPRIJskLhAko2xMpz9nPnhmaIoFX72bCggI=";
    const SIG_V2: &str =
        "6LQCQoEEC5upwK5xksq3l21J8biVf0DIxZ6bzIwm6cLM6KGHfWrrHJPHhP7DWm/1LKM8Kq40KU/M4pvbiq/IDw==";

    #[test]
    fn signature_liee_a_la_version() {
        let ok = message_signe("v1.2.3", MESSAGE_TEST);
        assert!(ok.starts_with(b"trame v1.2.3\n"));
        assert!(verifier_signature(&ok, SIG_V2, CLE_V2).is_ok());
        // la même signature présentée pour une autre version (retour en arrière déguisé) : refusée
        for tag in ["v1.2.4", "v9.9.9", "v1.2.3 ", "1.2.3"] {
            let autre = message_signe(tag, MESSAGE_TEST);
            assert!(verifier_signature(&autre, SIG_V2, CLE_V2).is_err(), "{tag}");
        }
        // l'ancien format (empreintes seules) ne passe pas pour le nouveau, et inversement
        assert!(verifier_signature(MESSAGE_TEST, SIG_V2, CLE_V2).is_err());
        assert!(
            verifier_signature(&message_signe("v1.2.3", MESSAGE_TEST), SIG_TEST, CLE_TEST).is_err()
        );
        // empreintes modifiées
        let mut sommes = MESSAGE_TEST.to_vec();
        sommes[0] = b'c';
        assert!(verifier_signature(&message_signe("v1.2.3", &sommes), SIG_V2, CLE_V2).is_err());
    }

    /// Petit serveur HTTP local qui répond une fois `reponse`.
    async fn serveur(reponse: Vec<u8>) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = format!("http://{}/", l.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut tampon = [0u8; 2048];
            let _ = s.read(&mut tampon).await;
            let _ = s.write_all(&reponse).await;
            let _ = s.shutdown().await;
        });
        adresse
    }

    #[tokio::test]
    async fn telechargement_limite() {
        let c = reqwest::Client::new();
        // taille annoncée trop grande : refusé avant de lire
        let u = serveur(
            b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n".to_vec(),
        )
        .await;
        assert_eq!(
            telecharger(&c, &u, 10).await.unwrap_err(),
            "fichier trop gros"
        );
        // pas de taille annoncée, corps trop long : coupé pendant la lecture
        let mut r = b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".to_vec();
        r.extend(vec![b'x'; 100]);
        let u = serveur(r).await;
        assert_eq!(
            telecharger(&c, &u, 10).await.unwrap_err(),
            "fichier trop gros"
        );
        // dans la limite
        let u = serveur(
            b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello".to_vec(),
        )
        .await;
        assert_eq!(telecharger(&c, &u, 10).await.unwrap(), b"hello");
        // erreur HTTP
        let u = serveur(
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
        )
        .await;
        assert!(telecharger(&c, &u, 10).await.is_err());
    }
}
