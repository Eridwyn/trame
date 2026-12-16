//! Trame, version bureau : une fenêtre qui affiche l'appli (la même que la version navigateur,
//! embarquée dans l'exe) et range tout à côté de Trame.exe.

mod claude;
mod coffre;
mod google;
mod lieux;
mod maj;
mod ouvrir;
mod relais;

use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub fn run() {
    // relancé par une mise à jour : on laisse à l'ancien exe le temps de se fermer
    if std::env::args().any(|a| a == maj::APRES_MAJ) {
        std::thread::sleep(std::time::Duration::from_millis(1500));
    }
    maj::menage_au_lancement();
    let lieux = lieux::Lieux::detecter();
    let donnees = lieux.donnees.clone();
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
        .plugin(tauri_plugin_opener::init())
        .manage(lieux)
        .manage(au_lancement)
        .invoke_handler(tauri::generate_handler![
            coffre::trame_lieux,
            coffre::dossier_info,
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
            ouvrir::fichiers_a_ouvrir,
            ouvrir::fichier_ouvert_lire,
        ])
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Trame")
                .inner_size(1280.0, 820.0)
                .min_inner_size(640.0, 480.0)
                // la copie de travail du navigateur intégré reste sur la clé, pas dans le profil Windows
                .data_directory(donnees.clone())
                // sous Windows, le glisser-déposer natif de Tauri avale les événements HTML5 :
                // sans ça, glisser un dossier ou une note dans l'appli affiche 🚫 et rien ne se passe
                .disable_drag_drop_handler()
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Trame n'a pas pu démarrer");
}
