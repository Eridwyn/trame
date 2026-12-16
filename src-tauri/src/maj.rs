//! Mise à jour de Trame.exe, sur place (sur la clé) : on regarde la dernière version publiée sur
//! GitHub, on télécharge son zip, on en sort Trame.exe et on remplace l'exe en cours.
//!
//! Windows ne laisse pas écraser un exe qui tourne, mais il laisse le RENOMMER : l'exe en cours
//! devient « Trame.exe.old » (effacé au lancement suivant), le nouveau prend sa place, puis on relance.
//! Si une étape rate, l'ancien exe est remis : la clé n'est jamais laissée sans Trame qui démarre.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::lieux::Lieux;

const DEPOT: &str = "Eridwyn/trame";
const ZIP: &str = "Trame-windows.zip";
const SETUP: &str = "Trame-setup.exe";
const MAX: usize = 200 * 1024 * 1024;
/// argument donné à l'exe relancé : il attend que l'ancien soit bien fermé
pub const APRES_MAJ: &str = "--apres-maj";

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
    let mut it = s.trim().trim_start_matches(['v', 'V']).split(['.', '-', '+']).map(|p| p.parse::<u64>().unwrap_or(0));
    (it.next().unwrap_or(0), it.next().unwrap_or(0), it.next().unwrap_or(0))
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent("Trame (mise a jour)")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .build()
        .expect("client HTTP")
}

#[tauri::command]
pub async fn maj_verifier(app: AppHandle, lieux: State<'_, Lieux>) -> Result<InfoMaj, String> {
    let actuelle = app.package_info().version.to_string();
    let r = client()
        .get(format!("https://api.github.com/repos/{DEPOT}/releases/latest"))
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
    let rel: Release = serde_json::from_slice(&r.bytes().await.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    // installé : on passe par l'installeur ; portable (clé USB) : on remplace l'exe
    let voulu = if lieux.installe { SETUP } else { ZIP };
    let url = rel.assets.iter().find(|a| a.name == voulu).map(|a| a.browser_download_url.clone());
    Ok(InfoMaj {
        plus_recente: version(&rel.tag_name) > version(&actuelle) && url.is_some(),
        derniere: rel.tag_name.trim_start_matches('v').to_string(),
        actuelle,
        notes: rel.body.unwrap_or_default(),
        url,
    })
}

/// Sort Trame.exe du zip téléchargé (vérifie que c'est bien un programme Windows).
pub fn extraire_exe(zip: &[u8]) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut a = zip::ZipArchive::new(std::io::Cursor::new(zip)).map_err(|e| format!("zip illisible : {e}"))?;
    for i in 0..a.len() {
        let mut f = a.by_index(i).map_err(|e| e.to_string())?;
        if f.name().to_ascii_lowercase().ends_with("trame.exe") {
            let mut out = Vec::new();
            f.read_to_end(&mut out).map_err(|e| e.to_string())?;
            if !out.starts_with(b"MZ") || out.len() < 1024 {
                return Err("le fichier téléchargé n’est pas un programme Windows".into());
            }
            return Ok(out);
        }
    }
    Err("Trame.exe absent du zip".into())
}

fn ancien(exe: &Path) -> PathBuf {
    let mut n = exe.file_name().unwrap_or_default().to_os_string();
    n.push(".old");
    exe.with_file_name(n)
}

/// Remplace `exe` par `nouveau` ; l'ancien reste en « .old ». En cas d'échec, tout est remis en place.
pub fn remplacer(exe: &Path, nouveau: &[u8]) -> std::io::Result<()> {
    let tmp = exe.with_extension("exe.new");
    std::fs::write(&tmp, nouveau)?;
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
    Ok(())
}

/// Au lancement : on efface l'ancien exe laissé par la dernière mise à jour (il peut encore être
/// tenu une seconde par Windows : on réessaie un peu plus tard).
pub fn menage_au_lancement() {
    let Ok(exe) = std::env::current_exe() else { return };
    let old = ancien(&exe);
    if !old.exists() {
        return;
    }
    std::thread::spawn(move || {
        for _ in 0..10 {
            if std::fs::remove_file(&old).is_ok() || !old.exists() {
                return;
            }
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}

#[tauri::command]
pub async fn maj_installer(app: AppHandle, lieux: State<'_, Lieux>, url: String) -> Result<(), String> {
    if !url.starts_with(&format!("https://github.com/{DEPOT}/releases/download/")) {
        return Err("adresse de mise à jour refusée".into());
    }
    let r = client().get(&url).send().await.map_err(|e| format!("téléchargement impossible : {}", crate::relais::message_erreur(&e)))?;
    if !r.status().is_success() {
        return Err(format!("téléchargement impossible ({})", r.status()));
    }
    let zip = r.bytes().await.map_err(|e| e.to_string())?;
    if zip.len() > MAX {
        return Err("fichier trop gros".into());
    }
    if lieux.installe {
        // l'installeur, en mode « passif » (barre de progression, aucune question), remplace le
        // programme puis relance Trame (/R) ; les notes sont ailleurs, il n'y touche pas
        if !zip.starts_with(b"MZ") {
            return Err("le fichier téléchargé n’est pas un installeur Windows".into());
        }
        let setup = std::env::temp_dir().join(format!("Trame-setup-{}.exe", std::process::id()));
        std::fs::write(&setup, &zip).map_err(|e| e.to_string())?;
        std::process::Command::new(&setup).args(["/P", "/R", "/ARGS", APRES_MAJ]).spawn().map_err(|e| format!("installeur impossible à lancer : {e}"))?;
        app.exit(0);
        return Ok(());
    }
    let neuf = extraire_exe(&zip)?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    remplacer(&exe, &neuf).map_err(|e| format!("remplacement impossible (clé en lecture seule ?) : {e}"))?;
    std::process::Command::new(&exe).arg(APRES_MAJ).spawn().map_err(|e| format!("relance impossible : {e}"))?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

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
            z.start_file(nom, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(contenu).unwrap();
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn extraction_verifiee() {
        let mut exe = b"MZ".to_vec();
        exe.resize(4096, 7);
        assert_eq!(extraire_exe(&zip_avec("Trame/Trame.exe", &exe)).unwrap(), exe);
        assert!(extraire_exe(&zip_avec("Trame/Trame.exe", b"pas un exe")).is_err());
        assert!(extraire_exe(&zip_avec("Trame/LISEZ-MOI.txt", b"x")).is_err());
        assert!(extraire_exe(b"n'importe quoi").is_err());
    }

    #[test]
    fn remplacement_garde_l_ancien() {
        let d = tempfile::tempdir().unwrap();
        let exe = d.path().join("Trame.exe");
        std::fs::write(&exe, b"ancien").unwrap();
        remplacer(&exe, b"nouveau").unwrap();
        assert_eq!(std::fs::read(&exe).unwrap(), b"nouveau");
        assert_eq!(std::fs::read(d.path().join("Trame.exe.old")).unwrap(), b"ancien");
        assert!(!d.path().join("Trame.exe.new").exists());
        // une deuxième mise à jour remplace le vieil « .old »
        remplacer(&exe, b"encore").unwrap();
        assert_eq!(std::fs::read(d.path().join("Trame.exe.old")).unwrap(), b"nouveau");
    }

    #[test]
    fn echec_du_remplacement_rien_ne_bouge() {
        let d = tempfile::tempdir().unwrap();
        let exe = d.path().join("absent.exe");
        assert!(remplacer(&exe, b"nouveau").is_err());
        assert!(!d.path().join("absent.exe.new").exists());
    }
}
