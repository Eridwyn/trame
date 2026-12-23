//! Sauvegarde .zip écrite morceau par morceau (0.3.13). Avant, la page envoyait tout le coffre d'un bloc, avant
//! même la fenêtre « Enregistrer sous » : plusieurs copies en mémoire, et une longue attente sans rien à l'écran.
//!
//! La page demande où ranger le fichier (`sauvegarde_ouvrir`), envoie les morceaux dans l'ordre
//! (`sauvegarde_ecrire`), puis `sauvegarde_finir`. Tout s'écrit dans « …zip.partiel » : le nom choisi n'apparaît
//! (et une ancienne sauvegarde du même nom n'est remplacée) qu'une fois le fichier complet.

use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::State;

use crate::coffre::{demander_ou, renommer};

struct EnCours {
    id: u32,
    cible: PathBuf,
    tmp: PathBuf,
    /// créé au premier morceau
    fichier: Option<File>,
    octets: u64,
}

impl EnCours {
    fn new(id: u32, cible: PathBuf) -> Self {
        EnCours { id, tmp: cible.with_extension("zip.partiel"), cible, fichier: None, octets: 0 }
    }

    fn ecrire(&mut self, data: &[u8]) -> std::io::Result<()> {
        if self.fichier.is_none() {
            self.fichier = Some(File::create(&self.tmp)?);
        }
        self.fichier.as_mut().unwrap().write_all(data)?;
        self.octets += data.len() as u64;
        Ok(())
    }

    /// Le fichier est-il entier sur le disque ? Alors seulement il prend son nom.
    fn finir(mut self, attendus: u64) -> Result<(), String> {
        let f = self.fichier.take().ok_or("sauvegarde vide")?;
        f.sync_all().map_err(|e| e.to_string())?;
        let taille = f.metadata().map_err(|e| e.to_string())?.len();
        drop(f); // Windows ne renomme pas un fichier encore ouvert
        if taille != attendus || self.octets != attendus {
            return Err(format!("Fichier incomplet ({taille} octets écrits sur {attendus})"));
        }
        renommer(&self.tmp, &self.cible).map_err(|e| e.to_string())
    }
}

/// Abandonnée, en échec ou remplacée par une autre : rien ne traîne à côté. Après `finir`, le « .partiel » n'existe plus.
impl Drop for EnCours {
    fn drop(&mut self) {
        let commence = self.fichier.take().is_some() || self.octets > 0;
        if commence {
            let _ = std::fs::remove_file(&self.tmp);
        }
    }
}

/// Une seule sauvegarde à la fois : en ouvrir une autre abandonne la précédente.
#[derive(Default)]
pub struct Sauvegarde(Mutex<(u32, Option<EnCours>)>);

#[derive(Serialize)]
pub struct Ouverte {
    id: u32,
    chemin: String,
}

#[tauri::command]
pub async fn sauvegarde_ouvrir(window: tauri::WebviewWindow, etat: State<'_, Sauvegarde>, nom: String, dossier: Option<String>) -> Result<Option<Ouverte>, String> {
    let Some(cible) = demander_ou(&window, "Enregistrer la sauvegarde", ("Sauvegarde Trame", "zip"), &nom, dossier).await? else { return Ok(None) };
    let chemin = cible.to_string_lossy().into_owned();
    let mut e = etat.0.lock().unwrap();
    e.0 += 1;
    let id = e.0;
    e.1 = Some(EnCours::new(id, cible));
    Ok(Some(Ouverte { id, chemin }))
}

/// Un morceau, brut (pas en JSON) ; le numéro de la sauvegarde dans l'en-tête x-id.
#[tauri::command]
pub async fn sauvegarde_ecrire(etat: State<'_, Sauvegarde>, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(data) = request.body() else { return Err("contenu attendu en binaire".into()) };
    let id: Option<u32> = request.headers().get("x-id").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok());
    let mut e = etat.0.lock().unwrap();
    match e.1.as_mut() {
        Some(s) if Some(s.id) == id => s.ecrire(data).map_err(|e| e.to_string()),
        _ => Err("Cette sauvegarde n'est plus en cours".into()),
    }
}

fn prendre(etat: &Sauvegarde, id: u32) -> Option<EnCours> {
    let mut e = etat.0.lock().unwrap();
    if e.1.as_ref().is_some_and(|s| s.id == id) {
        e.1.take()
    } else {
        None
    }
}

#[tauri::command]
pub async fn sauvegarde_finir(etat: State<'_, Sauvegarde>, id: u32, octets: u64) -> Result<(), String> {
    prendre(&etat, id).ok_or("Cette sauvegarde n'est plus en cours")?.finir(octets)
}

#[tauri::command]
pub async fn sauvegarde_abandonner(etat: State<'_, Sauvegarde>, id: u32) -> Result<(), String> {
    drop(prendre(&etat, id));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dossier(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("trame-sauvegarde-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn noms(d: &std::path::Path) -> Vec<String> {
        std::fs::read_dir(d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()
    }

    #[test]
    fn morceaux_dans_l_ordre_puis_le_nom_choisi() {
        let d = dossier("ok");
        let cible = d.join("a.zip");
        std::fs::write(&cible, b"ancienne").unwrap();
        let mut s = EnCours::new(1, cible.clone());
        s.ecrire(b"abc").unwrap();
        assert_eq!(std::fs::read(&cible).unwrap(), b"ancienne"); // pas touchée avant la fin
        s.ecrire(b"def").unwrap();
        s.finir(6).unwrap();
        assert_eq!(std::fs::read(&cible).unwrap(), b"abcdef");
        assert_eq!(noms(&d), ["a.zip"]);
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn incomplete_ou_abandonnee_l_ancienne_reste() {
        let d = dossier("coupee");
        let cible = d.join("a.zip");
        std::fs::write(&cible, b"ancienne").unwrap();
        let mut s = EnCours::new(1, cible.clone());
        s.ecrire(b"abc").unwrap();
        assert!(s.finir(6).unwrap_err().contains("incomplet"));
        let mut s = EnCours::new(2, cible.clone());
        s.ecrire(b"abc").unwrap();
        drop(s);
        assert_eq!(std::fs::read(&cible).unwrap(), b"ancienne");
        assert_eq!(noms(&d), ["a.zip"]);
        std::fs::remove_dir_all(d).unwrap();
    }
}
