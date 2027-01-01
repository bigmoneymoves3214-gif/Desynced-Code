use crate::{
    credentials, engine::Engine, mcp::ServerConfig, providers, store::Store, tools, types::*,
};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::Arc};
use tauri::{Emitter, Manager, State};
struct AppState {
    engine: Arc<Engine>,
    phone: Arc<crate::dispatch::Dispatch>,
}
fn string<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key].as_str().ok_or_else(|| format!("Missing {key}"))
}
fn decode<T: serde::de::DeserializeOwned>(value: Value) -> Result<T> {
    serde_json::from_value(value).map_err(|e| e.to_string())
}
fn idle(engine: &Engine, id: &str) -> Result<()> {
    let session: Session = engine.store.get("session", id)?;
    if engine
        .store
        .optional::<Value>("historyRestore", &session.project_id)?
        .is_some()
    {
        return Err("Finish the pending workspace restore first".into());
    }

    if engine.is_active(id) {
        Err("Stop the agent before changing this session".into())
    } else {
        Ok(())
    }
}
#[tauri::command]
async fn dispatch(
    action: String,
    payload: Value,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Value> {
    let engine = &state.engine;
    let store = &engine.store;
    if window.label() == "mini"
        && !matches!(action.as_str(), "mini.snapshot" | "mini.open" | "mini.hide")
    {
        return Err("Unavailable in Mini".into());
    }
    if action.starts_with("chatFile.") {
        return crate::chat_file::action(app, engine.clone(), action, payload).await;
    }
    if action.starts_with("mini.") {
        return app
            .state::<crate::mini::Mini>()
            .action(&app, &action, &payload);
    }
    if action.starts_with("dictation.") {
        return crate::dictation::action(window, &action, string(&payload, "id")?);
    }
    match action.as_str(){
 "attachment.clipboard"=>crate::attachments::clipboard().await,
 "attachment.import"=>{let p:Project=store.get("project",string(&payload,"projectId")?)?;let paths:Vec<String>=decode(payload["paths"].clone())?;tokio::task::spawn_blocking(move||crate::attachments::import(std::path::Path::new(&p.path),&paths)).await.map_err(|e|e.to_string())?},
 "attachment.upload"=>{let p:Project=store.get("project",string(&payload,"projectId")?)?;let name=string(&payload,"name")?.to_owned();let data=string(&payload,"data")?.to_owned();tokio::task::spawn_blocking(move||crate::attachments::upload(std::path::Path::new(&p.path),&name,&data)).await.map_err(|e|e.to_string())?},

 "bootstrap"=>{let providers=store.list::<ProviderConfig>("provider")?.into_iter().map(|p|{let has_key=credentials::exists(&p.id);json!({"config":p,"hasKey":has_key})}).collect::<Vec<_>>();Ok(json!({"externalChats":crate::external_chats::list(store)?,"externalChatErrors":store.get::<Vec<String>>("setting","externalChatErrors").unwrap_or_default(),"projects":store.list::<Project>("project")?,"sessions":store.list::<Session>("session")?,"providers":providers,"changes":store.list::<Change>("change")?,"servers":store.list::<ServerConfig>("mcp")?,"connectedServers":engine.mcp.statuses().await,"mcpSources":store.list::<Value>("mcpSource")?,"mcpErrors":store.list::<Value>("mcpError")?,"permissionMode":store.get::<String>("setting","permissionMode").unwrap_or("ask".into()),"hostPlatform":std::env::consts::OS,"windowsVmEnabled":crate::vm::enabled(store),"vmTargets":store.list::<crate::vm::VmTarget>("vm")?}))},
 "project.add"=>{let path=PathBuf::from(string(&payload,"path")?).canonicalize().map_err(|_|"Directory does not exist")?;if !path.is_dir(){return Err("Choose a directory".into())}let normalized=path.to_string_lossy().into_owned();if let Some(p)=store.list::<Project>("project")?.into_iter().find(|p|p.path==normalized){return Ok(json!(p))}let project=Project{id:id(),name:path.file_name().unwrap_or_default().to_string_lossy().into_owned(),path:normalized,created_at:now()};store.put("project",&project.id,&project)?;Ok(json!(project))},
 "instructions.global"=>{if let Some(value)=payload["value"].as_str(){if value.chars().count()>8000{return Err("Global instructions are limited to 8,000 characters".into())}store.put("setting","customInstructions",&value)?;}Ok(json!(store.get::<String>("setting","customInstructions").unwrap_or_default()))},
 "code.lsp"=>crate::code_intelligence::lsp::configure(store,payload.get("servers").cloned()),
 "code.map"=>{let p:Project=store.get("project",string(&payload,"id")?)?;let store=store.clone();let query=payload["query"].as_str().unwrap_or("").chars().take(200).collect::<String>();tokio::task::spawn_blocking(move||crate::code_intelligence::map(&store,std::path::Path::new(&p.path),&query,&tokio_util::sync::CancellationToken::new())).await.map_err(|e|e.to_string())?},
 "project.context"=>{let p:Project=store.get("project",string(&payload,"id")?)?;Ok(json!(crate::project_context::inspect(std::path::Path::new(&p.path))))},
 "project.instructions"=>{let id=string(&payload,"id")?;let _:Project=store.get("project",id)?;if let Some(value)=payload["value"].as_str(){if value.chars().count()>16000{return Err("Project instructions are limited to 16,000 characters".into())}store.put("instructions",id,&value)?;}Ok(json!(store.get::<String>("instructions",id).unwrap_or_default()))},
 "session.create"=>{let selected:Vec<String>=payload.get("enabledSkills").cloned().map(decode).transpose()?.unwrap_or_default();crate::skills::validate(&selected)?;crate::vm::validate_session_target(store,payload["executionTarget"].as_str().filter(|s|!s.is_empty()))?;let p=string(&payload,"projectId")?;let _:Project=store.get("project",p)?;let provider_id=string(&payload,"providerId")?;let config:ProviderConfig=store.get("provider",provider_id)?;let effort=crate::reasoning::selection(&config,&config.model,&payload["reasoningEffort"])?;let s=Session{reasoning_effort:effort,id:id(),project_id:p.into(),title:payload["title"].as_str().filter(|title|!title.trim().is_empty()).unwrap_or("New session").chars().take(120).collect(),provider_id:provider_id.into(),model:config.model,status:"idle".into(),created_at:now(),execution_target:payload["executionTarget"].as_str().filter(|s|!s.is_empty()).map(str::to_string),enabled_skills:selected};store.put("session",&s.id,&s)?;Ok(json!(s))},
 "session.update"=>{let _guard=engine.scheduler.lock().map_err(|e|e.to_string())?;let id=string(&payload,"id")?;idle(engine,id)?;let mut s:Session=store.get("session",id)?;if let Some(title)=payload["title"].as_str(){s.title=title.chars().take(120).collect();}
if let Some(value)=payload.get("enabledSkills"){let selected:Vec<String>=decode(value.clone())?;crate::skills::validate(&selected)?;s.enabled_skills=selected;}
if payload.get("providerId").is_some() || payload.get("model").is_some(){s.reasoning_effort=None;}
if let Some(pid)=payload["providerId"].as_str(){let p:ProviderConfig=store.get("provider",pid)?;s.provider_id=p.id;s.model=payload["model"].as_str().unwrap_or(&p.model).into();}else if let Some(model)=payload["model"].as_str(){s.model=model.into();}store.put("session",id,&s)?;Ok(json!(s))},
 "chat.compact"=>engine.compact(string(&payload,"id")?,state.phone.sink()).await,
 "chat.effort"=>Ok(json!(engine.set_effort(string(&payload,"id")?,&payload["reasoningEffort"])?)),
 "session.delete"=>{let id=string(&payload,"id")?;idle(engine,id)?;if store.list::<Change>("change")?.iter().any(|c|c.session_id==id&&c.status=="pending"){return Err("Review pending file changes before deleting this session".into())}for m in store.messages(id)?{store.delete("message",&m.id)?;store.delete("providerContinuation",&m.id)?;}store.delete("session",id)?;Ok(json!(true))},
 "session.messages"=>Ok(json!(store.messages(string(&payload,"id")?)?)),
 "session.events"=>Ok(json!(store.recent_events(string(&payload,"id")?)?)),
 "link.open"=>{use tauri_plugin_opener::OpenerExt;let href=string(&payload,"href")?;
    if let Ok(url)=reqwest::Url::parse(href){if matches!(url.scheme(),"https"|"http")&&url.host_str().is_some(){app.opener().open_url(url.to_string(),None::<&str>).map_err(|e|e.to_string())?;return Ok(Value::Null)}}
    let path=crate::chat_links::resolve(store,string(&payload,"projectId")?,href)?;
    if path.is_dir(){app.opener().open_path(path.to_string_lossy(),None::<&str>).map_err(|e|e.to_string())?;}else{app.opener().reveal_item_in_dir(path).map_err(|e|e.to_string())?;}
    Ok(Value::Null)},
 "chat.history"=>{let result=crate::history::action(engine,string(&payload,"id")?,string(&payload,"message")?,string(&payload,"mode")?,payload["token"].as_str().unwrap_or(""),payload["files"].as_bool().unwrap_or(false))?;Ok(result)},
 "chat.answer"=>engine.answer_question(string(&payload,"id")?,string(&payload,"requestId")?,payload.get("answers").ok_or("Missing answer decision")?),
 "chat.controls"=>engine.chat_controls(string(&payload,"id")?),
 "chat.queue"=>engine.queue_action(string(&payload,"id")?,string(&payload,"item")?,string(&payload,"action")?,state.phone.sink()),
 "chat.goal"=>engine.goal_action(string(&payload,"id")?,string(&payload,"action")?,payload["text"].as_str().unwrap_or(""),state.phone.sink()),
 "agent.start"=>{let id=string(&payload,"id")?.to_string();let prompt=string(&payload,"prompt")?.to_string();engine.start_prompt(id.clone(),prompt,state.phone.sink(),payload["persistent"].as_bool().unwrap_or(false))?;Ok(json!({"controls":engine.chat_controls(&id)?}))},
 "agent.cancel"=>{engine.cancel(string(&payload,"id")?)?;Ok(json!(true))},
 "approval.resolve"=>{engine.approvals.resolve(string(&payload,"id")?,payload["approved"].as_bool().ok_or("Missing decision")?)?;Ok(json!(true))},
 "provider.save"=>{let config:ProviderConfig=decode(payload["config"].clone())?;if !["openai","deepseek","anthropic","gemini","openrouter","custom"].contains(&config.kind.as_str()){return Err("Unknown provider kind".into())}providers::validate_endpoint(&config.endpoint)?;if config.id.is_empty()||config.model.is_empty()||config.capabilities.context_window<4096||config.capabilities.max_output==0||config.capabilities.max_output>=config.capabilities.context_window{return Err("Check the provider ID, model and token limits".into())}for price in [config.input_price,config.output_price].into_iter().flatten(){if !price.is_finite()||price<0.0{return Err("Pricing must be a non-negative number".into())}}
if let Some(key)=payload["key"].as_str().filter(|k|!k.is_empty()){credentials::set(&config.id,key)?;}store.put("provider",&config.id,&config)?;Ok(json!(true))},
 "provider.delete"=>{let id=string(&payload,"id")?;if store.list::<Session>("session")?.iter().any(|s|s.provider_id==id&&engine.is_active(&s.id)){return Err("Stop agents using this provider first".into())}credentials::delete(id)?;store.delete("provider",id)?;Ok(json!(true))},
 "provider.removeKey"=>{credentials::delete(string(&payload,"id")?)?;Ok(json!(true))},
 "provider.models"=>{let config:ProviderConfig=store.get("provider",string(&payload,"id")?)?;let key=credentials::get(&config.id)?;Ok(json!(providers::list_models(&config,&key).await?))},
 "provider.test"=>{use crate::providers::ModelProvider;let config:ProviderConfig=store.get("provider",string(&payload,"id")?)?;let key=credentials::get(&config.id)?;let p=providers::HttpProvider::new(config,key)?;let answer=p.complete(&[Message::new("connection-test","user","Reply with OK.".into())],&[],Arc::new(|_|{}),tokio_util::sync::CancellationToken::new()).await?;Ok(json!({"connected":true,"response":answer.content,"usage":answer.usage}))},
 "binary.inspect"=>{let path=PathBuf::from(string(&payload,"path")?);tokio::task::spawn_blocking(move||crate::binary::inspect(&path)).await.map_err(|_|"Binary inspection worker failed")?},
 "binary.hex"=>{let path=PathBuf::from(string(&payload,"path")?);let offset=payload["offset"].as_u64().ok_or("Missing file offset")?;let length=payload["length"].as_u64().unwrap_or(256).min(4096) as usize;tokio::task::spawn_blocking(move||crate::binary::hex(&path,offset,length)).await.map_err(|_|"Hex worker failed")?},
 "binary.strings"=>{let path=PathBuf::from(string(&payload,"path")?);let min=payload["min"].as_u64().unwrap_or(5).clamp(3,128) as usize;let query=payload["query"].as_str().unwrap_or("").chars().take(256).collect::<String>();tokio::task::spawn_blocking(move||crate::binary::strings(&path,min,&query)).await.map_err(|_|"Strings worker failed")?},
 "external.list"=>Ok(json!(crate::external_chats::list(store)?)),
 "external.preview"=>{let store=store.clone();let id=string(&payload,"id")?.to_string();tokio::task::spawn_blocking(move||crate::external_chats::preview(&store,&id)).await.map_err(|_|"External chat preview failed")?},
 "external.import"=>{let store=store.clone();let id=string(&payload,"id")?.to_string();let project=string(&payload,"projectId")?.to_string();let provider=string(&payload,"providerId")?.to_string();let session=tokio::task::spawn_blocking(move||crate::external_chats::import(&store,&id,&project,&provider)).await.map_err(|_|"External chat import failed")??;Ok(json!(session))},
 "external.refresh"=>{let store=store.clone();tokio::task::spawn_blocking(move||crate::external_chats::scan(&store)).await.map_err(|_|"External chat discovery failed")?},
 "workflow.list"=>Ok(json!(crate::workflows::list(store)?)),
 "workflow.save"=>Ok(json!(crate::workflows::save(store,decode(payload["workflow"].clone())?)?)),
 "workflow.delete"=>{crate::workflows::delete(store,string(&payload,"id")?)?;Ok(json!(true))},
 "change.diff"=>{let c:Change=store.get("change",string(&payload,"id")?)?;Ok(json!(tools::diff(&c)))},
 "change.review"=>{let _guard=engine.scheduler.lock().map_err(|e|e.to_string())?;let id=string(&payload,"id")?;let c:Change=store.get("change",id)?;idle(engine,&c.session_id)?;let session:Session=store.get("session",&c.session_id)?;let p:Project=store.get("project",&session.project_id)?;Ok(json!(tools::review_change(store,&PathBuf::from(p.path),id,payload["accept"].as_bool().ok_or("Missing decision")?)?))},
 "git.run"=>{let p:Project=store.get("project",string(&payload,"projectId")?)?;let root=PathBuf::from(p.path);let op=string(&payload,"operation")?;let output=match op{"status"=>tools::git(&root,&["status","--short","--branch"]).await?,"history"=>tools::git(&root,&["log","-20","--format=%h %s"]).await?,"diff"=>tools::git(&root,&["diff","HEAD","--"]).await?,"stage"|"unstage"=>{let path=string(&payload,"path")?;tools::scoped_path(&root,path)?;if op=="stage"{tools::git(&root,&["add","--",path]).await?}else{tools::git(&root,&["restore","--staged","--",path]).await?}},"commit"=>{let msg=string(&payload,"message")?;if msg.trim().is_empty(){return Err("Commit message is empty".into())}tools::git(&root,&["commit","-m",msg]).await?},_=>return Err("Unsupported Git operation".into())};Ok(json!(output))},
 "git.worktree"=>{let p:Project=store.get("project",string(&payload,"projectId")?)?;let root=PathBuf::from(&p.path);let branch=format!("desynced/{}",&id()[..8]);let destination=root.parent().ok_or("Missing parent")?.join(format!("{}-{}",p.name,branch.replace('/',"-")));let path=destination.to_string_lossy().to_string();tools::git(&root,&["worktree","add","-b",&branch,&path,"HEAD"]).await?;let project=Project{id:id(),name:format!("{} · {}",p.name,branch),path,created_at:now()};store.put("project",&project.id,&project)?;Ok(json!(project))},
 "mcp.save"=>{let mut c:ServerConfig=decode(payload["config"].clone())?;if c.id.is_empty()||!c.id.chars().all(|ch|ch.is_ascii_alphanumeric()||ch=='-'){return Err("Invalid MCP server identifier".into())}
if c.transport=="http"{providers::validate_endpoint(&c.url)?;}
if let Some(token)=payload["token"].as_str().filter(|s|!s.is_empty()){credentials::set(&format!("mcp-{}",c.id),token)?;}
if let Some(values)=payload["envValues"].as_object(){for(name,value)in values {if name.is_empty()||!name.chars().all(|ch|ch.is_ascii_alphanumeric()||ch=='_'){return Err("Invalid environment variable name".into())}let secret=value.as_str().ok_or("Environment values must be strings")?;let reference=format!("mcp-{}-env-{}",c.id,name);credentials::set(&reference,secret)?;c.env_refs.insert(name.clone(),reference);}}engine.mcp.disconnect(&c.id).await;store.put("mcp",&c.id,&c)?;Ok(json!(true))},
 "mcp.connect"=>{let mut c:ServerConfig=store.get("mcp",string(&payload,"id")?)?;c.enabled=true;c.auto_connect=true;let tools=engine.mcp.connect(&c).await?;store.put("mcp",&c.id,&c)?;store.delete("mcpError",&c.id)?;Ok(json!(tools))},
 "mcp.disconnect"=>{let id=string(&payload,"id")?;engine.mcp.disconnect(id).await;let mut c:ServerConfig=store.get("mcp",id)?;c.auto_connect=false;store.put("mcp",id,&c)?;Ok(json!(true))},
 "mcp.delete"=>{let id=string(&payload,"id")?;engine.mcp.disconnect(id).await;credentials::delete(&format!("mcp-{id}"))?;let c:ServerConfig=store.get("mcp",id)?;for reference in c.env_refs.values(){credentials::delete(reference)?;}store.delete("mcp",id)?;Ok(json!(true))},
 "mcp.discover"=>{let configs=crate::mcp_discovery::scan_configs(store)?;crate::mcp_discovery::reconnect(store,&engine.mcp).await;let local=crate::mcp_discovery::scan_local(store,&engine.mcp).await?;Ok(json!({"configs":configs,"local":local}))},
 "mcp.ucLogin"=>{let c:ServerConfig=store.get("mcp","uc-forum")?;if !engine.mcp.statuses().await.contains(&c.id){engine.mcp.connect(&c).await?;}let call=ToolCall{id:id(),name:"mcp__uc-forum__uc_login".into(),arguments:json!({"timeout_seconds":300}),provider_data:None};engine.mcp.call(&call,&tokio_util::sync::CancellationToken::new()).await},
 "mcp.ucStatus"=>{let c:ServerConfig=store.get("mcp","uc-forum")?;if !engine.mcp.statuses().await.contains(&c.id){engine.mcp.connect(&c).await?;}let call=ToolCall{id:id(),name:"mcp__uc-forum__uc_status".into(),arguments:json!({"refresh":true}),provider_data:None};engine.mcp.call(&call,&tokio_util::sync::CancellationToken::new()).await},
 "mcp.tools"=>Ok(json!(engine.mcp.tools().await)),
 "knowledge.search"=>Ok(json!(store.retrieve(string(&payload,"query")?)?)),
 "knowledge.import"=>{let path=PathBuf::from(string(&payload,"path")?);if path.metadata().map_err(|e|e.to_string())?.len()>2_000_000{return Err("Documentation exceeds the 2 MB import limit".into())}let body=std::fs::read_to_string(&path).map_err(|_|"Choose a UTF-8 Markdown or text file")?;let source=path.to_string_lossy();let title=path.file_stem().unwrap_or_default().to_string_lossy();store.index(&title,&body,&source,"user-import")?;Ok(json!(true))},
 "knowledge.builtin"=>Ok(json!(builtin_skills().iter().map(|(id,title,body)|json!({"id":id,"title":title,"body":body,"version":skill_version(body),"source":format!("builtin:{id}")})).collect::<Vec<_>>())),
 "computer.status"=>Ok(crate::computer::status()),
 "computer.settings"=>{let kind=string(&payload,"kind")?;if !cfg!(target_os="macos")||!["screen","accessibility"].contains(&kind){return Err("Open operating-system desktop permissions manually on this platform".into())}let url=if kind=="screen"{"x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"}else{"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"};tokio::process::Command::new("open").arg(url).spawn().map_err(|e|e.to_string())?;Ok(json!(true))},
 "vm.status"=>{if !cfg!(target_os="windows"){return Ok(json!({"available":false,"platform":std::env::consts::OS,"provider":"Hyper-V"}))}crate::vm::host_request(json!({"operation":"status"}),20,tokio_util::sync::CancellationToken::new()).await},
 "vm.enable"=>{if !cfg!(target_os="windows"){return Err("Windows VM integration requires a Windows host".into())}let enabled=payload["enabled"].as_bool().ok_or("Missing enabled flag")?;store.put("setting","windowsVmEnabled",&enabled)?;Ok(json!(true))},
 "vm.discover"=>{if !crate::vm::enabled(store){return Err("Enable Allow Agent for Windows VMs first".into())}crate::vm::host_request(json!({"operation":"list"}),30,tokio_util::sync::CancellationToken::new()).await},
 "vm.save"=>{if let Some(id)=payload["target"]["id"].as_str(){if engine.vm_active(id){return Err("Stop the agent using this guest before changing its configuration".into())}}
if !crate::vm::enabled(store){return Err("Windows VM access is disabled".into())}let target:crate::vm::VmTarget=decode(payload["target"].clone())?;crate::vm::validate_target(&target)?;if let Some(password)=payload["password"].as_str().filter(|s|!s.is_empty()){credentials::set(&format!("vm-{}",target.id),password)?;}store.put("vm",&target.id,&target)?;Ok(json!(true))},
 "vm.delete"=>{let id=string(&payload,"id")?;if engine.vm_active(id){return Err("Stop the agent using this guest first".into())}credentials::delete(&format!("vm-{id}"))?;store.delete("vm",id)?;Ok(json!(true))},
 "vm.create"=>{crate::vm::create(store,decode(payload["config"].clone())?,tokio_util::sync::CancellationToken::new()).await},
 "vm.inventory"=>{if !crate::vm::enabled(store){return Err("Windows VM access is disabled".into())}crate::vm::host_request(json!({"operation":"inventory"}),30,tokio_util::sync::CancellationToken::new()).await},
 "vm.control"=>{let target_id=string(&payload,"id")?;if engine.vm_active(target_id){return Err("Stop the agent using this guest first".into())}let operation=string(&payload,"operation")?;if !["start","stop","checkpoint","restore"].contains(&operation){return Err("Unsupported VM control".into())}let call=ToolCall{id:id(),name:format!("vm_{}",if operation=="restore"{"restore_checkpoint"}else{operation}),arguments:json!({"targetId":target_id,"name":payload["name"],"force":false}),provider_data:None};let sink:EventSink=Arc::new(|_|{});crate::vm::execute(store,&call,tokio_util::sync::CancellationToken::new(),&sink,"vm-control",None).await},
 "vm.console"=>{if !crate::vm::enabled(store){return Err("Windows VM access is disabled".into())}let t:crate::vm::VmTarget=store.get("vm",string(&payload,"id")?)?;crate::vm::validate_target(&t)?;if !t.enabled{return Err("Guest disabled".into())}tokio::process::Command::new("vmconnect.exe").args(["localhost","-G",&t.vm_id]).spawn().map_err(|e|e.to_string())?;Ok(json!(true))},
 "vm.labRuns"=>Ok(json!(store.list::<Value>("labRun")?)),
 "vm.test"=>{let call=ToolCall{id:id(),name:"vm_execute".into(),arguments:json!({"targetId":string(&payload,"id")?,"command":"[Environment]::MachineName","timeoutSeconds":30}),provider_data:None};let sink:EventSink=Arc::new(|_|{});crate::vm::execute(store,&call,tokio_util::sync::CancellationToken::new(),&sink,"vm-test",None).await},
 "dispatch.status"=>state.phone.status(),
 "dispatch.enable"=>{if payload["enabled"].as_bool().ok_or("Missing enabled flag")?{let port:u16=payload["port"].as_u64().unwrap_or(43821).try_into().map_err(|_|"Invalid Dispatch port")?;state.phone.enable(port).await}else{state.phone.disable().await}},
 "dispatch.pair"=>state.phone.pair_code(),
 "dispatch.revoke"=>state.phone.revoke(string(&payload,"id")?),
 "settings.permission"=>{let mode=string(&payload,"mode")?;if !["ask","automatic","trusted","bypass"].contains(&mode){return Err("Invalid permission mode".into())}store.put("setting","permissionMode",&mode)?;Ok(json!(true))},
 _=>Err("Unknown application action".into())
 }
}
fn skill_version(body: &str) -> &str {
    body.lines()
        .find_map(|line| line.strip_prefix("version:").map(str::trim))
        .unwrap_or("1.0.0")
}
fn builtin_skills() -> Vec<(&'static str, &'static str, &'static str)> {
    crate::skills::entries()
        .into_iter()
        .map(|(id, body)| {
            (
                id,
                body.lines()
                    .find_map(|l| l.strip_prefix("name: "))
                    .unwrap_or(id),
                body,
            )
        })
        .collect()
}
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .on_window_event(crate::mini::Mini::window_event)
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            if let Some(parent) = dir.parent() {
                crate::store::migrate_legacy(
                    &parent.join("dev.cinder.agent").join("cinder.db"),
                    &dir.join("desynced.db"),
                )
                .map_err(std::io::Error::other)?;
            }
            let store =
                Arc::new(Store::open(&dir.join("desynced.db")).map_err(std::io::Error::other)?);
            for (id, title, body) in builtin_skills() {
                store
                    .index(title, body, &format!("builtin:{id}"), skill_version(body))
                    .map_err(std::io::Error::other)?;
            }
            store
                .index(
                    "Windows offset reference profiles",
                    include_str!("../../skills/references/windows-offsets.md"),
                    "builtin:windows-offsets",
                    "1.0.0",
                )
                .map_err(std::io::Error::other)?;
            for (id, body) in crate::research::entries() {
                let title = body
                    .lines()
                    .find_map(|l| l.strip_prefix("name: "))
                    .unwrap_or(id);
                store
                    .index(
                        title,
                        body,
                        &format!("builtin:research:{id}"),
                        skill_version(body),
                    )
                    .map_err(std::io::Error::other)?;
            }
            crate::builtin_mcp::install(&app.path().resource_dir()?, &dir, &store)
                .map_err(std::io::Error::other)?;
            app.manage(crate::mini::Mini::new(store.clone()));
            let engine = Arc::new(Engine::new(store));
            let event_handle = app.handle().clone();
            let assets = app.asset_resolver();
            let phone = crate::dispatch::Dispatch::new(
                engine.clone(),
                Arc::new(move |event| {
                    event_handle
                        .state::<crate::mini::Mini>()
                        .activity(&event_handle, &event);
                    let _ = event_handle.emit_to("main", "agent-event", &event);
                }),
                Arc::new(move |path| {
                    assets
                        .get(path.to_owned())
                        .map(|asset| (asset.mime_type, asset.bytes))
                }),
            );
            let external_store = engine.store.clone();
            let external_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    let store = external_store.clone();
                    let result =
                        tokio::task::spawn_blocking(move || crate::external_chats::scan(&store))
                            .await;
                    let summary = match result {
                        Ok(Ok(value)) => value,
                        Ok(Err(error)) => json!({"error":error}),
                        Err(_) => json!({"error":"External chat discovery worker failed"}),
                    };
                    let _ = external_handle.emit("external-chats-changed", summary);
                    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
                }
            });
            let background = engine.clone();
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let _ = crate::mcp_discovery::scan_configs(&background.store);
                crate::mcp_discovery::reconnect(&background.store, &background.mcp).await;
                let _ = crate::mcp_discovery::scan_local(&background.store, &background.mcp).await;
                let _ = handle.emit("mcp-changed", json!(true));
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                    let _ = crate::mcp_discovery::scan_configs(&background.store);
                    crate::mcp_discovery::reconnect(&background.store, &background.mcp).await;
                    let _ =
                        crate::mcp_discovery::scan_local(&background.store, &background.mcp).await;
                    let _ = handle.emit("mcp-changed", json!(true));
                }
            });
            app.manage(AppState { engine, phone });
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = handle.state::<crate::mini::Mini>().restore(&handle) {
                    eprintln!("Mini: {e}");
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![dispatch])
        .run(tauri::generate_context!())
        .expect("Could not start Desynced");
}
