//! Optional, paired-device access to the existing agent. Never exposes desktop IPC.
use crate::{engine::Engine, tools, types::*};
use axum::{
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket},
    sync::{Arc, Mutex},
};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
const COOKIE: &str = "desynced_dispatch";
const DEVICE_LIFETIME: u64 = 7 * 24 * 3600;
struct Device {
    id: String,
    name: String,
    hash: String,
    paired: u64,
    seen: u64,
}
struct Pairing {
    code: String,
    expires: u64,
    attempts: u8,
}
struct Service {
    port: u16,
    cancel: CancellationToken,
    devices: Vec<Device>,
    pairing: Option<Pairing>,
    task: Option<tokio::task::JoinHandle<()>>,
}
#[derive(Default)]
struct Activity {
    previews: HashMap<String, String>,
    errors: HashMap<String, String>,
}
type WebAssets = Arc<dyn Fn(&str) -> Option<(String, Vec<u8>)> + Send + Sync>;
pub struct Dispatch {
    assets: WebAssets,
    engine: Arc<Engine>,
    upstream: EventSink,
    service: Mutex<Option<Service>>,
    activity: Mutex<Activity>,
    transition: tokio::sync::Mutex<()>,
}
fn digest(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}
fn failure(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({"error":message}))).into_response()
}
fn result(value: Result<Value>) -> Response {
    match value {
        Ok(v) => Json(v).into_response(),
        Err(e) => failure(StatusCode::BAD_REQUEST, &e),
    }
}
impl Dispatch {
    pub fn new(engine: Arc<Engine>, upstream: EventSink, assets: WebAssets) -> Arc<Self> {
        Arc::new(Self {
            assets,
            engine,
            upstream,
            service: Mutex::new(None),
            activity: Mutex::new(Activity::default()),
            transition: tokio::sync::Mutex::new(()),
        })
    }
    pub fn sink(self: &Arc<Self>) -> EventSink {
        let this = self.clone();
        Arc::new(move |event| {
            if let Ok(mut activity) = this.activity.lock() {
                if event.kind == "error" {
                    if activity.errors.len() >= 100 {
                        if let Some(key) = activity.errors.keys().next().cloned() {
                            activity.errors.remove(&key);
                        }
                    }
                    activity.errors.insert(
                        event.session_id.clone(),
                        event.data["message"]
                            .as_str()
                            .unwrap_or("Agent failed")
                            .chars()
                            .take(4000)
                            .collect(),
                    );
                } else if event.kind == "status" && event.data["status"] == "running" {
                    activity.errors.remove(&event.session_id);
                }
                if event.kind == "delta" {
                    if activity.previews.len() < 100
                        || activity.previews.contains_key(&event.session_id)
                    {
                        let preview = activity
                            .previews
                            .entry(event.session_id.clone())
                            .or_default();
                        if preview.len() < 200_000 {
                            if let Some(text) = event.data["text"].as_str() {
                                preview.extend(text.chars().take(200_000 - preview.len()));
                            }
                        }
                    }
                } else if event.kind == "deltaReset"
                    || event.kind == "message"
                    || event.kind == "status"
                        && !matches!(event.data["status"].as_str(), Some("running" | "approval" | "compacting" | "waiting"))
                {
                    activity.previews.remove(&event.session_id);
                }
            }
            (this.upstream)(event);
        })
    }
    pub fn status(&self) -> Result<Value> {
        let service = self.service.lock().map_err(|e| e.to_string())?;
        let Some(s) = service.as_ref() else {
            return Ok(json!({"enabled":false,"port":43821,"devices":[]}));
        };
        let mut addresses = vec![format!("http://127.0.0.1:{}", s.port)];
        // UDP connect selects an interface without transmitting a packet.
        if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
            if socket.connect("192.0.2.1:9").is_ok() {
                if let Ok(address) = socket.local_addr() {
                    addresses.push(format!("http://{}:{}", address.ip(), s.port));
                }
            }
        }
        Ok(
            json!({"enabled":!s.cancel.is_cancelled(),"port":s.port,"addresses":addresses,"pairing":s.pairing.as_ref().filter(|p|p.expires>now()&&p.attempts<5).map(|p|json!({"code":p.code,"expiresAt":p.expires})),"devices":s.devices.iter().filter(|d|now().saturating_sub(d.paired)<DEVICE_LIFETIME).map(|d|json!({"id":d.id,"name":d.name,"pairedAt":d.paired,"lastSeen":d.seen})).collect::<Vec<_>>()}),
        )
    }
    pub async fn enable(self: &Arc<Self>, port: u16) -> Result<Value> {
        self.listen(Ipv4Addr::UNSPECIFIED, port).await
    }
    async fn listen(self: &Arc<Self>, address: Ipv4Addr, port: u16) -> Result<Value> {
        let _guard = self.transition.lock().await;
        if self.service.lock().map_err(|e| e.to_string())?.is_some() {
            return self.status();
        }
        if port != 0 && port < 1024 {
            return Err("Choose a port between 1024 and 65535".into());
        }
        let listener = TcpListener::bind(SocketAddr::new(IpAddr::V4(address), port))
            .await
            .map_err(|e| format!("Could not start Dispatch: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let cancel = CancellationToken::new();
        *self.service.lock().map_err(|e| e.to_string())? = Some(Service {
            port,
            cancel: cancel.clone(),
            devices: vec![],
            pairing: None,
            task: None,
        });
        let router = self.router();
        let task = tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(cancel.cancelled_owned())
                .await;
        });
        self.service
            .lock()
            .map_err(|e| e.to_string())?
            .as_mut()
            .ok_or("Dispatch stopped")?
            .task = Some(task);
        self.status()
    }
    pub async fn disable(&self) -> Result<Value> {
        let _guard = self.transition.lock().await;
        let stopped = self.service.lock().map_err(|e| e.to_string())?.take();
        if let Some(s) = stopped {
            s.cancel.cancel();
            if let Some(mut task) = s.task {
                if tokio::time::timeout(std::time::Duration::from_secs(2), &mut task)
                    .await
                    .is_err()
                {
                    task.abort();
                }
            }
        }
        self.status()
    }
    pub fn pair_code(&self) -> Result<Value> {
        let mut service = self.service.lock().map_err(|e| e.to_string())?;
        let s = service.as_mut().ok_or("Enable Dispatch first")?;
        let code = format!("{:06}", uuid::Uuid::new_v4().as_u128() % 1_000_000);
        s.pairing = Some(Pairing {
            code,
            expires: now() + 120,
            attempts: 0,
        });
        drop(service);
        self.status()
    }
    pub fn revoke(&self, device: &str) -> Result<Value> {
        if let Some(s) = self.service.lock().map_err(|e| e.to_string())?.as_mut() {
            s.devices.retain(|d| d.id != device);
        }
        self.status()
    }
    fn static_file(&self, folder: &str, name: &str) -> Response {
        let extension = name.rsplit_once('.').map(|(_, ext)| ext);
        if name.starts_with('.')
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            || !matches!(
                (folder, extension),
                ("assets", Some("js" | "css" | "png")) | ("brands", Some("svg"))
            )
        {
            return StatusCode::NOT_FOUND.into_response();
        }
        self.asset(&format!("{folder}/{name}"))
    }
    fn asset(&self, path: &str) -> Response {
        match (self.assets)(path) {
            Some((mime, bytes)) if path == "dispatch.html" || !mime.starts_with("text/html") => {
                ([(header::CONTENT_TYPE, mime)], bytes).into_response()
            }
            _ => StatusCode::NOT_FOUND.into_response(),
        }
    }
    fn router(self: &Arc<Self>) -> Router {
        Router::new()
            .route(
                "/",
                get(|State(d): State<Arc<Self>>| async move { d.asset("dispatch.html") }),
            )
            .route(
                "/assets/{name}",
                get(
                    |State(d): State<Arc<Self>>, Path(name): Path<String>| async move {
                        d.static_file("assets", &name)
                    },
                ),
            )
            .route(
                "/brands/{name}",
                get(
                    |State(d): State<Arc<Self>>, Path(name): Path<String>| async move {
                        d.static_file("brands", &name)
                    },
                ),
            )
            .route("/api/pair", post(pair))
            .route("/api/state", get(state))
            .route("/api/chats", post(create_chat))
            .route("/api/attachments", post(upload_attachment).layer(DefaultBodyLimit::max(46 * 1024 * 1024)))
            .route("/api/chats/{id}", get(chat))
            .route("/api/chats/{id}/prompt", post(prompt))
            .route("/api/chats/{id}/stop", post(stop))
            .route("/api/chats/{id}/queue", post(queue_action))
            .route("/api/chats/{id}/effort", post(set_effort))
            .route("/api/chats/{id}/goal", post(goal_action))
            .route("/api/chats/{id}/answer", post(answer_question))
            .route("/api/chats/{id}/history", post(history_action))
            .route("/api/chats/{id}/compact", post(compact_action))
            .route("/api/chats/{id}/link", post(link_preview))
            .route("/api/approvals", post(approve))
            .route("/api/changes/{id}", get(change))
            .route("/api/logout", post(logout))
            .layer(DefaultBodyLimit::max(220_000))
            .layer(middleware::from_fn_with_state(self.clone(), guard))
            .with_state(self.clone())
    }
    fn token(headers: &HeaderMap) -> Option<&str> {
        headers
            .get(header::COOKIE)?
            .to_str()
            .ok()?
            .split(';')
            .find_map(|v| v.trim().strip_prefix(&format!("{COOKIE}=")))
    }
    fn authenticate(&self, headers: &HeaderMap) -> bool {
        let Some(token) = Self::token(headers).filter(|t| t.len() == 64) else {
            return false;
        };
        let hash = digest(token);
        let Ok(mut service) = self.service.lock() else {
            return false;
        };
        let Some(s) = service.as_mut().filter(|s| !s.cancel.is_cancelled()) else {
            return false;
        };
        s.devices
            .retain(|d| now().saturating_sub(d.paired) < DEVICE_LIFETIME);
        if let Some(d) = s.devices.iter_mut().find(|d| d.hash == hash) {
            d.seen = now();
            true
        } else {
            false
        }
    }
}
fn valid_host(headers: &HeaderMap, port: u16) -> bool {
    let Some(host) = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .and_then(|h| h.parse::<axum::http::uri::Authority>().ok())
    else {
        return false;
    };
    if host.port_u16() != Some(port) {
        return false;
    }
    if host.host() == "localhost" {
        return true;
    }
    match host.host().parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => {
            ip.is_loopback()
                || ip.is_private()
                || ip.is_link_local()
                || ip.octets()[0] == 100 && (64..=127).contains(&ip.octets()[1])
        }
        _ => false,
    }
}
async fn guard(State(d): State<Arc<Dispatch>>, req: Request, next: Next) -> Response {
    let port = d
        .service
        .lock()
        .ok()
        .and_then(|s| s.as_ref().map(|s| s.port));
    let Some(port) = port else {
        return failure(StatusCode::SERVICE_UNAVAILABLE, "Dispatch is off");
    };
    if !valid_host(req.headers(), port) {
        return failure(
            StatusCode::FORBIDDEN,
            "Use this computer's local or private VPN IPv4 address",
        );
    };
    if req.method() != axum::http::Method::GET {
        let host = req
            .headers()
            .get(header::HOST)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let expected = format!("http://{host}");
        if req
            .headers()
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok())
            != Some(expected.as_str())
        {
            return failure(
                StatusCode::FORBIDDEN,
                "Request origin does not match Dispatch",
            );
        };
    }
    let path = req.uri().path();
    if path.starts_with("/api/") && path != "/api/pair" && !d.authenticate(req.headers()) {
        return failure(
            StatusCode::UNAUTHORIZED,
            "Pair this device from Desynced Settings > Dispatch",
        );
    };
    let mut response = next.run(req).await;
    let headers = response.headers_mut();
    for (key,value) in [("cache-control","no-store"),("x-content-type-options","nosniff"),("referrer-policy","no-referrer"),("content-security-policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")] {
        headers.insert(axum::http::HeaderName::from_static(key),HeaderValue::from_static(value));
    }
    response
}
async fn pair(State(d): State<Arc<Dispatch>>, Json(body): Json<Value>) -> Response {
    let Ok(mut service) = d.service.lock() else {
        return failure(StatusCode::INTERNAL_SERVER_ERROR, "Dispatch unavailable");
    };
    let Some(s) = service.as_mut() else {
        return failure(StatusCode::SERVICE_UNAVAILABLE, "Dispatch is off");
    };
    let Some(p) = s
        .pairing
        .as_mut()
        .filter(|p| p.expires > now() && p.attempts < 5)
    else {
        return failure(
            StatusCode::UNAUTHORIZED,
            "Generate a new pairing code on your computer",
        );
    };
    p.attempts += 1;
    if body["code"].as_str() != Some(p.code.as_str()) {
        return failure(StatusCode::UNAUTHORIZED, "Pairing code is incorrect");
    };
    s.pairing = None;
    s.devices
        .retain(|d| now().saturating_sub(d.paired) < DEVICE_LIFETIME);
    if s.devices.len() >= 8 {
        return failure(
            StatusCode::CONFLICT,
            "Revoke an existing device before pairing another",
        );
    };
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let name = body["name"]
        .as_str()
        .unwrap_or("Phone")
        .trim()
        .chars()
        .take(60)
        .collect::<String>();
    s.devices.push(Device {
        id: id(),
        name,
        hash: digest(&token),
        paired: now(),
        seen: now(),
    });
    let mut response = Json(json!({"paired":true})).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_str(&format!(
            "{COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={DEVICE_LIFETIME}"
        ))
        .unwrap(),
    );
    response
}
async fn state(State(d): State<Arc<Dispatch>>) -> Response {
    let connected = d.engine.mcp.statuses().await;
    result((|| {
        let projects = d
            .engine
            .store
            .list::<Project>("project")?
            .iter()
            .map(|p| json!({"id":p.id,"name":p.name}))
            .collect::<Vec<_>>();
        let providers = d
            .engine
            .store
            .list::<ProviderConfig>("provider")?
            .iter()
            .map(|p| json!({"id":p.id,"name":p.name,"kind":p.kind,"model":p.model,"contextWindow":p.capabilities.context_window,"reasoning":p.capabilities.reasoning,"tools":p.capabilities.tools}))
            .collect::<Vec<_>>();
        Ok(
            json!({"mcp":d.engine.store.list::<crate::mcp::ServerConfig>("mcp")?.iter().map(|s|json!({"id":s.id,"name":s.name,"connected":connected.contains(&s.id)})).collect::<Vec<_>>(),"projects":projects,"providers":providers,"sessions":d.engine.store.list::<Session>("session")?,"permissionMode":d.engine.store.get::<String>("setting","permissionMode").unwrap_or("ask".into())}),
        )
    })())
}
async fn create_chat(State(d): State<Arc<Dispatch>>, Json(body): Json<Value>) -> Response {
    result((|| {
        let project: Project = d.engine.store.get(
            "project",
            body["projectId"].as_str().ok_or("Choose a project")?,
        )?;
        let provider: ProviderConfig = d.engine.store.get(
            "provider",
            body["providerId"].as_str().ok_or("Choose a provider")?,
        )?;
        let s = Session {
            reasoning_effort: crate::reasoning::selection(
                &provider,
                &provider.model,
                &body["reasoningEffort"],
            )?,
            id: id(),
            project_id: project.id,
            title: body["title"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Dispatch chat")
                .trim()
                .chars()
                .take(120)
                .collect(),
            provider_id: provider.id,
            model: provider.model,
            status: "idle".into(),
            created_at: now(),
            execution_target: None,
            enabled_skills: vec![],
        };
        d.engine.store.put("session", &s.id, &s)?;
        emit(&d.upstream, &s.id, "dispatchChanged", json!(true));
        Ok(json!(s))
    })())
}
async fn chat(State(d): State<Arc<Dispatch>>, Path(id): Path<String>) -> Response {
    result((|| {
        let s: Session = d.engine.store.get("session", &id)?;
        let transcript = d.engine.store.dispatch_messages(&id)?;
        let changes = d
            .engine
            .store
            .list::<Change>("change")?
            .into_iter()
            .filter(|c| c.session_id == id && !c.hidden_from_chat)
            .map(|c| json!({"id":c.id,"path":c.path,"status":c.status}))
            .collect::<Vec<_>>();
        let preview = d
            .activity
            .lock()
            .map_err(|e| e.to_string())?
            .previews
            .get(&id)
            .cloned()
            .unwrap_or_default();
        let error = d
            .activity
            .lock()
            .map_err(|e| e.to_string())?
            .errors
            .get(&id)
            .cloned();
        let approvals = d
            .engine
            .approvals
            .list()?
            .into_iter()
            .filter(|a| a["sessionId"].as_str() == Some(id.as_str()))
            .collect::<Vec<_>>();
        // Avoid sending screenshot payloads, tool arguments or provider internals in the transcript.
        Ok(
            json!({"session":s,"controls":d.engine.chat_controls(&id)?,"messages":transcript,"activity":d.engine.store.dispatch_activity(&id)?,"preview":preview,"error":error,"approvals":approvals,"changes":changes}),
        )
    })())
}
async fn answer_question(
    State(d): State<Arc<Dispatch>>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    result((|| {
        d.engine.answer_question(
            &id,
            body["requestId"].as_str().ok_or("Missing request ID")?,
            body.get("answers").ok_or("Missing answer decision")?,
        )
    })())
}
async fn set_effort(
    State(d): State<Arc<Dispatch>>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    result(
        d.engine
            .set_effort(&id, &body["reasoningEffort"])
            .map(|session| {
                emit(&d.upstream, &id, "dispatchChanged", json!(true));
                json!(session)
            }),
    )
}

async fn prompt(
    State(d): State<Arc<Dispatch>>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    result((|| {
        let text = body["prompt"].as_str().unwrap_or_default();
        d.engine.start_prompt(id.clone(), text.into(), d.sink(), body["persistent"].as_bool().unwrap_or(false))?;
        Ok(json!({"started":true,"controls":d.engine.chat_controls(&id)?}))
    })())
}
async fn link_preview(
    State(d): State<Arc<Dispatch>>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    result((|| {
        let s: Session = d.engine.store.get("session", &id)?;
        crate::chat_links::preview(
            &d.engine.store,
            &s.project_id,
            body["href"].as_str().ok_or("Missing link")?,
        )
    })())
}
async fn compact_action(State(d): State<Arc<Dispatch>>, Path(id): Path<String>) -> Response {
    result(d.engine.compact(&id, d.sink()).await)
}
async fn history_action(
    State(d): State<Arc<Dispatch>>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let value = crate::history::action(
        &d.engine,
        &id,
        body["message"].as_str().unwrap_or(""),
        body["mode"].as_str().unwrap_or(""),
        body["token"].as_str().unwrap_or(""),
        body["files"].as_bool().unwrap_or(false),
    );
    if value.is_ok() && body["mode"] != "preview" {
        emit(&d.upstream, &id, "historyChanged", json!({}));
    }
    result(value)
}
async fn queue_action(
    State(d): State<Arc<Dispatch>>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    result(d.engine.queue_action(
        &id,
        body["item"].as_str().unwrap_or(""),
        body["action"].as_str().unwrap_or(""),
        d.sink(),
    ))
}
async fn goal_action(
    State(d): State<Arc<Dispatch>>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    result(d.engine.goal_action(
        &id,
        body["action"].as_str().unwrap_or(""),
        body["text"].as_str().unwrap_or(""),
        d.sink(),
    ))
}
async fn stop(State(d): State<Arc<Dispatch>>, Path(id): Path<String>) -> Response {
    result(d.engine.cancel(&id).map(|_| json!(true)))
}
async fn approve(State(d): State<Arc<Dispatch>>, Json(body): Json<Value>) -> Response {
    result((|| {
        d.engine.approvals.resolve(
            body["id"].as_str().ok_or("Missing approval")?,
            body["approved"].as_bool().ok_or("Choose approve or deny")?,
        )?;
        Ok(json!(true))
    })())
}
async fn change(State(d): State<Arc<Dispatch>>, Path(id): Path<String>) -> Response {
    result(
        d.engine
            .store
            .get::<Change>("change", &id)
            .map(|c| json!({"path":c.path,"diff":tools::diff(&c)})),
    )
}
async fn logout(State(d): State<Arc<Dispatch>>, headers: HeaderMap) -> Response {
    if let Some(token) = Dispatch::token(&headers) {
        if let Ok(mut service) = d.service.lock() {
            if let Some(s) = service.as_mut() {
                s.devices.retain(|dev| dev.hash != digest(token));
            }
        }
    }
    let mut response = Json(json!(true)).into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_static(
            "desynced_dispatch=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
        ),
    );
    response
}
async fn upload_attachment(State(d): State<Arc<Dispatch>>, Json(body): Json<Value>) -> Response {
    let request=(|| -> Result<_> {
        let project:Project=d.engine.store.get("project",body["projectId"].as_str().ok_or("Choose a project")?)?;
        Ok((project,body["name"].as_str().ok_or("Missing file name")?.to_owned(),body["data"].as_str().ok_or("Missing file data")?.to_owned()))
    })();
    let (project,name,data)=match request { Ok(v)=>v,Err(e)=>return result(Err(e)) };
    result(tokio::task::spawn_blocking(move||crate::attachments::upload(std::path::Path::new(&project.path),&name,&data)).await.map_err(|e|e.to_string()).and_then(|r|r))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;
    #[tokio::test]
    async fn dispatch_serves_bundled_icons_without_exposing_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(&dir.path().join("test.db")).unwrap());
        let d = Dispatch::new(
            Arc::new(Engine::new(store)),
            Arc::new(|_| {}),
            Arc::new(|path| {
                Some((
                    if path.ends_with(".html") {
                        "text/html"
                    } else {
                        "image/png"
                    }
                    .into(),
                    vec![1, 2, 3],
                ))
            }),
        );
        let status = d.listen(Ipv4Addr::LOCALHOST, 0).await.unwrap();
        let url = format!("http://127.0.0.1:{}", status["port"]);
        let client = reqwest::Client::new();
        let icon = client
            .get(format!("{url}/assets/unknowncheats-fixture.png"))
            .send()
            .await
            .unwrap();
        assert_eq!(icon.status(), StatusCode::OK);
        assert_eq!(icon.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(&icon.bytes().await.unwrap()[..], &[1, 2, 3]);
        for path in [
            "/assets/private.txt",
            "/assets/page.html",
            "/assets/.hidden.png",
            "/brands/private.png",
        ] {
            assert_eq!(
                client
                    .get(format!("{url}{path}"))
                    .send()
                    .await
                    .unwrap()
                    .status(),
                StatusCode::NOT_FOUND
            );
        }
        d.disable().await.unwrap();
    }
    async fn setup() -> (tempfile::TempDir, Arc<Dispatch>, String) {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(&dir.path().join("test.db")).unwrap());
        let d = Dispatch::new(
            Arc::new(Engine::new(store)),
            Arc::new(|_| {}),
            Arc::new(|path| {
                (path == "dispatch.html")
                    .then(|| ("text/html".into(), b"<html data-dispatch>".to_vec()))
            }),
        );
        let status = d.enable(0).await.unwrap();
        let url = format!("http://127.0.0.1:{}", status["port"]);
        (dir, d, url)
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "requires a production frontend build and an installed browser"]
    async fn built_dispatch_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(&dir.path().join("browser-test.db")).unwrap());
        store
            .put(
                "project",
                "browser-project",
                &Project {
                    id: "browser-project".into(),
                    name: "Browser fixture".into(),
                    path: dir.path().to_string_lossy().into_owned(),
                    created_at: 1,
                },
            )
            .unwrap();
        store
            .put(
                "provider",
                "browser-provider",
                &ProviderConfig {
                    id: "browser-provider".into(),
                    name: "Fixture provider".into(),
                    kind: "deepseek".into(),
                    model: "deepseek-flash".into(),
                    endpoint: "http://localhost".into(),
                    capabilities: Capabilities::default(),
                    input_price: None,
                    output_price: None,
                },
            )
            .unwrap();
        store
            .put(
                "session",
                "browser-chat",
                &Session {
                    id: "browser-chat".into(),
                    title: "Browser workflow fixture".into(),
                    project_id: "browser-project".into(),
                    provider_id: "browser-provider".into(),
                    model: "deepseek-flash".into(),
                    status: "completed".into(),
                    created_at: 1,
                    execution_target: None,
                    enabled_skills: vec![],
                    reasoning_effort: None,
                },
            )
            .unwrap();
        let user = Message::new("browser-chat", "user", "Review the fixture notes".into());
        store.put("message", &user.id, &user).unwrap();
        store
            .audit(&AgentEvent {
                session_id: "browser-chat".into(),
                kind: "message".into(),
                data: json!(user),
                created_at: 1,
            })
            .unwrap();
        let change = tools::change_file(
            &store,
            "browser-chat",
            dir.path(),
            "notes.txt",
            Some("Verified fixture change\n".into()),
        )
        .unwrap();
        store
            .audit(&AgentEvent {
                session_id: "browser-chat".into(),
                kind: "change".into(),
                data: json!(change),
                created_at: 1,
            })
            .unwrap();
        let mut step = Message::new(
            "browser-chat",
            "assistant",
            "Checked the fixture MCP status.".into(),
        );
        step.tool_calls.push(ToolCall {
            id: "browser-call".into(),
            name: "mcp__uc-forum__uc_status".into(),
            arguments: json!({}),
            provider_data: None,
        });
        let mut result = Message::new(
            "browser-chat",
            "tool",
            json!({"status":"fixture"}).to_string(),
        );
        result.tool_call_id = Some("browser-call".into());
        let answer = Message::new(
            "browser-chat",
            "assistant",
            "Fixture review finished.".into(),
        );
        for message in [step, result, answer] {
            store.put("message", &message.id, &message).unwrap();
            store
                .audit(&AgentEvent {
                    session_id: "browser-chat".into(),
                    kind: "message".into(),
                    data: json!(message),
                    created_at: 1,
                })
                .unwrap();
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap();
        let d = Dispatch::new(
            Arc::new(Engine::new(store)),
            Arc::new(|_| {}),
            Arc::new(move |path| {
                let mime = match path.rsplit('.').next()? {
                    "html" => "text/html",
                    "js" => "text/javascript",
                    "css" => "text/css",
                    "svg" => "image/svg+xml",
                    "png" => "image/png",
                    _ => return None,
                };
                Some((
                    mime.to_string(),
                    std::fs::read(root.join("dist").join(path)).ok()?,
                ))
            }),
        );
        let status = d.listen(Ipv4Addr::LOCALHOST, 0).await.unwrap();
        let url = format!("http://127.0.0.1:{}", status["port"]);
        let pair = d.pair_code().unwrap();
        let code = pair["pairing"]["code"].as_str().unwrap();
        let node = std::env::var("DESYNCED_UI_TEST_NODE").unwrap_or_else(|_| "node".into());
        let result = tokio::process::Command::new(node)
            .arg(root.join("scripts/test-dispatch-workspace.mjs"))
            .arg(url)
            .env("DESYNCED_FIXTURE_CODE", code)
            .status()
            .await
            .unwrap();
        d.disable().await.unwrap();
        assert!(result.success(), "Dispatch browser test failed");
    }
    #[tokio::test]
    async fn paired_uploads_accept_files_without_exposing_host_paths() {
        let (dir,d,url)=setup().await;
        d.engine.store.put("project","p",&Project{id:"p".into(),name:"Fixture".into(),path:dir.path().to_string_lossy().into_owned(),created_at:now()}).unwrap();
        let client=reqwest::Client::new();
        let body=json!({"projectId":"p","name":"folder/source.bin","data":"YQ=="});
        let endpoint=format!("{url}/api/attachments");
        assert_eq!(client.post(&endpoint).header("Origin",&url).json(&body).send().await.unwrap().status(),StatusCode::UNAUTHORIZED);
        let cookie=paired(&d,&url).await;
        // Larger than the normal prompt-body ceiling, with a file payload rather than inline context.
        let mut body=body;body["data"]=json!("YWFh".repeat(70000));
        let response=client.post(&endpoint).header("Origin",&url).header("Cookie",&cookie).json(&body).send().await.unwrap();
        assert!(response.status().is_success(),"{}",response.status());
        let result:Value=response.json().await.unwrap();
        let path=result["path"].as_str().unwrap();assert!(!std::path::Path::new(path).is_absolute());
        assert_eq!(std::fs::metadata(dir.path().join(path)).unwrap().len(),210000);
        body["name"]=json!("../../outside");
        assert_eq!(client.post(&endpoint).header("Origin",&url).header("Cookie",&cookie).json(&body).send().await.unwrap().status(),StatusCode::BAD_REQUEST);
        d.disable().await.unwrap();
    }
    async fn paired(d: &Dispatch, url: &str) -> String {
        let code = d.pair_code().unwrap()["pairing"]["code"]
            .as_str()
            .unwrap()
            .to_string();
        let response = reqwest::Client::new()
            .post(format!("{url}/api/pair"))
            .header("Origin", url)
            .json(&json!({"code":code,"name":"Test phone"}))
            .send()
            .await
            .unwrap();
        assert!(response.status().is_success());
        let cookie = response.headers()[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .to_string();
        assert!(cookie.contains("HttpOnly; SameSite=Strict"));
        cookie.split(';').next().unwrap().into()
    }
    #[tokio::test]
    async fn pairing_auth_csrf_rebinding_revocation_and_shutdown() {
        let (_dir, d, url) = setup().await;
        assert_eq!(d.enable(0).await.unwrap()["enabled"], true);
        let client = reqwest::Client::new();
        let root = client.get(&url).send().await.unwrap();
        assert!(root.status().is_success());
        assert!(root.headers()["content-security-policy"]
            .to_str()
            .unwrap()
            .contains("frame-ancestors 'none'"));
        assert_eq!(
            client
                .get(format!("{url}/api/state"))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            client
                .get(format!("{url}/api/state"))
                .header("Host", format!("evil.test:{}", d.status().unwrap()["port"]))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::FORBIDDEN
        );
        let code = d.pair_code().unwrap()["pairing"]["code"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(
            client
                .post(format!("{url}/api/pair"))
                .header("Origin", "http://evil.test")
                .json(&json!({"code":code}))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::FORBIDDEN
        );
        let cookie = paired(&d, &url).await;
        assert_eq!(
            client
                .get(format!("{url}/api/state"))
                .header("Cookie", &cookie)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::OK
        );
        assert_eq!(
            client
                .post(format!("{url}/api/pair"))
                .header("Origin", &url)
                .json(&json!({"code":code}))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        let device = d.status().unwrap()["devices"][0]["id"]
            .as_str()
            .unwrap()
            .to_string();
        d.revoke(&device).unwrap();
        assert_eq!(
            client
                .get(format!("{url}/api/state"))
                .header("Cookie", &cookie)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        let cookie = paired(&d, &url).await;
        let off = d.disable().await.unwrap();
        assert_eq!(off["enabled"], false);
        assert!(!d.authenticate(&{
            let mut h = HeaderMap::new();
            h.insert(header::COOKIE, HeaderValue::from_str(&cookie).unwrap());
            h
        }));
    }
    #[tokio::test]
    async fn pairing_limits_attempts_and_expiry() {
        let (_dir, d, url) = setup().await;
        d.pair_code().unwrap();
        let correct = d.status().unwrap()["pairing"]["code"]
            .as_str()
            .unwrap()
            .to_string();
        let wrong = if correct == "000000" {
            "999999"
        } else {
            "000000"
        };
        let client = reqwest::Client::new();
        for _ in 0..5 {
            assert_eq!(
                client
                    .post(format!("{url}/api/pair"))
                    .header("Origin", &url)
                    .json(&json!({"code":wrong}))
                    .send()
                    .await
                    .unwrap()
                    .status(),
                StatusCode::UNAUTHORIZED
            );
        }
        assert_eq!(
            client
                .post(format!("{url}/api/pair"))
                .header("Origin", &url)
                .json(&json!({"code":correct}))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        d.pair_code().unwrap();
        d.service
            .lock()
            .unwrap()
            .as_mut()
            .unwrap()
            .pairing
            .as_mut()
            .unwrap()
            .expires = 0;
        assert_eq!(
            client
                .post(format!("{url}/api/pair"))
                .header("Origin", &url)
                .json(&json!({"code":correct}))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        d.disable().await.unwrap();
    }
    #[tokio::test]
    async fn phone_uses_existing_chats_diffs_and_real_approval_queue() {
        let (dir, d, url) = setup().await;
        let store = &d.engine.store;
        let project = Project {
            id: "p".into(),
            name: "Workspace".into(),
            path: dir.path().to_string_lossy().into(),
            created_at: now(),
        };
        let config = ProviderConfig {
            id: "provider".into(),
            name: "Configured model".into(),
            kind: "openai".into(),
            endpoint: "https://api.openai.com/v1".into(),
            model: "o3-mini".into(),
            capabilities: Capabilities::default(),
            input_price: None,
            output_price: None,
        };
        store.put("project", "p", &project).unwrap();
        store.put("provider", &config.id, &config).unwrap();
        let cookie = paired(&d, &url).await;
        let client = reqwest::Client::new();
        let state: Value = client
            .get(format!("{url}/api/state"))
            .header("Cookie", &cookie)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(state["projects"][0].get("path").is_none());
        assert!(state["providers"][0].get("endpoint").is_none());
        let response = client
            .post(format!("{url}/api/chats"))
            .header("Cookie", &cookie)
            .header("Origin", &url)
            .json(&json!({"projectId":"p","providerId":"provider","reasoningEffort":"low"}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let session: Session = response.json().await.unwrap();
        assert_eq!(session.reasoning_effort.as_deref(), Some("low"));
        for (level, valid) in [("max", false), ("high", true), ("default", true)] {
            let reply = client
                .post(format!("{url}/api/chats/{}/effort", session.id))
                .header("Cookie", &cookie)
                .header("Origin", &url)
                .json(&json!({"reasoningEffort":level}))
                .send()
                .await
                .unwrap();
            assert_eq!(reply.status().is_success(), valid);
            let saved: Session = store.get("session", &session.id).unwrap();
            assert_eq!(
                saved.reasoning_effort.as_deref(),
                match level {
                    "high" => Some("high"),
                    "default" => None,
                    _ => Some("low"),
                }
            );
        }
        for i in 0..75 {
            let mut message = Message::new(&session.id, "user", format!("phone message {i}"));
            message.usage.input_tokens = i;
            message.images.push(ImageAttachment {
                mime_type: "image/jpeg".into(),
                data: "private screenshot fixture".into(),
                width: 1,
                height: 1,
            });
            store.put("message", &message.id, &message).unwrap();
        }
        store.audit(&AgentEvent { session_id: session.id.clone(), kind:"toolStart".into(), data:json!({"name":"read_file","arguments":{"content":"private argument fixture"}}), created_at:now() }).unwrap();
        let unrelated = Message::new("another-chat", "user", "other project context".into());
        store.put("message", &unrelated.id, &unrelated).unwrap();
        let change = Change {
            hidden_from_chat: false,
            id: "edit".into(),
            session_id: session.id.clone(),
            path: "hello.txt".into(),
            before: Some("old\n".into()),
            after: Some("new\n".into()),
            status: "pending".into(),
            created_at: now(),
        };
        store.put("change", "edit", &change).unwrap();
        let approvals = d.engine.approvals.clone();
        let sid = session.id.clone();
        let sink = d.sink();
        let pending = tokio::spawn(async move {
            approvals
                .request(
                    &sid,
                    "write_file",
                    &json!({"path":"hello.txt"}),
                    &sink,
                    &CancellationToken::new(),
                )
                .await
        });
        tokio::task::yield_now().await;
        let data: Value = client
            .get(format!("{url}/api/chats/{}", session.id))
            .header("Cookie", &cookie)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(data["approvals"].as_array().unwrap().len(), 1);
        assert_eq!(data["messages"].as_array().unwrap().len(), 60);
        assert_eq!(data["messages"][0]["content"], "phone message 15");
        assert_eq!(data["messages"][59]["content"], "phone message 74");
        assert_eq!(data["messages"][59]["usage"]["inputTokens"], 74);
        assert_eq!(data["activity"][0]["data"], json!({"name":"read_file"}));
        assert!(!data.to_string().contains("private argument fixture"));
        assert!(!data.to_string().contains("private screenshot fixture"));
        assert!(!data.to_string().contains("other project context"));
        let result = client
            .post(format!("{url}/api/approvals"))
            .header("Cookie", &cookie)
            .header("Origin", &url)
            .json(&json!({"id":data["approvals"][0]["id"],"approved":true}))
            .send()
            .await
            .unwrap();
        assert_eq!(result.status(), StatusCode::OK);
        assert!(pending.await.unwrap().is_ok());
        let diff: Value = client
            .get(format!("{url}/api/changes/edit"))
            .header("Cookie", &cookie)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(diff["diff"].as_str().unwrap().contains("+new"));
        let invalid = client
            .post(format!("{url}/api/chats/{}/prompt", session.id))
            .header("Cookie", &cookie)
            .header("Origin", &url)
            .json(&json!({"prompt":""}))
            .send()
            .await
            .unwrap();
        assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
        d.disable().await.unwrap();
    }
}
