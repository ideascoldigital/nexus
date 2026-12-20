//! The Preview panel's own webview (D-140).
//!
//! In the page, Preview is a frame, and a frame cannot show a site that
//! forbids framing — GitHub, Google, most of the public web. A webview of the
//! shell's can. It is a borderless window that belongs to the main one and is
//! laid exactly over the panel, rather than a second webview inside the main
//! window: that takes tauri's `unstable` feature, which also turns the app's
//! own webview into a child of its window, for every screen of the app.
//!
//! The page owns where it goes and what it shows: it reports the panel's
//! rectangle (and hides the window whenever something of its own is drawn over
//! the panel, since a window is always on top of the page), and it is told
//! where the visitor navigated so its address bar follows.
//!
//! What it shows is somebody else's site. Its label is `preview`, and every
//! capability names the `main` window, so nothing of the IPC reaches it.
//!
//! macOS only for now: a child window follows its parent there. On Windows and
//! Linux it does not (and Wayland places no window at all), so those keep the
//! panel's notice and the system browser.

use tauri::{AppHandle, Url};

#[cfg(target_os = "macos")]
use std::sync::Mutex;
#[cfg(target_os = "macos")]
use tauri::{
    webview::PageLoadEvent, Manager, PhysicalPosition, PhysicalSize, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};

pub const LABEL: &str = "preview";
#[cfg(not(target_os = "macos"))]
const UNSUPPORTED: &str = "the preview window is not available on this system";

/// The address the page asked for last. Told apart from where the webview is
/// now: a redirect, or a link the visitor followed, moves the second and not
/// the first, and must not be undone by navigating back.
#[cfg(target_os = "macos")]
#[derive(Default)]
pub struct PreviewState(Mutex<Option<Url>>);

#[cfg(not(target_os = "macos"))]
#[derive(Default)]
pub struct PreviewState;

/// A site's address and nothing else: never a file, an app's scheme or a script.
pub fn site_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| "not a URL".to_string())?;
    match url.scheme() {
        "http" | "https" => Ok(url),
        _ => Err("only http and https open in the preview".into()),
    }
}

/// What a page inside the preview may navigate to on its own.
#[cfg(any(target_os = "macos", test))]
fn may_navigate(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "about" | "blob" | "data")
}

/// A rectangle of the main window's content, in its logical pixels, as a place
/// on the screen. `None` when it is not a rectangle anything could be shown in.
#[cfg(any(target_os = "macos", test))]
fn screen_rect(
    origin: (i32, i32),
    scale: f64,
    (x, y, width, height): (f64, f64, f64, f64),
) -> Option<((i32, i32), (u32, u32))> {
    let all = [x, y, width, height, scale];
    if all.iter().any(|v| !v.is_finite()) || width < 1.0 || height < 1.0 || scale <= 0.0 {
        return None;
    }
    // Never past the edges of a screen anyone has: a wild number from the page
    // must not become a window nobody can find.
    if x.abs() > 20_000.0 || y.abs() > 20_000.0 || width > 20_000.0 || height > 20_000.0 {
        return None;
    }
    Some((
        (
            origin.0 + (x * scale).round() as i32,
            origin.1 + (y * scale).round() as i32,
        ),
        ((width * scale).round() as u32, (height * scale).round() as u32),
    ))
}

#[cfg(target_os = "macos")]
fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("main").ok_or_else(|| "no main window".to_string())
}

/// Show `url` in the preview. The window is made on the first call, hidden:
/// it appears when the page says where (`preview_place`).
#[tauri::command]
pub async fn preview_open(app: AppHandle, url: String) -> Result<(), String> {
    let url = site_url(&url)?;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, url);
        Err(UNSUPPORTED.into())
    }
    #[cfg(target_os = "macos")]
    {
        let state = app.state::<PreviewState>();
        let asked_before = state.0.lock().unwrap().replace(url.clone());
        if let Some(window) = app.get_webview_window(LABEL) {
            // Already there (a redirect or a followed link, echoed back by the
            // address bar), or already asked for: nothing to load again.
            let there = window.url().map(|now| now == url).unwrap_or(false);
            if !there && asked_before.as_ref() != Some(&url) {
                window.navigate(url).map_err(|e| e.to_string())?;
            }
            return Ok(());
        }
        let main = main_window(&app)?;
        let teller = app.clone();
        WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(url))
            .parent(&main)
            .map_err(|e| e.to_string())?
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .closable(false)
            .skip_taskbar(true)
            .focused(false)
            .visible(false)
            .on_navigation(may_navigate)
            .on_page_load(move |window, payload| {
                if !matches!(payload.event(), PageLoadEvent::Finished) {
                    return;
                }
                let Ok(at) = serde_json::to_string(payload.url().as_str()) else {
                    return;
                };
                let _ = window; // the preview itself is told nothing
                if let Some(main) = teller.get_webview_window("main") {
                    let _ = main.eval(format!(
                        "window.__nexuxPreviewAt && window.__nexuxPreviewAt({at})"
                    ));
                }
            })
            .build()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

/// Lay the preview over a rectangle of the main window's content (logical
/// pixels, zoom already applied by the page) and show it.
#[tauri::command]
pub async fn preview_place(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, x, y, width, height);
        Err(UNSUPPORTED.into())
    }
    #[cfg(target_os = "macos")]
    {
        let window = app.get_webview_window(LABEL).ok_or("the preview is not open")?;
        let main = main_window(&app)?;
        let origin = main.inner_position().map_err(|e| e.to_string())?;
        let scale = main.scale_factor().map_err(|e| e.to_string())?;
        let (position, size) = screen_rect((origin.x, origin.y), scale, (x, y, width, height))
            .ok_or("not a rectangle to show a page in")?;
        window
            .set_position(PhysicalPosition::new(position.0, position.1))
            .map_err(|e| e.to_string())?;
        window
            .set_size(PhysicalSize::new(size.0, size.1))
            .map_err(|e| e.to_string())?;
        if !window.is_visible().unwrap_or(false) {
            window.show().map_err(|e| e.to_string())?;
            // Showing a window makes it the one typed into; the visitor was in
            // Nexus, and goes to the page with a click like anywhere else.
            let _ = main.set_focus();
        }
        Ok(())
    }
}

/// Take the preview off the screen; the page it shows stays loaded.
#[tauri::command]
pub async fn preview_hide(app: AppHandle) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    #[cfg(target_os = "macos")]
    if let Some(window) = app.get_webview_window(LABEL) {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn preview_reload(app: AppHandle) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    #[cfg(target_os = "macos")]
    if let Some(window) = app.get_webview_window(LABEL) {
        window.reload().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_sites_open_in_the_preview() {
        assert!(site_url("https://github.com/settings").is_ok());
        assert!(site_url("http://localhost:3000").is_ok());
        assert!(site_url("file:///etc/passwd").is_err());
        assert!(site_url("javascript:alert(1)").is_err());
        assert!(site_url("tauri://localhost").is_err());
        assert!(site_url("not a url").is_err());
    }

    #[test]
    fn a_page_cannot_leave_the_web_on_its_own() {
        let u = |s: &str| Url::parse(s).unwrap();
        assert!(may_navigate(&u("https://example.com")));
        assert!(may_navigate(&u("about:blank")));
        assert!(!may_navigate(&u("file:///etc/passwd")));
        assert!(!may_navigate(&u("tauri://localhost")));
        assert!(!may_navigate(&u("ipc://localhost")));
    }

    #[test]
    fn the_panel_rectangle_lands_on_the_screen_scaled() {
        assert_eq!(
            screen_rect((100, 50), 2.0, (10.0, 20.0, 300.5, 200.0)),
            Some(((120, 90), (601, 400)))
        );
        assert_eq!(screen_rect((0, 0), 1.0, (0.0, 0.0, 0.0, 200.0)), None);
        assert_eq!(screen_rect((0, 0), 1.0, (f64::NAN, 0.0, 10.0, 10.0)), None);
        assert_eq!(screen_rect((0, 0), 1.0, (0.0, 0.0, 1e9, 10.0)), None);
    }
}
