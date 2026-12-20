//! The Preview panel's own webview (D-140).
//!
//! In the page, Preview is a frame, and a frame cannot show a site that
//! forbids framing — GitHub, Google, most of the public web. A webview of the
//! shell's can. It is a borderless window tied to the main one and laid
//! exactly over the panel, rather than a second webview inside the main
//! window: that takes tauri's `unstable` feature, which also turns the app's
//! own webview into a child of its window, for every screen of the app.
//!
//! The page owns where it goes and what it shows: it reports the address and
//! the panel's rectangle in one call (and hides the window whenever something
//! of its own is drawn over the panel, since a window is always on top of the
//! page), and it is told where the visitor navigated so its address bar
//! follows. The shell keeps the window on that rectangle when the main window
//! moves or is resized.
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

/// A rectangle of the main window's content, in its logical pixels.
#[cfg(any(target_os = "macos", test))]
type Rect = (f64, f64, f64, f64);

/// A place on the screen, in its physical pixels: where, and how big.
#[cfg(any(target_os = "macos", test))]
type OnScreen = ((i32, i32), (u32, u32));

/// What the page asked for last. The address is told apart from where the
/// webview is now: a redirect, or a link the visitor followed, moves the
/// second and not the first, and must not be undone by navigating back.
#[cfg(target_os = "macos")]
struct Shown {
    url: Url,
    rect: Rect,
    visible: bool,
}

#[cfg(target_os = "macos")]
#[derive(Default)]
pub struct PreviewState(Mutex<Option<Shown>>);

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
    (x, y, width, height): Rect,
) -> Option<OnScreen> {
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

/// Where a rectangle of the main window's content is on the screen right now.
#[cfg(target_os = "macos")]
fn place_of(main: &WebviewWindow, rect: Rect) -> Result<OnScreen, String> {
    let origin = main.inner_position().map_err(|e| e.to_string())?;
    let scale = main.scale_factor().map_err(|e| e.to_string())?;
    screen_rect((origin.x, origin.y), scale, rect)
        .ok_or_else(|| "not a rectangle to show a page in".to_string())
}

/// Size first, then place. AppKit resizes a window about its bottom-left
/// corner, so placed first and resized after, its top ended up wherever the
/// old height left it — off the panel until the next call put it right.
#[cfg(target_os = "macos")]
fn lay(window: &WebviewWindow, position: (i32, i32), size: (u32, u32)) -> Result<(), String> {
    window
        .set_size(PhysicalSize::new(size.0, size.1))
        .map_err(|e| e.to_string())?;
    window
        .set_position(PhysicalPosition::new(position.0, position.1))
        .map_err(|e| e.to_string())
}

/// Show `url` in the preview, laid over a rectangle of the main window's
/// content (logical pixels, zoom already applied by the page). One command for
/// "open", "go there" and "move": the page calls it whenever any of the three
/// changed, and two calls can never be told in the wrong order.
#[tauri::command]
pub async fn preview_show(
    app: AppHandle,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let url = site_url(&url)?;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, url, x, y, width, height);
        Err(UNSUPPORTED.into())
    }
    #[cfg(target_os = "macos")]
    {
        let rect = (x, y, width, height);
        let main = main_window(&app)?;
        let (position, size) = place_of(&main, rect)?;
        let state = app.state::<PreviewState>();
        // Held to the end: a second call while the window is being made would
        // make it twice.
        let mut shown = state.0.lock().unwrap();
        let before = shown.replace(Shown { url: url.clone(), rect, visible: true });

        let window = match app.get_webview_window(LABEL) {
            Some(window) => {
                // Already there (a redirect or a followed link, echoed back by
                // the address bar), or already asked for: nothing to load again.
                let there = window.url().map(|now| now == url).unwrap_or(false);
                if !there && before.as_ref().map(|s| &s.url) != Some(&url) {
                    window.navigate(url).map_err(|e| e.to_string())?;
                }
                window
            }
            None => {
                let teller = app.clone();
                WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(url))
                    .title("Preview")
                    .decorations(false)
                    .shadow(false)
                    .resizable(false)
                    .closable(false)
                    .skip_taskbar(true)
                    .focused(false)
                    .visible(false)
                    // A click on the site acts, as a click on the rest of the
                    // panel does; without it the first one only woke the window.
                    .accept_first_mouse(true)
                    .on_navigation(may_navigate)
                    .on_page_load(move |_preview, payload| {
                        if !matches!(payload.event(), PageLoadEvent::Finished) {
                            return;
                        }
                        let Ok(at) = serde_json::to_string(payload.url().as_str()) else {
                            return;
                        };
                        // The page of Nexus is told; the previewed site is told nothing.
                        if let Some(main) = teller.get_webview_window("main") {
                            let _ = main.eval(format!(
                                "window.__nexuxPreviewAt && window.__nexuxPreviewAt({at})"
                            ));
                        }
                    })
                    .build()
                    .map_err(|e| e.to_string())?
            }
        };
        lay(&window, position, size)?;
        if !before.is_some_and(|s| s.visible) {
            tie(&app, &main, &window, true)?;
        }
        Ok(())
    }
}

/// Tie the preview to the main window, which also puts it on screen above it
/// without taking the keyboard — or let go of it and take it off screen.
///
/// By hand, because AppKit lets go of a child window the moment it is ordered
/// out: hidden and shown again through tauri it came back as a window of its
/// own, behind the main one.
#[cfg(target_os = "macos")]
fn tie(app: &AppHandle, main: &WebviewWindow, preview: &WebviewWindow, on: bool) -> Result<(), String> {
    use objc2_app_kit::{NSWindow, NSWindowOrderingMode};
    // Addresses, not pointers: the closure crosses to the main thread, where
    // AppKit must be called, and both windows outlive it — neither can be closed.
    let parent = main.ns_window().map_err(|e| e.to_string())? as usize;
    let child = preview.ns_window().map_err(|e| e.to_string())? as usize;
    app.run_on_main_thread(move || {
        // SAFETY: both are live NSWindows owned by tauri, used on the main thread.
        let (parent, child) = unsafe { (&*(parent as *const NSWindow), &*(child as *const NSWindow)) };
        if on {
            if child.parentWindow().is_none() {
                unsafe { parent.addChildWindow_ordered(child, NSWindowOrderingMode::Above) };
            }
        } else {
            parent.removeChildWindow(child);
            child.orderOut(None);
        }
    })
    .map_err(|e| e.to_string())
}

/// The main window moved or was resized: the panel is somewhere else on the
/// screen now, and the page will not say so — nothing changed inside it.
#[cfg(target_os = "macos")]
pub fn follow_main(app: &AppHandle) {
    let state = app.state::<PreviewState>();
    // Never waited for: this runs on the main thread, which `preview_show`
    // needs while it holds the lock. The page's next report places it anyway.
    let Ok(shown) = state.0.try_lock() else {
        return;
    };
    let Some(rect) = shown.as_ref().filter(|s| s.visible).map(|s| s.rect) else {
        return;
    };
    drop(shown);
    let (Some(window), Some(main)) = (app.get_webview_window(LABEL), app.get_webview_window("main")) else {
        return;
    };
    if let Ok((position, size)) = place_of(&main, rect) {
        let _ = lay(&window, position, size);
    }
}

#[cfg(not(target_os = "macos"))]
pub fn follow_main(_app: &AppHandle) {}

/// Take the preview off the screen; the page it shows stays loaded.
#[tauri::command]
pub async fn preview_hide(app: AppHandle) -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    #[cfg(target_os = "macos")]
    {
        let was = {
            let state = app.state::<PreviewState>();
            let mut shown = state.0.lock().unwrap();
            shown.as_mut().map(|s| std::mem::replace(&mut s.visible, false))
        };
        if was == Some(true) {
            if let (Some(window), Some(main)) = (app.get_webview_window(LABEL), app.get_webview_window("main")) {
                tie(&app, &main, &window, false)?;
            }
        }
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
