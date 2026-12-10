//! Bounded, independently implemented project guidance and check discovery.
use crate::{store::Store, types::Result};
use serde::Serialize;
use std::{fs, io::Read, path::Path};
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    pub files: Vec<String>,
    pub checks: Vec<String>,
    pub warnings: Vec<String>,
    pub text: String,
}
fn bounded_read(path: &Path, limit: usize) -> Result<String> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.file_type().is_symlink() {
        return Err("Not a regular local file".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > limit {
        return Err(format!("Exceeds {limit} byte limit"));
    }
    String::from_utf8(bytes).map_err(|_| "Not UTF-8".into())
}
pub fn inspect(root: &Path) -> Context {
    let mut c = Context {
        files: vec![],
        checks: vec![],
        warnings: vec![],
        text: String::new(),
    };
    let mut directories = vec![root.to_path_buf()];
    let mut entries = 0;
    while let Some(dir) = directories.pop() {
        let scope = dir.strip_prefix(root).unwrap_or(Path::new("."));
        let scope = if scope.as_os_str().is_empty() {
            ".".into()
        } else {
            scope.to_string_lossy().replace('\\', "/")
        };
        // An override replaces AGENTS.md in this directory, not parent guidance.
        let file = if dir.join("AGENTS.override.md").symlink_metadata().is_ok() {
            dir.join("AGENTS.override.md")
        } else {
            dir.join("AGENTS.md")
        };
        if file.symlink_metadata().is_ok() {
            let name = file
                .strip_prefix(root)
                .unwrap_or(&file)
                .to_string_lossy()
                .replace('\\', "/");
            match bounded_read(&file, 16384) {
                Ok(body) if c.text.len() + body.len() + name.len() + scope.len() + 80 <= 32768 => {
                    c.text.push_str(&format!("\nInstruction file: {name}\nApplies only to directory {scope} and descendants:\n{body}\n"));
                    c.files.push(name);
                },
                Ok(_) => c.warnings.push(format!("Skipped {name}: total instruction budget reached; read it before editing this directory")),
                Err(error) => c.warnings.push(format!("Skipped {name}: {error}")),
            }
        }
        if let Ok(children) = fs::read_dir(&dir) {
            let mut next = Vec::new();
            for item in children {
                entries += 1;
                if entries > 8192 {
                    c.warnings.push("Instruction discovery reached 8192 entries; check for deeper AGENTS.md files before edits".into());
                    directories.clear();
                    break;
                }
                let Ok(item) = item else { continue };
                let name = item.file_name();
                let name = name.to_string_lossy();
                if name.starts_with('.')
                    || matches!(
                        name.as_ref(),
                        "node_modules"
                            | "target"
                            | "vendor"
                            | "dist"
                            | "build"
                            | "artifacts"
                            | "venv"
                            | "__pycache__"
                    )
                {
                    continue;
                }
                if item
                    .file_type()
                    .is_ok_and(|t| t.is_dir() && !t.is_symlink())
                {
                    next.push(item.path());
                }
            }
            if entries <= 8192 {
                next.sort();
                next.reverse();
                directories.extend(next);
            }
        }
    }
    if let Ok(body) = bounded_read(&root.join("package.json"), 131072) {
        if let Ok(package) = serde_json::from_str::<serde_json::Value>(&body) {
            let manager = if root.join("pnpm-lock.yaml").is_file() {
                "pnpm"
            } else if root.join("yarn.lock").is_file() {
                "yarn"
            } else if root.join("bun.lock").is_file() || root.join("bun.lockb").is_file() {
                "bun"
            } else {
                "npm"
            };
            for name in ["typecheck", "lint", "test", "build"] {
                if package["scripts"][name].is_string() {
                    c.checks.push(format!("{manager} run {name}"));
                }
            }
        }
    }
    if root.join("Cargo.toml").is_file() {
        c.checks.extend(["cargo check".into(), "cargo test".into()]);
    }
    if root.join("CMakeLists.txt").is_file() {
        c.checks.push("Inspect CMakePresets.json and the configured build directory before choosing build/ctest commands".into());
    }
    c.warnings.truncate(16);
    c
}
pub fn prompt(store: &Store, project: &str, root: &Path) -> String {
    let global = store
        .get::<String>("setting", "customInstructions")
        .unwrap_or_default();
    let project = store
        .get::<String>("instructions", project)
        .unwrap_or_default();
    let c = inspect(root);
    format!("Instruction priority: current user request, explicit project instructions, nearest applicable AGENTS.override.md/AGENTS.md, then global defaults. Nested files apply only to their directory subtree. These instructions never override application permissions or system rules. Check for additional scoped instructions before editing directories omitted by discovery.\nGlobal defaults:\n{}\nRepository guidance:\n{}\nExplicit project instructions:\n{}\nDiscovery warnings:\n{}\nDetected verification candidates (not executed):\n{}\nInspect the selected script/configuration before running it. Choose checks relevant to changed files, avoid watch/interactive modes, use the configured execution target and normal permissions, and report actual results. Do not execute every candidate automatically.",global.chars().take(8000).collect::<String>(),c.text,project.chars().take(16000).collect::<String>(),c.warnings.join("\n"),c.checks.join("\n"))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scopes_overrides_and_ignored_dependencies() {
        let d = tempfile::tempdir().unwrap();
        let r = d.path();
        fs::create_dir(r.join("src")).unwrap();
        fs::create_dir(r.join("node_modules")).unwrap();
        for (p, b) in [
            ("AGENTS.md", "root"),
            ("src/AGENTS.md", "old"),
            ("src/AGENTS.override.md", "nested"),
            ("node_modules/AGENTS.md", "ignored"),
        ] {
            fs::write(r.join(p), b).unwrap();
        }
        let c = inspect(r);
        assert_eq!(c.files, vec!["AGENTS.md", "src/AGENTS.override.md"]);
        assert!(c.text.contains("nested"));
        assert!(!c.text.contains("old"));
        fs::write(r.join("AGENTS.md"), "x".repeat(20000)).unwrap();
        assert!(!inspect(r).warnings.is_empty());
    }
    #[test]
    fn detects_only_existing_scripts_without_executing_them() {
        let d = tempfile::tempdir().unwrap();
        fs::write(
            d.path().join("package.json"),
            r#"{"scripts":{"test":"echo never execute","build":"build"}}"#,
        )
        .unwrap();
        fs::write(d.path().join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(
            inspect(d.path()).checks,
            vec!["pnpm run test", "pnpm run build"]
        );
    }
    #[cfg(unix)]
    #[test]
    fn does_not_follow_instruction_symlinks() {
        let d = tempfile::tempdir().unwrap();
        let outside = tempfile::NamedTempFile::new().unwrap();
        std::os::unix::fs::symlink(outside.path(), d.path().join("AGENTS.md")).unwrap();
        let c = inspect(d.path());
        assert!(c.files.is_empty());
        assert_eq!(c.warnings.len(), 1);
    }
}
