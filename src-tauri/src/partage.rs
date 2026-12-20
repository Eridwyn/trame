//! Partage direct entre appareils (0.3.7) : ce que seul l'exe sait faire.
//! - une icône dans la zone de notification tant qu'un lien est servi (fermer la fenêtre la range au lieu de quitter) ;
//! - demander à la box d'ouvrir un port (UPnP) pour qu'un lecteur derrière un autre réseau joigne ce PC.
//!
//! Aucun tunnel, aucun relais : si la box refuse, le lecteur garde la version lisible du lien.

use std::collections::HashMap;
use std::future::Future;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use igd_next::aio::tokio::Tokio;
use igd_next::aio::Gateway;
use igd_next::PortMappingProtocol;

use serde::Serialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Bail du port ouvert sur la box. Un lecteur n'a besoin du port que le temps de se connecter et de recevoir
/// la note (une nouvelle connexion, donc un nouveau port, à chaque lecture) : pas de renouvellement. Le port est
/// refermé dès la fin de la lecture (`upnp_fermer`) ; le bail court referme de lui-même un port oublié.
const BAIL_UPNP: u32 = 600;
/// Box trouvée (ou pas) pour une adresse locale : gardée un moment, pour ne pas la rechercher à chaque lecture.
const GARDE_BOX: Duration = Duration::from_secs(600);
const GARDE_SANS_BOX: Duration = Duration::from_secs(300);
/// Chaque échange avec la box : 3 s au plus (sans réponse, le lecteur n'attend pas).
const DELAI_BOX: Duration = Duration::from_secs(3);

type Box_ = Option<(Gateway<Tokio>, IpAddr)>;
/// box (et adresse publique) par adresse locale, avec l'heure où on l'a cherchée
type Boxes = HashMap<Ipv4Addr, (Box_, Instant)>;
static BOXES: Mutex<Option<Boxes>> = Mutex::new(None);
/// ports ouverts : port local -> (box, port externe)
type Ouverts = HashMap<u16, (Gateway<Tokio>, u16)>;
static OUVERTS: Mutex<Option<Ouverts>> = Mutex::new(None);

async fn borne<T, E>(f: impl Future<Output = Result<T, E>>) -> Option<T> {
    tokio::time::timeout(DELAI_BOX, f).await.ok()?.ok()
}

/// La box de cette adresse locale, depuis la mémoire si on l'a cherchée récemment.
async fn box_de(locale: Ipv4Addr) -> Box_ {
    if let Some((b, quand)) = BOXES.lock().ok().and_then(|m| m.as_ref().and_then(|m| m.get(&locale).cloned())) {
        let garde = if b.is_some() { GARDE_BOX } else { GARDE_SANS_BOX };
        if quand.elapsed() < garde {
            return b;
        }
    }
    let mut options = igd_next::SearchOptions::default();
    options.bind_addr = SocketAddr::new(IpAddr::V4(locale), 0);
    options.timeout = Some(Duration::from_secs(3));
    options.single_search_timeout = Some(Duration::from_secs(2));
    let trouvee = match igd_next::aio::tokio::search_gateway(options).await {
        Ok(b) => borne(b.get_external_ip()).await.map(|ip| (b, ip)),
        Err(_) => None,
    };
    if let Ok(mut m) = BOXES.lock() {
        m.get_or_insert_with(HashMap::new).insert(locale, (trouvee.clone(), Instant::now()));
    }
    trouvee
}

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

/// « Quitter » : la page enregistre d'abord (comme en fermant la fenêtre) puis ferme Trame ;
/// si elle ne répond pas, Trame quitte quand même au bout de 25 s (la fenêtre peut prendre 20 s pour un dessin ouvert).
fn quitter_proprement<R: Runtime>(app: &AppHandle<R>) {
    if app.emit("trame-quitter", ()).is_err() {
        app.exit(0);
        return;
    }
    let h = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(25)).await;
        h.exit(0);
    });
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
            "quitter" => quitter_proprement(app),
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

/// Ports que la page peut faire ouvrir : ceux que WebRTC reçoit de Windows (plage dynamique 49152-65535),
/// jamais un port de service (SSDP 1900, WSD 3702, mDNS 5353, LLMNR 5355… : audit 0.3.8).
fn port_permis(port: u16) -> bool {
    port >= 49152
}

/// Nom des ouvertures de port de Trame sur la box (pour les retrouver et les refermer).
const DESCRIPTION: &str = "Trame partage";

/// Demande à la box (UPnP) d'ouvrir `port` UDP vers ce PC. `None` : pas de box UPnP, refus, ou adresse refusée.
#[tauri::command]
pub async fn upnp_ouvrir(ip: String, port: u16) -> Result<Option<PortOuvert>, String> {
    let Some(locale) = adresse_locale(&ip) else { return Ok(None) };
    if !port_permis(port) {
        return Ok(None);
    }
    let Some((box_, publique)) = box_de(locale).await else { return Ok(None) };
    let local = SocketAddr::new(IpAddr::V4(locale), port);
    // même numéro dehors que dedans si libre, sinon celui que la box choisit
    let externe = match borne(box_.add_port(PortMappingProtocol::UDP, port, local, BAIL_UPNP, DESCRIPTION)).await {
        Some(()) => port,
        None => match borne(box_.add_any_port(PortMappingProtocol::UDP, local, BAIL_UPNP, DESCRIPTION)).await {
            Some(p) => p,
            None => return Ok(None),
        },
    };
    if let Ok(mut m) = OUVERTS.lock() {
        m.get_or_insert_with(HashMap::new).insert(port, (box_, externe));
    }
    Ok(Some(PortOuvert { ip: publique.to_string(), port: externe }))
}

/// Referme sur la box le port ouvert pour ce port local (lecture terminée).
#[tauri::command]
pub async fn upnp_fermer(port: u16) -> Result<(), String> {
    let ouvert = OUVERTS.lock().ok().and_then(|mut m| m.as_mut().and_then(|m| m.remove(&port)));
    if let Some((box_, externe)) = ouvert {
        let _ = borne(box_.remove_port(PortMappingProtocol::UDP, externe)).await;
    }
    Ok(())
}

/// Quitter Trame : tous les ports encore ouverts sont refermés tout de suite (pas au bout du bail ; certaines
/// box ignorent les baux et les garderaient ouverts pour toujours). 4 s au plus.
pub async fn fermer_tout() {
    let tous: Vec<(Gateway<Tokio>, u16)> = OUVERTS.lock().ok().and_then(|mut m| m.take()).map(|m| m.into_values().collect()).unwrap_or_default();
    if tous.is_empty() {
        return;
    }
    let _ = tokio::time::timeout(Duration::from_secs(4), async {
        for (box_, externe) in tous {
            let _ = borne(box_.remove_port(PortMappingProtocol::UDP, externe)).await;
        }
    })
    .await;
}

/// L'adresse locale par laquelle ce PC sort vers Internet (rien n'est envoyé : « connect » UDP ne fait que choisir).
fn adresse_sortante() -> Option<Ipv4Addr> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.0.2.1:9").ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(v4) => adresse_locale(&v4.to_string()),
        IpAddr::V6(_) => None,
    }
}

/// Au lancement : les ouvertures « Trame partage » de CE PC laissées par une session précédente (plantage,
/// coupure de courant, box qui ignore les baux) sont refermées. Celles des autres appareils ne sont pas touchées.
pub async fn menage_au_lancement() {
    let Some(locale) = adresse_sortante() else { return };
    let Some((box_, _)) = box_de(locale).await else { return };
    let ici = locale.to_string();
    let mut vieux = Vec::new();
    for i in 0..64u32 {
        let Some(e) = borne(box_.get_generic_port_mapping_entry(i)).await else { break };
        if e.port_mapping_description == DESCRIPTION && e.internal_client == ici && matches!(e.protocol, PortMappingProtocol::UDP) {
            vieux.push(e.external_port);
        }
    }
    for p in vieux {
        // audit 0.3.8 : une ouverture faite par CETTE session pendant le ménage (lecteur arrivé tout de suite) reste
        let a_nous = OUVERTS.lock().ok().is_some_and(|m| m.as_ref().is_some_and(|m| m.values().any(|(_, e)| *e == p)));
        if !a_nous {
            let _ = borne(box_.remove_port(PortMappingProtocol::UDP, p)).await;
        }
    }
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

    #[test]
    fn jamais_un_port_systeme() {
        assert!(!port_permis(0));
        assert!(!port_permis(137));
        assert!(!port_permis(1023));
        assert!(!port_permis(1900));
        assert!(!port_permis(5353));
        assert!(!port_permis(49151));
        assert!(port_permis(49152));
        assert!(port_permis(54321));
        assert!(port_permis(65535));
    }
}
