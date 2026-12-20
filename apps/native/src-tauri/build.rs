fn main() {
    // The app's commands are declared here so each gets a permission of its
    // own (`allow-set-zoom`, `allow-preview-open`…). The sidecar's page is a
    // *remote* origin to Tauri, and capabilities/sidecar.json grants that
    // origin exactly these — nothing else of the IPC.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&[
                "set_zoom",
                "preview_open",
                "preview_place",
                "preview_hide",
                "preview_reload",
            ])),
    )
    .expect("failed to run tauri-build");
}
