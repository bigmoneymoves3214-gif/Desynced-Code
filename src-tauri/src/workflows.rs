//! Saved task prompts. Selecting a workflow never executes it.
use crate::{store::Store, types::*};
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Workflow {
    pub id: String,
    pub name: String,
    pub prompt: String,
    #[serde(default)]
    pub project_id: Option<String>,
}
pub fn list(store: &Store) -> Result<Vec<Workflow>> {
    store.list("workflow")
}
pub fn save(store: &Store, mut workflow: Workflow) -> Result<Workflow> {
    workflow.name = workflow.name.trim().to_owned();
    workflow.prompt = workflow.prompt.trim().to_owned();
    if workflow.id.is_empty()
        || workflow.id.len() > 100
        || !workflow
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err("Invalid workflow identifier".into());
    }
    if workflow.name.is_empty()
        || workflow.name.chars().count() > 80
        || workflow.prompt.is_empty()
        || workflow.prompt.chars().count() > 12_000
    {
        return Err(
            "Choose a name (up to 80 characters) and a task prompt (up to 12,000 characters)"
                .into(),
        );
    }
    if let Some(project) = workflow.project_id.as_deref() {
        let _: Project = store
            .get("project", project)
            .map_err(|_| "Choose an existing project")?;
    }
    if store.get::<Workflow>("workflow", &workflow.id).is_err() && list(store)?.len() >= 200 {
        return Err("Remove an unused workflow before adding more (200 maximum)".into());
    }
    store.put("workflow", &workflow.id, &workflow)?;
    Ok(workflow)
}
pub fn delete(store: &Store, id: &str) -> Result<()> {
    store.delete("workflow", id)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn workflows_validate_project_and_persist_without_execution() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("state.db");
        let store = Store::open(&path).unwrap();
        let mut value = Workflow {
            id: "task-1".into(),
            name: "  Build triage  ".into(),
            prompt: "  Inspect build errors before changing flags.  ".into(),
            project_id: Some("missing".into()),
        };
        assert!(save(&store, value.clone()).is_err());
        value.project_id = None;
        let saved = save(&store, value.clone()).unwrap();
        assert_eq!(saved.name, "Build triage");
        assert_eq!(store.list::<Message>("message").unwrap().len(), 0);
        drop(store);
        let store = Store::open(&path).unwrap();
        assert_eq!(
            list(&store).unwrap()[0].prompt,
            "Inspect build errors before changing flags."
        );
        value.id = "../outside".into();
        assert!(save(&store, value).is_err());
        delete(&store, "task-1").unwrap();
        assert!(list(&store).unwrap().is_empty());
    }
}
