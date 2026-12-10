use crate::types::{ProviderConfig, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::LazyLock;

#[derive(Deserialize)]
struct ModelGroup {
    provider: String,
    models: Vec<String>,
    levels: Vec<String>,
    #[serde(default, rename = "textOnly")]
    text_only: bool,
}

static MODELS: LazyLock<Vec<ModelGroup>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/lib/reasoning-models.json"))
        .expect("valid reasoning model catalog")
});

fn group_for(kind: &str, model: &str) -> Option<&'static ModelGroup> {
    MODELS.iter().find(|group| {
        group.provider == kind
            && group.models.iter().any(|id| {
                model == id
                    || model
                        .strip_prefix(id)
                        .and_then(|rest| rest.strip_prefix('-'))
                        .is_some_and(|date| {
                            let pattern = match date.len() {
                                8 => "00000000",
                                10 => "0000-00-00",
                                _ => return false,
                            };
                            date.bytes().zip(pattern.bytes()).all(|(ch, mask)| {
                                if mask == b'-' {
                                    ch == b'-'
                                } else {
                                    ch.is_ascii_digit()
                                }
                            })
                        })
            })
    })
}

pub fn supported(provider: &ProviderConfig, model: &str, level: &str) -> bool {
    if matches!(provider.kind.as_str(), "custom" | "openrouter") {
        return provider.capabilities.reasoning && matches!(level, "low" | "medium" | "high");
    }
    group_for(&provider.kind, model).is_some_and(|group| {
        !(group.text_only && provider.capabilities.tools) && group.levels.iter().any(|l| l == level)
    })
}

pub fn selection(provider: &ProviderConfig, model: &str, level: &Value) -> Result<Option<String>> {
    match level {
        Value::Null => Ok(None),
        Value::String(s) if s == "default" => Ok(None),
        Value::String(s) if supported(provider, model, s) => Ok(Some(s.clone())),
        _ => Err(format!("Unsupported reasoning effort for {model}")),
    }
}

pub fn apply(body: &mut Value, provider: &ProviderConfig, effort: Option<&str>) -> Result<()> {
    // Reasoning models on OpenAI's Chat Completions API share the output
    // allowance between reasoning tokens and the visible answer.
    if provider.kind == "openai" && group_for("openai", &provider.model).is_some() {
        body.as_object_mut().unwrap().remove("max_tokens");
        body["max_completion_tokens"] = json!(provider.capabilities.max_output);
    }
    let Some(level) = effort else { return Ok(()) };
    if !supported(provider, &provider.model, level) {
        return Err(format!(
            "Unsupported reasoning effort for {}",
            provider.model
        ));
    }
    match provider.kind.as_str() {
        "deepseek" => {
            body["thinking"] = json!({"type": if level == "off" { "disabled" } else { "enabled" }});
            if level != "off" {
                body["reasoning_effort"] = json!(level);
            }
        }
        "anthropic" => body["output_config"] = json!({"effort": level}),
        "gemini" => {
            body["generationConfig"]["thinkingConfig"] =
                json!({"thinkingLevel": level.to_uppercase()})
        }
        "openrouter" => body["reasoning"] = json!({"effort":level}),
        _ => body["reasoning_effort"] = json!(if level == "off" { "none" } else { level }),
    }
    Ok(())
}
