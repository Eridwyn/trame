//! Le coffre dans un dossier, lu et écrit par l'exe (pas besoin de l'autorisation « accès au
//! dossier » du navigateur, qui se perd à chaque redémarrage).
//!
//! Même rangement que la synchro par dossier de la version navigateur (src/sync/folder.ts) :
//! `coffre.json` à la racine, puis `n/`, `v/`, `a/`, `m/`. Les fichiers sont déjà chiffrés par la
//! page : ici on ne fait que les ranger. Écriture tout ou rien (fichier temporaire puis renommage).

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;

use crate::lieux::{Choisis, Lieux, COFFRE_DEFAUT};

const SOUS_DOSSIERS: [&str; 4] = ["n", "v", "a", "m"];

#[derive(Serialize)]
pub struct Fichier {
    name: String,
    fp: String,
    /// taille en octets (panneau Synchronisation : place prise par le coffre)
    #[serde(skip_serializing_if = "Option::is_none")]
    size: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InfoLieux {
    racine: String,
    coffre: String,
    portable: bool,
    installe: bool,
    version: String,
}

#[derive(Serialize)]
pub struct InfoDossier {
    /// chemin à ranger dans les réglages (relatif à la clé si possible)
    chemin: String,
    /// le dossier contient déjà un coffre (coffre.json)
    coffre: bool,
    vide: bool,
}

/// Nom de fichier du coffre : `coffre.json` ou `n/<nom>` ; jamais de `..`, de `\` ni de nom caché
/// (à la racine, seulement `coffre.json` : pas question de lire un « id_rsa » posé là).
pub fn nom_valable(nom: &str) -> bool {
    let ok = |m: &str| !m.is_empty() && !m.starts_with('.') && m.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    match nom.split_once('/') {
        None => nom == "coffre.json",
        Some((d, f)) => SOUS_DOSSIERS.contains(&d) && ok(f),
    }
}

/// Copie « en conflit » laissée par un outil de synchro (`n/<32 hex> (conflicted copy …)`, `n/<32 hex> (1)`,
/// `n/<32 hex>_Conflict_PC…`) : on la LIT (son contenu va dans l'historique) et on la SUPPRIME ensuite,
/// jamais on n'écrit un tel nom (voir `nom_ecrivable`). Espaces, parenthèses, apostrophes et lettres
/// accentuées admis ; jamais de séparateur de chemin, de `..`, de `:` ni de caractère de contrôle.
pub fn nom_conflit(nom: &str) -> bool {
    let Some(f) = nom.strip_prefix("n/") else { return false };
    let hex = |c: char| c.is_ascii_digit() || ('a'..='f').contains(&c);
    f.len() > 32
        && f.is_char_boundary(32)
        && f[..32].chars().all(hex)
        && !f.contains("..")
        && f.trim_end() == f
        && f.chars().all(|c| c.is_alphanumeric() || " ._-()[]'+,~".contains(c))
}

/// Nom qu'on peut LIRE ou SUPPRIMER : ceux du coffre, et les copies « en conflit ».
pub fn nom_lisible(nom: &str) -> bool {
    nom_valable(nom) || nom_conflit(nom)
}

/// Nom qu'on peut ÉCRIRE : seulement ceux que fabrique la synchro (`coffre.json`, `n/<32 hex>`…),
/// jamais un nom avec extension (audit : un « x.bat » écrit dans le dossier Démarrage s'exécuterait).
pub fn nom_ecrivable(nom: &str) -> bool {
    if nom == "coffre.json" {
        return true;
    }
    match nom.split_once('/') {
        Some((d, f)) => SOUS_DOSSIERS.contains(&d) && f.len() == 32 && f.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)),
        None => false,
    }
}

fn empreinte(p: &Path) -> std::io::Result<String> {
    let m = std::fs::metadata(p)?;
    let t = m.modified()?.duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    Ok(format!("{}:{}", t, m.len()))
}

/// Les fichiers du coffre. Un sous-dossier ABSENT (alors que la racine existe) est signalé par une
/// entrée `n/` d'empreinte `absent` : la page y voit un stockage incomplet, pas un dossier vide.
pub fn lister(racine: &Path) -> std::io::Result<Vec<Fichier>> {
    let mut out = Vec::new();
    let racine_la = racine.is_dir();
    let mut ajouter = |prefixe: &str, d: &Path| -> std::io::Result<()> {
        let it = match std::fs::read_dir(d) {
            Ok(it) => it,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if racine_la && !prefixe.is_empty() {
                    out.push(Fichier { name: prefixe.to_string(), fp: "absent".into(), size: None });
                }
                return Ok(());
            }
            Err(e) => return Err(e),
        };
        for e in it {
            let e = e?;
            if !e.file_type()?.is_file() {
                continue;
            }
            let nom = e.file_name().to_string_lossy().into_owned();
            let complet = format!("{prefixe}{nom}");
            if nom.starts_with('.') || !nom_lisible(&complet) {
                continue;
            }
            let size = e.metadata().ok().map(|m| m.len());
            out.push(Fichier { name: complet, fp: empreinte(&e.path())?, size });
        }
        Ok(())
    };
    ajouter("", racine)?;
    for s in SOUS_DOSSIERS {
        ajouter(&format!("{s}/"), &racine.join(s))?;
    }
    Ok(out)
}

/// Donne son nom définitif à un fichier écrit à côté. Sous Windows, un antivirus ou SynologyDrive peut le tenir
/// une fraction de seconde : on réessaie. En cas d'échec, le fichier temporaire est effacé.
pub fn renommer(tmp: &Path, cible: &Path) -> std::io::Result<()> {
    let mut essais = 0;
    loop {
        match std::fs::rename(tmp, cible) {
            Ok(()) => return Ok(()),
            Err(_) if essais < 8 => {
                essais += 1;
                std::thread::sleep(std::time::Duration::from_millis(60 * essais));
            }
            Err(e) => {
                let _ = std::fs::remove_file(tmp);
                return Err(e);
            }
        }
    }
}

pub fn ecrire(racine: &Path, nom: &str, data: &[u8]) -> std::io::Result<String> {
    use std::io::Write;
    let cible = racine.join(nom);
    let dossier = cible.parent().unwrap_or(racine).to_path_buf();
    std::fs::create_dir_all(&dossier)?;
    let n = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = dossier.join(format!(".{}.{}-{}.tmp", cible.file_name().unwrap().to_string_lossy(), std::process::id(), n));
    {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    renommer(&tmp, &cible)?;
    empreinte(&cible)
}

/// Décode un en-tête passé avec encodeURIComponent (les chemins peuvent avoir des accents).
pub fn decoder(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Racine demandée par la page, seulement si elle est permise (voir `Lieux::racine_permise`).
fn racine(lieux: &Lieux, choisis: &Choisis, racine: &str) -> Result<PathBuf, String> {
    let p = lieux.resoudre(racine)?;
    if !lieux.racine_permise(choisis, &p) {
        return Err(refus(racine));
    }
    Ok(p)
}

/// Dossier refusé. Le cas courant n'est pas une attaque : un dossier réglé avant 0.3.0 (jamais « choisi »)
/// dont `coffre.json` a momentanément disparu (resynchro OneDrive / SynologyDrive, lecteur non branché).
/// Le message le dit, sans sonder le disque (la page ne doit rien apprendre d'un dossier non permis).
pub fn refus(racine: &str) -> String {
    format!(
        "Coffre introuvable dans « {racine} » : rien n'a été modifié. Le fichier coffre.json n'y est plus \
         (dossier vidé ou déplacé, lecteur non branché, resynchronisation en cours ?). Vérifie ce dossier, \
         puis choisis-le de nouveau dans Trame (☁ → dossier) pour l'autoriser."
    )
}

fn cible(lieux: &Lieux, choisis: &Choisis, r: &str, nom: &str) -> Result<PathBuf, String> {
    if !nom_lisible(nom) {
        return Err(format!("Nom de fichier refusé : {nom}"));
    }
    Ok(racine(lieux, choisis, r)?.join(nom))
}

fn err(e: std::io::Error) -> String {
    e.to_string()
}

// ------------------------------------------------------------------ commandes appelées par la page

#[tauri::command]
pub fn trame_lieux(lieux: State<'_, Lieux>, app: tauri::AppHandle) -> InfoLieux {
    InfoLieux {
        racine: lieux.racine.to_string_lossy().into_owned(),
        coffre: COFFRE_DEFAUT.into(),
        portable: lieux.portable,
        installe: lieux.installe,
        version: app.package_info().version.to_string(),
    }
}

/// Un dossier permis (choisi, ou dans le dossier de Trame) : forme à ranger + ce qu'il contient.
/// audit 0.3.8 (sécurité n°4 de 0.3.4) : un autre dossier est refusé sans rien en dire (la page ne sonde pas le disque).
#[tauri::command]
pub async fn dossier_info(lieux: State<'_, Lieux>, choisis: State<'_, Choisis>, chemin: String) -> Result<InfoDossier, String> {
    let p = racine(&lieux, &choisis, &chemin)?;
    let mut vide = true;
    if let Ok(it) = std::fs::read_dir(&p) {
        vide = it.flatten().next().is_none();
    }
    Ok(InfoDossier { chemin: lieux.portable(&p), coffre: p.join("coffre.json").is_file(), vide })
}

/// Dossiers rangés dans les réglages d'avant 0.3.0 (coffre local, dossier en plus) : repris comme « choisis »,
/// une seule fois par installation, au premier lancement, et seulement ceux qui contiennent déjà un coffre.json
/// (voir `Choisis::reprendre_anciens`). Rend le nombre repris.
#[tauri::command]
pub async fn dossiers_anciens(lieux: State<'_, Lieux>, choisis: State<'_, Choisis>, racines: Vec<String>) -> Result<usize, String> {
    Ok(choisis.reprendre_anciens(&lieux, &racines))
}

/// Fenêtre « Choisir un dossier », ouverte par l'exe : le dossier choisi est retenu (voir `Choisis`).
#[tauri::command]
pub async fn choisir_dossier(app: tauri::AppHandle, lieux: State<'_, Lieux>, choisis: State<'_, Choisis>) -> Result<Option<InfoDossier>, String> {
    use tauri_plugin_dialog::DialogExt;
    let d = app.dialog().file().set_title("Où ranger (ou trouver) le coffre ?");
    let choix = tauri::async_runtime::spawn_blocking(move || d.blocking_pick_folder()).await.map_err(|e| e.to_string())?;
    let Some(choix) = choix else { return Ok(None) };
    let p = choix.into_path().map_err(|e| e.to_string())?;
    choisis.ajouter(lieux.portable(&p));
    let mut vide = true;
    if let Ok(it) = std::fs::read_dir(&p) {
        vide = it.flatten().next().is_none();
    }
    Ok(Some(InfoDossier { chemin: lieux.portable(&p), coffre: p.join("coffre.json").is_file(), vide }))
}

/// Clé de secours .txt : « Enregistrer sous » puis écriture d'un coup. Dernier dossier utilisé (en-tête x-dossier),
/// nom proposé (x-nom). Rend le chemin choisi, ou rien si on annule. (Sauvegarde .zip : voir sauvegarde.rs.)
#[tauri::command]
pub async fn enregistrer_sous(window: tauri::WebviewWindow, request: Request<'_>) -> Result<Option<String>, String> {
    let InvokeBody::Raw(data) = request.body() else { return Err("contenu attendu en binaire".into()) };
    let h = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(decoder);
    let nom = h("x-nom").unwrap_or_else(|| "trame-cle-de-secours.txt".into());
    let Some(p) = demander_ou(&window, "Enregistrer la clé de secours", ("Texte", "txt"), &nom, h("x-dossier")).await? else { return Ok(None) };
    // écrit à côté puis renomme : une coupure ne laisse pas un fichier à moitié écrit sous le nom choisi
    let tmp = p.with_extension("txt.partiel");
    std::fs::write(&tmp, data).map_err(err)?;
    renommer(&tmp, &p).map_err(err)?;
    Ok(Some(p.to_string_lossy().into_owned()))
}

/// La fenêtre « Enregistrer sous » de Windows, rattachée à celle de Trame (jamais cachée derrière).
pub async fn demander_ou(window: &tauri::WebviewWindow, titre: &str, (filtre, ext): (&str, &str), nom: &str, dossier: Option<String>) -> Result<Option<PathBuf>, String> {
    use tauri_plugin_dialog::DialogExt;
    let mut d = window.dialog().file().set_parent(window).set_title(titre).set_file_name(nom).add_filter(filtre, &[ext]);
    if let Some(dir) = dossier.map(PathBuf::from).filter(|p| p.is_dir()) {
        d = d.set_directory(dir);
    }
    let choix = tauri::async_runtime::spawn_blocking(move || d.blocking_save_file()).await.map_err(|e| e.to_string())?;
    choix.map(|c| c.into_path().map_err(|e| e.to_string())).transpose()
}

#[tauri::command]
pub async fn coffre_lister(lieux: State<'_, Lieux>, choisis: State<'_, Choisis>, racine: String) -> Result<Vec<Fichier>, String> {
    lister(&self::racine(&lieux, &choisis, &racine)?).map_err(err)
}

/// Rend le contenu brut, ou l'erreur « absent » si le fichier n'existe pas.
#[tauri::command]
pub async fn coffre_lire(lieux: State<'_, Lieux>, choisis: State<'_, Choisis>, racine: String, nom: String) -> Result<Response, String> {
    match std::fs::read(cible(&lieux, &choisis, &racine, &nom)?) {
        Ok(b) => Ok(Response::new(b)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err("absent".into()),
        Err(e) => Err(err(e)),
    }
}

/// Le contenu arrive brut (pas en JSON) ; la racine et le nom dans les en-têtes.
#[tauri::command]
pub async fn coffre_ecrire(lieux: State<'_, Lieux>, choisis: State<'_, Choisis>, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(data) = request.body() else { return Err("contenu attendu en binaire".into()) };
    let h = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(decoder).ok_or(format!("en-tête {k} manquant"));
    let racine = racine(&lieux, &choisis, &h("x-racine")?)?;
    let nom = h("x-nom")?;
    if !nom_ecrivable(&nom) {
        return Err(format!("Nom de fichier refusé : {nom}"));
    }
    ecrire(&racine, &nom, data).map_err(err)
}

#[tauri::command]
pub async fn coffre_supprimer(lieux: State<'_, Lieux>, choisis: State<'_, Choisis>, racine: String, nom: String) -> Result<(), String> {
    match std::fs::remove_file(cible(&lieux, &choisis, &racine, &nom)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(err(e)),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refus_explique() {
        let m = refus("D:/OneDrive/Trame-coffre");
        assert!(m.contains("D:/OneDrive/Trame-coffre"));
        assert!(m.contains("coffre.json"));
        assert!(m.contains("rien n'a été modifié"));
        assert!(!m.contains("non autorisé"));
    }

    #[test]
    fn noms() {
        assert!(nom_ecrivable("coffre.json"));
        assert!(nom_ecrivable("n/0123456789abcdef0123456789abcdef"));
        assert!(!nom_ecrivable("x.bat"));
        assert!(!nom_ecrivable("n/abc.bat"));
        assert!(!nom_ecrivable("n/0123456789abcdef0123456789abcdeF"));
        assert!(!nom_ecrivable("z/0123456789abcdef0123456789abcdef"));
        assert!(nom_valable("coffre.json"));
        assert!(!nom_valable("id_rsa"));
        assert!(!nom_valable("notes.txt"));
        assert!(nom_valable("n/abc-123_x.bin"));
        assert!(!nom_valable("../x"));
        assert!(!nom_valable("n/../x"));
        assert!(!nom_valable("z/x"));
        assert!(!nom_valable("n/a/b"));
        assert!(!nom_valable(".cache"));
        assert!(!nom_valable("n\\x"));
        // copies « en conflit » : lisibles et supprimables, jamais écrivables
        let h = "0123456789abcdef0123456789abcdef";
        for c in [format!("n/{h} (conflicted copy 2026-12-14)"), format!("n/{h} (1)"), format!("n/{h}_Conflict_PC-BUREAU_2026-12-14"), format!("n/{h} (copie en conflit d'Éri)")] {
            assert!(nom_lisible(&c), "{c}");
            assert!(!nom_ecrivable(&c), "{c}");
        }
        for c in [format!("n/{h} (x)/../y"), format!("n/{h}\\..\\x"), format!("n/{h}:flux"), format!("a/{h} (1)"), format!("n/{h}"), "n/abc (1)".to_string(), format!("n/{h} ")] {
            assert!(!nom_conflit(&c), "{c}");
        }
    }

    #[test]
    fn ecrire_lister_relire() {
        let d = tempfile::tempdir().unwrap();
        ecrire(d.path(), "coffre.json", b"{}").unwrap();
        let fp1 = ecrire(d.path(), "n/abc", b"un").unwrap();
        let fp2 = ecrire(d.path(), "n/abc", b"deux!").unwrap();
        assert_ne!(fp1, fp2);
        assert_eq!(std::fs::read(d.path().join("n/abc")).unwrap(), b"deux!");
        // un temporaire oublié n'apparaît pas
        std::fs::write(d.path().join("n/.abc.1-2.tmp"), b"x").unwrap();
        let mut l: Vec<_> = lister(d.path()).unwrap().into_iter().filter(|f| f.fp != "absent").map(|f| f.name).collect();
        l.sort();
        assert_eq!(l, vec!["coffre.json", "n/abc"]);
        assert!(lister(&d.path().join("absent")).unwrap().is_empty());
        // sous-dossiers absents signalés (v, a, m n'ont jamais été créés ici)
        let absents: Vec<_> = lister(d.path()).unwrap().into_iter().filter(|f| f.fp == "absent").map(|f| f.name).collect();
        assert_eq!(absents, vec!["v/", "a/", "m/"]);
        // copie en conflit listée
        let h = "0123456789abcdef0123456789abcdef";
        std::fs::write(d.path().join(format!("n/{h} (conflicted copy)")), b"c").unwrap();
        assert!(lister(d.path()).unwrap().iter().any(|f| f.name == format!("n/{h} (conflicted copy)")));
    }

    #[test]
    fn decodage() {
        assert_eq!(decoder("%40cle%2FFormation%20TSSR%C3%A9"), "@cle/Formation TSSRé");
        assert_eq!(decoder("abc%"), "abc%");
    }
}
