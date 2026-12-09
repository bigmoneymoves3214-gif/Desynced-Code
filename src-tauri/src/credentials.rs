use crate::types::Result;
fn entry(id: &str) -> Result<keyring::Entry> {
    if id.is_empty() || id.len() > 200 {
        return Err("Invalid credential identifier".into());
    }
    keyring::Entry::new("dev.desynced.agent", id).map_err(|e| e.to_string())
}
pub fn set(id: &str, secret: &str) -> Result<()> {
    if secret.trim().is_empty() {
        return Err("API key cannot be empty".into());
    }
    entry(id)?
        .set_password(secret)
        .map_err(|_| "The OS credential store rejected the key".into())
}
pub fn get(id: &str) -> Result<String> {
    match entry(id)?.get_password() {
        Ok(secret) => Ok(secret),
        Err(keyring::Error::NoEntry) => {
            let legacy = keyring::Entry::new("dev.cinder.agent", id).map_err(|e| e.to_string())?;
            let secret = legacy.get_password().map_err(|_| {
                "No credential available in the OS credential store. Configure it in Settings."
            })?;
            entry(id)?
                .set_password(&secret)
                .map_err(|_| "Could not migrate the credential to Desynced")?;
            Ok(secret)
        }
        Err(_) => Err("The OS credential store is locked or unavailable".into()),
    }
}
pub fn exists(id: &str) -> bool {
    get(id).is_ok()
}
pub fn delete(id: &str) -> Result<()> {
    let legacy = keyring::Entry::new("dev.cinder.agent", id).map_err(|e| e.to_string())?;
    match legacy.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(_) => return Err("Could not remove legacy credential".into()),
    }
    match entry(id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not delete OS credential".into()),
    }
}
