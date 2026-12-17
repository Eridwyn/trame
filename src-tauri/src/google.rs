//! Connexion Google pour Trame.exe : la connexion « application de bureau » de Google (OAuth avec
//! PKCE et retour sur 127.0.0.1). La page de connexion s'ouvre dans le navigateur de Windows ; Google
//! renvoie vers un petit écouteur local, ouvert le temps de la connexion seulement.
//!
//! Contrairement au navigateur (jeton d'une heure, à redemander par un clic), l'exe obtient un
//! « jeton de renouvellement » : la connexion reste valable tant que tu ne la retires pas dans ton
//! compte Google. Ce jeton est rangé par la page, chiffré, dans la copie locale (jamais synchronisé).
//!
//! Accès demandés, chacun avec sa propre connexion :
//! - « drive » : `drive.file` seulement (les fichiers créés par Trame, rien d'autre) ;
//! - « agenda » : les événements de tes agendas Google et leur liste (calendrier du tableau de bord),
//!   demandé seulement quand tu actives le calendrier.
//!
//! L'identifiant client (et son « secret », qui n'en est pas un pour une appli de bureau : Google le
//! dit lui-même) sont fournis à la fabrication : TRAME_GOOGLE_DESKTOP_ID / TRAME_GOOGLE_DESKTOP_SECRET.

use std::time::Duration;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const SCOPE_AGENDA: &str = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly";

/// Accès demandé : (scopes, ce qui doit figurer dans la réponse, message si refusé, nom pour la page de retour).
pub fn acces(quoi: Option<&str>) -> Result<(&'static str, &'static str, &'static str, &'static str), String> {
    match quoi.unwrap_or("drive") {
        "drive" => Ok((SCOPE, SCOPE, "Il faut cocher l’accès « fichiers créés par cette appli » dans la page Google", "Google Drive")),
        "agenda" => Ok((SCOPE_AGENDA, "calendar.events", "Il faut cocher l’accès à tes agendas dans la page Google", "Google Agenda")),
        autre => Err(format!("accès Google inconnu : {autre}")),
    }
}
const AUTH: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN: &str = "https://oauth2.googleapis.com/token";

fn identifiants() -> Option<(String, String)> {
    let id = option_env!("TRAME_GOOGLE_DESKTOP_ID").map(String::from).or_else(|| std::env::var("TRAME_GOOGLE_DESKTOP_ID").ok())?;
    let secret = option_env!("TRAME_GOOGLE_DESKTOP_SECRET").map(String::from).or_else(|| std::env::var("TRAME_GOOGLE_DESKTOP_SECRET").ok()).unwrap_or_default();
    (!id.trim().is_empty()).then(|| (id.trim().to_string(), secret.trim().to_string()))
}

#[derive(Serialize, Deserialize, Debug)]
pub struct Jetons {
    access_token: String,
    expires_in: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    refresh_token: Option<String>,
    #[serde(default)]
    scope: String,
}

#[derive(Deserialize)]
struct ErreurGoogle {
    error: String,
    #[serde(default)]
    error_description: String,
}

fn hasard(n: usize) -> String {
    let mut b = vec![0u8; n];
    ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut b)
        .expect("hasard du système");
    URL_SAFE_NO_PAD.encode(b)
}

pub fn defi_pkce(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// Lit `code` / `state` / `error` dans la première ligne de la requête (« GET /?code=…&state=… HTTP/1.1 »).
pub fn lire_retour(premiere_ligne: &str) -> Option<Vec<(String, String)>> {
    let chemin = premiere_ligne.split_whitespace().nth(1)?;
    let (base, q) = chemin.split_once('?')?;
    if base != "/" {
        return None;
    }
    Some(
        q.split('&')
            .filter_map(|kv| kv.split_once('='))
            .map(|(k, v)| (k.to_string(), crate::coffre::decoder(&v.replace('+', " "))))
            .collect(),
    )
}

async fn echanger(form: &[(&str, &str)]) -> Result<Jetons, String> {
    let corps: String = form.iter().map(|(k, v)| format!("{}={}", k, encoder(v))).collect::<Vec<_>>().join("&");
    let r = reqwest::Client::new()
        .post(TOKEN)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(corps)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("Google injoignable : {}", crate::relais::message_erreur(&e)))?;
    let ok = r.status().is_success();
    let b = r.bytes().await.map_err(|e| e.to_string())?;
    if !ok {
        let e: ErreurGoogle = serde_json::from_slice(&b).unwrap_or(ErreurGoogle { error: "erreur".into(), error_description: String::from_utf8_lossy(&b).into() });
        // « invalid_grant » : connexion retirée dans le compte Google, ou expirée → il faut se reconnecter
        return Err(if e.error == "invalid_grant" { "invalid_grant".into() } else { format!("Google refuse : {} {}", e.error, e.error_description) });
    }
    serde_json::from_slice(&b).map_err(|e| e.to_string())
}

fn encoder(s: &str) -> String {
    s.bytes()
        .map(|c| if c.is_ascii_alphanumeric() || b"-._~".contains(&c) { (c as char).to_string() } else { format!("%{c:02X}") })
        .collect()
}

fn page_ok(nom: &str) -> String {
    format!("<!doctype html><meta charset=utf-8><title>Trame</title><body style=\"font:16px system-ui;text-align:center;padding:60px;color:#1d1b3a\"><h2>✅ Trame est connectée à {nom}</h2><p>Tu peux fermer cet onglet et revenir dans Trame.</p>")
}
const PAGE_KO: &str = "<!doctype html><meta charset=utf-8><title>Trame</title><body style=\"font:16px system-ui;text-align:center;padding:60px;color:#1d1b3a\"><h2>Connexion annulée</h2><p>Tu peux fermer cet onglet et réessayer depuis Trame.</p>";

#[tauri::command]
pub fn google_bureau_dispo() -> bool {
    identifiants().is_some()
}

/// Ouvre la connexion Google dans le navigateur de Windows et attend le retour (5 min max).
#[tauri::command]
pub async fn google_connexion(app: AppHandle, quoi: Option<String>) -> Result<Jetons, String> {
    let (scope, besoin, refus, nom) = acces(quoi.as_deref())?;
    let (id, secret) = identifiants().ok_or("Connexion Google non incluse dans cette version de Trame.exe")?;
    let ecoute = TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
    let redirect = format!("http://127.0.0.1:{}", ecoute.local_addr().map_err(|e| e.to_string())?.port());
    let verifier = hasard(48);
    let state = hasard(16);
    let url = format!(
        "{AUTH}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        encoder(&id), encoder(&redirect), encoder(scope), defi_pkce(&verifier), state
    );
    app.opener().open_url(&url, None::<&str>).map_err(|e| format!("navigateur introuvable : {e}"))?;

    let attente = async {
        loop {
            let (mut s, _) = ecoute.accept().await.map_err(|e| e.to_string())?;
            let mut buf = vec![0u8; 8192];
            let n = s.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let Some(params) = lire_retour(req.lines().next().unwrap_or("")) else {
                let _ = s.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                continue; // favicon & co
            };
            let get = |k: &str| params.iter().find(|(a, _)| a == k).map(|(_, v)| v.clone());
            let bon = get("state").as_deref() == Some(state.as_str()) && get("code").is_some();
            let ok = page_ok(nom);
            let page = if bon { ok.as_str() } else { PAGE_KO };
            let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", page.len(), page).as_bytes()).await;
            if get("state").as_deref() != Some(state.as_str()) {
                continue; // pas notre connexion
            }
            if let Some(e) = get("error") {
                return Err(if e == "access_denied" { "Connexion Google refusée ou annulée".to_string() } else { format!("Google : {e}") });
            }
            return get("code").ok_or_else(|| "réponse de Google incomplète".to_string());
        }
    };
    let code = tokio::time::timeout(Duration::from_secs(300), attente).await.map_err(|_| "Pas de réponse de Google (onglet fermé ?). Réessaie.".to_string())??;
    let mut form = vec![("client_id", id.as_str()), ("code", code.as_str()), ("code_verifier", verifier.as_str()), ("redirect_uri", redirect.as_str()), ("grant_type", "authorization_code")];
    if !secret.is_empty() {
        form.push(("client_secret", secret.as_str()));
    }
    let j = echanger(&form).await?;
    if !j.scope.is_empty() && !j.scope.contains(besoin) {
        return Err(refus.into());
    }
    Ok(j)
}

/// Nouveau jeton d'accès (1 h) à partir du jeton de renouvellement, sans rien demander.
#[tauri::command]
pub async fn google_rafraichir(refresh_token: String) -> Result<Jetons, String> {
    let (id, secret) = identifiants().ok_or("Connexion Google non incluse dans cette version de Trame.exe")?;
    let mut form = vec![("client_id", id.as_str()), ("refresh_token", refresh_token.as_str()), ("grant_type", "refresh_token")];
    if !secret.is_empty() {
        form.push(("client_secret", secret.as_str()));
    }
    echanger(&form).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acces_connus_seulement() {
        assert!(acces(None).unwrap().0.ends_with("drive.file"));
        assert!(acces(Some("agenda")).unwrap().0.contains("calendar.events"));
        assert!(acces(Some("gmail")).is_err());
    }

    #[test]
    fn pkce_comme_la_norme() {
        // exemple de la RFC 7636, annexe B
        assert_eq!(defi_pkce("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert_ne!(hasard(16), hasard(16));
    }

    #[test]
    fn retour_de_google() {
        let p = lire_retour("GET /?state=abc&code=4%2F0Ab-x&scope=https%3A%2F%2Fwww.googleapis.com HTTP/1.1").unwrap();
        assert!(p.contains(&("code".into(), "4/0Ab-x".into())));
        assert!(p.contains(&("state".into(), "abc".into())));
        assert!(lire_retour("GET /favicon.ico HTTP/1.1").is_none());
        assert!(lire_retour("GET /autre?code=x HTTP/1.1").is_none());
    }

    #[test]
    fn encodage_formulaire() {
        assert_eq!(encoder("http://127.0.0.1:5000"), "http%3A%2F%2F127.0.0.1%3A5000");
        assert_eq!(encoder("a b+c"), "a%20b%2Bc");
    }
}
