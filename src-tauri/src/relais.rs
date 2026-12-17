//! Le relais de Trame, dans l'exe : remplace le petit serveur Node (scripts/webdav-proxy.mjs) que
//! lançait Lancer-Trame.cmd. Même rôle, mêmes règles :
//! - WebDAV vers le NAS (une page web ne peut pas parler au NAS à cause de CORS ; l'exe, si) ;
//!   certificat « auto-signé » accepté seulement si l'utilisateur l'a demandé ;
//! - capture de pages web pour le clipper (lecture seule, 5 redirections, 25 Mo max).
//!
//! Aucun port n'est ouvert : seule la fenêtre de Trame peut appeler ces commandes. Le contenu est
//! déjà chiffré par la page ; le relais ne garde rien.
//!
//! Réponse rendue à la page : 4 octets (taille de l'en-tête JSON, gros-boutiste), l'en-tête JSON
//! `{status, headers}`, puis le corps brut.

use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::{redirect, Client, Method};
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};

const METHODES: [&str; 7] = ["GET", "PUT", "DELETE", "MKCOL", "MOVE", "PROPFIND", "OPTIONS"];
const PASSE: [&str; 7] = ["authorization", "depth", "destination", "overwrite", "content-type", "content-length", "if-match"];
const RENDU: [&str; 4] = ["content-type", "content-length", "etag", "last-modified"];
const CLIP_MAX: usize = 25 * 1024 * 1024;
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

#[derive(Serialize)]
struct Tete {
    status: u16,
    headers: HashMap<String, String>,
}

#[derive(Deserialize)]
struct Demande {
    /// « dav » ou « clip »
    mode: String,
    method: String,
    url: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    insecure: bool,
    /// clip : adresse tapée par la personne (la page à capturer). Sinon (images d'une page capturée…),
    /// jamais le réseau local, ni par le nom, ni par l'IP réellement résolue.
    #[serde(default)]
    tapee: bool,
    /// clip d'une image : adresse finale de la page capturée (une page du réseau local peut y prendre ses images)
    #[serde(default)]
    depuis: Option<String>,
}

fn emballer(status: u16, headers: HashMap<String, String>, corps: &[u8]) -> Vec<u8> {
    let tete = serde_json::to_vec(&Tete { status, headers }).unwrap_or_default();
    let mut out = Vec::with_capacity(4 + tete.len() + corps.len());
    out.extend_from_slice(&(tete.len() as u32).to_be_bytes());
    out.extend_from_slice(&tete);
    out.extend_from_slice(corps);
    out
}

fn texte(status: u16, t: &str) -> Vec<u8> {
    let mut h = HashMap::new();
    h.insert("content-type".into(), "text/plain; charset=utf-8".into());
    emballer(status, h, t.as_bytes())
}

fn client(insecure: bool, clip: bool) -> &'static Client {
    static C: [OnceLock<Client>; 3] = [OnceLock::new(), OnceLock::new(), OnceLock::new()];
    let i = if clip { 2 } else { insecure as usize };
    C[i].get_or_init(|| {
        let b = Client::builder().connect_timeout(Duration::from_secs(15));
        let b = if clip {
            client_clip(b, None)
        } else {
            // comme le relais Node : pas de redirection suivie, 60 s max
            b.redirect(redirect::Policy::none()).timeout(Duration::from_secs(60)).danger_accept_invalid_certs(insecure)
        };
        b.build().expect("client HTTP")
    })
}

/// Client du clipper : redirections contrôlées, et résolveur qui refuse les IP locales (sauf pour `permis`,
/// le nom tapé par la personne, ou « * » : tout, quand elle a tapé une adresse locale). Le contrôle porte sur l'IP réellement connectée : un nom public qui
/// pointe vers 192.168.x.x (nip.io, rebinding DNS), y compris après une redirection, est refusé.
fn client_clip(b: reqwest::ClientBuilder, permis: Option<String>) -> reqwest::ClientBuilder {
    b.redirect(redirect::Policy::custom(politique_clip))
        .user_agent(UA)
        .timeout(Duration::from_secs(30))
        .dns_resolver(std::sync::Arc::new(ResolveurPublic { permis }))
}

/// Résolveur DNS qui écarte les adresses locales (box, NAS, ce PC…).
struct ResolveurPublic {
    permis: Option<String>,
}

impl reqwest::dns::Resolve for ResolveurPublic {
    fn resolve(&self, nom: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let nom = nom.as_str().to_ascii_lowercase();
        let local_ok = self.permis.as_deref().is_some_and(|p| p == "*" || p.eq_ignore_ascii_case(nom.trim_end_matches('.')));
        Box::pin(async move {
            let adresses: Vec<std::net::SocketAddr> = tokio::net::lookup_host((nom.as_str(), 0)).await?.collect();
            let gardees = filtrer_ip(adresses, local_ok);
            if gardees.is_empty() {
                return Err(format!("adresse du réseau local refusée ({nom})").into());
            }
            Ok(Box::new(gardees.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// Garde les IP publiques (toutes si `local_ok`).
fn filtrer_ip(adresses: Vec<std::net::SocketAddr>, local_ok: bool) -> Vec<std::net::SocketAddr> {
    adresses.into_iter().filter(|a| local_ok || !local_ip(a.ip())).collect()
}

/// Adresse du réseau local ou de ce PC (box, NAS, imprimante, service local…).
pub fn adresse_locale(u: &reqwest::Url) -> bool {
    use std::net::IpAddr;
    match u.host() {
        Some(url::Host::Ipv4(ip)) => local_ip(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => local_ip(IpAddr::V6(ip)),
        Some(url::Host::Domain(d)) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            !d.contains('.') || d == "localhost" || [".localhost", ".local", ".lan", ".home", ".internal", ".home.arpa"].iter().any(|s| d.ends_with(s))
        }
        None => true,
    }
}

fn local_ip(ip: std::net::IpAddr) -> bool {
    use std::net::IpAddr;
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_loopback() || v.is_link_local() || v.is_unspecified() || v.is_broadcast() || v.octets()[0] == 100 && (64..128).contains(&v.octets()[1]),
        IpAddr::V6(v) => v.is_loopback() || v.is_unspecified() || (v.segments()[0] & 0xfe00) == 0xfc00 || (v.segments()[0] & 0xffc0) == 0xfe80 || v.to_ipv4_mapped().is_some_and(|m| local_ip(IpAddr::V4(m))),
    }
}

/// Clipper : 5 redirections au plus ; une page publique ne peut pas rediriger vers le réseau local
/// (audit : elle ferait lire à Trame l'interface d'une box ou d'un NAS, recopiée dans la note).
fn politique_clip(a: redirect::Attempt) -> redirect::Action {
    if a.previous().len() >= 5 {
        return a.error("Trop de redirections");
    }
    let depart_public = a.previous().first().is_some_and(|u| !adresse_locale(u));
    if depart_public && adresse_locale(a.url()) {
        return a.error("redirection vers le réseau local refusée");
    }
    a.follow()
}

/// Message d'erreur réseau compris par la page (src/sync/webdav.ts, src/clip/web.ts).
pub fn message_erreur(e: &reqwest::Error) -> String {
    let mut detail = format!("{e}");
    let mut src: Option<&dyn std::error::Error> = std::error::Error::source(e);
    while let Some(s) = src {
        detail.push_str(" : ");
        detail.push_str(&s.to_string());
        src = s.source();
    }
    let d = detail.to_lowercase();
    if d.contains("certificate") || d.contains("unknownissuer") || d.contains("certificat") {
        "certificate invalide (self-signed ?)".into()
    } else if e.is_timeout() {
        "ne répond pas".into()
    } else if d.contains("dns") || d.contains("resolve") || d.contains("no such host") || d.contains("failed to lookup") {
        "ENOTFOUND : adresse inconnue".into()
    } else if e.is_connect() {
        format!("ECONNREFUSED : connexion impossible ({detail})")
    } else {
        detail
    }
}

async fn dav(d: Demande, corps: Vec<u8>) -> Vec<u8> {
    let url = match reqwest::Url::parse(&d.url) {
        Ok(u) if u.scheme() == "http" || u.scheme() == "https" => u,
        _ => return texte(400, "Adresse invalide"),
    };
    if !METHODES.contains(&d.method.as_str()) {
        return texte(400, "Requête refusée");
    }
    let Ok(m) = Method::from_bytes(d.method.as_bytes()) else { return texte(400, "Requête refusée") };
    let mut r = client(d.insecure, false).request(m, url);
    for (k, v) in &d.headers {
        let k = k.to_ascii_lowercase();
        if PASSE.contains(&k.as_str()) && k != "content-length" {
            r = r.header(k, v);
        }
    }
    if !corps.is_empty() {
        r = r.body(corps);
    }
    match r.send().await {
        Ok(rep) => {
            let status = rep.status().as_u16();
            let mut h = HashMap::new();
            for k in RENDU {
                if let Some(v) = rep.headers().get(k).and_then(|v| v.to_str().ok()) {
                    h.insert(k.to_string(), v.to_string());
                }
            }
            match rep.bytes().await {
                Ok(b) => emballer(status, h, &b),
                Err(e) => texte(502, &format!("NAS injoignable : {}", message_erreur(&e))),
            }
        }
        Err(e) => texte(502, &format!("NAS injoignable : {}", message_erreur(&e))),
    }
}

async fn clip(d: Demande) -> Vec<u8> {
    let url = match reqwest::Url::parse(&d.url) {
        Ok(u) if u.scheme() == "http" || u.scheme() == "https" => u,
        _ => return texte(400, "Adresse refusée"),
    };
    // images d'une page capturée (ou toute adresse que la personne n'a pas tapée) : jamais le réseau local,
    // sauf pour une page elle-même prise sur le réseau local (NAS, intranet)
    let page_locale = d.depuis.as_deref().and_then(|p| reqwest::Url::parse(p).ok()).is_some_and(|p| adresse_locale(&p));
    if !d.tapee && !page_locale && adresse_locale(&url) {
        return texte(403, "Adresse du réseau local refusée");
    }
    // adresse tapée : son propre nom peut viser le réseau local (NAS…), pas une redirection vers un autre nom ;
    // une adresse locale tapée (le NAS) peut rediriger dans le réseau local
    let propre;
    let c = if d.tapee || page_locale {
        let permis = if page_locale || adresse_locale(&url) { Some("*".to_string()) } else { url.host_str().map(|h| h.trim_end_matches('.').to_string()) };
        match client_clip(Client::builder().connect_timeout(Duration::from_secs(15)), permis).build() {
            Ok(c) => {
                propre = c;
                &propre
            }
            Err(e) => return texte(500, &e.to_string()),
        }
    } else {
        client(false, true)
    };
    let rep = c
        .get(url)
        .header("accept", "text/html,application/xhtml+xml,image/*,*/*;q=0.8")
        .header("accept-language", "fr-FR,fr;q=0.9,en;q=0.7")
        .send()
        .await;
    let rep = match rep {
        Ok(r) => r,
        Err(e) if e.is_redirect() => return texte(508, &format!("Redirection refusée : {}", message_erreur(&e))),
        Err(e) if message_erreur(&e).contains("réseau local refusée") => return texte(403, "Adresse du réseau local refusée"),
        Err(e) => return texte(502, &format!("Site injoignable : {}", message_erreur(&e))),
    };
    if rep.content_length().unwrap_or(0) as usize > CLIP_MAX {
        return texte(413, "Trop gros");
    }
    let status = rep.status().as_u16();
    let mut h = HashMap::new();
    h.insert("content-type".into(), rep.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string());
    h.insert("x-trame-final-url".into(), rep.url().to_string());
    let mut corps = Vec::new();
    let mut flux = rep.bytes_stream();
    while let Some(c) = flux.next().await {
        match c {
            Ok(c) => {
                corps.extend_from_slice(&c);
                if corps.len() > CLIP_MAX {
                    return texte(413, "Trop gros");
                }
            }
            Err(e) => return texte(502, &format!("Site injoignable : {}", message_erreur(&e))),
        }
    }
    emballer(status, h, &corps)
}

/// La demande arrive dans l'en-tête `x-demande` (JSON encodé avec encodeURIComponent), le corps brut à part.
#[tauri::command]
pub async fn relais(request: Request<'_>) -> Result<Response, String> {
    let brut = request.headers().get("x-demande").and_then(|v| v.to_str().ok()).ok_or("demande manquante")?;
    let d: Demande = serde_json::from_str(&crate::coffre::decoder(brut)).map_err(|e| e.to_string())?;
    let corps = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        _ => Vec::new(),
    };
    Ok(Response::new(match d.mode.as_str() {
        "dav" => dav(d, corps).await,
        "clip" if d.method == "GET" => clip(d).await,
        _ => texte(403, "Relais réservé à Trame"),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresses_locales() {
        let l = |u: &str| adresse_locale(&reqwest::Url::parse(u).unwrap());
        for u in ["http://127.0.0.1/", "http://192.168.1.1/", "http://10.0.0.5:5000/", "http://[::1]/", "http://localhost:8080/", "http://nas/", "http://diskstation.local/", "http://172.16.3.4/", "http://169.254.1.1/", "http://[::ffff:192.168.1.1]/"] {
            assert!(l(u), "{u}");
        }
        for u in ["https://exemple.fr/", "http://93.184.216.34/", "https://[2a00:1450::1]/"] {
            assert!(!l(u), "{u}");
        }
    }
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    /// Mini serveur HTTP : renvoie à chaque requête ce que `rep` décide, et note ce qu'il a reçu.
    fn serveur(rep: impl Fn(&str, &str, &HashMap<String, String>, &[u8]) -> String + Send + 'static) -> (String, std::sync::mpsc::Receiver<String>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let adr = format!("http://{}", l.local_addr().unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for s in l.incoming() {
                let mut s = s.unwrap();
                let mut r = BufReader::new(s.try_clone().unwrap());
                let mut ligne = String::new();
                r.read_line(&mut ligne).unwrap();
                let mut p = ligne.split_whitespace();
                let (m, chemin) = (p.next().unwrap_or("").to_string(), p.next().unwrap_or("").to_string());
                let mut h = HashMap::new();
                loop {
                    let mut l = String::new();
                    r.read_line(&mut l).unwrap();
                    if l.trim().is_empty() { break; }
                    if let Some((k, v)) = l.trim().split_once(':') { h.insert(k.to_ascii_lowercase(), v.trim().to_string()); }
                }
                let n: usize = h.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
                let mut corps = vec![0; n];
                r.read_exact(&mut corps).unwrap();
                tx.send(format!("{m} {chemin} depth={} auth={} corps={}", h.get("depth").cloned().unwrap_or_default(), h.contains_key("authorization"), String::from_utf8_lossy(&corps))).unwrap();
                s.write_all(rep(&m, &chemin, &h, &corps).as_bytes()).unwrap();
            }
        });
        (adr, rx)
    }

    fn lire(b: Vec<u8>) -> (u16, HashMap<String, String>, Vec<u8>) {
        // on refait le chemin inverse comme la page (src/platform/relay.ts)
        let n = u32::from_be_bytes(b[0..4].try_into().unwrap()) as usize;
        let t: serde_json::Value = serde_json::from_slice(&b[4..4 + n]).unwrap();
        let h = t["headers"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
        (t["status"].as_u64().unwrap() as u16, h, b[4 + n..].to_vec())
    }

    fn demande(mode: &str, method: &str, url: &str, headers: &[(&str, &str)]) -> Demande {
        Demande { mode: mode.into(), method: method.into(), url: url.into(), headers: headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), insecure: false, tapee: true, depuis: None }
    }

    #[tokio::test]
    async fn dav_transmet_methode_entetes_corps_et_rend_le_statut() {
        let (adr, rx) = serveur(|_, _, _, _| "HTTP/1.1 207 Multi-Status\r\nContent-Type: application/xml\r\nETag: \"e1\"\r\nContent-Length: 5\r\nConnection: close\r\n\r\n<x/>\n".into());
        let d = demande("dav", "PROPFIND", &format!("{adr}/home/Trame/"), &[("Depth", "1"), ("Authorization", "Basic eDp5"), ("x-autre", "non")]);
        let (st, h, corps) = lire(dav(d, b"<propfind/>".to_vec()).await);
        assert_eq!(st, 207);
        assert_eq!(h.get("etag").unwrap(), "\"e1\"");
        assert_eq!(corps, b"<x/>\n");
        assert_eq!(rx.recv().unwrap(), "PROPFIND /home/Trame/ depth=1 auth=true corps=<propfind/>");
    }

    #[tokio::test]
    async fn dav_refuse_methode_et_adresse() {
        assert_eq!(lire(dav(demande("dav", "POST", "http://127.0.0.1:1/", &[]), vec![]).await).0, 400);
        assert_eq!(lire(dav(demande("dav", "GET", "file:///etc/passwd", &[]), vec![]).await).0, 400);
    }

    #[tokio::test]
    async fn nas_eteint_message_clair() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let adr = format!("http://{}/", l.local_addr().unwrap());
        drop(l);
        let (st, _, corps) = lire(dav(demande("dav", "GET", &adr, &[]), vec![]).await);
        assert_eq!(st, 502);
        let t = String::from_utf8(corps).unwrap();
        assert!(t.starts_with("NAS injoignable : ECONNREFUSED"), "{t}");
    }

    #[tokio::test]
    async fn clip_suit_les_redirections_et_rend_l_adresse_finale() {
        let (adr, _rx) = serveur(|_, chemin, _, _| {
            if chemin == "/vieux" {
                "HTTP/1.1 301 Moved\r\nLocation: /article\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()
            } else {
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: 9\r\nConnection: close\r\n\r\n<p>ok</p>".into()
            }
        });
        let (st, h, corps) = lire(clip(demande("clip", "GET", &format!("{adr}/vieux"), &[])).await);
        assert_eq!(st, 200);
        assert_eq!(h.get("x-trame-final-url").unwrap(), &format!("{adr}/article"));
        assert_eq!(corps, b"<p>ok</p>");
        assert_eq!(lire(clip(demande("clip", "GET", "javascript:alert(1)", &[])).await).0, 400);
    }

    #[tokio::test]
    async fn clip_image_vers_le_reseau_local_refusee() {
        // une image d'une page capturée (adresse non tapée) vers la box : refusée sans même la contacter
        let (adr, rx) = serveur(|_, _, _, _| "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 1\r\nConnection: close\r\n\r\nx".into());
        let mut d = demande("clip", "GET", &format!("{adr}/cgi-bin/reboot"), &[]);
        d.tapee = false;
        assert_eq!(lire(clip(d).await).0, 403);
        let mut d = demande("clip", "GET", "http://192.168.1.1/cgi-bin/reboot", &[]);
        d.tapee = false;
        assert_eq!(lire(clip(d).await).0, 403);
        // « localhost. » (point final) : reconnu aussi
        let port = adr.rsplit(':').next().unwrap();
        let mut d = demande("clip", "GET", &format!("http://localhost.:{port}/x"), &[]);
        d.tapee = false;
        assert_eq!(lire(clip(d).await).0, 403);
        assert!(rx.try_recv().is_err(), "aucune requête ne doit arriver au réseau local");
        // image d'une page publique : refusée ; d'une page du réseau local (NAS, intranet) : permise
        let mut d = demande("clip", "GET", &format!("{adr}/logo.png"), &[]);
        d.tapee = false;
        d.depuis = Some("https://exemple.fr/article".into());
        assert_eq!(lire(clip(d).await).0, 403);
        let mut d = demande("clip", "GET", &format!("{adr}/logo.png"), &[]);
        d.tapee = false;
        d.depuis = Some(format!("{adr}/wiki"));
        assert_eq!(lire(clip(d).await).0, 200);
    }

    #[tokio::test]
    async fn resolveur_ecarte_les_ip_locales() {
        use reqwest::dns::Resolve;
        let r = ResolveurPublic { permis: None };
        assert!(r.resolve("localhost".parse().unwrap()).await.is_err());
        let r = ResolveurPublic { permis: Some("localhost".into()) };
        assert!(r.resolve("localhost".parse().unwrap()).await.is_ok());
        let a: Vec<std::net::SocketAddr> = vec!["192.168.1.1:0".parse().unwrap(), "93.184.216.34:0".parse().unwrap(), "[fe80::1]:0".parse().unwrap()];
        assert_eq!(filtrer_ip(a.clone(), false), vec!["93.184.216.34:0".parse().unwrap()]);
        assert_eq!(filtrer_ip(a, true).len(), 3);
    }

    /// Essai manuel sur un serveur HTTPS à certificat auto-signé : TRAME_ESSAI_HTTPS=https://127.0.0.1:8443/ cargo test -- --ignored
    #[tokio::test]
    #[ignore]
    async fn certificat_auto_signe() {
        let url = std::env::var("TRAME_ESSAI_HTTPS").unwrap();
        let (st, _, corps) = lire(dav(demande("dav", "GET", &url, &[]), vec![]).await);
        assert_eq!(st, 502);
        let t = String::from_utf8(corps).unwrap();
        assert!(t.contains("certificate"), "{t}");
        let mut d = demande("dav", "GET", &url, &[]);
        d.insecure = true;
        assert_eq!(lire(dav(d, vec![]).await).0, 200);
    }
}
