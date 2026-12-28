fn main() {
    // The app's commands are declared here so each gets a permission of its
    // own (`allow-set-zoom`, `allow-preview-show`…). The sidecar's page is a
    // *remote* origin to Tauri, and capabilities/sidecar.json grants that
    // origin exactly these — nothing else of the IPC.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&[
                "set_zoom",
                "set_status",
                "tray_open",
                "tray_quit",
                "notify_open",
                "preview_show",
                "preview_hide",
                "preview_reload",
                "preview_eval",
                "preview_snapshot",
            ])),
    )
    .expect("failed to run tauri-build");
}
