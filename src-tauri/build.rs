fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/notifications.m");
        cc::Build::new()
            .file("src/notifications.m")
            .flag("-fobjc-arc")
            .compile("notifications");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
    }
    tauri_build::build();
}
