//! Où Trame range ses affaires.
//!
//! Mode **portable** (le cas normal) : tout est à côté de `Trame.exe`, sur la clé USB :
//! - `Trame-donnees/` : la copie de travail du navigateur intégré (chiffrée par Trame) ;
//! - `Coffre/` : le coffre, un fichier chiffré par note / image / version.
//!
//! Rien n'est écrit sur le PC. Si le dossier de l'exe n'est pas modifiable (exe posé dans
//! « Program Files », clé verrouillée en écriture…), Trame se rabat sur le dossier de l'utilisateur
//! (`%LOCALAPPDATA%\io.github.eridwyn.trame`) et le dit.
//!
//! Mode **installé** (Trame-setup.exe, qui pose `uninstall.exe` à côté de l'exe) : même rangement,
//! dans `%LOCALAPPDATA%\io.github.eridwyn.trame` ; l'installeur peut remplacer le programme sans
//! jamais toucher aux notes.

use std::path::{Component, Path, PathBuf};

#[derive(Clone, Debug)]
pub struct Lieux {
    /// dossier de Trame.exe (ou dossier de repli)
    pub racine: PathBuf,
    /// copie de travail du navigateur intégré (WebView2)
    pub donnees: PathBuf,
    /// true quand tout est à côté de l'exe
    pub portable: bool,
    /// true quand Trame a été installée par Trame-setup.exe (mise à jour par l'installeur)
    pub installe: bool,
}

/// Le coffre par défaut, écrit comme Trame le range dans ses réglages : relatif à l'exe.
pub const COFFRE_DEFAUT: &str = "@cle/Coffre";

/// Dossier des données hors clé : %LOCALAPPDATA%\\<identifiant> (celui que la désinstallation propose d'effacer).
const IDENTIFIANT: &str = "io.github.eridwyn.trame";

impl Lieux {
    pub fn detecter() -> Lieux {
        // TRAME_RACINE : pour les essais (et pour qui veut ranger ailleurs exprès)
        if let Some(r) = std::env::var_os("TRAME_RACINE") {
            return Lieux::a(PathBuf::from(r), true);
        }
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(Path::to_path_buf))
            .unwrap_or_else(|| PathBuf::from("."));
        // installé par Trame-setup.exe (qui pose uninstall.exe à côté) : les données vont dans le
        // profil Windows, jamais dans le dossier du programme (que l'installeur remplace)
        let installe = exe_dir.join("uninstall.exe").is_file();
        if !installe && modifiable(&exe_dir) {
            return Lieux::a(exe_dir, true);
        }
        let repli = std::env::var_os("LOCALAPPDATA")
            .or_else(|| std::env::var_os("XDG_DATA_HOME"))
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
            .unwrap_or_else(std::env::temp_dir)
            .join(IDENTIFIANT);
        let _ = std::fs::create_dir_all(&repli);
        let mut l = Lieux::a(repli, false);
        l.installe = installe;
        l
    }

    fn a(racine: PathBuf, portable: bool) -> Lieux {
        let donnees = racine.join("Trame-donnees");
        Lieux { racine, donnees, portable, installe: false }
    }

    /// Racine du lecteur de l'exe (« E:\ » pour une clé USB).
    pub fn lecteur(&self) -> PathBuf {
        let mut p = PathBuf::new();
        for c in self.racine.components() {
            match c {
                Component::Prefix(_) | Component::RootDir => p.push(c.as_os_str()),
                _ => break,
            }
        }
        p
    }

    /// Chemin rangé dans les réglages → chemin réel.
    /// `@cle/…` = à côté de l'exe ; `@lecteur/…` = même lecteur que l'exe (la lettre de la clé
    /// change d'un PC à l'autre : E:, F:…) ; sinon chemin absolu.
    pub fn resoudre(&self, s: &str) -> Result<PathBuf, String> {
        let (base, reste) = if let Some(r) = s.strip_prefix("@cle") {
            (self.racine.clone(), r)
        } else if let Some(r) = s.strip_prefix("@lecteur") {
            (self.lecteur(), r)
        } else {
            let p = PathBuf::from(s);
            // jamais de « .. » : « <dossier permis>/../../Users » sortirait du dossier permis
            if !p.is_absolute() || p.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) {
                return Err(format!("Chemin non valable : {s}"));
            }
            return Ok(p);
        };
        let mut p = base;
        for morceau in reste.split(['/', '\\']).filter(|m| !m.is_empty()) {
            if morceau == ".." || morceau == "." {
                return Err(format!("Chemin non valable : {s}"));
            }
            p.push(morceau);
        }
        Ok(p)
    }

    /// Chemin réel → forme à ranger dans les réglages (qui survit à un changement de lettre).
    pub fn portable(&self, p: &Path) -> String {
        if let Ok(r) = p.strip_prefix(&self.racine) {
            return format!("@cle/{}", slashes(r));
        }
        if self.portable {
            let l = self.lecteur();
            if !l.as_os_str().is_empty() {
                if let Ok(r) = p.strip_prefix(&l) {
                    return format!("@lecteur/{}", slashes(r));
                }
            }
        }
        p.to_string_lossy().into_owned()
    }
}

/// Dossiers choisis par la personne dans la fenêtre « Choisir un dossier » (ouverte par l'exe lui-même),
/// retenus d'un lancement à l'autre. Les commandes du coffre n'acceptent que ces dossiers et le dossier de
/// Trame (`@cle`) : une page piégée ne peut pas faire lire ou effacer des fichiers ailleurs sur le PC.
/// Les dossiers réglés avant 0.3.0 (jamais « choisis ») sont repris une seule fois (`reprendre_anciens`).
pub struct Choisis {
    fichier: PathBuf,
    liste: std::sync::Mutex<Vec<String>>,
    /// reprise des anciens réglages déjà faite (à ce lancement, ou à un précédent : fichier témoin)
    repris: std::sync::atomic::AtomicBool,
}

/// Au plus autant de dossiers repris des anciens réglages (le coffre local et le dossier en plus).
const ANCIENS_MAX: usize = 4;

impl Choisis {
    pub fn charger(fichier: PathBuf) -> Choisis {
        let liste = std::fs::read(&fichier).ok().and_then(|b| serde_json::from_slice::<Vec<String>>(&b).ok()).unwrap_or_default();
        let repris = std::sync::atomic::AtomicBool::new(fichier.with_extension("repris").exists());
        Choisis { fichier, liste: std::sync::Mutex::new(liste), repris }
    }

    /// audit 0.3.8 bis : au démarrage de l'exe. Le témoin est écrit TOUT DE SUITE (et plus seulement quand la
    /// page appelle `dossiers_anciens`) : la reprise des anciens réglages n'est possible que pendant le premier
    /// lancement d'une installation, jamais à un lancement suivant où la page ne l'aurait pas encore faite.
    pub fn au_demarrage(fichier: PathBuf) -> Choisis {
        let c = Choisis::charger(fichier);
        c.ecrire_temoin();
        c
    }

    fn ecrire_temoin(&self) {
        let temoin = self.fichier.with_extension("repris");
        if temoin.exists() {
            return;
        }
        if let Some(d) = temoin.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(&temoin, b"1");
    }

    /// audit 0.3.8 (M5 de 0.3.4, sécurité n°4) : les dossiers rangés dans les réglages de la page avant 0.3.0
    /// (`sync:native`, `sync:native-plus`) deviennent « choisis », UNE SEULE FOIS par installation (fichier
    /// témoin, et une fois par lancement même s'il ne s'écrit pas). Ils restent ensuite permis même si leur
    /// coffre.json disparaît un moment (resynchro OneDrive, lecteur débranché), et la règle « contient
    /// coffre.json », qui permettait n'importe quel dossier contenant un coffre, n'a plus lieu d'être.
    /// audit 0.3.8 bis : seul un dossier qui contient DÉJÀ un coffre.json est repris (un réglage d'avant 0.3.0
    /// est un coffre déjà synchronisé) : une page piégée qui devancerait la vraie ne peut pas faire « choisir »
    /// un dossier quelconque du PC (.ssh, Documents…).
    /// Rend le nombre de dossiers repris (0 : déjà fait).
    pub fn reprendre_anciens(&self, lieux: &Lieux, formes: &[String]) -> usize {
        use std::sync::atomic::Ordering;
        if self.repris.swap(true, Ordering::SeqCst) {
            return 0;
        }
        let mut n = 0;
        for f in formes.iter().take(ANCIENS_MAX) {
            if let Ok(p) = lieux.resoudre(f) {
                if !p.join("coffre.json").is_file() {
                    continue;
                }
                self.ajouter(lieux.portable(&p));
                n += 1;
            }
        }
        self.ecrire_temoin();
        n
    }

    /// Retient un dossier choisi (sous sa forme portable : `@cle/…`, `@lecteur/…` ou absolue).
    pub fn ajouter(&self, forme: String) {
        let mut l = self.liste.lock().unwrap_or_else(|e| e.into_inner());
        if l.contains(&forme) {
            return;
        }
        l.push(forme);
        if let Some(d) = self.fichier.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(&self.fichier, serde_json::to_vec(&*l).unwrap_or_default());
    }

    /// Ce dossier (ou un de ses parents) a-t-il été choisi ?
    pub fn contient(&self, lieux: &Lieux, p: &Path) -> bool {
        let l = self.liste.lock().unwrap_or_else(|e| e.into_inner());
        l.iter().filter_map(|f| lieux.resoudre(f).ok()).any(|d| p.starts_with(&d))
    }
}

impl Lieux {
    /// Racine de coffre acceptée : dans le dossier de Trame ou dans un dossier choisi (dont ceux repris des
    /// réglages d'avant 0.3.0, voir `Choisis::reprendre_anciens`).
    /// audit 0.3.8 : plus de règle « contient déjà un coffre.json » (tout dossier du PC qui en contient un).
    pub fn racine_permise(&self, choisis: &Choisis, p: &Path) -> bool {
        p.starts_with(&self.racine) || choisis.contient(self, p)
    }
}

fn slashes(p: &Path) -> String {
    p.components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

fn modifiable(dir: &Path) -> bool {
    let essai = dir.join(format!(".trame-essai-{}", std::process::id()));
    match std::fs::write(&essai, b"ok") {
        Ok(()) => {
            let _ = std::fs::remove_file(&essai);
            true
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chemins_relatifs_a_la_cle() {
        let l = Lieux::a(PathBuf::from("/media/cle/Trame"), true);
        assert_eq!(l.resoudre("@cle/Coffre").unwrap(), PathBuf::from("/media/cle/Trame/Coffre"));
        assert_eq!(l.portable(Path::new("/media/cle/Trame/Coffre")), "@cle/Coffre");
        assert_eq!(l.portable(Path::new("/autre/Coffre")), "@lecteur/autre/Coffre");
        assert_eq!(l.resoudre("@lecteur/autre/Coffre").unwrap(), PathBuf::from("/autre/Coffre"));
        assert!(l.resoudre("@cle/../x").is_err());
        assert!(l.resoudre("relatif").is_err());
    }

    #[test]
    fn racines_permises() {
        let t = tempfile::tempdir().unwrap();
        let l = Lieux::a(t.path().join("Trame"), true);
        let c = Choisis::charger(t.path().join("Trame").join("Trame-donnees").join("dossiers-choisis.json"));
        let ssh = t.path().join("Users").join("x").join(".ssh");
        std::fs::create_dir_all(&ssh).unwrap();
        assert!(l.racine_permise(&c, &l.resoudre("@cle/Coffre").unwrap()));
        assert!(!l.racine_permise(&c, &ssh), "un dossier quelconque du PC est refusé");
        assert!(l.resoudre(&format!("{}/../../x", l.racine.display())).is_err());
        // choisi dans la fenêtre : lui et ses sous-dossiers (Trame-coffre), retenu au lancement suivant
        let choisi = t.path().join("Notes");
        c.ajouter(l.portable(&choisi));
        assert!(l.racine_permise(&c, &choisi.join("Trame-coffre")));
        let c2 = Choisis::charger(t.path().join("Trame").join("Trame-donnees").join("dossiers-choisis.json"));
        assert!(l.racine_permise(&c2, &choisi));
        assert!(!l.racine_permise(&c2, &ssh));
        // un coffre déjà là, jamais choisi : refusé (audit 0.3.8, plus de règle « contient coffre.json »)
        let ancien = t.path().join("Ancien");
        std::fs::create_dir_all(&ancien).unwrap();
        std::fs::write(ancien.join("coffre.json"), b"{}").unwrap();
        assert!(!l.racine_permise(&c2, &ancien));
    }

    #[test]
    fn anciens_reglages_repris_une_seule_fois() {
        let t = tempfile::tempdir().unwrap();
        let l = Lieux::a(t.path().join("Trame"), true);
        let f = t.path().join("Trame").join("Trame-donnees").join("dossiers-choisis.json");
        let c = Choisis::au_demarrage(f.clone());
        // dossier « en plus » réglé avant 0.3.0 (il contient un coffre) ; .ssh n'en contient pas : refusé
        let plus = t.path().join("OneDrive").join("Trame-coffre");
        std::fs::create_dir_all(&plus).unwrap();
        std::fs::write(plus.join("coffre.json"), b"{}").unwrap();
        let ssh = t.path().join("Users").join("x").join(".ssh");
        std::fs::create_dir_all(&ssh).unwrap();
        let forme = plus.to_string_lossy().into_owned();
        assert!(!l.racine_permise(&c, &plus));
        assert_eq!(c.reprendre_anciens(&l, &[forme.clone(), ssh.to_string_lossy().into_owned(), "relatif".into()]), 1);
        assert!(!l.racine_permise(&c, &ssh), "sans coffre.json : jamais repris");
        // repris : permis ensuite même si coffre.json disparaît un moment (resynchro OneDrive)
        std::fs::remove_file(plus.join("coffre.json")).unwrap();
        assert!(l.racine_permise(&c, &plus), "repris : permis même sans coffre.json");
        // une seule fois : ni à ce lancement, ni aux suivants (fichier témoin)
        let autre = t.path().join("Autre");
        std::fs::create_dir_all(&autre).unwrap();
        std::fs::write(autre.join("coffre.json"), b"{}").unwrap();
        assert_eq!(c.reprendre_anciens(&l, &[autre.to_string_lossy().into_owned()]), 0);
        let c2 = Choisis::au_demarrage(f);
        assert_eq!(c2.reprendre_anciens(&l, &[autre.to_string_lossy().into_owned()]), 0);
        assert!(!l.racine_permise(&c2, &autre));
        assert!(l.racine_permise(&c2, &plus));
    }

    #[test]
    fn temoin_ecrit_au_demarrage() {
        // un lancement où la page n'a pas appelé dossiers_anciens : au suivant, plus de reprise possible
        let t = tempfile::tempdir().unwrap();
        let l = Lieux::a(t.path().join("Trame"), true);
        let f = t.path().join("Trame").join("Trame-donnees").join("dossiers-choisis.json");
        drop(Choisis::au_demarrage(f.clone()));
        assert!(f.with_extension("repris").exists());
        let piege = t.path().join("Piege");
        std::fs::create_dir_all(&piege).unwrap();
        std::fs::write(piege.join("coffre.json"), b"{}").unwrap();
        let c = Choisis::au_demarrage(f);
        assert_eq!(c.reprendre_anciens(&l, &[piege.to_string_lossy().into_owned()]), 0);
        assert!(!l.racine_permise(&c, &piege));
    }

    #[test]
    fn hors_mode_portable_chemin_absolu() {
        let l = Lieux::a(PathBuf::from("/home/u/.local/share/Trame"), false);
        assert_eq!(l.portable(Path::new("/srv/Coffre")), "/srv/Coffre");
    }
}
