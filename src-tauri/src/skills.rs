use crate::types::Result;
pub fn entries() -> Vec<(&'static str, &'static str)> {
    macro_rules! skill {
        ($id:literal) => {
            ($id, include_str!(concat!("../../skills/", $id, ".md")))
        };
    }
    vec![
        skill!("computer-use"),
        skill!("engineering"),
        skill!("cpp"),
        skill!("assembly"),
        skill!("ida"),
        skill!("binary"),
        skill!("windows"),
        skill!("kernel"),
        skill!("drivers"),
        skill!("debugging"),
        skill!("security"),
        skill!("git"),
        skill!("hypervisor"),
        skill!("driver-lab"),
    ]
}
pub fn validate(ids: &[String]) -> Result<()> {
    let all = entries();
    if ids.len() > all.len()
        || ids
            .iter()
            .any(|id| !all.iter().any(|(known, _)| known == id))
    {
        return Err("Choose registered built-in skills".into());
    }
    let unique = ids.iter().collect::<std::collections::HashSet<_>>();
    if unique.len() != ids.len() {
        return Err("Duplicate skill selection".into());
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    #[test]
    fn only_registered_nonduplicate_skills_are_selectable() {
        assert!(super::validate(&["computer-use".into(), "windows".into()]).is_ok());
        assert!(super::validate(&["computer-use".into(), "computer-use".into()]).is_err());
        assert!(super::validate(&["invented-tool-access".into()]).is_err());
    }
}
