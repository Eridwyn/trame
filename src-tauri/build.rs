fn main() {
    // identifiant Google « application de bureau », fourni à la fabrication (secrets GitHub)
    println!("cargo:rerun-if-env-changed=TRAME_GOOGLE_DESKTOP_ID");
    println!("cargo:rerun-if-env-changed=TRAME_GOOGLE_DESKTOP_SECRET");
    // exe d'essai (aperçu) : la version publiée sous le même numéro lui est proposée (maj.rs)
    println!("cargo:rerun-if-env-changed=TRAME_APERCU");
    tauri_build::build()
}
