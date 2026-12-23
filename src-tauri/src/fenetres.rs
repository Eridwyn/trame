//! Fenêtres séparées (0.3.12) : une note ouverte à part, dans sa propre fenêtre.
//! L'exe ne fait qu'ouvrir, montrer et fermer les fenêtres. Le contenu, l'enregistrement et le verrouillage
//! restent l'affaire de la page : la fenêtre principale est la seule à écrire (voir src/ui/windows.ts), donc
//! elle vit tant qu'une note est ouverte à part ; la « fermer » la cache.

use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindow, WindowEvent};

pub const PRINCIPALE: &str = "main";
const PREFIXE: &str = "note-";

/// Étiquette de la fenêtre d'une note. Les identifiants de Trame sont faits de lettres et de chiffres : tout autre
/// caractère est refusé (l'identifiant part aussi dans l'adresse de la page).
fn etiquette(note: &str) -> Option<String> {
    let bon = !note.is_empty() && note.len() <= 80 && note.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_');
    bon.then(|| format!("{PREFIXE}{note}"))
}

fn note_de(etiquette: &str) -> Option<&str> {
    etiquette.strip_prefix(PREFIXE)
}

/// Montre la fenêtre (même réduite ou cachée) et la met devant. Rend vrai si elle était cachée.
fn devant<R: Runtime>(w: &WebviewWindow<R>) -> bool {
    let cachee = !w.is_visible().unwrap_or(true);
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
    cachee
}

/// Ouvre la note dans sa fenêtre, ou met devant celle où elle est déjà (une note n'est ouverte qu'une fois).
/// Rend vrai si une fenêtre a été créée. `async` : sous Windows, créer une fenêtre dans une commande ordinaire bloque.
#[tauri::command]
pub async fn fenetre_ouvrir<R: Runtime>(app: AppHandle<R>, note: String, largeur: f64, hauteur: f64) -> Result<bool, String> {
    let nom = etiquette(&note).ok_or("note inconnue")?;
    if let Some(w) = app.get_webview_window(&nom) {
        devant(&w);
        return Ok(false);
    }
    let deja = app.webview_windows().keys().filter(|k| note_de(k).is_some()).count();
    let mut b = crate::fenetre(&app, &nom, WebviewUrl::App(format!("index.html?note={note}").into()))
        .inner_size(largeur.clamp(480.0, 4000.0), hauteur.clamp(360.0, 3000.0))
        .min_inner_size(480.0, 360.0)
        // le titre suit la note (et redevient « Trame » coffre verrouillé)
        .on_document_title_changed(|w, titre| {
            let _ = w.set_title(&titre);
        });
    // en cascade à côté de la fenêtre principale, sans la recouvrir exactement ni les autres notes
    if let Some(p) = app.get_webview_window(PRINCIPALE) {
        if p.is_visible().unwrap_or(false) && !p.is_minimized().unwrap_or(false) {
            if let (Ok(pos), Ok(ech)) = (p.outer_position(), p.scale_factor()) {
                let pos = pos.to_logical::<f64>(ech);
                let pas = 36.0 * ((deja % 8) + 1) as f64;
                b = b.position(pos.x + pas, pos.y + pas);
            }
        }
    }
    b.build().map_err(|e| e.to_string())?;
    Ok(true)
}

/// Met devant la fenêtre d'une note ; faux si elle n'est pas ouverte à part.
#[tauri::command]
pub fn fenetre_devant<R: Runtime>(app: AppHandle<R>, note: String) -> bool {
    etiquette(&note).and_then(|n| app.get_webview_window(&n)).map(|w| devant(&w)).is_some()
}

/// Ferme la fenêtre d'une note, sans rien demander à sa page (elle a déjà enregistré).
#[tauri::command]
pub fn fenetre_fermer<R: Runtime>(app: AppHandle<R>, note: String) {
    if let Some(w) = etiquette(&note).and_then(|n| app.get_webview_window(&n)) {
        let _ = w.destroy();
    }
}

/// Notes ouvertes à part en ce moment.
#[tauri::command]
pub fn fenetres_ouvertes<R: Runtime>(app: AppHandle<R>) -> Vec<String> {
    app.webview_windows().keys().filter_map(|k| note_de(k)).map(str::to_string).collect()
}

/// Montre la fenêtre principale ; vrai si elle était cachée (fermée pendant que des notes restaient ouvertes).
#[tauri::command]
pub fn fenetre_principale<R: Runtime>(app: AppHandle<R>) -> bool {
    app.get_webview_window(PRINCIPALE).map(|w| devant(&w)).unwrap_or(false)
}

/// Une fenêtre de note a disparu (fermée, plantée) : la principale l'apprend, quoi qu'il soit arrivé à sa page.
pub fn evenement<R: Runtime>(fenetre: &tauri::Window<R>, ev: &WindowEvent) {
    if let (WindowEvent::Destroyed, Some(note)) = (ev, note_de(fenetre.label())) {
        let _ = fenetre.app_handle().emit_to(PRINCIPALE, "trame-fenetre-fermee", note.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn etiquettes_des_notes() {
        assert_eq!(etiquette("mj3k2a9x").as_deref(), Some("note-mj3k2a9x"));
        assert_eq!(note_de("note-mj3k2a9x"), Some("mj3k2a9x"));
        assert_eq!(note_de("main"), None);
        for mauvais in ["", "a&b", "../x", "a b", "é", "a#b", "a?b"] {
            assert_eq!(etiquette(mauvais), None, "{mauvais}");
        }
        assert_eq!(etiquette(&"a".repeat(81)), None);
    }
}
