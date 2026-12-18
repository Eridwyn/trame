//! Partage direct entre appareils (0.3.7) : ce que seul l'exe sait faire.
//! - une icône dans la zone de notification tant qu'un lien est servi (fermer la fenêtre la range au lieu de quitter) ;
//! - demander à la box d'ouvrir un port (UPnP) pour qu'un lecteur derrière un autre réseau joigne ce PC.
//!
//! Aucun tunnel, aucun relais : si la box refuse, le lecteur garde la version lisible du lien.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};

/// Bail du port ouvert sur la box : renouvelé par l'appli tant que le partage tourne.
const BAIL_UPNP: u32 = 3600;

#[derive(Default)]
pub struct Barre(Mutex<bool>);

const ICONE: &str = "trame-partage";

fn montrer<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Affiche (ou retire) l'icône « Trame partage tes notes » dans la zone de notification.
#[tauri::command]
pub fn barre_taches<R: Runtime>(app: AppHandle<R>, etat: tauri::State<'_, Barre>, actif: bool) -> Result<(), String> {
    let mut affichee = etat.0.lock().map_err(|_| "barre des tâches indisponible".to_string())?;
    if !actif {
        if *affichee {
            let _ = app.remove_tray_by_id(ICONE);
            *affichee = false;
        }
        return Ok(());
    }
    if *affichee {
        return Ok(());
    }
    let ouvrir = MenuItem::with_id(&app, "ouvrir", "Ouvrir Trame", true, None::<&str>).map_err(|e| e.to_string())?;
    let quitter = MenuItem::with_id(&app, "quitter", "Quitter (arrête les partages)", true, None::<&str>).map_err(|e| e.to_string())?;
    let menu = Menu::with_items(&app, &[&ouvrir, &quitter]).map_err(|e| e.to_string())?;
    let mut b = TrayIconBuilder::with_id(ICONE)
        .tooltip("Trame : partage de notes en cours")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "ouvrir" => montrer(app),
            "quitter" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|icone, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                montrer(icone.app_handle());
            }
        });
    if let Some(img) = app.default_window_icon() {
        b = b.icon(img.clone());
    }
    b.build(&app).map_err(|e| e.to_string())?;
    *affichee = true;
    Ok(())
}

#[derive(Serialize, Debug, PartialEq)]
pub struct PortOuvert {
    pub ip: String,
    pub port: u16,
}

/// Seules les adresses du réseau local peuvent être confiées à la box (jamais une adresse publique ou de boucle).
fn adresse_locale(ip: &str) -> Option<Ipv4Addr> {
    let v4: Ipv4Addr = ip.parse().ok()?;
    (v4.is_private() && !v4.is_loopback()).then_some(v4)
}

/// Demande à la box (UPnP) d'ouvrir `port` UDP vers ce PC. `None` : pas de box UPnP, refus, ou adresse refusée.
#[tauri::command]
pub async fn upnp_ouvrir(ip: String, port: u16) -> Result<Option<PortOuvert>, String> {
    let Some(locale) = adresse_locale(&ip) else { return Ok(None) };
    if port == 0 {
        return Ok(None);
    }
    let mut options = igd_next::SearchOptions::default();
    options.bind_addr = SocketAddr::new(IpAddr::V4(locale), 0);
    options.timeout = Some(Duration::from_secs(3));
    options.single_search_timeout = Some(Duration::from_secs(2));
    let Ok(box_) = igd_next::aio::tokio::search_gateway(options).await else { return Ok(None) };
    let Ok(publique) = box_.get_external_ip().await else { return Ok(None) };
    let local = SocketAddr::new(IpAddr::V4(locale), port);
    // même numéro dehors que dedans si libre, sinon celui que la box choisit
    let externe = match box_.add_port(igd_next::PortMappingProtocol::UDP, port, local, BAIL_UPNP, "Trame partage").await {
        Ok(()) => port,
        Err(_) => match box_.add_any_port(igd_next::PortMappingProtocol::UDP, local, BAIL_UPNP, "Trame partage").await {
            Ok(p) => p,
            Err(_) => return Ok(None),
        },
    };
    Ok(Some(PortOuvert { ip: publique.to_string(), port: externe }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seules_les_adresses_locales_vont_a_la_box() {
        assert_eq!(adresse_locale("192.168.1.20"), Some(Ipv4Addr::new(192, 168, 1, 20)));
        assert_eq!(adresse_locale("10.0.0.5"), Some(Ipv4Addr::new(10, 0, 0, 5)));
        assert!(adresse_locale("172.16.3.4").is_some());
        assert!(adresse_locale("8.8.8.8").is_none());
        assert!(adresse_locale("127.0.0.1").is_none());
        assert!(adresse_locale("fe80::1").is_none());
        assert!(adresse_locale("pas une adresse").is_none());
    }
}
