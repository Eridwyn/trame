//! Trame, version bureau : une fenêtre qui affiche l'appli (la même que la version navigateur,
//! embarquée dans l'exe) et range tout à côté de Trame.exe.

mod claude;
mod coffre;
mod lieux;
mod relais;

use tauri::{WebviewUrl, WebviewWindowBuilder};

pub fn run() {
    let lieux = lieux::Lieux::detecter();
    let donnees = lieux.donnees.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(lieux)
        .invoke_handler(tauri::generate_handler![
            coffre::trame_lieux,
            coffre::dossier_info,
            coffre::coffre_lister,
            coffre::coffre_lire,
            coffre::coffre_ecrire,
            coffre::coffre_supprimer,
            relais::relais,
            claude::claude_code,
            claude::claude_code_version,
        ])
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Trame")
                .inner_size(1280.0, 820.0)
                .min_inner_size(640.0, 480.0)
                // la copie de travail du navigateur intégré reste sur la clé, pas dans le profil Windows
                .data_directory(donnees.clone())
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Trame n'a pas pu démarrer");
}
