fn main() {
    if std::env::var_os("CARGO_FEATURE_DESKTOP").is_some() {
        if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
            println!("cargo:rerun-if-changed=native/dictation.m");
            cc::Build::new()
                .file("native/dictation.m")
                .flag("-fobjc-arc")
                .compile("desynced_dictation");
            for framework in ["Foundation", "AVFoundation", "Speech"] {
                println!("cargo:rustc-link-lib=framework={framework}");
            }
        }
        tauri_build::build()
    }
}
