//! What Nexus shows outside its window: an item in the macOS menu bar (the
//! Windows/Linux tray), and the number on the Dock icon.
//!
//! The shell cannot see the database, so the page polls `/api/status-summary`
//! and hands the result to `set_status` (apps/web `NativeStatusBridge`). The
//! wording is decided there (`lib/status-summary.ts`, tested); this file only
//! draws it.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

const TRAY_ID: &str = "status";

/// Best-effort line in ~/.nexux/native.log: the popover is shown from a click
/// on the menu bar, where nothing else tells us why it did not appear.
fn dbg(msg: &str) {
    use std::io::Write;
    eprintln!("[tray] {msg}");
    let Some(home) = std::env::var_os("HOME") else { return };
    let path = std::path::Path::new(&home).join(".nexux").join("native.log");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let _ = writeln!(f, "[{ts}] [tray] {msg}");
    }
}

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

/// When the popover was last shown. macOS can report the window as unfocused
/// right after `show` (the app is not active yet when the menu bar is
/// clicked); that blur must not close it.
#[derive(Default)]
struct ShownAt(Mutex<Option<Instant>>);

/// The popover is the app's own page (/tray) in a small borderless window
/// under the icon. It lives on the same origin as the main window.
fn toggle_popover(app: &AppHandle, icon_x: f64, icon_bottom: f64) {
    if let Some(w) = app.get_webview_window(POPOVER) {
        if w.is_visible().unwrap_or(false) {
            dbg("popover visible, hiding");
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
        dbg("popover hidden <300ms ago, ignoring click");
        return;
    }
    let Some(main) = app.get_webview_window("main") else {
        dbg("no main window");
        return;
    };
    let Ok(url) = main.url() else {
        dbg("main window has no url");
        return;
    };
    // Before the page is up the main window shows the bundled placeholder.
    if url.scheme() != "http" {
        dbg(&format!("main url is {} (page not up), opening main", url.scheme()));
        show_main(app);
        return;
    }
    let target = format!("{}/tray", url.origin().ascii_serialization());
    let scale = main.scale_factor().unwrap_or(1.0);
    let x = (icon_x - (POPOVER_W * scale) / 2.0).max(8.0);
    let y = icon_bottom + 4.0 * scale;
    dbg(&format!("opening popover {target} at {x:.0},{y:.0} (scale {scale})"));
    let window = match app.get_webview_window(POPOVER) {
        Some(w) => {
            let _ = w.eval(&format!("window.location.replace({target:?})"));
            w
        }
        None => {
            let Ok(parsed) = target.parse() else {
                dbg("bad popover url");
                return;
            };
            let built = WebviewWindowBuilder::new(app, POPOVER, WebviewUrl::External(parsed))
                .inner_size(POPOVER_W, POPOVER_H)
                .decorations(false)
                .resizable(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible(false)
                .shadow(true)
                .build();
            let w = match built {
                Ok(w) => w,
                Err(e) => {
                    dbg(&format!("popover window build failed: {e}"));
                    return;
                }
            };
            let handle = app.clone();
            let w2 = w.clone();
            w.on_window_event(move |e| {
                if let tauri::WindowEvent::Focused(false) = e {
                    let early = handle
                        .state::<ShownAt>()
                        .0
                        .lock()
                        .unwrap()
                        .map(|t| t.elapsed() < Duration::from_millis(500))
                        .unwrap_or(false);
                    if early {
                        dbg("popover blur right after show, ignored");
                        return;
                    }
                    let _ = w2.hide();
                    *handle.state::<LastHidden>().0.lock().unwrap() = Some(Instant::now());
                }
            });
            w
        }
    };
    *app.state::<ShownAt>().0.lock().unwrap() = Some(Instant::now());
    // A click on the menu bar does not make Nexus the active app, and a window
    // of an inactive app is not key: activate first.
    #[cfg(target_os = "macos")]
    let _ = app.show();
    let _ = window.set_position(PhysicalPosition::new(x, y));
    if let Err(e) = window.show() {
        dbg(&format!("popover show failed: {e}"));
    }
    let _ = window.set_focus();
}

/// The popover asks for a page of the main window ("/bots?…"): show it and
/// have the page go there.
#[tauri::command]
pub fn tray_open(app: AppHandle, path: Option<String>) -> Result<(), String> {
    if let Some(p) = app.get_webview_window(POPOVER) {
        let _ = p.hide();
    }
    open_main_at(&app, path);
    Ok(())
}

/// Bring the main window forward and, given a path of the app, tell the page
/// to show it (`nexus:navigate`, see NativeStatusBridge).
fn open_main_at(app: &AppHandle, path: Option<String>) {
    show_main(app);
    if let (Some(path), Some(main)) = (path, app.get_webview_window("main")) {
        // Only a path of the app itself.
        if path.starts_with('/') && !path.starts_with("//") {
            let _ = main.eval(&format!(
                "window.dispatchEvent(new CustomEvent('nexus:navigate', {{ detail: {path:?} }}))"
            ));
        }
    }
}

/// How many clickable notifications wait for a click or a dismissal; each one
/// holds a thread until the system reports what happened to it.
#[cfg(target_os = "macos")]
static WAITING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
#[cfg(target_os = "macos")]
const MAX_WAITING: usize = 16;

/// A system notification that, when clicked, opens `path` (a conversation).
/// The notification plugin only shows them: on macOS this one waits for the
/// click and brings Nexus to that page. Elsewhere, or when the system refuses
/// (an unbundled dev build), it falls back to the plain notification.
#[tauri::command]
pub fn notify_open(app: AppHandle, title: String, body: String, path: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::sync::atomic::Ordering;
        if WAITING.load(Ordering::SeqCst) < MAX_WAITING {
            WAITING.fetch_add(1, Ordering::SeqCst);
            let handle = app.clone();
            let (t, b, p) = (title.clone(), body.clone(), path.clone());
            std::thread::spawn(move || {
                let id = handle.config().identifier.clone();
                // The process name would otherwise pick Finder as the sender.
                let _ = mac_notification_sys::set_application(&id);
                let sent = mac_notification_sys::Notification::new()
                    .title(&t)
                    .message(&b)
                    .wait_for_click(true)
                    .send();
                WAITING.fetch_sub(1, Ordering::SeqCst);
                match sent {
                    Ok(mac_notification_sys::NotificationResponse::Click)
                    | Ok(mac_notification_sys::NotificationResponse::ActionButton(_)) => {
                        dbg("notification clicked, opening its page");
                        let h = handle.clone();
                        let _ = handle.run_on_main_thread(move || open_main_at(&h, p));
                    }
                    Ok(_) => {}
                    Err(e) => {
                        // Not shown: say it the plain way instead of losing it.
                        dbg(&format!("clickable notification failed ({e}), plain one"));
                        plain_notification(&handle, &t, &b);
                    }
                }
            });
            return Ok(());
        }
    }
    let _ = path;
    plain_notification(&app, &title, &body);
    Ok(())
}

fn plain_notification(app: &AppHandle, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;
    if let Err(e) = app.notification().builder().title(title).body(body).show() {
        dbg(&format!("notification not shown: {e}"));
    }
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
    app.manage(ShownAt::default());
    // No native menu on the item: AppKit pops an item's menu on any click that
    // reaches the status button itself (the text beside the icon, a click that
    // slips past tray-icon's overlay), and the panel never opens. Every click,
    // left or right, opens the panel; Open Nexus and Quit are in its footer.
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(tray_icon(None))
        .icon_as_template(true)
        .tooltip("Nexus")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left | MouseButton::Right,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                let app = tray.app_handle();
                dbg("click on the tray icon");
                let scale = app
                    .get_webview_window("main")
                    .and_then(|w| w.scale_factor().ok())
                    .unwrap_or(1.0);
                let pos = rect.position.to_physical::<f64>(scale);
                let size = rect.size.to_physical::<f64>(scale);
                toggle_popover(app, pos.x + size.width / 2.0, pos.y + size.height);
            }
        })
        .build(app)?;
    Ok(())
}

/// Stretch tray-icon's click target (the last subview of the status button)
/// over the whole button, title included.
#[cfg(target_os = "macos")]
fn fit_click_target(tray: &tauri::tray::TrayIcon) {
    let _ = tray.with_inner_tray_icon(|inner| {
        use objc2_foundation::MainThreadMarker;
        let (Some(mtm), Some(item)) = (MainThreadMarker::new(), inner.ns_status_item()) else {
            return;
        };
        let Some(button) = item.button(mtm) else { return };
        let Some(target) = button.subviews().lastObject() else { return };
        target.setFrame(button.bounds());
    });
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
    // Text beside the icon exists on macOS only; elsewhere this is a no-op.
    let title = if summary.title.is_empty() { None } else { Some(summary.title) };
    let _ = tray.set_title(title);
    tray.set_tooltip(Some(summary.tooltip)).map_err(|e| e.to_string())?;
    // tray-icon lays its click target over the button once, before the button
    // has grown to fit the title: a click on the text then reaches the status
    // item itself instead of the panel. Fit it again after AppKit has laid
    // the title out.
    #[cfg(target_os = "macos")]
    {
        let later = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            if let Some(t) = later.tray_by_id(TRAY_ID) {
                fit_click_target(&t);
            }
        });
    }
    // The Dock badge. Windows has no equivalent for a plain count (it takes an
    // overlay image), so the error there is expected and ignored.
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_badge_count(if summary.badge == 0 { None } else { Some(summary.badge as i64) });
    }
    Ok(())
}
