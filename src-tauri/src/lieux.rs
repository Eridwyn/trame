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
            if !p.is_absolute() {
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
    fn hors_mode_portable_chemin_absolu() {
        let l = Lieux::a(PathBuf::from("/home/u/.local/share/Trame"), false);
        assert_eq!(l.portable(Path::new("/srv/Coffre")), "/srv/Coffre");
    }
}
