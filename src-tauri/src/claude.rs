//! IA par l'abonnement Claude : Trame.exe lance la commande `claude -p` (Claude Code), déjà installée
//! et connectée sur ce PC. Aucune clé API : c'est l'abonnement claude.ai qui sert.
//!
//! - la demande ET les images passent par l'entrée standard, en un message JSON (`--input-format stream-json`,
//!   images en blocs base64) ;
//! - audit 0.3.8 : Claude Code n'a plus AUCUN outil (`--tools ""`). Avant, il avait l'outil Read pour lire les
//!   images d'un dossier temporaire, mais `--allowedTools Read(./**)` ne faisait qu'autoriser ce dossier sans
//!   interdire le reste : une note piégée aurait pu lui faire lire ~/.ssh ou ses identifiants, puis les faire
//!   sortir par une image de la réponse. `--disallowedTools` refuse en plus Read et les outils qui écrivent,
//!   exécutent ou vont sur le web (ancienne version qui ignorerait `--tools`), `--strict-mcp-config` écarte
//!   ses serveurs MCP. Il tourne dans un dossier temporaire vide (pas de CLAUDE.md ni de réglages de projet) ;
//! - l'exe lance `claude.exe` (ou `node cli.js`) DIRECTEMENT, sans cmd ni script caché
//!   (un lancement caché via cmd/VBS avait été pris pour un virus par l'antivirus) ;
//! - la réponse arrive au fil de l'eau (`--output-format stream-json --include-partial-messages`) : chaque
//!   morceau de texte part vers la page par un canal ; ⏹ Arrêter tue le programme (`claude_code_arreter`).
//!   Une ancienne version de Claude Code sans ces options répond d'un bloc (`--output-format text`).

use base64::Engine;
use serde::Deserialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use tauri::ipc::Channel;

#[derive(Deserialize)]
pub struct Image {
    pub name: String,
    pub b64: String,
}

/// Programme à lancer : `claude(.exe)` ou `node` + `cli.js` du paquet npm.
#[derive(Debug, Clone, PartialEq)]
pub struct Lanceur {
    pub prog: PathBuf,
    pub avant: Vec<String>,
}

fn exe(nom: &str) -> String {
    if cfg!(windows) { format!("{nom}.exe") } else { nom.to_string() }
}

fn dans_path(nom: &str, path: Option<std::ffi::OsString>) -> Option<PathBuf> {
    let path = path?;
    std::env::split_paths(&path).map(|d| d.join(nom)).find(|p| p.is_file())
}

/// Cherche Claude Code : dans le PATH, puis aux emplacements d'installation habituels.
pub fn trouver(path: Option<std::ffi::OsString>, home: Option<PathBuf>, appdata: Option<PathBuf>) -> Option<Lanceur> {
    let nom = exe("claude");
    if let Some(p) = dans_path(&nom, path.clone()) {
        return Some(Lanceur { prog: p, avant: vec![] });
    }
    if let Some(h) = &home {
        for p in [h.join(".local").join("bin").join(&nom), h.join(".claude").join("local").join(&nom)] {
            if p.is_file() {
                return Some(Lanceur { prog: p, avant: vec![] });
            }
        }
    }
    // installation npm : on lance node avec le script, sans passer par claude.cmd
    let mut cli = vec![];
    if let Some(a) = &appdata {
        cli.push(a.join("npm").join("node_modules").join("@anthropic-ai").join("claude-code").join("cli.js"));
    }
    if let Some(h) = &home {
        cli.push(h.join(".npm-global").join("lib").join("node_modules").join("@anthropic-ai").join("claude-code").join("cli.js"));
    }
    let node = dans_path(&exe("node"), path)?;
    cli.into_iter().find(|c| c.is_file()).map(|c| Lanceur { prog: node, avant: vec![c.to_string_lossy().into_owned()] })
}

fn trouver_ici() -> Option<Lanceur> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
    trouver(std::env::var_os("PATH"), home, std::env::var_os("APPDATA").map(PathBuf::from))
}

const INTROUVABLE: &str = "Claude Code est introuvable sur ce PC. Installe-le (https://claude.ai/code), puis ouvre un terminal et tape « claude » une fois pour te connecter à ton compte.";

fn commande(l: &Lanceur) -> Command {
    let mut c = Command::new(&l.prog);
    c.args(&l.avant);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000; // pas de fenêtre noire qui surgit
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}

/// Outils refusés en plus (au cas où `--tools` serait ignoré par une ancienne version de Claude Code).
/// audit 0.3.8 : Read, LS et NotebookRead aussi (lecture de fichiers hors du dossier temporaire).
pub const OUTILS_REFUSES: &str = "Read,LS,NotebookRead,Bash,BashOutput,KillShell,Edit,MultiEdit,Write,NotebookEdit,WebFetch,WebSearch,Task,Agent,Glob,Grep,TodoWrite,SlashCommand,Skill";

/// audit 0.3.8 : images + version de Claude Code sans `--input-format stream-json` ni `--tools`.
const TROP_ANCIEN_IMAGES: &str = "Cette version de Claude Code est trop ancienne pour recevoir les images de la note sans lui ouvrir tes fichiers. Mets-la à jour (tape « claude update » dans un terminal), ou décoche « Images ».";

/// Arguments de `claude -p`. `avec_tools` : false pour une version de Claude Code qui ne connaît pas `--tools`.
pub fn arguments(system: &str, model: Option<&str>) -> Vec<String> {
    arguments_avec(system, model, true)
}

fn arguments_avec(system: &str, model: Option<&str>, avec_tools: bool) -> Vec<String> {
    let mut a: Vec<String> = vec!["-p".into(), "--output-format".into(), "text".into()];
    options_communes(&mut a, system, model, avec_tools);
    a
}

/// Arguments de `claude -p` en flux : une ligne JSON par événement, avec les morceaux de texte.
pub fn arguments_flux(system: &str, model: Option<&str>) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "-p".into(), "--input-format".into(), "stream-json".into(), "--output-format".into(), "stream-json".into(), "--verbose".into(),
        "--include-partial-messages".into(),
    ];
    options_communes(&mut a, system, model, true);
    a
}

fn options_communes(a: &mut Vec<String>, system: &str, model: Option<&str>, avec_tools: bool) {
    if avec_tools {
        // audit 0.3.8 : aucun outil (les images arrivent dans le message, plus besoin de Read)
        a.push("--tools".into());
        a.push(String::new());
    }
    a.extend(["--disallowedTools".into(), OUTILS_REFUSES.into(), "--strict-mcp-config".into()]);
    if !system.trim().is_empty() {
        a.push("--append-system-prompt".into());
        a.push(system.to_string());
    }
    if let Some(m) = model.map(str::trim).filter(|m| !m.is_empty()) {
        a.push("--model".into());
        a.push(m.to_string());
    }
}

/// Type d'une image d'après ses premiers octets (la page envoie du JPEG, parfois du PNG).
pub fn type_image(b: &[u8]) -> &'static str {
    if b.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if b.starts_with(b"GIF8") {
        "image/gif"
    } else if b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        "image/webp"
    } else {
        "image/jpeg"
    }
}

/// audit 0.3.8 : la demande en un message `stream-json` (une ligne) : texte, puis chaque image en base64,
/// précédée de son nom. Rien n'est écrit sur le disque, et Claude Code n'a besoin d'aucun outil.
pub fn message_json(prompt: &str, images: &[Image]) -> Result<String, String> {
    let mut blocs = vec![serde_json::json!({ "type": "text", "text": prompt })];
    for (i, im) in images.iter().enumerate() {
        let data = base64::engine::general_purpose::STANDARD.decode(im.b64.trim().as_bytes()).map_err(|e| format!("image illisible : {e}"))?;
        blocs.push(serde_json::json!({ "type": "text", "text": format!("Image jointe n° {} ({}) :", i + 1, nom_sur(&im.name, i)) }));
        blocs.push(serde_json::json!({
            "type": "image",
            "source": { "type": "base64", "media_type": type_image(&data), "data": base64::engine::general_purpose::STANDARD.encode(&data) },
        }));
    }
    let m = serde_json::json!({ "type": "user", "message": { "role": "user", "content": blocs } });
    Ok(format!("{m}\n"))
}

/// Nom de fichier sans danger (pas de chemin).
pub fn nom_sur(n: &str, i: usize) -> String {
    let s: String = n.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')).collect();
    let s = s.trim_start_matches('.').to_string();
    if s.is_empty() || s.len() > 60 { format!("image-{}.jpg", i + 1) } else { s }
}

/// Demande en cours, par identifiant donné par la page : de quoi l'arrêter (⏹).
/// Une demande en cours : le programme (à tuer) et le drapeau « arrêtée ».
#[derive(Default)]
struct Demande {
    child: Mutex<Option<Child>>,
    arretee: AtomicBool,
}

fn en_cours() -> &'static Mutex<HashMap<String, Arc<Demande>>> {
    static M: OnceLock<Mutex<HashMap<String, Arc<Demande>>>> = OnceLock::new();
    M.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Flux : identifiant de la demande (pour ⏹) et canal vers la page.
pub struct Flux {
    pub id: String,
    pub canal: Channel<String>,
}

fn lancer(prompt: String, system: String, images: Vec<Image>, model: Option<String>, flux: Option<Flux>) -> Result<String, String> {
    let l = trouver_ici().ok_or(INTROUVABLE)?;
    let dir = std::env::temp_dir().join(format!("trame-ia-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    std::fs::create_dir_all(&dir).map_err(|e| format!("dossier temporaire : {e}"))?;
    let res = (|| {
        if let Some(f) = &flux {
            let msg = message_json(&prompt, &images)?;
            match executer_flux(&l, &dir, &msg, &arguments_flux(&system, model.as_deref()), f) {
                // ancienne version de Claude Code (sans flux ou sans --tools) : réponse d'un bloc, comme avant
                Err(e) if ["--include-partial-messages", "--input-format", "--output-format", "--verbose", "--tools"].iter().any(|o| option_inconnue(&e, o)) => {}
                r => return r,
            }
        }
        // audit 0.3.8 : la réponse d'un bloc n'a aucun moyen sûr de recevoir les images (plus d'outil Read)
        if !images.is_empty() {
            return Err(TROP_ANCIEN_IMAGES.to_string());
        }
        match executer(&l, &dir, &prompt, &arguments(&system, model.as_deref())) {
            // ancienne version de Claude Code sans --tools : on garde --disallowedTools et --strict-mcp-config
            Err(e) if option_inconnue(&e, "--tools") => executer(&l, &dir, &prompt, &arguments_avec(&system, model.as_deref(), false)),
            r => r,
        }
    })();
    let _ = std::fs::remove_dir_all(&dir);
    res
}

fn demarrer(l: &Lanceur, dir: &Path, prompt: &str, args: &[String]) -> Result<Child, String> {
    let mut child = commande(l)
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { INTROUVABLE.to_string() } else { format!("Claude Code n'a pas pu démarrer : {e}") })?;
    {
        let mut stdin = child.stdin.take().ok_or("entrée standard indisponible")?;
        stdin.write_all(prompt.as_bytes()).map_err(|e| format!("envoi de la demande : {e}"))?;
    } // fermée ici : Claude Code sait que la demande est complète
    Ok(child)
}

/// Ce que dit une ligne de `--output-format stream-json`.
#[derive(Debug, PartialEq)]
pub enum Ligne {
    /// morceau de texte de la réponse
    Texte(String),
    /// nouveau tour (après la lecture d'une image) : le texte d'avant n'était qu'un préambule
    NouveauMessage,
    /// réponse finale (`result`) : texte, ou erreur
    Fin(Result<String, String>),
    Autre,
}

pub fn lire_ligne(l: &str) -> Ligne {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(l.trim()) else { return Ligne::Autre };
    match v.get("type").and_then(|t| t.as_str()) {
        Some("stream_event") => {
            let e = &v["event"];
            match e.get("type").and_then(|t| t.as_str()) {
                Some("content_block_delta") if e["delta"]["type"] == "text_delta" => {
                    e["delta"]["text"].as_str().map(|t| Ligne::Texte(t.to_string())).unwrap_or(Ligne::Autre)
                }
                Some("message_start") => Ligne::NouveauMessage,
                _ => Ligne::Autre,
            }
        }
        Some("result") => {
            let texte = v.get("result").and_then(|r| r.as_str()).unwrap_or("").to_string();
            if v.get("is_error").and_then(|b| b.as_bool()).unwrap_or(false) || v.get("subtype").and_then(|s| s.as_str()).is_some_and(|s| s != "success") {
                Ligne::Fin(Err(if texte.is_empty() { v.get("subtype").and_then(|s| s.as_str()).unwrap_or("erreur").to_string() } else { texte }))
            } else {
                Ligne::Fin(Ok(texte))
            }
        }
        _ => Ligne::Autre,
    }
}

fn executer_flux(l: &Lanceur, dir: &Path, prompt: &str, args: &[String], f: &Flux) -> Result<String, String> {
    let mut child = demarrer(l, dir, prompt, args)?;
    let stdout = child.stdout.take().ok_or("sortie indisponible")?;
    let mut stderr = child.stderr.take();
    let t = std::thread::spawn(move || { let mut err = String::new(); if let Some(s) = stderr.as_mut() { let _ = s.read_to_string(&mut err); } err });
    let demande = Arc::new(Demande { child: Mutex::new(Some(child)), arretee: AtomicBool::new(false) });
    en_cours().lock().map_err(|e| e.to_string())?.insert(f.id.clone(), demande.clone());
    // lecture dans un fil à part : après ⏹, un sous-programme de Claude Code peut garder la sortie ouverte,
    // on n'attend pas qu'il la ferme
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        for ligne in BufReader::new(stdout).lines() {
            let Ok(ligne) = ligne else { break };
            if tx.send(ligne).is_err() { break }
        }
    });
    let mut texte = String::new();
    let mut fin: Option<Result<String, String>> = None;
    let mut brut = String::new();
    loop {
        if demande.arretee.load(Ordering::SeqCst) { break }
        let ligne = match rx.recv_timeout(std::time::Duration::from_millis(150)) {
            Ok(l) => l,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        match lire_ligne(&ligne) {
            Ligne::Texte(t) => {
                texte.push_str(&t);
                // page fermée entre-temps : on continue sans afficher, la réponse reste renvoyée à la fin
                let _ = f.canal.send(texte.clone());
            }
            Ligne::NouveauMessage => texte.clear(),
            Ligne::Fin(r) => fin = Some(r),
            Ligne::Autre => {
                if brut.len() < 4000 { brut.push_str(&ligne); brut.push('\n'); }
            }
        }
    }
    en_cours().lock().map_err(|e| e.to_string())?.remove(&f.id);
    let arretee = demande.arretee.load(Ordering::SeqCst);
    if let Some(mut c) = demande.child.lock().map_err(|e| e.to_string())?.take() {
        if arretee { let _ = c.kill(); }
        let _ = c.wait(); // fin du programme (code de sortie : le « result » ou le texte font foi)
    }
    if arretee {
        return Ok(texte); // la page sait qu'elle a arrêté : elle garde ce début
    }
    let err = t.join().unwrap_or_default();
    match fin {
        Some(Ok(r)) if !r.trim().is_empty() => Ok(r),
        Some(Ok(_)) if !texte.trim().is_empty() => Ok(texte),
        Some(Err(e)) => Err(echec(&e, &err)),
        // pas de « result » : arrêté (⏹) ou coupé ; on rend ce qui est arrivé, sinon l'erreur
        _ if !texte.trim().is_empty() => Ok(texte),
        _ => Err(echec(&brut, &err)),
    }
}

fn echec(out: &str, err: &str) -> String {
    let tout = format!("{out}\n{err}");
    if tout.to_lowercase().contains("login") || tout.to_lowercase().contains("not logged") || tout.contains("/login") {
        return "Claude Code n'est pas connecté : ouvre un terminal, tape « claude » et connecte-toi à ton compte, puis réessaie.".into();
    }
    let fin: String = tout.trim().chars().rev().take(400).collect::<Vec<_>>().into_iter().rev().collect();
    format!("Claude Code a échoué : {}", if fin.is_empty() { "réponse vide".into() } else { fin })
}

fn executer(l: &Lanceur, dir: &Path, prompt: &str, args: &[String]) -> Result<String, String> {
    let mut child = commande(l)
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { INTROUVABLE.to_string() } else { format!("Claude Code n'a pas pu démarrer : {e}") })?;
    {
        let mut stdin = child.stdin.take().ok_or("entrée standard indisponible")?;
        stdin.write_all(prompt.as_bytes()).map_err(|e| format!("envoi de la demande : {e}"))?;
    } // fermée ici : Claude Code sait que la demande est complète
    let mut err = String::new();
    let mut stderr = child.stderr.take();
    let t = std::thread::spawn(move || { if let Some(s) = stderr.as_mut() { let _ = s.read_to_string(&mut err); } err });
    let mut out = String::new();
    if let Some(mut s) = child.stdout.take() {
        let _ = s.read_to_string(&mut out);
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let err = t.join().unwrap_or_default();
    if status.success() && !out.trim().is_empty() {
        return Ok(out);
    }
    let tout = format!("{out}\n{err}");
    if tout.to_lowercase().contains("login") || tout.to_lowercase().contains("not logged") || tout.contains("/login") {
        return Err("Claude Code n'est pas connecté : ouvre un terminal, tape « claude » et connecte-toi à ton compte, puis réessaie.".into());
    }
    let fin: String = tout.trim().chars().rev().take(400).collect::<Vec<_>>().into_iter().rev().collect();
    Err(format!("Claude Code a échoué : {}", if fin.is_empty() { "réponse vide".into() } else { fin }))
}

/// Le message d'erreur dit-il que cette option n'existe pas (ancienne version) ?
fn option_inconnue(e: &str, opt: &str) -> bool {
    let e = e.to_lowercase();
    e.contains(&format!("unknown option '{opt}'")) || e.contains(&format!("unknown option \"{opt}\"")) || (e.contains("unknown option") && e.contains(opt))
}

/// Réponse au fil de l'eau par `on_text` (chaque envoi = tout le texte reçu jusque-là) ; `id` sert à ⏹ Arrêter.
#[tauri::command]
pub async fn claude_code(prompt: String, system: String, images: Vec<Image>, model: Option<String>, id: String, on_text: Channel<String>) -> Result<String, String> {
    let flux = Some(Flux { id, canal: on_text });
    tauri::async_runtime::spawn_blocking(move || lancer(prompt, system, images, model, flux)).await.map_err(|e| e.to_string())?
}

/// ⏹ Arrêter : tue le Claude Code de cette demande (s'il tourne encore).
#[tauri::command]
pub fn claude_code_arreter(id: String) -> bool {
    let Some(d) = en_cours().lock().ok().and_then(|m| m.get(&id).cloned()) else { return false };
    d.arretee.store(true, Ordering::SeqCst);
    if let Ok(mut c) = d.child.lock() {
        if let Some(c) = c.as_mut() {
            let _ = c.kill(); // déjà fini : rien à tuer, l'arrêt reste noté
        }
    }
    true
}

/// Pour « Tester » : version de Claude Code trouvée sur ce PC.
#[tauri::command]
pub async fn claude_code_version() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let l = trouver_ici().ok_or(INTROUVABLE)?;
        let o = commande(&l).arg("--version").stdin(Stdio::null()).output().map_err(|e| format!("Claude Code n'a pas pu démarrer : {e}"))?;
        let v = String::from_utf8_lossy(&o.stdout).trim().to_string();
        if v.is_empty() { Err("Claude Code ne répond pas.".to_string()) } else { Ok(v) }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arguments_lecture_seule() {
        let a = arguments("consigne", Some("sonnet"));
        assert_eq!(&a[..3], &["-p", "--output-format", "text"]);
        assert!(a.windows(2).any(|w| w[0] == "--append-system-prompt" && w[1] == "consigne"));
        assert!(a.windows(2).any(|w| w[0] == "--model" && w[1] == "sonnet"));
        assert!(!arguments("", None).iter().any(|x| x == "--model" || x == "--append-system-prompt"));
        // audit 0.3.8 : aucun outil (pas même Read), rien d'autorisé en plus, pas les serveurs MCP de l'utilisateur
        assert!(a.windows(2).any(|w| w[0] == "--tools" && w[1].is_empty()));
        assert!(!a.iter().any(|x| x == "--allowedTools" || x.contains("Read(")));
        let refuses = a.windows(2).find(|w| w[0] == "--disallowedTools").map(|w| w[1].clone()).unwrap();
        for o in ["Read", "Bash", "Edit", "Write", "WebFetch", "WebSearch", "Glob", "Grep"] {
            assert!(refuses.split(',').any(|x| x == o), "{o}");
        }
        assert!(a.iter().any(|x| x == "--strict-mcp-config"));
        let ancien = arguments_avec("", None, false);
        assert!(!ancien.iter().any(|x| x == "--tools") && ancien.iter().any(|x| x == "--strict-mcp-config"));
        assert!(option_inconnue("Claude Code a échoué : error: unknown option '--tools'", "--tools"));
        assert!(!option_inconnue("Claude Code a échoué : quota", "--tools"));
    }

    #[test]
    fn flux_arguments_et_lignes() {
        let a = arguments_flux("consigne", Some("sonnet"));
        assert_eq!(&a[..7], &["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages"]);
        assert!(a.windows(2).any(|w| w[0] == "--tools" && w[1].is_empty()));
        assert!(!a.iter().any(|x| x == "--allowedTools" || x.contains("Read(")));
        assert!(a.iter().any(|x| x == "--strict-mcp-config") && a.iter().any(|x| x == "--disallowedTools"));
        assert_eq!(lire_ligne(r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Bon"}}}"#), Ligne::Texte("Bon".into()));
        assert_eq!(lire_ligne(r#"{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{"}}}"#), Ligne::Autre);
        assert_eq!(lire_ligne(r#"{"type":"stream_event","event":{"type":"message_start","message":{}}}"#), Ligne::NouveauMessage);
        assert_eq!(lire_ligne(r#"{"type":"result","subtype":"success","is_error":false,"result":"Bonjour"}"#), Ligne::Fin(Ok("Bonjour".into())));
        assert_eq!(lire_ligne(r#"{"type":"result","subtype":"error_max_turns","is_error":true}"#), Ligne::Fin(Err("error_max_turns".into())));
        assert_eq!(lire_ligne(r#"{"type":"system","subtype":"init"}"#), Ligne::Autre);
        assert_eq!(lire_ligne("pas du json"), Ligne::Autre);
        assert!(!claude_code_arreter("inconnu".into()));
    }

    /// Vrai programme (script qui imite `claude -p --output-format stream-json`) : morceaux reçus, ⏹ qui tue.
    #[cfg(unix)]
    #[test]
    fn flux_avec_un_faux_claude() {
        use std::os::unix::fs::PermissionsExt;
        let t = tempfile::tempdir().unwrap();
        let script = t.path().join("claude");
        std::fs::write(&script, concat!(
            "#!/bin/sh\ncat > /dev/null\n",
            "echo '{\"type\":\"system\",\"subtype\":\"init\"}'\n",
            "echo '{\"type\":\"stream_event\",\"event\":{\"type\":\"message_start\"}}'\n",
            "echo '{\"type\":\"stream_event\",\"event\":{\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Bon\"}}}'\n",
            "echo '{\"type\":\"stream_event\",\"event\":{\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"jour\"}}}'\n",
            "if [ -n \"$LENT\" ]; then sleep 30; fi\n",
            "echo '{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"Bonjour\"}'\n",
        )).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let l = Lanceur { prog: script, avant: vec![] };
        let recus = Arc::new(Mutex::new(Vec::<String>::new()));
        let r2 = recus.clone();
        let canal = Channel::new(move |b| {
            if let tauri::ipc::InvokeResponseBody::Json(j) = b { r2.lock().unwrap().push(serde_json::from_str::<String>(&j).unwrap()); }
            Ok(())
        });
        let f = Flux { id: "a".into(), canal };
        assert_eq!(executer_flux(&l, t.path(), "demande", &[], &f).unwrap(), "Bonjour");
        assert_eq!(*recus.lock().unwrap(), vec!["Bon".to_string(), "Bonjour".to_string()]);
        // lent : ⏹ tue le programme, on garde le début
        std::env::set_var("LENT", "1");
        let f2 = Flux { id: "b".into(), canal: Channel::new(|_| Ok(())) };
        let debut = std::time::Instant::now();
        let h = std::thread::spawn(move || executer_flux(&l, t.path(), "demande", &[], &f2));
        std::thread::sleep(std::time::Duration::from_millis(500));
        assert!(claude_code_arreter("b".into()));
        assert_eq!(h.join().unwrap().unwrap(), "Bonjour"); // début gardé (« result » jamais arrivé)
        assert!(debut.elapsed().as_secs() < 10, "arrêté sans attendre la fin");
        std::env::remove_var("LENT");
    }

    /// audit 0.3.8 : images dans le message (base64), rien sur le disque, aucun appel à l'outil Read.
    #[test]
    fn message_avec_images() {
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G', 0, 1, 2]);
        let jpg = base64::engine::general_purpose::STANDARD.encode([0xFF, 0xD8, 0xFF, 0]);
        let ims = vec![Image { name: "img-1.png".into(), b64: png.clone() }, Image { name: "../x.jpg".into(), b64: jpg }];
        let m = message_json("Bonjour", &ims).unwrap();
        assert!(m.ends_with('\n') && !m.trim_end().contains('\n'), "une seule ligne");
        let v: serde_json::Value = serde_json::from_str(m.trim()).unwrap();
        assert_eq!(v["type"], "user");
        let c = v["message"]["content"].as_array().unwrap();
        assert_eq!(c[0]["text"], "Bonjour");
        assert_eq!(c[2]["type"], "image");
        assert_eq!(c[2]["source"]["media_type"], "image/png");
        assert_eq!(c[2]["source"]["data"], png.as_str());
        assert_eq!(c[4]["source"]["media_type"], "image/jpeg");
        assert!(c[3]["text"].as_str().unwrap().contains("x.jpg") && !c[3]["text"].as_str().unwrap().contains(".."));
        assert!(!m.contains("Read"));
        assert!(message_json("x", &[Image { name: "a".into(), b64: "pas du base64 !".into() }]).is_err());
        assert_eq!(type_image(b"RIFF\0\0\0\0WEBPVP8 "), "image/webp");
        assert_eq!(type_image(b"GIF89a"), "image/gif");
    }

    #[test]
    fn noms_de_fichiers_sans_chemin() {
        assert_eq!(nom_sur("img-1.jpg", 0), "img-1.jpg");
        assert_eq!(nom_sur("../../x.jpg", 0), "x.jpg");
        assert_eq!(nom_sur("..\\..\\a b.jpg", 2), "ab.jpg");
        assert_eq!(nom_sur("", 2), "image-3.jpg");
    }

    #[test]
    fn trouve_claude_dans_le_path_puis_npm() {
        let t = tempfile::tempdir().unwrap();
        let bin = t.path().join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        assert_eq!(trouver(Some(bin.clone().into_os_string()), Some(t.path().into()), None), None);
        // installation npm : node + cli.js
        std::fs::write(bin.join(exe("node")), "").unwrap();
        let cli = t.path().join("npm").join("node_modules").join("@anthropic-ai").join("claude-code");
        std::fs::create_dir_all(&cli).unwrap();
        std::fs::write(cli.join("cli.js"), "").unwrap();
        let l = trouver(Some(bin.clone().into_os_string()), None, Some(t.path().into())).unwrap();
        assert_eq!(l.prog, bin.join(exe("node")));
        assert!(l.avant[0].ends_with("cli.js"));
        // claude dans le PATH : prioritaire
        std::fs::write(bin.join(exe("claude")), "").unwrap();
        let l = trouver(Some(bin.clone().into_os_string()), None, Some(t.path().into())).unwrap();
        assert_eq!(l, Lanceur { prog: bin.join(exe("claude")), avant: vec![] });
    }
}
