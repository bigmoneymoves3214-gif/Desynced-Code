//! Screenshot-driven desktop interaction. Targets and leases are application-owned.
use crate::{store::Store, types::*};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    pub id: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
}
#[derive(Clone)]
struct Frame {
    id: String,
    display: Display,
    width: u32,
    height: u32,
    captured: Instant,
}
struct Slot {
    owner: String,
    frame: Option<Frame>,
}
#[derive(Default)]
pub struct Computer {
    slots: Mutex<HashMap<String, Slot>>,
}
pub struct Lease {
    computer: Arc<Computer>,
    target: String,
    session: String,
}
impl Drop for Lease {
    fn drop(&mut self) {
        if let Ok(mut slots) = self.computer.slots.lock() {
            if slots
                .get(&self.target)
                .is_some_and(|s| s.owner == self.session)
            {
                slots.remove(&self.target);
            }
        }
    }
}
impl Computer {
    pub fn claim(self: &Arc<Self>, target: &str, session: &str) -> Result<Lease> {
        let mut slots = self.slots.lock().map_err(|e| e.to_string())?;
        if slots.get(target).is_some_and(|s| s.owner != session) {
            return Err(
                "Another agent controls this desktop. Stop it before starting Computer Use here."
                    .into(),
            );
        }
        slots.insert(
            target.into(),
            Slot {
                owner: session.into(),
                frame: None,
            },
        );
        Ok(Lease {
            computer: self.clone(),
            target: target.into(),
            session: session.into(),
        })
    }
    pub async fn execute(
        &self,
        store: &Store,
        session: &Session,
        call: &ToolCall,
        cancel: CancellationToken,
    ) -> Result<Value> {
        if !session.enabled_skills.iter().any(|s| s == "computer-use") {
            return Err("Select the Computer Use skill for this chat first".into());
        }
        let target = target_key(store, session)?;
        let mut frame = {
            let slots = self.slots.lock().map_err(|e| e.to_string())?;
            let slot = slots
                .get(&target)
                .filter(|s| s.owner == session.id)
                .ok_or("This chat does not own the desktop")?;
            slot.frame.clone()
        };
        if cancel.is_cancelled() {
            return Err("Cancelled".into());
        }
        let mut request = call.arguments.clone();
        request["action"] = json!(call.name.trim_start_matches("computer_"));
        if !matches!(
            call.name.as_str(),
            "computer_inspect" | "computer_screenshot" | "computer_wait"
        ) {
            let current = frame
                .as_ref()
                .ok_or("Take a screenshot before interacting with the desktop")?;
            validate_frame(current, &request)?;
            request["display"] = json!(current.display);
            request["imageWidth"] = json!(current.width);
            request["imageHeight"] = json!(current.height);
        }
        let result = if let Some(vm_id) = session.execution_target.as_deref() {
            crate::vm::computer_request(store, vm_id, &session.id, request, cancel.clone()).await
        } else {
            tokio::task::spawn_blocking(move || host::execute(request))
                .await
                .map_err(|e| e.to_string())?
        };
        // Invalidate even on failure: input may have happened before capture failed.
        if call.name != "computer_inspect" {
            frame = None;
        }
        if let Ok(value) = &result {
            if value.get("image").is_some() {
                let display: Display = serde_json::from_value(value["display"].clone())
                    .map_err(|_| "Invalid captured display geometry")?;
                frame = Some(Frame {
                    id: value["frameId"]
                        .as_str()
                        .ok_or("Missing frame identity")?
                        .into(),
                    display,
                    width: value["image"]["width"]
                        .as_u64()
                        .ok_or("Missing image width")? as u32,
                    height: value["image"]["height"]
                        .as_u64()
                        .ok_or("Missing image height")? as u32,
                    captured: Instant::now(),
                });
            }
        }
        if let Ok(mut slots) = self.slots.lock() {
            if let Some(slot) = slots.get_mut(&target).filter(|s| s.owner == session.id) {
                slot.frame = frame;
            }
        }
        result
    }
}
pub fn target_key(store: &Store, session: &Session) -> Result<String> {
    match session.execution_target.as_deref() {
        Some(id) => {
            crate::vm::validate_session_target(store, Some(id))?;
            let t: crate::vm::VmTarget = store.get("vm", id)?;
            Ok(format!("vm:{}", t.vm_id.to_lowercase()))
        }
        None => Ok("host".into()),
    }
}
fn validate_frame(frame: &Frame, args: &Value) -> Result<()> {
    if args["frameId"].as_str() != Some(frame.id.as_str())
        || frame.captured.elapsed() > Duration::from_secs(120)
    {
        return Err("Screenshot is stale. Capture a fresh frame before acting.".into());
    }
    for (x, y) in [("x", "y"), ("toX", "toY")] {
        if args.get(x).is_some() || args.get(y).is_some() {
            map_point(
                args[x].as_i64().ok_or("Invalid x coordinate")?,
                args[y].as_i64().ok_or("Invalid y coordinate")?,
                frame.width,
                frame.height,
                &frame.display,
            )?;
        }
    }
    Ok(())
}
pub fn map_point(x: i64, y: i64, width: u32, height: u32, display: &Display) -> Result<(i32, i32)> {
    if width == 0
        || height == 0
        || display.width == 0
        || display.height == 0
        || x < 0
        || y < 0
        || x >= i64::from(width)
        || y >= i64::from(height)
    {
        return Err("Coordinates must be inside the returned screenshot".into());
    }
    let px = i64::from(display.x) + x * i64::from(display.width) / i64::from(width);
    let py = i64::from(display.y) + y * i64::from(display.height) / i64::from(height);
    Ok((
        i32::try_from(px).map_err(|_| "Coordinate overflow")?,
        i32::try_from(py).map_err(|_| "Coordinate overflow")?,
    ))
}
pub fn schemas() -> Vec<ToolSchema> {
    let f = json!({"type":"string","description":"frameId from the latest screenshot; every action returns a new frame"});
    let p = json!({"type":"integer","minimum":0});
    vec![
 ("computer_inspect","List displays and visible application windows on the chat's selected computer. This does not capture an image.",json!({}),vec![]),
 ("computer_screenshot","Capture one display and return its image, frameId and coordinate dimensions. Images are sent to the configured vision model. Default is the primary display.",json!({"displayId":{"type":"string"}}),vec![]),
 ("computer_click","Click an observed screen coordinate. Returns a fresh screenshot. Coordinates are pixels in the returned image, not host display coordinates.",json!({"frameId":f.clone(),"x":p.clone(),"y":p.clone(),"button":{"type":"string","enum":["left","right","middle"]},"clickCount":{"type":"integer","minimum":1,"maximum":2}}),vec!["frameId","x","y"]),
 ("computer_move_mouse","Move the mouse to an observed point and capture the resulting hover state.",json!({"frameId":f.clone(),"x":p.clone(),"y":p.clone()}),vec!["frameId","x","y"]),
 ("computer_drag","Drag from an observed point to another point on the same display, releasing the mouse on completion or error.",json!({"frameId":f.clone(),"x":p.clone(),"y":p.clone(),"toX":p.clone(),"toY":p.clone()}),vec!["frameId","x","y","toX","toY"]),
 ("computer_scroll","Move to an observed point and scroll. Returns a fresh screenshot.",json!({"frameId":f.clone(),"x":p.clone(),"y":p,"direction":{"type":"string","enum":["up","down","left","right"]},"amount":{"type":"integer","minimum":1,"maximum":20}}),vec!["frameId","x","y","direction","amount"]),
 ("computer_type","Type Unicode text into the currently focused field. Focus the observed field first. Returns a fresh screenshot.",json!({"frameId":f.clone(),"text":{"type":"string","minLength":1,"maxLength":8000}}),vec!["frameId","text"]),
 ("computer_key","Press one key or a chord, releasing all keys afterward. Use names Ctrl, Alt, Shift, Meta/Command, Enter, Tab, Escape, Backspace, Delete, Home, End, PageUp, PageDown, ArrowUp/Down/Left/Right, F1–F12, Space, or single characters.",json!({"frameId":f,"keys":{"type":"array","minItems":1,"maxItems":5,"items":{"type":"string","maxLength":16}}}),vec!["frameId","keys"]),
 ("computer_wait","Wait briefly for desktop changes, then return a fresh screenshot.",json!({"seconds":{"type":"integer","minimum":1,"maximum":5}}),vec!["seconds"]),
 ].into_iter().map(|(name,description,properties,required)|ToolSchema{name:name.into(),description:description.into(),input_schema:json!({"type":"object","properties":properties,"required":required,"additionalProperties":false})}).collect()
}
pub fn take_image(value: &mut Value) -> Result<Option<ImageAttachment>> {
    let Some(raw) = value.as_object_mut().and_then(|o| o.remove("image")) else {
        return Ok(None);
    };
    let image: ImageAttachment =
        serde_json::from_value(raw).map_err(|_| "Invalid screenshot image")?;
    if !matches!(image.mime_type.as_str(), "image/jpeg" | "image/png")
        || image.width == 0
        || image.height == 0
        || image.width > 1600
        || image.height > 1600
        || image.data.len() > 2_000_000
        || STANDARD.decode(&image.data).is_err()
    {
        return Err("Screenshot exceeds supported image limits".into());
    }
    value["screenshotAttached"] = json!(true);
    Ok(Some(image))
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod host {
    use super::*;
    use enigo::{Axis, Button, Coordinate, Direction as D, Enigo, Key, Keyboard, Mouse, Settings};
    fn displays() -> Result<Vec<Display>> {
        xcap::Monitor::all()
            .map_err(|e| e.to_string())?
            .iter()
            .map(|m| {
                Ok(Display {
                    id: m.id().map_err(|e| e.to_string())?.to_string(),
                    name: m.name().map_err(|e| e.to_string())?,
                    x: m.x().map_err(|e| e.to_string())?,
                    y: m.y().map_err(|e| e.to_string())?,
                    width: m.width().map_err(|e| e.to_string())?,
                    height: m.height().map_err(|e| e.to_string())?,
                    primary: m.is_primary().unwrap_or(false),
                })
            })
            .collect()
    }
    fn capture(display: &Display) -> Result<Value> {
        #[cfg(target_os = "macos")]
        if !super::status()["screenCapture"].as_bool().unwrap_or(false) {
            return Err("Enable Screen Recording for Desynced in macOS System Settings, then restart the app.".into());
        }
        let m = xcap::Monitor::all()
            .map_err(|e| e.to_string())?
            .into_iter()
            .find(|m| m.id().ok().map(|id| id.to_string()).as_deref() == Some(&display.id))
            .ok_or("Display disconnected")?;
        let rgba = m
            .capture_image()
            .map_err(|e| format!("Screen capture failed: {e}"))?;
        let image = image::DynamicImage::ImageRgba8(rgba)
            .resize(1600, 1600, image::imageops::FilterType::Triangle)
            .to_rgb8();
        let mut bytes = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 85)
            .encode_image(&image)
            .map_err(|e| e.to_string())?;
        if bytes.len() > 1_500_000 {
            return Err("Captured screenshot exceeds the image budget".into());
        }
        Ok(
            json!({"success":true,"target":"host","frameId":id(),"display":display,"image":{"mimeType":"image/jpeg","data":STANDARD.encode(bytes),"width":image.width(),"height":image.height()}}),
        )
    }
    fn key(s: &str) -> Result<Key> {
        Ok(match s.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => Key::Control,
            "alt" | "option" => Key::Alt,
            "shift" => Key::Shift,
            "meta" | "command" | "super" | "win" => Key::Meta,
            "enter" | "return" => Key::Return,
            "tab" => Key::Tab,
            "esc" | "escape" => Key::Escape,
            "backspace" => Key::Backspace,
            "delete" => Key::Delete,
            "home" => Key::Home,
            "end" => Key::End,
            "pageup" => Key::PageUp,
            "pagedown" => Key::PageDown,
            "arrowup" => Key::UpArrow,
            "arrowdown" => Key::DownArrow,
            "arrowleft" => Key::LeftArrow,
            "arrowright" => Key::RightArrow,
            "space" => Key::Space,
            "f1" => Key::F1,
            "f2" => Key::F2,
            "f3" => Key::F3,
            "f4" => Key::F4,
            "f5" => Key::F5,
            "f6" => Key::F6,
            "f7" => Key::F7,
            "f8" => Key::F8,
            "f9" => Key::F9,
            "f10" => Key::F10,
            "f11" => Key::F11,
            "f12" => Key::F12,
            _ if s.chars().count() == 1 => Key::Unicode(s.chars().next().unwrap()),
            _ => return Err(format!("Unsupported key: {s}")),
        })
    }
    pub fn execute(a: Value) -> Result<Value> {
        let all = displays()?;
        if a["action"] == "inspect" {
            let windows=xcap::Window::all().map_err(|e|e.to_string())?.iter().take(150).map(|w|json!({"id":w.id().ok(),"app":w.app_name().ok(),"title":w.title().ok(),"x":w.x().ok(),"y":w.y().ok(),"width":w.width().ok(),"height":w.height().ok(),"focused":w.is_focused().ok(),"minimized":w.is_minimized().ok()})).collect::<Vec<_>>();
            return Ok(json!({"displays":all,"windows":windows,"target":"host"}));
        }
        let prior: Option<Display> = a
            .get("display")
            .cloned()
            .map(serde_json::from_value)
            .transpose()
            .map_err(|_| "Invalid display")?;
        let display = if let Some(prior) = prior {
            let current = all
                .iter()
                .find(|d| d.id == prior.id)
                .ok_or("Display disconnected")?;
            if *current != prior {
                return Err("Display geometry changed. Take a new screenshot.".into());
            }
            current.clone()
        } else {
            all.iter()
                .find(|d| a["displayId"].as_str().is_some_and(|id| id == d.id))
                .or_else(|| {
                    if a.get("displayId").is_none() {
                        all.iter().find(|d| d.primary).or(all.first())
                    } else {
                        None
                    }
                })
                .ok_or("Display not found")?
                .clone()
        };
        if a["action"] == "screenshot" {
            return capture(&display);
        }
        if a["action"] == "wait" {
            std::thread::sleep(Duration::from_secs(
                a["seconds"].as_u64().unwrap_or(1).clamp(1, 5),
            ));
            return capture(&display);
        }
        let settings = Settings {
            open_prompt_to_get_permissions: false,
            ..Default::default()
        };
        let mut input = Enigo::new(&settings).map_err(|e| {
            format!("Desktop input unavailable: {e}. On macOS enable Accessibility for Desynced.")
        })?;
        let point = |x: &str, y: &str| {
            map_point(
                a[x].as_i64().ok_or("Missing coordinate")?,
                a[y].as_i64().ok_or("Missing coordinate")?,
                a["imageWidth"].as_u64().unwrap_or(0) as u32,
                a["imageHeight"].as_u64().unwrap_or(0) as u32,
                &display,
            )
        };
        match a["action"].as_str().unwrap_or("") {
            "move_mouse" | "click" | "scroll" | "drag" => {
                let (x, y) = point("x", "y")?;
                input
                    .move_mouse(x, y, Coordinate::Abs)
                    .map_err(|e| e.to_string())?;
                match a["action"].as_str().unwrap() {
                    "click" => {
                        let b = match a["button"].as_str().unwrap_or("left") {
                            "left" => Button::Left,
                            "right" => Button::Right,
                            "middle" => Button::Middle,
                            _ => return Err("Invalid mouse button".into()),
                        };
                        for _ in 0..a["clickCount"].as_u64().unwrap_or(1).clamp(1, 2) {
                            input.button(b, D::Click).map_err(|e| e.to_string())?;
                            std::thread::sleep(Duration::from_millis(80));
                        }
                    }
                    "scroll" => {
                        let (sign, axis) = match a["direction"].as_str().unwrap_or("") {
                            "up" => (-1, Axis::Vertical),
                            "down" => (1, Axis::Vertical),
                            "left" => (-1, Axis::Horizontal),
                            "right" => (1, Axis::Horizontal),
                            _ => return Err("Invalid scroll direction".into()),
                        };
                        input
                            .scroll(
                                sign * a["amount"].as_i64().unwrap_or(1).clamp(1, 20) as i32,
                                axis,
                            )
                            .map_err(|e| e.to_string())?;
                    }
                    "drag" => {
                        let (tx, ty) = point("toX", "toY")?;
                        input
                            .button(Button::Left, D::Press)
                            .map_err(|e| e.to_string())?;
                        let result = (1..=20).try_for_each(|step| {
                            input
                                .move_mouse(
                                    x + (tx - x) * step / 20,
                                    y + (ty - y) * step / 20,
                                    Coordinate::Abs,
                                )
                                .map_err(|e| e.to_string())?;
                            std::thread::sleep(Duration::from_millis(15));
                            Ok::<(), String>(())
                        });
                        let release = input
                            .button(Button::Left, D::Release)
                            .map_err(|e| e.to_string());
                        result?;
                        release?;
                    }
                    _ => {}
                }
            }
            "type" => {
                let text = a["text"].as_str().ok_or("Missing text")?;
                if text.len() > 32000 {
                    return Err("Text is too long".into());
                }
                input.text(text).map_err(|e| e.to_string())?;
            }
            "key" => {
                let keys = a["keys"]
                    .as_array()
                    .ok_or("Missing keys")?
                    .iter()
                    .map(|v| key(v.as_str().ok_or("Invalid key")?))
                    .collect::<Result<Vec<_>>>()?;
                let mut pressed = Vec::new();
                let result = keys.into_iter().try_for_each(|k| {
                    input.key(k, D::Press).map_err(|e| e.to_string())?;
                    pressed.push(k);
                    Ok::<(), String>(())
                });
                let mut release_error = None;
                for k in pressed.into_iter().rev() {
                    if let Err(e) = input.key(k, D::Release) {
                        release_error = Some(e.to_string());
                    }
                }
                result?;
                if let Some(e) = release_error {
                    return Err(e);
                }
            }
            _ => return Err("Unknown computer action".into()),
        }
        std::thread::sleep(Duration::from_millis(200));
        capture(&display)
    }
}
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod host {
    use super::*;
    pub fn execute(_: Value) -> Result<Value> {
        Err("Computer Use currently supports macOS and Windows desktops".into())
    }
}
pub fn status() -> Value {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "CoreGraphics", kind = "framework")]
        unsafe extern "C" {
            fn CGPreflightScreenCaptureAccess() -> bool;
        }
        #[link(name = "ApplicationServices", kind = "framework")]
        unsafe extern "C" {
            fn AXIsProcessTrusted() -> bool;
        }
        json!({"supported":true,"platform":"macos","screenCapture":unsafe{CGPreflightScreenCaptureAccess()},"accessibility":unsafe{AXIsProcessTrusted()}})
    }
    #[cfg(not(target_os = "macos"))]
    {
        json!({"supported":cfg!(target_os="windows"),"platform":std::env::consts::OS,"screenCapture":null,"accessibility":null})
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn display() -> Display {
        Display {
            id: "1".into(),
            name: "Left retina".into(),
            x: -1440,
            y: 0,
            width: 1440,
            height: 900,
            primary: false,
        }
    }
    #[test]
    fn coordinates_map_scaled_and_negative_origin() {
        assert_eq!(
            map_point(800, 450, 1600, 900, &display()).unwrap(),
            (-720, 450)
        );
        assert!(map_point(1600, 0, 1600, 900, &display()).is_err());
        assert!(map_point(-1, 0, 1600, 900, &display()).is_err());
    }
    #[test]
    fn stale_frames_and_wrong_identity_cannot_act() {
        let f = Frame {
            id: "one".into(),
            display: display(),
            width: 1600,
            height: 900,
            captured: Instant::now() - Duration::from_secs(121),
        };
        assert!(validate_frame(&f, &json!({"frameId":"one"})).is_err());
        let f = Frame {
            captured: Instant::now(),
            ..f
        };
        assert!(validate_frame(&f, &json!({"frameId":"other"})).is_err());
        assert!(validate_frame(&f, &json!({"frameId":"one","x":1600,"y":0})).is_err());
    }
    #[test]
    fn one_controller_per_desktop_and_drop_releases_it() {
        let c = Arc::new(Computer::default());
        let lease = c.claim("host", "one").unwrap();
        assert!(c.claim("host", "two").is_err());
        let vm = c.claim("vm:separate", "two").unwrap();
        drop(vm);
        drop(lease);
        assert!(c.claim("host", "two").is_ok());
    }
    #[test]
    fn screenshot_payload_is_removed_from_tool_text() {
        let mut v =
            json!({"image":{"mimeType":"image/jpeg","data":"YWJj","width":800,"height":600}});
        assert!(take_image(&mut v).unwrap().is_some());
        assert!(v.get("image").is_none());
        assert_eq!(v["screenshotAttached"], true);
    }
}
