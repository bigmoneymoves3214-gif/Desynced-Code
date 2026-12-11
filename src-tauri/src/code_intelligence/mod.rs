//! Syntax-based repository context. No repository code is executed by the indexer.
pub mod lsp;
use crate::{
    store::Store,
    tools::{hash, scoped_path},
    types::Result,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{io::Read, path::Path};
use tokio_util::sync::CancellationToken;
use tree_sitter::{Language, Node, Parser};
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Symbol {
    pub name: String,
    pub kind: String,
    pub line: usize,
    pub column: usize,
    pub end_line: usize,
    pub signature: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileIndex {
    pub path: String,
    pub language: String,
    pub hash: String,
    pub symbols: Vec<Symbol>,
    pub imports: Vec<String>,
    pub parse_errors: bool,
    pub limited: bool,
}
pub fn language(path: &Path) -> Option<(&'static str, Language)> {
    Some(match path.extension()?.to_str()? {
        "c" => ("c", tree_sitter_c::LANGUAGE.into()),
        "h" | "hpp" | "hh" | "hxx" | "cpp" | "cc" | "cxx" => {
            ("cpp", tree_sitter_cpp::LANGUAGE.into())
        }
        "rs" => ("rust", tree_sitter_rust::LANGUAGE.into()),
        "ts" | "mts" | "cts" => (
            "typescript",
            tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
        ),
        "tsx" => (
            "typescriptreact",
            tree_sitter_typescript::LANGUAGE_TSX.into(),
        ),
        "js" | "mjs" | "cjs" | "jsx" => (
            "javascriptreact",
            tree_sitter_typescript::LANGUAGE_TSX.into(),
        ),
        "py" => ("python", tree_sitter_python::LANGUAGE.into()),
        _ => return None,
    })
}
pub fn read_source(root: &Path, path: &str) -> Result<String> {
    let p = scoped_path(root, path)?;
    if !std::fs::metadata(&p).map_err(|e| e.to_string())?.is_file() {
        return Err("Choose a regular source file".into());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&p)
        .map_err(|e| e.to_string())?
        .take(256 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 256 * 1024 {
        return Err("Source file exceeds the 256 KiB indexing limit".into());
    }
    String::from_utf8(bytes).map_err(|_| "Source file is not UTF-8".into())
}
fn declaration_name(node: Node<'_>) -> Option<Node<'_>> {
    if let Some(n) = node.child_by_field_name("name") {
        return Some(n);
    }
    if let Some(d) = node.child_by_field_name("declarator") {
        if matches!(
            d.kind(),
            "identifier" | "field_identifier" | "qualified_identifier" | "operator_name"
        ) {
            return Some(d);
        }
        return declaration_name(d);
    }
    None
}
fn parse(path: &str, source: &str) -> Result<FileIndex> {
    let (name, grammar) = language(Path::new(path)).ok_or("No AST grammar for this file type")?;
    let mut parser = Parser::new();
    parser.set_language(&grammar).map_err(|e| e.to_string())?;
    #[allow(deprecated)]
    parser.set_timeout_micros(200_000);
    let tree = parser
        .parse(source, None)
        .ok_or("AST parse exceeded its time budget")?;
    let mut index = FileIndex {
        path: path.replace('\\', "/"),
        language: name.into(),
        hash: hash(&Some(source.into())),
        symbols: vec![],
        imports: vec![],
        parse_errors: tree.root_node().has_error(),
        limited: false,
    };
    let mut cursor = tree.walk();
    let mut visited = 0;
    loop {
        visited += 1;
        if visited > 100_000 || index.symbols.len() >= 200 {
            index.limited = true;
            break;
        }
        let n = cursor.node();
        let kind = match n.kind() {
            "function_definition"
            | "function_item"
            | "function_declaration"
            | "method_definition"
            | "method_declaration" => Some("function"),
            "class_definition" | "class_declaration" | "class_specifier" => Some("class"),
            "struct_item" | "struct_specifier" => Some("struct"),
            "enum_item" | "enum_specifier" | "enum_declaration" => Some("enum"),
            "trait_item" | "interface_declaration" => Some("interface"),
            "type_item" | "type_alias_declaration" => Some("type"),
            "const_item" | "static_item" | "variable_declarator" => Some("variable"),
            "mod_item" | "namespace_definition" => Some("module"),
            "declaration" => Some("declaration"),
            _ => None,
        };
        if let Some(kind) = kind {
            if let Some(symbol) = declaration_name(n) {
                let symbol_name = symbol
                    .utf8_text(source.as_bytes())
                    .unwrap_or("")
                    .chars()
                    .take(160)
                    .collect::<String>();
                if !symbol_name.is_empty() {
                    let start = symbol.start_position();
                    let line_start = source[..symbol.start_byte()]
                        .rfind('\n')
                        .map(|p| p + 1)
                        .unwrap_or(0);
                    let column = source[line_start..symbol.start_byte()]
                        .encode_utf16()
                        .count()
                        + 1;
                    index.symbols.push(Symbol {
                        name: symbol_name,
                        kind: kind.into(),
                        line: start.row + 1,
                        column,
                        end_line: n.end_position().row + 1,
                        signature: n
                            .utf8_text(source.as_bytes())
                            .unwrap_or("")
                            .lines()
                            .next()
                            .unwrap_or("")
                            .chars()
                            .take(240)
                            .collect(),
                    });
                }
            }
        }
        if matches!(
            n.kind(),
            "import_statement" | "import_from_statement" | "use_declaration" | "preproc_include"
        ) || (n.kind() == "export_statement" && n.child_by_field_name("source").is_some())
        {
            let text = n
                .utf8_text(source.as_bytes())
                .unwrap_or("")
                .lines()
                .next()
                .unwrap_or("")
                .chars()
                .take(240)
                .collect::<String>();
            if index.imports.len() < 50 && !index.imports.contains(&text) {
                index.imports.push(text);
            }
        }
        if cursor.goto_first_child() {
            continue;
        }
        loop {
            if cursor.goto_next_sibling() {
                break;
            }
            if !cursor.goto_parent() {
                return Ok(index);
            }
        }
    }
    Ok(index)
}
pub fn symbols(store: &Store, root: &Path, path: &str) -> Result<(FileIndex, bool)> {
    let source = read_source(root, path)?;
    let key = hash(&Some(format!(
        "ast-v1:{}:{}",
        root.display(),
        path.replace('\\', "/")
    )));
    let fingerprint = hash(&Some(source.clone()));
    if let Some(index) = store.optional::<FileIndex>("codeIndex", &key)? {
        if index.hash == fingerprint {
            return Ok((index, true));
        }
    }
    let index = parse(path, &source)?;
    store.put("codeIndex", &key, &index)?;
    Ok((index, false))
}
pub fn map(store: &Store, root: &Path, query: &str, cancel: &CancellationToken) -> Result<Value> {
    let mut rows = vec![];
    let started = std::time::Instant::now();
    let mut matching = 0;
    let mut files = 0;
    let mut bytes = 0;
    let mut cached = 0;
    let mut skipped = 0;
    let mut limited = false;
    let query = query.to_lowercase();
    let walker = walkdir::WalkDir::new(root)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|e| {
            e.depth() == 0
                || (!e.file_type().is_symlink()
                    && !matches!(
                        e.file_name().to_str(),
                        Some(
                            ".git"
                                | ".desynced"
                                | "node_modules"
                                | "target"
                                | "vendor"
                                | "dist"
                                | "build"
                                | ".venv"
                                | "venv"
                                | "__pycache__"
                        )
                    ))
        });
    for (visited, entry) in walker.enumerate() {
        if cancel.is_cancelled() {
            return Err("Cancelled".into());
        }
        if started.elapsed() > std::time::Duration::from_secs(8)
            || visited >= 20000
            || files >= 1000
            || bytes >= 16 * 1024 * 1024
        {
            limited = true;
            break;
        }
        let Ok(entry) = entry else {
            skipped += 1;
            continue;
        };
        if !entry.file_type().is_file() || language(entry.path()).is_none() {
            continue;
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(u64::MAX);
        if size > 256 * 1024 {
            skipped += 1;
            continue;
        }
        bytes += size;
        files += 1;
        let path = entry
            .path()
            .strip_prefix(root)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        match symbols(store, root, &path) {
            Ok((index, hit)) => {
                cached += usize::from(hit);
                for symbol in &index.symbols {
                    let score = if !query.is_empty() && symbol.name.to_lowercase() == query {
                        3
                    } else if !query.is_empty() && symbol.name.to_lowercase().contains(&query) {
                        2
                    } else if query.is_empty() || path.to_lowercase().contains(&query) {
                        1
                    } else {
                        0
                    };
                    if score > 0 {
                        matching += 1;
                        rows.push((score,json!({"path":path,"language":index.language,"symbol":symbol,"imports":index.imports.iter().take(8).collect::<Vec<_>>(),"parseErrors":index.parse_errors,"fileLimited":index.limited})));
                        if rows.len() > 60 {
                            rows.sort_by_key(|row| std::cmp::Reverse(row.0));
                            rows.truncate(60);
                            limited = true;
                        }
                    }
                }
            }
            Err(_) => skipped += 1,
        }
    }
    rows.sort_by_key(|row| std::cmp::Reverse(row.0));
    let total = matching;
    let mut output = vec![];
    let mut budget = 0;
    for (_, row) in rows {
        let size = row.to_string().len();
        if output.len() >= 60 || budget + size > 16000 {
            limited = true;
            break;
        }
        budget += size;
        output.push(row);
    }
    Ok(
        json!({"symbols":output,"matchingSymbols":total,"filesScanned":files,"cacheHits":cached,"skippedFiles":skipped,"limited":limited,"note":"AST declarations and import syntax, not resolved references. Lines and UTF-16 columns are 1-based. Use code_symbols for one file, code_navigate for semantic definitions/references. Unsupported/generated/dependency files may be omitted; absence is not proof of no symbol."}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grammars_extract_real_declarations_not_comments() {
        for (path, source, symbol) in [
            (
                "a.cpp",
                "// void fake() {}\nint actual(int x) { return x; }",
                "actual",
            ),
            ("a.rs", "// fn fake() {}\nfn actual() {}", "actual"),
            (
                "a.ts",
                "// function fake() {}\nexport function actual() {}",
                "actual",
            ),
            ("a.py", "# def fake(): pass\ndef actual():\n pass", "actual"),
            ("a.c", "int actual(void) { return 1; }", "actual"),
        ] {
            let index = parse(path, source).unwrap();
            assert!(index.symbols.iter().any(|s| s.name == symbol), "{path}");
            assert!(!index.symbols.iter().any(|s| s.name == "fake"));
        }
    }
    #[test]
    fn cache_invalidates_and_deleted_files_disappear() {
        let d = tempfile::tempdir().unwrap();
        let store = Store::open(&d.path().join("db")).unwrap();
        let p = d.path().join("a.rs");
        std::fs::write(&p, "fn first() {}").unwrap();
        assert!(!symbols(&store, d.path(), "a.rs").unwrap().1);
        assert!(symbols(&store, d.path(), "a.rs").unwrap().1);
        std::fs::write(&p, "fn other() {}").unwrap();
        let (index, cached) = symbols(&store, d.path(), "a.rs").unwrap();
        assert!(!cached);
        assert_eq!(index.symbols[0].name, "other");
        std::fs::remove_file(p).unwrap();
        assert_eq!(
            map(&store, d.path(), "", &CancellationToken::new()).unwrap()["filesScanned"],
            0
        );
    }
    #[test]
    fn source_inspection_is_read_only_but_language_servers_require_permission() {
        for name in ["repository_map","code_symbols"] {assert!(!crate::permissions::needs_approval(name,"ask"));assert!(crate::vm::allowed_in_guest_session(name));}
        assert!(crate::permissions::needs_approval("code_navigate","ask"));
        assert!(crate::permissions::needs_approval("code_navigate","trusted"));
        assert!(!crate::permissions::needs_approval("code_navigate","bypass"));
        assert!(!crate::vm::allowed_in_guest_session("code_navigate"));
    }
    #[test]
    fn bounds_and_scope_are_enforced() {
        let d = tempfile::tempdir().unwrap();
        assert!(read_source(d.path(), "../outside.rs").is_err());
        std::fs::write(d.path().join("large.rs"), "x".repeat(256 * 1024 + 1)).unwrap();
        assert!(read_source(d.path(), "large.rs").is_err());
    }
}
