use crate::{store::Store, types::*};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    visibility: String,
    corner: String,
    shortcut: String,
    always_on_top: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            visibility: "off".into(),
            corner: "bottom-right".into(),
            shortcut: "CommandOrControl+Shift+M".into(),
            always_on_top: true,
        }
    }
}
#[derive(Default)]
struct Activity {
    selected: String,
    statuses: std::collections::HashMap<String, String>,
}
pub struct Mini {
    store: Arc<Store>,
    state: Mutex<Activity>,
    registered: Mutex<Option<String>>,
}
impl Mini {
    pub fn new(store: Arc<Store>) -> Self {
        Self {
            store,
            state: Default::default(),
            registered: Default::default(),
        }
    }
    fn prefs(&self) -> Result<Preferences> {
        Ok(self.store.optional("setting", "mini")?.unwrap_or_default())
    }
    fn shortcut(&self, app: &AppHandle, p: &Preferences) -> Result<()> {
        let mut registered = self.registered.lock().map_err(|e| e.to_string())?;
        let new = (p.visibility != "off" && !p.shortcut.is_empty()).then(|| p.shortcut.clone());
        if new == *registered {
            return Ok(());
        }
        if let Some(key) = &new {
            app.global_shortcut()
                .on_shortcut(key.as_str(), |app, _, event| {
                    if event.state == ShortcutState::Pressed {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let mini = app.state::<Mini>();
                            if app
                                .get_webview_window("mini")
                                .is_some_and(|w| w.is_visible().unwrap_or(false))
                            {
                                let _ = mini.hide(&app);
                            } else {
                                let _ = mini.show(&app, true);
                            }
                        });
                    }
                })
                .map_err(|e| format!("Could not register Mini shortcut: {e}"))?;
        }
        if let Some(old) = registered.as_ref() {
            let _ = app.global_shortcut().unregister(old.as_str());
        }
        *registered = new;
        Ok(())
    }
    pub fn restore(&self, app: &AppHandle) -> Result<()> {
        let p = self.prefs()?;
        self.shortcut(app, &p)?;
        if p.visibility == "always" {
            self.show(app, false)?;
        }
        Ok(())
    }
    fn hide(&self, app: &AppHandle) -> Result<()> {
        if let Some(w) = app.get_webview_window("mini") {
            w.hide().map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    fn show(&self, app: &AppHandle, focus: bool) -> Result<()> {
        let p = self.prefs()?;
        if p.visibility == "off" {
            return Err("Enable Mini in Appearance first".into());
        }
        let w = match app.get_webview_window("mini") {
            Some(w) => w,
            None => WebviewWindowBuilder::new(app, "mini", WebviewUrl::App("mini.html".into()))
                .title("Desynced Mini")
                .inner_size(300., 78.)
                .resizable(false)
                .decorations(false)
                .skip_taskbar(true)
                .focused(false)
                .visible(false)
                .build()
                .map_err(|e| e.to_string())?,
        };
        w.set_always_on_top(p.always_on_top)
            .map_err(|e| e.to_string())?;
        let monitor = app
            .get_webview_window("main")
            .and_then(|m| m.current_monitor().ok().flatten())
            .or_else(|| w.primary_monitor().ok().flatten());
        if let Some(m) = monitor {
            let area = m.work_area();
            let size = w.outer_size().map_err(|e| e.to_string())?;
            let gap = (16. * m.scale_factor()) as i32;
            let x = if p.corner.ends_with("left") {
                gap
            } else {
                area.size.width as i32 - size.width as i32 - gap
            };
            let y = if p.corner.starts_with("top") {
                gap
            } else {
                area.size.height as i32 - size.height as i32 - gap
            };
            w.set_position(tauri::PhysicalPosition::new(
                area.position.x + x.max(0),
                area.position.y + y.max(0),
            ))
            .map_err(|e| e.to_string())?;
        }
        w.show().map_err(|e| e.to_string())?;
        if focus {
            w.set_focus().map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    pub fn window_event(w: &tauri::Window, event: &WindowEvent) {
        if w.label() == "mini" && matches!(event, WindowEvent::Focused(false)) {
            if let Some(m) = w.try_state::<Mini>() {
                if m.prefs().is_ok_and(|p| p.visibility == "on-demand") {
                    let _ = w.hide();
                }
            }
        }
        if w.label() == "main" && matches!(event, WindowEvent::Destroyed) {
            if let Some(mini) = w.get_webview_window("mini") {
                let _ = mini.destroy();
            }
        }
    }
    pub fn activity(&self, app: &AppHandle, e: &AgentEvent) {
        let status = match e.kind.as_str() {
            "toolStart" => e.data["name"]
                .as_str()
                .unwrap_or("Working")
                .replace('_', " "),
            "toolEnd" | "iteration" => "Working".into(),
            "approval" => "Waiting for approval".into(),
            "waiting" => "Waiting for your answer".into(),
            "status" => match e.data["status"].as_str() {
                Some("completed") => "Completed",
                Some("running") => "Working",
                Some("failed") => "Failed",
                Some("cancelled") => "Stopped",
                _ => "Ready",
            }
            .into(),
            _ => return,
        };
        if let Ok(mut state) = self.state.lock() {
            state.statuses.insert(e.session_id.clone(), status);
            if state.selected.is_empty() {
                state.selected = e.session_id.clone();
            }
            if state.selected != e.session_id {
                return;
            }
        }
        if app.get_webview_window("mini").is_some() {
            let _ = app.emit_to("mini", "mini-changed", ());
        }
    }
    fn snapshot(&self) -> Result<Value> {
        let state = self.state.lock().map_err(|e| e.to_string())?;
        let session = self.store.optional::<Session>("session", &state.selected)?;
        Ok(match session {
            Some(s) => {
                json!({"id":s.id,"title":s.title,"status":state.statuses.get(&s.id).unwrap_or(&s.status)})
            }
            None => json!({"id":"","title":"Desynced","status":"No chat selected"}),
        })
    }
    pub fn action(&self, app: &AppHandle, action: &str, body: &Value) -> Result<Value> {
        match action {
            "mini.get" => Ok(json!(self.prefs()?)),
            "mini.save" => {
                let p: Preferences =
                    serde_json::from_value(body.clone()).map_err(|e| e.to_string())?;
                if !["off", "always", "on-demand"].contains(&p.visibility.as_str())
                    || !["bottom-right", "bottom-left", "top-right", "top-left"]
                        .contains(&p.corner.as_str())
                    || p.shortcut.len() > 100
                    || (!p.shortcut.is_empty() && !p.shortcut.contains('+'))
                {
                    return Err(
                        "Choose a valid Mini position, mode and shortcut with a modifier".into(),
                    );
                }
                self.shortcut(app, &p)?;
                self.store.put("setting", "mini", &p)?;
                if p.visibility == "always" {
                    self.show(app, false)?;
                } else {
                    self.hide(app)?;
                }
                Ok(json!(p))
            }
            "mini.show" => {
                self.show(app, true)?;
                Ok(Value::Null)
            }
            "mini.hide" => {
                self.hide(app)?;
                Ok(Value::Null)
            }
            "mini.select" => {
                let id = body["id"].as_str().unwrap_or("");
                self.state.lock().map_err(|e| e.to_string())?.selected = id.into();
                let _ = app.emit_to("mini", "mini-changed", ());
                Ok(Value::Null)
            }
            "mini.snapshot" => self.snapshot(),
            "mini.open" => {
                let view = self.snapshot()?;
                if let Some(w) = app.get_webview_window("main") {
                    w.unminimize().map_err(|e| e.to_string())?;
                    w.show().map_err(|e| e.to_string())?;
                    w.set_focus().map_err(|e| e.to_string())?;
                    w.emit("mini-open-chat", view["id"].clone())
                        .map_err(|e| e.to_string())?;
                }
                Ok(Value::Null)
            }
            _ => Err("Unknown Mini action".into()),
        }
    }
}
