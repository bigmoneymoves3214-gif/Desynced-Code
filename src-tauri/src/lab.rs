//! Persisted guest-only driver experiments. Evidence is never inferred from a disconnect.
use crate::{
    credentials,
    store::Store,
    types::*,
    vm::{self, VmTarget},
};
use serde_json::{json, Value};
use std::path::Path;
use tokio_util::sync::CancellationToken;

pub fn schemas() -> Vec<ToolSchema> {
    let target = json!({"type":"string"});
    let run = json!({"type":"string"});
    vec![
        ("lab_prepare","Checkpoint an enabled driver-lab guest, configure crash dumps and record its boot identity. Reboot the guest after preparation if requested by Windows; prepare again after reboot before testing.",json!({"targetId":target.clone(),"dumpType":{"type":"string","enum":["small","kernel"]}}),vec!["targetId","dumpType"]),
        ("lab_run_driver","Install/load a guest .sys legacy kernel service or .inf package and optionally run a guest test command. Never loads a driver on the host. A run can be started only once; prepare another run to retry.",json!({"targetId":target.clone(),"runId":run.clone(),"driverPath":{"type":"string"},"driverKind":{"type":"string","enum":["sys","inf"]},"serviceName":{"type":"string","pattern":"^[A-Za-z0-9_.-]{1,80}$"},"testCommand":{"type":"string","maxLength":16000},"timeoutSeconds":{"type":"integer","minimum":1,"maximum":600}}),vec!["targetId","runId","driverPath","driverKind","serviceName"]),
        ("lab_observe","Probe guest boot identity, bugcheck events and fresh crash dumps. Waits a bounded observation interval. Disconnects, unexplained restarts and missing evidence remain inconclusive.",json!({"targetId":target.clone(),"runId":run.clone(),"observeSeconds":{"type":"integer","minimum":5,"maximum":120}}),vec!["targetId","runId","observeSeconds"]),
        ("lab_collect","Copy System.evtx and fresh guest crash dumps into a new project artifact directory with SHA-256 manifest. Oversize artifacts are reported as skipped. Collect before restoring the checkpoint.",json!({"targetId":target,"runId":run,"maxMiB":{"type":"integer","minimum":1,"maximum":4096}}),vec!["targetId","runId","maxMiB"]),
    ].into_iter().map(|(name,description,properties,required)|ToolSchema{name:name.into(),description:description.into(),input_schema:json!({"type":"object","properties":properties,"required":required,"additionalProperties":false})}).collect()
}
fn utc_now() -> String {
    chrono::Utc::now().to_rfc3339()
}
pub fn classify(run: &Value, probe: &Value) -> &'static str {
    if probe["events"].as_array().is_some_and(|a| {
        a.iter().any(|e| {
            e["id"] == 1001 && e["provider"] == "Microsoft-Windows-WER-SystemErrorReporting"
        })
    }) || probe["dumps"].as_array().is_some_and(|a| !a.is_empty())
    {
        return "bugcheck_evidence_found";
    }
    if probe["eventQuerySucceeded"] != true
        || !probe["events"].is_array()
        || !probe["dumps"].is_array()
        || probe["identity"]["lastBootUtc"].as_str().is_none()
        || run["baseline"]["identity"]["lastBootUtc"]
            .as_str()
            .is_none()
    {
        return "inconclusive";
    }
    if run["baseline"]["identity"]["lastBootUtc"] != probe["identity"]["lastBootUtc"]
        || probe["events"]
            .as_array()
            .is_some_and(|a| a.iter().any(|e| e["id"] == 41))
    {
        return "inconclusive_restart";
    }
    if run["driverResult"]["commandCompleted"] != true {
        return "inconclusive";
    }
    if run["driverResult"]["loadExitCode"] != 0 || run["driverResult"]["testExitCode"] != 0 {
        return "driver_or_test_failed";
    }
    "completed_no_observed_bugcheck"
}
async fn guest(
    _store: &Store,
    target: &VmTarget,
    mut payload: Value,
    timeout: u64,
    cancel: CancellationToken,
) -> Result<Value> {
    payload["vmId"] = json!(target.vm_id);
    payload["username"] = json!(target.username);
    payload["password"] = json!(credentials::get(&format!("vm-{}", target.id))?);
    vm::host_request(payload, timeout, cancel).await
}
pub async fn execute(
    store: &Store,
    call: &ToolCall,
    session: &str,
    root: &Path,
    cancel: CancellationToken,
) -> Result<Value> {
    if !vm::enabled(store) {
        return Err("Windows VM access is disabled".into());
    }
    let target_id = call.arguments["targetId"]
        .as_str()
        .ok_or("Missing targetId")?;
    let target: VmTarget = store.get("vm", target_id)?;
    vm::validate_target(&target)?;
    if !target.enabled || !target.driver_lab {
        return Err("Enable driver lab access for this guest in Settings".into());
    }
    if call.name == "lab_prepare" {
        let run_id = id();
        let checkpoint = format!("Desynced-Lab-{run_id}");
        let mut run = json!({"id":run_id,"targetId":target_id,"sessionId":session,"createdAt":now(),"sinceUtc":utc_now(),"checkpoint":checkpoint,"status":"checkpointing"});
        store.put("labRun", &run_id, &run)?;
        let result=async {
            vm::host_request(json!({"operation":"checkpoint","vmId":target.vm_id,"name":checkpoint}),120,cancel.clone()).await?;
            run["status"]=json!("configuring");store.put("labRun",&run_id,&run)?;
            guest(store,&target,json!({"operation":"lab_prepare","dumpType":call.arguments["dumpType"],"autoReboot":true}),90,cancel.clone()).await
        }.await;
        match result {
            Ok(baseline) => {
                run["baseline"] = baseline;
                run["status"] = json!("prepared");
            }
            Err(error) => {
                run["status"] = json!("preparation_failed");
                run["error"] = json!(error);
            }
        }
        store.put("labRun", &run_id, &run)?;
        return Ok(run);
    }
    let run_id = call.arguments["runId"].as_str().ok_or("Missing runId")?;
    let mut run: Value = store.get("labRun", run_id)?;
    if run["targetId"] != target_id || run["sessionId"] != session {
        return Err("This lab run belongs to another guest or session".into());
    }
    match call.name.as_str() {
        "lab_run_driver" => {
            if run["status"] != "prepared" {
                return Err("Prepare a new lab run before starting a driver test".into());
            }
            let service = call.arguments["serviceName"]
                .as_str()
                .ok_or("Missing serviceName")?;
            if service.is_empty()
                || service.len() > 80
                || !service
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
            {
                return Err("Invalid guest service name".into());
            }
            // Compare against the baseline immediately before loading anything.
            let before = guest(
                store,
                &target,
                json!({"operation":"lab_probe","sinceUtc":run["sinceUtc"]}),
                45,
                cancel.clone(),
            )
            .await?;
            if before["identity"]["lastBootUtc"] != run["baseline"]["identity"]["lastBootUtc"] {
                return Err(
                    "Guest rebooted after preparation. Prepare a fresh run before testing.".into(),
                );
            }
            run["sinceUtc"] = before["observedUtc"]
                .as_str()
                .filter(|s| chrono::DateTime::parse_from_rfc3339(s).is_ok())
                .map(|s| json!(s))
                .ok_or("Guest did not return a valid observation timestamp")?;
            run["status"] = json!("running");
            run["driverRequest"] = call.arguments.clone();
            store.put("labRun", run_id, &run)?;
            let mut p = call.arguments.clone();
            p["operation"] = json!("lab_driver");
            match guest(
                store,
                &target,
                p,
                call.arguments["timeoutSeconds"].as_u64().unwrap_or(120),
                cancel,
            )
            .await
            {
                Ok(v) => {
                    run["driverResult"] = v;
                    run["status"] = json!("awaiting_observation");
                }
                Err(e) => {
                    run["transportError"] = json!(e);
                    run["status"] = json!("inconclusive");
                }
            }
        }
        "lab_observe" => {
            if run.get("driverRequest").is_none() {
                return Err("Start a driver test before observing its result".into());
            }
            let seconds = call.arguments["observeSeconds"]
                .as_u64()
                .unwrap_or(10)
                .clamp(5, 120);
            let started = std::time::Instant::now();
            let mut observations = Vec::new();
            let mut outcome: &str;
            loop {
                let probe = guest(
                    store,
                    &target,
                    json!({"operation":"lab_probe","sinceUtc":run["sinceUtc"]}),
                    20,
                    cancel.clone(),
                )
                .await;
                match probe {
                    Ok(v) => {
                        outcome = classify(&run, &v);
                        observations.push(v);
                    }
                    Err(e) => {
                        outcome = "inconclusive";
                        observations.push(json!({"error":e}));
                    }
                }
                if outcome == "bugcheck_evidence_found" || started.elapsed().as_secs() >= seconds {
                    break;
                }
                tokio::select! {_=cancel.cancelled()=>return Err("Observation cancelled; outcome remains unverified".into()),_=tokio::time::sleep(std::time::Duration::from_secs(5))=>{}}
            }
            // A lost interval cannot be presented as uninterrupted success.
            if outcome == "completed_no_observed_bugcheck"
                && observations.iter().any(|v| v.get("error").is_some())
            {
                outcome = "inconclusive";
            }
            run["observations"] = json!(observations);
            run["observationSeconds"] = json!(started.elapsed().as_secs());
            run["status"] = json!(outcome);
        }
        "lab_collect" => {
            let relative = format!(".desynced/lab-artifacts/{run_id}/{}", id());
            let path = crate::tools::scoped_path(root, &relative)?;
            std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
            let result=guest(store,&target,json!({"operation":"collect","runId":run_id,"sinceUtc":run["sinceUtc"],"artifactDirectory":path.to_string_lossy(),"maxBytes":call.arguments["maxMiB"].as_u64().unwrap_or(512).clamp(1,4096)*1024*1024}),600,cancel).await;
            let evidence = match result {
                Ok(v) => v,
                Err(e) => json!({"error":e}),
            };
            let manifest = json!({"run":run,"collectedAt":utc_now(),"artifacts":evidence});
            std::fs::write(
                path.join("manifest.json"),
                serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            let mut collections = run["collections"].as_array().cloned().unwrap_or_default();
            collections.push(json!({"directory":relative,"evidence":evidence}));
            run["collections"] = json!(collections);
        }
        _ => return Err("Unknown lab tool".into()),
    }
    store.put("labRun", run_id, &run)?;
    Ok(run)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn run() -> Value {
        json!({"baseline":{"identity":{"lastBootUtc":"a"}},"driverResult":{"commandCompleted":true,"loadExitCode":0,"testExitCode":0}})
    }
    fn probe() -> Value {
        json!({"eventQuerySucceeded":true,"identity":{"lastBootUtc":"a"},"events":[],"dumps":[]})
    }
    #[test]
    fn evidence_classifier_fails_closed() {
        let r = run();
        let p = probe();
        assert_eq!(classify(&r, &p), "completed_no_observed_bugcheck");
        assert_eq!(
            classify(&r, &json!({"error":"disconnected"})),
            "inconclusive"
        );
        let mut p = probe();
        p["identity"]["lastBootUtc"] = json!("b");
        assert_eq!(classify(&r, &p), "inconclusive_restart");
        p["events"] = json!([{"id":1001,"provider":"Microsoft-Windows-WER-SystemErrorReporting"}]);
        assert_eq!(classify(&r, &p), "bugcheck_evidence_found");
    }
    #[test]
    fn failed_install_and_event_query_never_pass() {
        let mut r = run();
        r["driverResult"]["loadExitCode"] = json!(577);
        assert_eq!(classify(&r, &probe()), "driver_or_test_failed");
        let mut p = probe();
        p["eventQuerySucceeded"] = json!(false);
        assert_eq!(classify(&run(), &p), "inconclusive");
        p = probe();
        p["events"] = json!([{"id":41}]);
        assert_eq!(classify(&run(), &p), "inconclusive_restart");
    }
}
