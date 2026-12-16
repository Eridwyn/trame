fn main() {
    // identifiant Google « application de bureau », fourni à la fabrication (secrets GitHub)
    println!("cargo:rerun-if-env-changed=TRAME_GOOGLE_DESKTOP_ID");
    println!("cargo:rerun-if-env-changed=TRAME_GOOGLE_DESKTOP_SECRET");
    tauri_build::build()
}
