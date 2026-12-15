fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        for name in ["browser-pane", "local-browser", "browser-access"] {
            println!("cargo:rerun-if-changed=src/{name}.m");
            println!("cargo:rerun-if-changed=src/{name}.h");
        }
        println!("cargo:rerun-if-changed=src/notifications.m");
        println!("cargo:rerun-if-changed=src/quick-panel.h");
        println!("cargo:rerun-if-changed=src/quick-panel.m");
        println!("cargo:rustc-link-lib=framework=Carbon");
        cc::Build::new()
            .file("src/notifications.m")
            .file("src/browser-pane.m")
            .file("src/browser-access.m")
            .file("src/local-browser.m")
            .file("src/quick-panel.m")
            .flag("-fobjc-arc")
            .compile("notifications");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
    }
    tauri_build::build();
}
