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
//! Several at once (D-156). Each Preview tab of the panel is an *instance*
//! with windows of its own, so two tabs never share a page: each shows,
//! hides, reloads and closes by its instance. Remote control and a reload with
//! no instance act on the one shown last.
//!
//! Profiles and remote control (D-142). A profile is a cookie store of its own
//! (`data_store_identifier`, macOS 14+): sign-ins of one do not reach another.
//! The empty profile is the app's own store (D-140's behaviour); `incognito` is
//! a store that lives only as long as its window. Each profile has a window of
//! its own, kept loaded while hidden; switching shows one and hides the rest.
//! `preview_eval` runs a script in the page and gets its answer back by
//! navigating to `nexuxctl://…`, which `on_navigation` takes and cancels — a
//! webview's `eval` returns nothing, and the site has no IPC to answer with.
//!
//! macOS: a child window follows its parent there. Linux (D-165, `linux.rs`):
//! no window — one does not follow its parent, Wayland places none and a tiling
//! compositor tiles it — but a WebKitWebView laid over the panel inside the
//! main window. Windows keeps the panel's notice and the system browser.

use tauri::{AppHandle, Url};

#[cfg(target_os = "linux")]
mod linux;

#[cfg(target_os = "macos")]
use std::{collections::HashMap, sync::Mutex};
#[cfg(target_os = "macos")]
use tauri::{
    webview::PageLoadEvent, Manager, PhysicalPosition, PhysicalSize, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};

/// Every window of the preview starts with this; none is `main`, so no
/// capability reaches any of them.
pub const LABEL: &str = "preview";
const INCOGNITO: &str = "incognito";
const CTL_SCHEME: &str = "nexuxctl";
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
const UNSUPPORTED: &str = "the preview window is not available on this system";

/// A rectangle of the main window's content, in its logical pixels.
#[cfg(any(target_os = "macos", target_os = "linux", test))]
type Rect = (f64, f64, f64, f64);

/// A place on the screen, in its physical pixels: where, and how big.
#[cfg(any(target_os = "macos", test))]
type OnScreen = ((i32, i32), (u32, u32));

/// What an instance asked for last. The address is told apart from where the
/// webview is now: a redirect, or a link the visitor followed, moves the
/// second and not the first, and must not be undone by navigating back.
#[cfg(target_os = "macos")]
struct Shown {
    url: Url,
    rect: Rect,
    visible: bool,
    /// Which profile's window is on the panel ("" the app's own, "incognito", or a name).
    profile: String,
}

#[cfg(target_os = "macos")]
#[derive(Default)]
struct Inner {
    /// instance (one Preview tab) → what it asked for last.
    shown: HashMap<String, Shown>,
    /// (instance, profile) → the label of its window.
    windows: HashMap<(String, String), String>,
    /// The instance shown last: remote control and a bare reload act on it.
    front: Option<String>,
    made: u32,
}

#[cfg(target_os = "macos")]
#[derive(Default)]
pub struct PreviewState(Mutex<Inner>);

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
#[cfg(any(target_os = "macos", target_os = "linux", test))]
fn may_navigate(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "about" | "blob" | "data")
}

/// A profile's name as the page may send it: short, plain, never empty by accident.
#[cfg(any(target_os = "macos", target_os = "linux", test))]
fn clean_profile(raw: Option<String>) -> String {
    let name: String = raw
        .unwrap_or_default()
        .trim()
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | ' '))
        .take(40)
        .collect();
    name
}

/// An instance's id as the page may send it (a tab's id); "" for a page that
/// sends none, which then has one preview as before.
#[cfg(any(target_os = "macos", target_os = "linux", test))]
fn clean_instance(raw: Option<String>) -> String {
    raw.unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .take(80)
        .collect()
}

/// A name as the 16 bytes a cookie store is identified by: the same name, the
/// same store, every launch. Two FNV-1a passes, the second seeded differently.
#[cfg(any(target_os = "macos", target_os = "linux", test))]
fn store_id(name: &str) -> [u8; 16] {
    let pass = |seed: u64| {
        let mut h = seed;
        for b in name.bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        h.to_be_bytes()
    };
    let (a, b) = (pass(0xcbf29ce484222325), pass(0x9e3779b97f4a7c15));
    let mut id = [0u8; 16];
    id[..8].copy_from_slice(&a);
    id[8..].copy_from_slice(&b);
    id
}

/// What a script sent back: `nexuxctl://r/<id>?d=<json>` → (id, json).
#[cfg(any(target_os = "macos", target_os = "linux", test))]
fn ctl_answer(url: &Url) -> Option<(String, String)> {
    if url.scheme() != CTL_SCHEME {
        return None;
    }
    let id = url.path().trim_start_matches('/').to_string();
    let data = url.query_pairs().find(|(k, _)| k == "d").map(|(_, v)| v.into_owned())?;
    Some((id, data))
}

/// The script run for `preview_eval`: the page's own code, awaited, its answer
/// (or its error) sent back as JSON through the navigation channel.
#[cfg(any(target_os = "macos", target_os = "linux", test))]
fn wrap_script(id: &str, script: &str) -> Result<String, String> {
    let id = serde_json::to_string(id).map_err(|e| e.to_string())?;
    // The script is spliced in as code, not passed to `eval`: a site's CSP can
    // forbid eval, and cannot forbid what the shell itself runs.
    Ok(format!(
        "(async()=>{{let r;try{{const v=await ({script}\n);let j;try{{j=JSON.stringify(v===undefined?null:v)}}catch(e){{j=JSON.stringify(String(v))}}\
         if(j&&j.length>200000)j=JSON.stringify(j.slice(0,200000)+'…');r='{{\"ok\":true,\"value\":'+(j===undefined?'null':j)+'}}'}}\
         catch(e){{r=JSON.stringify({{ok:false,error:String(e&&e.message||e)}})}}\
         window.location.href='{CTL_SCHEME}://r/'+encodeURIComponent({id})+'?d='+encodeURIComponent(r)}})()"
    ))
}

/// The Safari version said when the installed one cannot be read.
#[cfg(any(target_os = "macos", test))]
const SAFARI_FALLBACK: &str = "26.2";

/// Safari's user agent for a version (D-163). A WKWebView's own has no
/// `Version/… Safari/…` part, and Google takes it for an old browser ("This
/// browser version is no longer supported"). "Intel Mac OS X 10_15_7" is what
/// Safari itself says on every Mac: Apple froze it. Anything that is not a
/// plain dotted number is the fallback's.
#[cfg(any(target_os = "macos", test))]
fn safari_user_agent(version: Option<&str>) -> String {
    let version = version
        .map(str::trim)
        .filter(|v| {
            (1..=16).contains(&v.len())
                && v.starts_with(|c: char| c.is_ascii_digit())
                && v.chars().all(|c| c.is_ascii_digit() || c == '.')
        })
        .unwrap_or(SAFARI_FALLBACK);
    format!(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 \
         (KHTML, like Gecko) Version/{version} Safari/605.1.15"
    )
}

/// The installed Safari's user agent, read once per launch.
#[cfg(target_os = "macos")]
fn user_agent() -> &'static str {
    static UA: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    UA.get_or_init(|| {
        let version = std::process::Command::new("/usr/bin/plutil")
            .args([
                "-extract",
                "CFBundleShortVersionString",
                "raw",
                "/Applications/Safari.app/Contents/Info.plist",
            ])
            .output()
            .ok()
            .filter(|out| out.status.success())
            .and_then(|out| String::from_utf8(out.stdout).ok());
        safari_user_agent(version.as_deref())
    })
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

/// The panel's rectangle in the page webview's own pixels on Linux. The page
/// sends it, and its viewport's width, in its pixels times its zoom; the
/// webview's width in the window is what those pixels come to. Their ratio
/// maps one to the other whatever WebKit did with the zoom (a WebKitGTK whose
/// rectangles already carried it put the preview ×1.25 off, at zoom 1.25).
/// Unchanged without a viewport, or when the ratio is not a sane one.
#[cfg(any(target_os = "linux", test))]
fn fit_to_page(rect: Rect, page_width: f64, viewport: Option<f64>) -> Rect {
    let Some(viewport) = viewport.filter(|v| v.is_finite() && *v >= 1.0) else {
        return rect;
    };
    let k = page_width / viewport;
    if !k.is_finite() || !(0.2..=5.0).contains(&k) || page_width < 1.0 {
        return rect;
    }
    (rect.0 * k, rect.1 * k, rect.2 * k, rect.3 * k)
}

/// The panel's rectangle as a place in the window's own (logical) pixels, for
/// the overlay that holds the preview on Linux: whole pixels, nothing empty,
/// absurd or off the top-left. `None` when nothing could be shown there.
#[cfg(any(target_os = "linux", test))]
fn overlay_rect(rect: Rect) -> Option<(i32, i32, i32, i32)> {
    let (x, y, width, height) = rect;
    let ok = |v: f64| v.is_finite() && (0.0..=100_000.0).contains(&v);
    if !(ok(x) && ok(y) && ok(width) && ok(height)) || width < 1.0 || height < 1.0 {
        return None;
    }
    Some((x.round() as i32, y.round() as i32, width.round() as i32, height.round() as i32))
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
/// content (logical pixels, zoom already applied by the page), in the window of
/// `profile` of `instance` (one Preview tab). One command for "open", "go
/// there" and "move": the page calls it whenever any of the three changed, and
/// two calls can never be told in the wrong order.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn preview_show(
    app: AppHandle,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    profile: Option<String>,
    instance: Option<String>,
    viewport_width: Option<f64>,
) -> Result<(), String> {
    let url = site_url(&url)?;
    #[cfg(target_os = "linux")]
    {
        linux::show(app, url, (x, y, width, height), viewport_width, profile, instance).await
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (app, url, x, y, width, height, profile, instance, viewport_width);
        Err(UNSUPPORTED.into())
    }
    #[cfg(target_os = "macos")]
    {
        // AppKit places by the window's own geometry and the page's zoom (D-140).
        let _ = viewport_width;
        let rect = (x, y, width, height);
        let profile = clean_profile(profile);
        let instance = clean_instance(instance);
        let main = main_window(&app)?;
        let (position, size) = place_of(&main, rect)?;
        let state = app.state::<PreviewState>();
        // Held to the end: a second call while the window is being made would
        // make it twice.
        let mut inner = state.0.lock().unwrap();
        let before = inner
            .shown
            .insert(instance.clone(), Shown { url: url.clone(), rect, visible: true, profile: profile.clone() });
        inner.front = Some(instance.clone());

        // This instance had another profile's window on the panel: take it
        // off. An incognito one is closed for good, which is what makes it
        // incognito.
        if let Some(prev) = before.as_ref().filter(|s| s.profile != profile) {
            let key = (instance.clone(), prev.profile.clone());
            if let Some(label) = inner.windows.get(&key).cloned() {
                if let Some(old) = app.get_webview_window(&label) {
                    if prev.visible {
                        tie(&app, &main, &old, false)?;
                    }
                    if prev.profile == INCOGNITO {
                        let _ = old.destroy();
                        inner.windows.remove(&key);
                    }
                }
            }
        }
        let visible_before = before.as_ref().is_some_and(|s| s.visible && s.profile == profile);

        let key = (instance.clone(), profile.clone());
        let existing = inner.windows.get(&key).and_then(|label| app.get_webview_window(label));
        let window = match existing {
            Some(window) => {
                // Already there (a redirect or a followed link, echoed back by
                // the address bar), or already asked for: nothing to load again.
                let there = url_of(&window).is_some_and(|now| now == url);
                let asked = before.as_ref().filter(|s| s.profile == profile).map(|s| &s.url) == Some(&url);
                if !there && !asked {
                    window.navigate(url).map_err(|e| e.to_string())?;
                }
                window
            }
            None => {
                inner.made += 1;
                let label = format!("{LABEL}-{}", inner.made);
                let teller = app.clone();
                let answerer = app.clone();
                let whose = serde_json::to_string(&instance).map_err(|e| e.to_string())?;
                let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url))
                    .title("Preview")
                    // Every profile's window, incognito too: sites see Safari.
                    .user_agent(user_agent())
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
                    .on_navigation(move |next| {
                        // A script's answer: handed to Nexus's page, never followed.
                        if let Some((id, data)) = ctl_answer(next) {
                            if let (Ok(id), Ok(data), Some(main)) = (
                                serde_json::to_string(&id),
                                serde_json::to_string(&data),
                                answerer.get_webview_window("main"),
                            ) {
                                let _ = main.eval(format!(
                                    "window.__nexuxPreviewResult && window.__nexuxPreviewResult({id},{data})"
                                ));
                            }
                            return false;
                        }
                        may_navigate(next)
                    })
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
                                "window.__nexuxPreviewAt && window.__nexuxPreviewAt({at},{whose})"
                            ));
                        }
                    });
                builder = if profile == INCOGNITO {
                    builder.incognito(true)
                } else if profile.is_empty() {
                    builder
                } else {
                    builder.data_store_identifier(store_id(&profile))
                };
                let window = builder.build().map_err(|e| e.to_string())?;
                inner.windows.insert(key, label);
                window
            }
        };
        lay(&window, position, size)?;
        if !visible_before {
            tie(&app, &main, &window, true)?;
        }
        Ok(())
    }
}

/// Where a window's page is, or `None` when it is nowhere: a webview whose
/// first load failed or was called off has no address at all. Asked of WebKit
/// itself, because tauri's `url()` unwraps that address (wry 0.55,
/// `url_from_webview`; an error from wry 0.57 on) and, with `panic = "abort"`,
/// a page that never loaded took the whole app down at the next `preview_show`.
#[cfg(target_os = "macos")]
fn url_of(window: &WebviewWindow) -> Option<Url> {
    use objc2_web_kit::WKWebView;
    use std::sync::mpsc;

    let (tx, rx) = mpsc::channel::<Option<String>>();
    window
        .with_webview(move |webview| {
            // SAFETY: on macOS the platform webview is the window's WKWebView,
            // alive while its window is; this closure runs on the main thread.
            let view = unsafe { &*(webview.inner() as *const WKWebView) };
            let at = unsafe { view.URL() }.and_then(|url| url.absoluteString());
            let _ = tx.send(at.map(|at| at.to_string()));
        })
        .ok()?;
    // No answer at all (the closure was dropped: the app is closing) is `None` too.
    Url::parse(&rx.recv().ok()??).ok()
}

/// An instance's window, if any: its profile's.
#[cfg(target_os = "macos")]
fn window_of(app: &AppHandle, inner: &Inner, instance: &str) -> Option<WebviewWindow> {
    let profile = inner.shown.get(instance)?.profile.clone();
    app.get_webview_window(inner.windows.get(&(instance.to_string(), profile))?)
}

/// The window of the instance named, or of the one shown last.
#[cfg(target_os = "macos")]
fn target_window(app: &AppHandle, inner: &Inner, instance: Option<String>) -> Option<WebviewWindow> {
    let instance = match instance {
        Some(raw) => clean_instance(Some(raw)),
        None => inner.front.clone()?,
    };
    window_of(app, inner, &instance)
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
    let Ok(inner) = state.0.try_lock() else {
        return;
    };
    let laid: Vec<(WebviewWindow, Rect)> = inner
        .shown
        .iter()
        .filter(|(_, s)| s.visible)
        .filter_map(|(instance, s)| Some((window_of(app, &inner, instance)?, s.rect)))
        .collect();
    drop(inner);
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    for (window, rect) in laid {
        if let Ok((position, size)) = place_of(&main, rect) {
            let _ = lay(&window, position, size);
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn follow_main(_app: &AppHandle) {}

/// Take an instance's preview off the screen (every one's, with none named);
/// the page it shows stays loaded. With `close`, its tab is gone: its windows
/// are too.
#[tauri::command]
pub async fn preview_hide(app: AppHandle, instance: Option<String>, close: Option<bool>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    linux::hide(app, instance, close.unwrap_or(false)).await?;
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    let _ = (app, instance, close);
    #[cfg(target_os = "macos")]
    {
        let close = close.unwrap_or(false);
        let (hidden, closed) = {
            let state = app.state::<PreviewState>();
            let mut inner = state.0.lock().unwrap();
            let which: Vec<String> = match instance {
                Some(raw) => vec![clean_instance(Some(raw))],
                None => inner.shown.keys().cloned().collect(),
            };
            let mut hidden = Vec::new();
            let mut closed = Vec::new();
            for instance in which {
                let was = inner.shown.get_mut(&instance).map(|s| std::mem::replace(&mut s.visible, false));
                if was == Some(true) {
                    hidden.extend(window_of(&app, &inner, &instance));
                }
                if close {
                    inner.shown.remove(&instance);
                    if inner.front.as_deref() == Some(instance.as_str()) {
                        inner.front = None;
                    }
                    let gone: Vec<(String, String)> =
                        inner.windows.keys().filter(|(i, _)| *i == instance).cloned().collect();
                    for key in gone {
                        if let Some(label) = inner.windows.remove(&key) {
                            closed.extend(app.get_webview_window(&label));
                        }
                    }
                }
            }
            (hidden, closed)
        };
        if let Some(main) = app.get_webview_window("main") {
            for window in &hidden {
                tie(&app, &main, window, false)?;
            }
        }
        for window in closed {
            let _ = window.destroy();
        }
    }
    Ok(())
}

/// Load an instance's page again (the one shown last, with none named).
#[tauri::command]
pub async fn preview_reload(app: AppHandle, instance: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    linux::reload(app, instance).await?;
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    let _ = (app, instance);
    #[cfg(target_os = "macos")]
    {
        let window = {
            let state = app.state::<PreviewState>();
            let inner = state.0.lock().unwrap();
            target_window(&app, &inner, instance)
        };
        if let Some(window) = window {
            window.reload().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Standard base64, padded: how a picture travels back to the page as a `data:` URL.
#[cfg(any(target_os = "macos", target_os = "linux", test))]
fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |n, (i, b)| n | (*b as u32) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// An `NSImage` as JPEG bytes.
#[cfg(target_os = "macos")]
fn jpeg(image: &objc2_app_kit::NSImage) -> Option<Vec<u8>> {
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
    use objc2_foundation::NSDictionary;
    let tiff = image.TIFFRepresentation()?;
    let rep = NSBitmapImageRep::imageRepWithData(&tiff)?;
    // SAFETY: an empty properties dictionary is always valid.
    let data = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &NSDictionary::new()) }?;
    Some(data.to_vec())
}

/// A picture of an instance's page as it is right now, as a
/// `data:image/jpeg;base64,…` URL. The panel shows it in the window's place
/// while the window steps aside for a menu of Nexus drawn over it, so the page
/// does not blink out every time a menu opens.
#[tauri::command]
pub async fn preview_snapshot(app: AppHandle, instance: Option<String>) -> Result<String, String> {
    #[cfg(target_os = "linux")]
    {
        linux::snapshot(app, instance).await
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (app, instance);
        Err(UNSUPPORTED.into())
    }
    #[cfg(target_os = "macos")]
    {
        use block2::RcBlock;
        use objc2_app_kit::NSImage;
        use objc2_foundation::NSError;
        use objc2_web_kit::WKWebView;
        use std::{sync::mpsc, time::Duration};

        let window = {
            let state = app.state::<PreviewState>();
            let inner = state.0.lock().unwrap();
            window_of(&app, &inner, &clean_instance(instance))
        };
        let window = window.ok_or_else(|| "the preview is not open".to_string())?;
        let (tx, rx) = mpsc::channel::<Option<Vec<u8>>>();
        window
            .with_webview(move |webview| {
                let tx = tx.clone();
                let done = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
                    // SAFETY: WebKit hands a live image (or null) for the duration of the call.
                    let _ = tx.send(unsafe { image.as_ref() }.and_then(jpeg));
                });
                // SAFETY: on macOS the platform webview is the window's WKWebView,
                // alive while its window is (never closed while a call runs);
                // this closure runs on the main thread, as WebKit wants.
                let view = unsafe { &*(webview.inner() as *const WKWebView) };
                unsafe { view.takeSnapshotWithConfiguration_completionHandler(None, &done) };
            })
            .map_err(|e| e.to_string())?;
        let bytes = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_millis(1500)))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|_| "the page gave no picture in time".to_string())?
            .ok_or_else(|| "the page gave no picture".to_string())?;
        Ok(format!("data:image/jpeg;base64,{}", base64(&bytes)))
    }
}

/// Run a script in the page of the preview shown last (remote control, D-142). The answer
/// does not come back from this call: it arrives through `__nexuxPreviewResult`
/// on the main page, under `id`. Nexus's own page is the only one that can call
/// this — the previewed site has no IPC.
#[tauri::command]
pub async fn preview_eval(app: AppHandle, id: String, script: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        linux::eval(app, id, script).await
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (app, id, script);
        Err(UNSUPPORTED.into())
    }
    #[cfg(target_os = "macos")]
    {
        let window = {
            let state = app.state::<PreviewState>();
            let inner = state.0.lock().unwrap();
            target_window(&app, &inner, None)
        };
        let window = window.ok_or_else(|| "the preview is not open".to_string())?;
        window.eval(wrap_script(&id, &script)?).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_travels_as_padded_base64() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64(&[0xff, 0xfe, 0x00]), "//4A");
    }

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
    fn a_profile_is_a_plain_short_name_with_a_stable_store() {
        assert_eq!(clean_profile(Some("  Work <b>  ".into())), "Work b");
        assert_eq!(clean_profile(None), "");
        assert_eq!(clean_profile(Some("x".repeat(100))).len(), 40);
        assert_eq!(store_id("work"), store_id("work"));
        assert_ne!(store_id("work"), store_id("home"));
    }

    #[test]
    fn an_instance_is_a_tab_id_and_nothing_else() {
        assert_eq!(clean_instance(Some("preview-mj3k-4".into())), "preview-mj3k-4");
        assert_eq!(clean_instance(Some("a/../b c'".into())), "abc");
        assert_eq!(clean_instance(None), "");
        assert_eq!(clean_instance(Some("x".repeat(200))).len(), 80);
    }

    #[test]
    fn a_script_answers_through_the_control_scheme_only() {
        let u = |s: &str| Url::parse(s).unwrap();
        assert_eq!(
            ctl_answer(&u("nexuxctl://r/abc?d=%7B%22ok%22%3Atrue%7D")),
            Some(("abc".to_string(), "{\"ok\":true}".to_string()))
        );
        assert_eq!(ctl_answer(&u("https://example.com/abc?d=1")), None);
        assert!(!may_navigate(&u("nexuxctl://r/abc?d=1")));
        assert!(wrap_script("i\"d", "1+1").unwrap().contains("nexuxctl://r/"));
    }

    #[test]
    fn the_preview_says_it_is_safari() {
        let ua = |v: &str| {
            format!(
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 \
                 (KHTML, like Gecko) Version/{v} Safari/605.1.15"
            )
        };
        assert_eq!(safari_user_agent(Some("26.2")), ua("26.2"));
        assert_eq!(safari_user_agent(Some("27.3.1\n")), ua("27.3.1"));
        assert_eq!(safari_user_agent(None), ua(SAFARI_FALLBACK));
        assert_eq!(safari_user_agent(Some("")), ua(SAFARI_FALLBACK));
        assert_eq!(safari_user_agent(Some("26) Evil/1")), ua(SAFARI_FALLBACK));
        assert_eq!(safari_user_agent(Some(".1")), ua(SAFARI_FALLBACK));
    }

    #[test]
    fn the_page_pixels_are_measured_against_the_webview() {
        let r = (100.0, 80.0, 800.0, 600.0);
        // Rectangles that already carried a 1.25 zoom, multiplied by it again.
        assert_eq!(fit_to_page((125.0, 100.0, 1000.0, 750.0), 1600.0, Some(2000.0)), r);
        assert_eq!(fit_to_page(r, 1600.0, Some(1600.0)), r);
        assert_eq!(fit_to_page(r, 1600.0, None), r);
        assert_eq!(fit_to_page(r, 0.0, Some(1600.0)), r);
        assert_eq!(fit_to_page(r, 1600.0, Some(0.0)), r);
        assert_eq!(fit_to_page(r, 1600.0, Some(f64::NAN)), r);
        assert_eq!(fit_to_page(r, 1600.0, Some(16.0)), r);
    }

    #[test]
    fn the_panel_rectangle_is_a_place_in_the_window() {
        assert_eq!(overlay_rect((10.4, 20.6, 300.5, 200.0)), Some((10, 21, 301, 200)));
        assert_eq!(overlay_rect((0.0, 0.0, 0.5, 200.0)), None);
        assert_eq!(overlay_rect((-5.0, 0.0, 10.0, 10.0)), None);
        assert_eq!(overlay_rect((0.0, f64::NAN, 10.0, 10.0)), None);
        assert_eq!(overlay_rect((0.0, 0.0, 1e9, 10.0)), None);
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
