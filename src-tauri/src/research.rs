//! All research chapters are compiled into the app and indexed independently.
pub fn entries() -> Vec<(&'static str, &'static str)> {
    macro_rules! chapter {
        ($name:literal) => {
            (
                $name,
                include_str!(concat!("../../skills/research/", $name, ".md")),
            )
        };
    }
    vec![
        chapter!("01-symbols-and-offsets"),
        chapter!("02-memory-and-address-spaces"),
        chapter!("03-irql-io-and-driver-lifetimes"),
        chapter!("04-hypervisor-design"),
        chapter!("05-ept-npt-and-invalidation"),
        chapter!("06-hyperv-tlfs-and-nesting"),
        chapter!("07-windows-hypervisor-platform"),
        chapter!("08-arm64-and-portability"),
        chapter!("09-intel-vmcs-fields"),
        chapter!("10-amd-vmcb-offsets"),
        chapter!("11-low-level-api-cards"),
        chapter!("12-driver-crash-lab"),
        chapter!("13-test-matrix"),
    ]
}
#[cfg(test)]
mod tests {
    #[test]
    fn architectural_fields_are_searchable_independent_of_skill_summary() {
        let dir = tempfile::tempdir().unwrap();
        let store = crate::store::Store::open(&dir.path().join("research.db")).unwrap();
        for (id, body) in super::entries() {
            store
                .index(id, body, &format!("builtin:research:{id}"), "1.0.0")
                .unwrap();
        }
        for query in ["EPT_POINTER", "nested_cr3", "MmProbeAndLockPages"] {
            let hits = store.retrieve(query).unwrap();
            assert!(!hits.is_empty(), "{query}");
            assert!(
                hits.iter()
                    .any(|v| v["body"].as_str().unwrap_or("").contains(query)),
                "{query}"
            );
        }
    }
}
