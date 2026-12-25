//! What Nexus shows outside its window: an item in the macOS menu bar (the
//! Windows/Linux tray), its menu, and the number on the Dock icon.
//!
//! The shell cannot see the database, so the page polls `/api/status-summary`
//! and hands the result to `set_status` (apps/web `NativeStatusBridge`). The
//! wording is decided there (`lib/status-summary.ts`, tested); this file only
//! draws it.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

const TRAY_ID: &str = "status";
const OPEN_ID: &str = "status_open";
const QUIT_ID: &str = "status_quit";

#[derive(Deserialize)]
pub struct Summary {
    title: String,
    tooltip: String,
    /// "ok" | "warn" | "alert": the icon is tinted amber or red for the last two.
    #[serde(default)]
    level: String,
    badge: u32,
}

/// A ring with a dot, drawn here so the tray needs no asset file. Black on
/// transparent: macOS tints a template image to match the menu bar.
fn tray_icon(color: Option<[u8; 3]>) -> Image<'static> {
    const N: u32 = 32;
    let mut rgba = vec![0u8; (N * N * 4) as usize];
    let c = (N as f32 - 1.0) / 2.0;
    for y in 0..N {
        for x in 0..N {
            let d = ((x as f32 - c).powi(2) + (y as f32 - c).powi(2)).sqrt();
            let on = (d >= 10.0 && d <= 13.5) || d <= 4.5;
            if on {
                let i = ((y * N + x) * 4) as usize;
                if let Some([r, g, b]) = color {
                    rgba[i] = r;
                    rgba[i + 1] = g;
                    rgba[i + 2] = b;
                }
                rgba[i + 3] = 255;
            }
        }
    }
    Image::new_owned(rgba, N, N)
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

const POPOVER: &str = "tray";
const POPOVER_W: f64 = 400.0;
const POPOVER_H: f64 = 600.0;

/// When the popover last lost focus. Clicking the icon to close it blurs it
/// first, so without this the same click would hide it and open it again.
#[derive(Default)]
struct LastLevel(Mutex<String>);

#[derive(Default)]
struct LastHidden(Mutex<Option<Instant>>);

/// The popover is the app's own page (/tray) in a small borderless window
/// under the icon. It lives on the same origin as the main window.
fn toggle_popover(app: &AppHandle, icon_x: f64, icon_bottom: f64) {
    if let Some(w) = app.get_webview_window(POPOVER) {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
            return;
        }
    }
    let recently_hidden = app
        .state::<LastHidden>()
        .0
        .lock()
        .unwrap()
        .map(|t| t.elapsed() < Duration::from_millis(300))
        .unwrap_or(false);
    if recently_hidden {
        return;
    }
    let Some(main) = app.get_webview_window("main") else { return };
    let Ok(url) = main.url() else { return };
    // Before the page is up the main window shows the bundled placeholder.
    if url.scheme() != "http" {
        show_main(app);
        return;
    }
    let target = format!("{}/tray", url.origin().ascii_serialization());
    let scale = main.scale_factor().unwrap_or(1.0);
    let x = (icon_x - (POPOVER_W * scale) / 2.0).max(8.0);
    let y = icon_bottom + 4.0 * scale;
    let window = match app.get_webview_window(POPOVER) {
        Some(w) => {
            let _ = w.eval(&format!("window.location.replace({target:?})"));
            w
        }
        None => {
            let Ok(parsed) = target.parse() else { return };
            let built = WebviewWindowBuilder::new(app, POPOVER, WebviewUrl::External(parsed))
                .inner_size(POPOVER_W, POPOVER_H)
                .decorations(false)
                .resizable(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible(false)
                .shadow(true)
                .build();
            let Ok(w) = built else { return };
            let handle = app.clone();
            let w2 = w.clone();
            w.on_window_event(move |e| {
                if let tauri::WindowEvent::Focused(false) = e {
                    let _ = w2.hide();
                    *handle.state::<LastHidden>().0.lock().unwrap() = Some(Instant::now());
                }
            });
            w
        }
    };
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let _ = window.show();
    let _ = window.set_focus();
}

/// The popover asks for a page of the main window ("/bots?…"): show it and
/// have the page go there.
#[tauri::command]
pub fn tray_open(app: AppHandle, path: Option<String>) -> Result<(), String> {
    if let Some(p) = app.get_webview_window(POPOVER) {
        let _ = p.hide();
    }
    show_main(&app);
    if let (Some(path), Some(main)) = (path, app.get_webview_window("main")) {
        // Only a path of the app itself.
        if path.starts_with('/') && !path.starts_with("//") {
            let _ = main.eval(&format!(
                "window.dispatchEvent(new CustomEvent('nexus:navigate', {{ detail: {path:?} }}))"
            ));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn tray_quit(app: AppHandle) {
    app.exit(0);
}

/// Create the item once, at startup. It begins as just the icon and an
/// "Open Nexus" entry; `set_status` fills it in as soon as the page is up.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    app.manage(LastHidden::default());
    app.manage(LastLevel::default());
    // Left click opens the popover; the menu (Open / Quit) is the right click.
    let menu = base_menu(app)?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(tray_icon(None))
        .icon_as_template(true)
        .tooltip("Nexus")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                let app = tray.app_handle();
                let scale = app
                    .get_webview_window("main")
                    .and_then(|w| w.scale_factor().ok())
                    .unwrap_or(1.0);
                let pos = rect.position.to_physical::<f64>(scale);
                let size = rect.size.to_physical::<f64>(scale);
                toggle_popover(app, pos.x + size.width / 2.0, pos.y + size.height);
            }
        })
        .on_menu_event(|app, event| {
            // This runs inside AppKit's menu action: a panic here cannot unwind
            // through it and aborts the whole app (v0.5.47 crashed that way on
            // "Open Nexus"). Contain it.
            let id = event.id().as_ref().to_string();
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match id.as_str() {
                OPEN_ID => show_main(app),
                QUIT_ID => app.exit(0),
                _ => {}
            }));
        })
        .build(app)?;
    Ok(())
}

/// The right-click menu: just the two actions. What Nexus is doing is in the
/// popover (left click).
fn base_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(app, OPEN_ID, "Open Nexus", true, None::<&str>)?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, QUIT_ID, "Quit Nexus", true, None::<&str>)?)?;
    Ok(menu)
}

/// Called by the page every few seconds with what to show.
#[tauri::command]
pub fn set_status(app: AppHandle, summary: Summary) -> Result<(), String> {
    let tray = app.tray_by_id(TRAY_ID).ok_or("no tray")?;
    // ok keeps the system tint (a template image); amber and red are drawn in
    // colour, which a template cannot be.
    let color = match summary.level.as_str() {
        "warn" => Some([0xfb, 0xbf, 0x24]),
        "alert" => Some([0xf8, 0x71, 0x71]),
        _ => None,
    };
    // Only when it changes: redrawing the icon every poll makes it flicker.
    let changed = {
        let state = app.state::<LastLevel>();
        let mut last = state.0.lock().unwrap();
        let changed = *last != summary.level;
        *last = summary.level.clone();
        changed
    };
    if changed {
        let _ = tray.set_icon_as_template(color.is_none());
        let _ = tray.set_icon(Some(tray_icon(color)));
    }
    tray.set_tooltip(Some(summary.tooltip)).map_err(|e| e.to_string())?;
    // Text beside the icon exists on macOS only; elsewhere this is a no-op.
    let title = if summary.title.is_empty() { None } else { Some(summary.title) };
    let _ = tray.set_title(title);
    // The Dock badge. Windows has no equivalent for a plain count (it takes an
    // overlay image), so the error there is expected and ignored.
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_badge_count(if summary.badge == 0 { None } else { Some(summary.badge as i64) });
    }
    Ok(())
}
