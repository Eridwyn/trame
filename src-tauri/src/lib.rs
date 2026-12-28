//! Trame, version bureau : une fenêtre qui affiche l'appli (la même que la version navigateur,
//! embarquée dans l'exe) et range tout à côté de Trame.exe.

mod claude;
mod coffre;
mod fenetres;
mod google;
mod lieux;
mod maj;
mod ouvrir;
mod partage;
mod relais;
mod sauvegarde;

use tauri::webview::NewWindowResponse;
use tauri::{Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

/// La fenêtre de Trame ne quitte jamais l'appli : seules ses propres pages (tauri://localhost,
/// http(s)://tauri.localhost, ipc, blob: de l'appli, data:/about: inoffensifs) et les cadres déjà permis
/// par la CSP (YouTube sans cookie, connexion Google) sont acceptés. Un lien web vers ailleurs part dans le
/// navigateur par défaut, jamais dans la fenêtre (sinon une page piégée y afficherait un faux écran de Trame).
fn navigation_permise(url: &Url) -> bool {
    let hote = url.host_str().unwrap_or("");
    match url.scheme() {
        "tauri" | "ipc" => hote == "localhost",
        "http" | "https" => {
            hote == "tauri.localhost"
                || hote == "ipc.localhost"
                || (url.scheme() == "https" && hote == "www.youtube-nocookie.com" && url.path().starts_with("/embed/"))
                || (url.scheme() == "https" && hote == "accounts.google.com")
                // `tauri dev` : l'appli est servie par Vite
                || (cfg!(debug_assertions) && url.scheme() == "http" && hote == "localhost" && url.port() == Some(5173))
        }
        // téléchargements (pièces jointes, sauvegardes) : blob: créé par l'appli elle-même
        "blob" => Url::parse(url.path()).map(|dedans| dedans.scheme() != "blob" && navigation_permise(&dedans)).unwrap_or(false),
        "about" => matches!(url.path(), "blank" | "srcdoc"),
        "data" => true, // jamais affiché en haut de fenêtre par WebView2 ; sert aux téléchargements
        _ => false,
    }
}

/// Options du navigateur intégré (WebView2) : celles de Tauri + adresses locales visibles pour le partage direct.
const NAVIGATEUR: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,WebRtcHideLocalIpsWithMdns";

/// Adresse à confier au navigateur par défaut quand la fenêtre la refuse.
fn pour_le_navigateur(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto" | "tel")
}

fn ouvrir_dehors(url: &Url) {
    if pour_le_navigateur(url) {
        if let Err(e) = open::that_detached(url.as_str()) {
            eprintln!("Trame : lien non ouvert dans le navigateur ({e})");
        }
    }
}

/// Un lien cliqué dans une note : seulement une adresse web, un mail ou un téléphone, jamais un fichier ni un programme.
fn lien_permis(url: &str) -> Result<Url, String> {
    let url = Url::parse(url).map_err(|e| format!("adresse illisible : {e}"))?;
    if pour_le_navigateur(&url) {
        Ok(url)
    } else {
        Err(format!("adresse refusée : {}", url.scheme()))
    }
}

#[tauri::command]
async fn lien_ouvrir(url: String) -> Result<(), String> {
    open::that_detached(lien_permis(&url)?.as_str()).map_err(|e| e.to_string())
}

/// Une fenêtre de Trame (la principale, ou une note ouverte à part) : mêmes données, mêmes garde-fous. Les options du
/// navigateur intégré doivent être identiques partout, sinon WebView2 refuse d'ouvrir la deuxième.
fn fenetre<'a, R: tauri::Runtime>(app: &'a tauri::AppHandle<R>, nom: &str, url: WebviewUrl) -> WebviewWindowBuilder<'a, R, tauri::AppHandle<R>> {
    WebviewWindowBuilder::new(app, nom, url)
        .title("Trame")
        // la copie de travail du navigateur intégré reste sur la clé, pas dans le profil Windows
        .data_directory(app.state::<lieux::Lieux>().donnees.clone())
        // sous Windows, le glisser-déposer natif de Tauri avale les événements HTML5 :
        // sans ça, glisser un dossier ou une note dans l'appli affiche 🚫 et rien ne se passe
        .disable_drag_drop_handler()
        // partage direct : WebView2 masque les adresses locales derrière un nom « .local » que le PC
        // d'en face ne sait pas résoudre ; on les montre (sinon pas d'ouverture de port possible).
        // Les trois premiers sont les réglages par défaut de Tauri, à garder.
        .additional_browser_args(NAVIGATEUR)
        // jamais de page étrangère dans la fenêtre : le lien part dans le navigateur par défaut
        .on_navigation(|url| {
            if navigation_permise(url) {
                return true;
            }
            ouvrir_dehors(url);
            false
        })
        .on_new_window(|url, _| {
            if navigation_permise(&url) {
                return NewWindowResponse::Allow;
            }
            ouvrir_dehors(&url);
            NewWindowResponse::Deny
        })
}

pub fn run() {
    // relancé par une mise à jour : on laisse à l'ancien exe le temps de se fermer
    if std::env::args().any(|a| a == maj::APRES_MAJ) {
        std::thread::sleep(std::time::Duration::from_millis(1500));
    }
    maj::menage_au_lancement();
    let lieux = lieux::Lieux::detecter();
    // dossiers choisis dans la fenêtre « Choisir un dossier » : seuls permis au coffre (avec @cle)
    // audit 0.3.8 bis : témoin de reprise des anciens réglages écrit dès le démarrage (premier lancement seulement)
    let choisis = lieux::Choisis::au_demarrage(lieux.donnees.join("dossiers-choisis.json"));
    // Trame.exe lancé par un double-clic sur un .trame (ou « Ouvrir avec ») : le paquet attend le coffre
    let au_lancement = ouvrir::AOuvrir::default();
    let args: Vec<String> = std::env::args().collect();
    au_lancement.ajouter(ouvrir::paquets(&args, &std::env::current_dir().unwrap_or_default()));
    tauri::Builder::default()
        // un seul Trame à la fois : relancer l'exe ramène la fenêtre déjà ouverte
        .plugin(tauri_plugin_single_instance::init(|app, args, dossier| {
            // double-clic sur un .trame alors que Trame est déjà ouverte : le chemin arrive ici
            let nouveaux = ouvrir::paquets(&args, std::path::Path::new(&dossier));
            if app.state::<ouvrir::AOuvrir>().ajouter(nouveaux) {
                let _ = app.emit("trame-fichiers", ());
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(lieux)
        .manage(choisis)
        .manage(au_lancement)
        .manage(partage::Barre::default())
        .manage(sauvegarde::Sauvegarde::default())
        .invoke_handler(tauri::generate_handler![
            coffre::trame_lieux,
            coffre::dossier_info,
            coffre::dossiers_anciens,
            coffre::choisir_dossier,
            coffre::enregistrer_sous,
            sauvegarde::sauvegarde_ouvrir,
            sauvegarde::sauvegarde_ecrire,
            sauvegarde::sauvegarde_finir,
            sauvegarde::sauvegarde_abandonner,
            coffre::coffre_lister,
            coffre::coffre_lire,
            coffre::coffre_ecrire,
            coffre::coffre_supprimer,
            relais::relais,
            maj::maj_verifier,
            maj::maj_installer,
            google::google_bureau_dispo,
            google::google_connexion,
            google::google_rafraichir,
            claude::claude_code,
            claude::claude_code_version,
            claude::claude_code_arreter,
            ouvrir::fichiers_a_ouvrir,
            ouvrir::fichier_ouvert_lire,
            partage::barre_taches,
            partage::upnp_ouvrir,
            partage::upnp_fermer,
            fenetres::fenetre_ouvrir,
            fenetres::fenetre_devant,
            fenetres::fenetre_fermer,
            fenetres::fenetres_ouvertes,
            fenetres::fenetre_principale,
            lien_ouvrir,
            essai_rapport,
        ])
        .on_window_event(fenetres::evenement)
        .setup(|app| {
            fenetre(app.handle(), fenetres::PRINCIPALE, WebviewUrl::default())
                .title("Trame")
                .inner_size(1280.0, 820.0)
                .min_inner_size(640.0, 480.0)
                .build()?;
            // ports de la box laissés ouverts par une session précédente (plantage…) : refermés
            tauri::async_runtime::spawn(partage::menage_au_lancement());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Trame n'a pas pu démarrer")
        .run(|_, ev| {
            // en quittant (fenêtre, « Quitter » de la barre des tâches, mise à jour) : ports de la box refermés
            if let tauri::RunEvent::Exit = ev {
                tauri::async_runtime::block_on(partage::fermer_tout());
            }
        });
}

/// Essai automatique de Trame.exe (CI, bureau.yml) : la page écrit ce qu'elle affiche dans le fichier nommé par
/// la variable d'environnement TRAME_ESSAI, puis Trame se ferme (en refermant ce qu'elle a ouvert). Sans cette
/// variable (chez un utilisateur), rien n'est écrit et la commande rend false.
#[tauri::command]
fn essai_rapport<R: tauri::Runtime>(app: tauri::AppHandle<R>, etat: String) -> bool {
    let Some(fichier) = std::env::var_os("TRAME_ESSAI") else { return false };
    if etat.is_empty() {
        return true;
    }
    let _ = std::fs::write(fichier, etat.chars().take(4000).collect::<String>());
    app.exit(0);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(u: &str) -> bool {
        navigation_permise(&Url::parse(u).unwrap())
    }

    #[test]
    fn la_fenetre_reste_dans_l_appli() {
        assert!(ok("tauri://localhost/index.html"));
        assert!(ok("http://tauri.localhost/"));
        assert!(ok("https://tauri.localhost/dessin.html?x=1"));
        assert!(ok("ipc://localhost/coffre_lire"));
        assert!(ok("blob:http://tauri.localhost/1234-abcd"));
        assert!(ok("about:blank"));
        assert!(ok("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"));
        // la page de l'attaquant (lien géant d'un bloc HTML brut) : refusée, ouverte dans le navigateur
        assert!(!ok("https://evil.test/faux-verrou"));
        assert!(!ok("http://tauri.localhost.evil.test/"));
        assert!(!ok("https://www.youtube-nocookie.com/watch?v=x"));
        assert!(!ok("blob:https://evil.test/1234"));
        assert!(!ok("file:///C:/Windows/system32/calc.exe"));
        assert!(!ok("javascript:alert(1)"));
        assert!(pour_le_navigateur(&Url::parse("https://evil.test/").unwrap()));
        assert!(!pour_le_navigateur(&Url::parse("file:///C:/x").unwrap()));
    }

    #[test]
    fn un_lien_clique_n_ouvre_qu_une_adresse() {
        for u in ["https://trame.markcha.fr/aide?x=1#a", "http://192.168.1.2:5000/", "mailto:a@b.fr", "tel:+33102030405"] {
            assert_eq!(lien_permis(u).unwrap().as_str(), u);
        }
        for u in ["file:///C:/Windows/System32/calc.exe", "C:\\Windows\\System32\\calc.exe", "calc.exe", "ms-settings:about", "javascript:alert(1)", "\\\\serveur\\partage", ""] {
            assert!(lien_permis(u).is_err(), "{u}");
        }
    }
}
