// Pas de fenêtre de console noire derrière Trame sous Windows (en version finale).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    trame_lib::run()
}
