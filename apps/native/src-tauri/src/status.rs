//! What Nexus shows outside its window: an item in the macOS menu bar (the
//! Windows/Linux tray), its menu, and the number on the Dock icon.
//!
//! The shell cannot see the database, so the page polls `/api/status-summary`
//! and hands the result to `set_status` (apps/web `NativeStatusBridge`). The
//! wording is decided there (`lib/status-summary.ts`, tested); this file only
//! draws it.

use std::sync::Mutex;

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager};

const TRAY_ID: &str = "status";
const OPEN_ID: &str = "status_open";
const QUIT_ID: &str = "status_quit";

/// The row items currently in the menu, kept so a refresh can change their
/// text in place. Replacing the whole menu every few seconds closes it under
/// the user's pointer while it is open.
#[derive(Default)]
pub struct MenuRows(Mutex<Vec<(String, Option<MenuItem<tauri::Wry>>)>>);

#[derive(Deserialize)]
pub struct Line {
    kind: String,
    text: String,
}

#[derive(Deserialize)]
pub struct Summary {
    title: String,
    tooltip: String,
    lines: Vec<Line>,
    badge: u32,
}

/// A ring with a dot, drawn here so the tray needs no asset file. Black on
/// transparent: macOS tints a template image to match the menu bar.
fn tray_icon() -> Image<'static> {
    const N: u32 = 32;
    let mut rgba = vec![0u8; (N * N * 4) as usize];
    let c = (N as f32 - 1.0) / 2.0;
    for y in 0..N {
        for x in 0..N {
            let d = ((x as f32 - c).powi(2) + (y as f32 - c).powi(2)).sqrt();
            let on = (d >= 10.0 && d <= 13.5) || d <= 4.5;
            if on {
                let i = ((y * N + x) * 4) as usize;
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

/// Create the item once, at startup. It begins as just the icon and an
/// "Open Nexus" entry; `set_status` fills it in as soon as the page is up.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    app.manage(MenuRows::default());
    let menu = base_menu(app, &[])?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(tray_icon())
        .icon_as_template(true)
        .tooltip("Nexus")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN_ID => show_main(app),
            QUIT_ID => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

fn base_menu(app: &AppHandle, lines: &[Line]) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    let mut rows = Vec::new();
    for line in lines {
        // Headers are labels: disabled, so the system greys them. Rows are
        // enabled so they read at full strength; a click opens Nexus.
        let item = match line.kind.as_str() {
            "separator" => {
                menu.append(&PredefinedMenuItem::separator(app)?)?;
                None
            }
            "header" => {
                let i = MenuItem::new(app, &line.text, false, None::<&str>)?;
                menu.append(&i)?;
                Some(i)
            }
            _ => {
                let i = MenuItem::with_id(app, OPEN_ID, &line.text, true, None::<&str>)?;
                menu.append(&i)?;
                Some(i)
            }
        };
        rows.push((line.kind.clone(), item));
    }
    if let Some(state) = app.try_state::<MenuRows>() {
        *state.0.lock().unwrap() = rows;
    }
    if !lines.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
    }
    menu.append(&MenuItem::with_id(app, OPEN_ID, "Open Nexus", true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, QUIT_ID, "Quit Nexus", true, None::<&str>)?)?;
    Ok(menu)
}

/// Called by the page every few seconds with what to show.
#[tauri::command]
pub fn set_status(app: AppHandle, summary: Summary) -> Result<(), String> {
    let tray = app.tray_by_id(TRAY_ID).ok_or("no tray")?;
    // Same shape as the menu on screen: update the text in place, so an open
    // menu stays open. Only a different set of rows builds a new menu.
    let updated = {
        let state = app.state::<MenuRows>();
        let rows = state.0.lock().unwrap();
        let same_shape = rows.len() == summary.lines.len()
            && rows.iter().zip(&summary.lines).all(|((k, _), l)| *k == l.kind);
        if same_shape {
            for ((_, item), line) in rows.iter().zip(&summary.lines) {
                if let Some(item) = item {
                    let _ = item.set_text(&line.text);
                }
            }
        }
        same_shape
    };
    if !updated {
        let menu = base_menu(&app, &summary.lines).map_err(|e| e.to_string())?;
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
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
