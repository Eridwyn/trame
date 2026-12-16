//! Fichiers .trame ouverts depuis Windows (double-clic, « Ouvrir avec », glissés sur Trame.exe) :
//! le chemin arrive en argument, au lancement ou à l'exe déjà ouvert (instance unique).
//! On les garde dans une file que la page vide une fois le coffre ouvert.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::ipc::Response;
use tauri::State;

#[derive(Default)]
pub struct AOuvrir {
    file: Mutex<Vec<PathBuf>>,
    /// seuls les fichiers passés par Windows peuvent être lus par la page
    permis: Mutex<HashSet<PathBuf>>,
}

impl AOuvrir {
    pub fn ajouter(&self, chemins: Vec<PathBuf>) -> bool {
        if chemins.is_empty() {
            return false;
        }
        let mut f = self.file.lock().unwrap();
        for c in chemins {
            if !f.contains(&c) {
                f.push(c);
            }
        }
        true
    }
}

/// Les paquets .trame parmi les arguments (le premier est l'exe lui-même).
pub fn paquets(args: &[String], dossier: &Path) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with("--"))
        .map(|a| {
            let p = PathBuf::from(a.trim_matches('"'));
            if p.is_absolute() { p } else { dossier.join(p) }
        })
        .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("trame")) && p.is_file())
        .collect()
}

/// Les fichiers en attente (vide la file) : la page les lit ensuite avec `fichier_ouvert_lire`.
#[tauri::command]
pub fn fichiers_a_ouvrir(etat: State<'_, AOuvrir>) -> Vec<String> {
    let liste: Vec<PathBuf> = std::mem::take(&mut *etat.file.lock().unwrap());
    let mut permis = etat.permis.lock().unwrap();
    liste
        .into_iter()
        .map(|p| {
            permis.insert(p.clone());
            p.to_string_lossy().into_owned()
        })
        .collect()
}

#[tauri::command]
pub async fn fichier_ouvert_lire(etat: State<'_, AOuvrir>, chemin: String) -> Result<Response, String> {
    let p = PathBuf::from(&chemin);
    if !etat.permis.lock().unwrap().contains(&p) {
        return Err("Fichier non autorisé".into());
    }
    std::fs::read(&p).map(Response::new).map_err(|e| format!("Lecture de {chemin} impossible : {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn garde_seulement_les_paquets_existants() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("Modèle convention.TRAME");
        std::fs::write(&p, b"x").unwrap();
        std::fs::write(d.path().join("autre.txt"), b"x").unwrap();
        let args: Vec<String> = vec![
            "Trame.exe".into(),
            "--apres-maj".into(),
            p.to_string_lossy().into_owned(),
            "autre.txt".into(),
            "absent.trame".into(),
            "Modèle convention.TRAME".into(),
        ];
        let r = paquets(&args, d.path());
        assert_eq!(r, vec![p.clone(), p]);
    }

    #[test]
    fn file_sans_doublon_et_lecture_permise_seulement_apres_remise() {
        let e = AOuvrir::default();
        let p = PathBuf::from("C:/a.trame");
        assert!(e.ajouter(vec![p.clone(), p.clone()]));
        assert!(!e.ajouter(vec![]));
        assert_eq!(e.file.lock().unwrap().len(), 1);
        assert!(!e.permis.lock().unwrap().contains(&p));
    }
}
