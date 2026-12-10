use crate::{store::Store, tools, types::*};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
pub fn resolve(store: &Store, project: &str, link: &str) -> Result<PathBuf> {
    if link.len() > 8192
        || link.chars().any(char::is_control)
        || link.starts_with("//")
        || link.starts_with(r"\\")
    {
        return Err("Unsupported file link".into());
    }
    let project: Project = store.get("project", project)?;
    let root = Path::new(&project.path);
    #[cfg(windows)]
    let root = Path::new(project.path.strip_prefix(r"\\?\").unwrap_or(&project.path));
    let path = Path::new(link);
    let rel = if path.is_absolute() {
        path.strip_prefix(root)
            .map_err(|_| "This link is outside the project")?
    } else {
        path
    };
    let scoped = tools::scoped_path(root, rel.to_str().ok_or("Unsupported path")?)?;
    if !scoped.exists() {
        return Err("Linked file or folder does not exist".into());
    }
    Ok(scoped)
}
pub fn preview(store: &Store, project: &str, link: &str) -> Result<Value> {
    let path = resolve(store, project, link)?;
    if path.is_dir() {
        let mut entries = Vec::new();
        for e in std::fs::read_dir(path)
            .map_err(|e| e.to_string())?
            .take(201)
        {
            let e = e.map_err(|e| e.to_string())?;
            if e.file_name() == ".git" {
                continue;
            }
            entries.push(e.file_name().to_string_lossy().into_owned());
        }
        entries.sort();
        Ok(json!({"entries":entries}))
    } else if path.is_file() {
        Ok(json!({"text":tools::content(&path)?.unwrap_or_default()}))
    } else {
        Err("Unsupported file type".into())
    }
}
