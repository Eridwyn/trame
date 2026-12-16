//! IA par l'abonnement Claude : Trame.exe lance la commande `claude -p` (Claude Code), déjà installée
//! et connectée sur ce PC. Aucune clé API : c'est l'abonnement claude.ai qui sert.
//!
//! - la demande passe par l'entrée standard, les images par des fichiers d'un dossier temporaire ;
//! - Claude Code n'a droit qu'à l'outil Read (lire ces images), rien d'autre : `--tools Read` ne lui donne
//!   que cet outil (les règles « allow » de l'utilisateur n'y changent rien), `--disallowedTools` refuse en
//!   plus les outils qui écrivent, exécutent ou vont sur le web, `--strict-mcp-config` écarte ses serveurs MCP
//!   (une note piégée ne peut pas lui faire utiliser ses autres outils) ;
//! - l'exe lance `claude.exe` (ou `node cli.js`) DIRECTEMENT, sans cmd ni script caché
//!   (un lancement caché via cmd/VBS avait été pris pour un virus par l'antivirus).

use base64::Engine;
use serde::Deserialize;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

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
pub const OUTILS_REFUSES: &str = "Bash,BashOutput,KillShell,Edit,MultiEdit,Write,NotebookEdit,WebFetch,WebSearch,Task,Agent,Glob,Grep,TodoWrite,SlashCommand,Skill";

/// Arguments de `claude -p`. `avec_tools` : false pour une version de Claude Code qui ne connaît pas `--tools`.
pub fn arguments(system: &str, model: Option<&str>) -> Vec<String> {
    arguments_avec(system, model, true)
}

fn arguments_avec(system: &str, model: Option<&str>, avec_tools: bool) -> Vec<String> {
    let mut a: Vec<String> = vec!["-p".into(), "--output-format".into(), "text".into(), "--allowedTools".into(), "Read(./**)".into()];
    if avec_tools {
        a.push("--tools".into());
        a.push("Read".into());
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
    a
}

/// Nom de fichier sans danger (pas de chemin).
pub fn nom_sur(n: &str, i: usize) -> String {
    let s: String = n.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')).collect();
    let s = s.trim_start_matches('.').to_string();
    if s.is_empty() || s.len() > 60 { format!("image-{}.jpg", i + 1) } else { s }
}

fn lancer(prompt: String, system: String, images: Vec<Image>, model: Option<String>) -> Result<String, String> {
    let l = trouver_ici().ok_or(INTROUVABLE)?;
    let dir = std::env::temp_dir().join(format!("trame-ia-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    std::fs::create_dir_all(&dir).map_err(|e| format!("dossier temporaire : {e}"))?;
    let res = (|| {
        let mut prompt = prompt;
        if !images.is_empty() {
            let mut noms = vec![];
            for (i, im) in images.iter().enumerate() {
                let nom = nom_sur(&im.name, i);
                let data = base64::engine::general_purpose::STANDARD.decode(im.b64.as_bytes()).map_err(|e| format!("image illisible : {e}"))?;
                std::fs::write(dir.join(&nom), data).map_err(|e| format!("image : {e}"))?;
                noms.push(nom);
            }
            prompt.push_str(&format!("\n\nLes images jointes sont dans le dossier courant, dans cet ordre : {}. Lis chacune avec l'outil Read avant de répondre.", noms.join(", ")));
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

#[tauri::command]
pub async fn claude_code(prompt: String, system: String, images: Vec<Image>, model: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || lancer(prompt, system, images, model)).await.map_err(|e| e.to_string())?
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
        assert_eq!(&a[..5], &["-p", "--output-format", "text", "--allowedTools", "Read(./**)"]);
        assert!(a.windows(2).any(|w| w[0] == "--append-system-prompt" && w[1] == "consigne"));
        assert!(a.windows(2).any(|w| w[0] == "--model" && w[1] == "sonnet"));
        assert!(!arguments("", None).iter().any(|x| x == "--model" || x == "--append-system-prompt"));
        // seulement Read, rien qui écrive, exécute ou aille sur le web, et pas les serveurs MCP de l'utilisateur
        assert!(a.windows(2).any(|w| w[0] == "--tools" && w[1] == "Read"));
        let refuses = a.windows(2).find(|w| w[0] == "--disallowedTools").map(|w| w[1].clone()).unwrap();
        for o in ["Bash", "Edit", "Write", "WebFetch", "WebSearch"] {
            assert!(refuses.split(',').any(|x| x == o), "{o}");
        }
        assert!(a.iter().any(|x| x == "--strict-mcp-config"));
        let ancien = arguments_avec("", None, false);
        assert!(!ancien.iter().any(|x| x == "--tools") && ancien.iter().any(|x| x == "--strict-mcp-config"));
        assert!(option_inconnue("Claude Code a échoué : error: unknown option '--tools'", "--tools"));
        assert!(!option_inconnue("Claude Code a échoué : quota", "--tools"));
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
