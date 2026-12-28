# tauri-plugin-single-instance, avec zbus 6

Copie du paquet publié `tauri-plugin-single-instance` 2.5.5 (Tauri, licences Apache-2.0 et MIT, fichiers joints).

Différences avec l'original : `src/platform_impl/linux.rs` et `Cargo.toml` seulement. La dépendance Linux `zbus` passe de la version 5 à la version 6.9, qui corrige
[RUSTSEC-2026-0724](https://rustsec.org/advisories/RUSTSEC-2026-0724). Cette version n'a plus d'appels bloquants : le code Linux attend
sur le moteur de Tauri. Le code pour Windows et macOS est identique à l'original.

À supprimer, avec la section `[patch.crates-io]` de `src-tauri/Cargo.toml`, dès que Tauri publie une version qui
accepte zbus 6.9 ou plus.
