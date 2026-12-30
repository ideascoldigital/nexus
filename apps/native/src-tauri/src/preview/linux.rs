//! The Preview panel's webview on Linux (D-165).
//!
//! macOS lays a borderless window over the panel (D-140). Linux cannot: a
//! window placed by the app does not stay on its parent, Wayland places none
//! at all, and a tiling compositor (Hyprland, Sway) tiles it beside Nexus.
//! tauri's own child webviews do not help either: on Linux they are packed
//! into the window's `GtkBox`, side by side with the page, never on top.
//!
//! So the page's webview is wrapped, where it is in the window, in a
//! `GtkOverlay`, and each preview is a WebKitWebView of that overlay, laid
//! exactly on the panel's rectangle. Same window, same surface: it moves and
//! resizes with Nexus on X11 and Wayland alike, and nothing has to follow.
//!
//! GTK lives on the main thread, so everything here runs there
//! (`run_on_main_thread`) and keeps its state in a thread local. The page's
//! side is the same as on macOS: instances, profiles, the address told back,
//! scripts answered through `nexuxctl://`, a picture for when a menu is over it.
//!
//! Profiles: a named one is a data directory of its own under the app's data;
//! the empty one too (`default`) — not the page's own context, which carries
//! Nexus's `ipc:` and `tauri:` schemes and must stay out of a site's reach;
//! `incognito` is an ephemeral context that goes with its view.

use std::{cell::RefCell, collections::HashMap, path::PathBuf, sync::mpsc, time::Duration};

use gtk::{gdk, glib, prelude::*};
use tauri::{AppHandle, Manager, Url};
use webkit2gtk::{
    CookiePersistentStorage, LoadEvent, NavigationPolicyDecision, PolicyDecisionType, SnapshotOptions,
    SnapshotRegion, WebContext, WebView, WebsiteDataManager,
};
use webkit2gtk::{
    CookieManagerExt, NavigationPolicyDecisionExt, PolicyDecisionExt, SettingsExt, URIRequestExt,
    WebViewExt, WebsiteDataManagerExt,
};

use super::{base64, clean_instance, clean_profile, ctl_answer, fit_to_page, may_navigate, overlay_rect, store_id, wrap_script, Rect, INCOGNITO};

/// What an instance asked for last (as on macOS: the address asked for, told
/// apart from where its page went on its own).
struct Shown {
    url: Url,
    visible: bool,
    profile: String,
}

#[derive(Default)]
struct Inner {
    /// The page's webview wrapped, once, in the overlay the previews go on.
    overlay: Option<gtk::Overlay>,
    /// The window's box the page sits in, as wide as the page's webview: its
    /// width says how the page's pixels map to the window's. Not the webview's
    /// own, which right after the move into the overlay is not laid out yet.
    vbox: Option<gtk::Box>,
    shown: HashMap<String, Shown>,
    /// (instance, profile) → its view.
    views: HashMap<(String, String), WebView>,
    /// A profile's context, made once: its sign-ins are shared by every tab.
    contexts: HashMap<String, WebContext>,
    front: Option<String>,
}

thread_local! {
    static INNER: RefCell<Inner> = RefCell::new(Inner::default());
    /// Where each view goes in the overlay, by the view's address: read by the
    /// overlay as it lays its children out, apart from `INNER` so that layout
    /// never meets a borrow of it.
    static PLACES: RefCell<HashMap<usize, (i32, i32, i32, i32)>> = RefCell::new(HashMap::new());
}

fn key_of(view: &WebView) -> usize {
    view.as_ptr() as usize
}

/// Run `f` on the main thread (GTK's) and wait for its answer.
async fn on_main<R: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce(&AppHandle) -> R + Send + 'static,
) -> Result<R, String> {
    let (tx, rx) = mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(f(&handle));
    })
    .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(10)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "the window did not answer in time".to_string())
}

/// The overlay over the page's webview, made the first time: the webview is
/// taken out of the window's box and put back, at the same place and with the
/// same packing, inside it.
fn overlay(app: &AppHandle, inner: &mut Inner) -> Result<gtk::Overlay, String> {
    if let Some(overlay) = &inner.overlay {
        return Ok(overlay.clone());
    }
    let main = app.get_webview_window("main").ok_or("no main window")?;
    let vbox = main.default_vbox().map_err(|e| e.to_string())?;
    let children = vbox.children();
    let at = children
        .iter()
        .position(|w| w.is::<WebView>())
        .ok_or("the main window has no webview")?;
    let page = children[at].clone();
    let (expand, fill, padding, pack) = vbox.query_child_packing(&page);
    let had_focus = page.has_focus();
    unhook_borderless_resize(&page);

    let overlay = gtk::Overlay::new();
    overlay.connect_get_child_position(|_, child| {
        let Ok(view) = child.clone().downcast::<WebView>() else {
            return None;
        };
        let place = PLACES.with(|p| p.try_borrow().ok().and_then(|p| p.get(&key_of(&view)).copied()))?;
        let (x, y, width, height) = place;
        Some(gdk::Rectangle::new(x, y, width, height))
    });
    vbox.remove(&page);
    overlay.add(&page);
    vbox.pack_start(&overlay, expand, fill, padding);
    vbox.set_child_packing(&overlay, expand, fill, padding, pack);
    vbox.reorder_child(&overlay, at as i32);
    overlay.show();
    page.show();
    if had_focus {
        page.grab_focus();
    }
    inner.overlay = Some(overlay.clone());
    inner.vbox = Some(vbox);
    Ok(overlay)
}

/// The handlers connected to an object's signal, in the order they were connected.
fn handlers(object: &impl IsA<glib::Object>, signal: &str) -> Vec<std::ffi::c_ulong> {
    use glib::{gobject_ffi as g, translate::IntoGlib};
    let Ok(name) = std::ffi::CString::new(signal) else {
        return Vec::new();
    };
    let instance = object.as_ptr() as *mut glib::gobject_ffi::GObject;
    // SAFETY: `instance` is a live GObject for the whole call (borrowed from
    // `object`), the signal is looked up on its own type, and every handler
    // blocked to step past it is unblocked again before returning.
    unsafe {
        let id = g::g_signal_lookup(name.as_ptr(), object.type_().into_glib());
        if id == 0 {
            return Vec::new();
        }
        let mut found = Vec::new();
        loop {
            let handler = g::g_signal_handler_find(
                instance,
                g::G_SIGNAL_MATCH_ID | g::G_SIGNAL_MATCH_UNBLOCKED,
                id,
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            );
            if handler == 0 {
                break;
            }
            g::g_signal_handler_block(instance, handler);
            found.push(handler);
        }
        for handler in &found {
            g::g_signal_handler_unblock(instance, *handler);
        }
        found.sort_unstable();
        found
    }
}

/// tauri's resize-by-the-edge handler of an undecorated window, taken off the
/// page's webview before it moves into the overlay. It takes the webview's
/// parent's parent for the window and unwraps that (tauri-runtime-wry,
/// `undecorated_resizing.rs`): in the overlay that is the window's box, and
/// the first click on the page aborted Nexus. Nexus's window is decorated, so
/// the handler had nothing to do there. It is the last one tauri connects to
/// `button-press-event` (wry's back/forward buttons come first, and stay) and
/// the only one on `touch-event`.
fn unhook_borderless_resize(page: &gtk::Widget) {
    let instance = page.as_ptr() as *mut glib::gobject_ffi::GObject;
    let mut gone: Vec<std::ffi::c_ulong> = handlers(page, "touch-event");
    gone.extend(handlers(page, "button-press-event").last());
    for handler in gone {
        // SAFETY: a handler id just found on this live instance.
        unsafe { glib::gobject_ffi::g_signal_handler_disconnect(instance, handler) };
    }
}

/// A profile's directory under the app's data: a name is its store's id, so
/// no name ever becomes a path.
fn profile_dir(app: &AppHandle, profile: &str) -> Result<PathBuf, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?.join("preview");
    let leaf = if profile.is_empty() {
        "default".to_string()
    } else {
        store_id(profile).iter().map(|b| format!("{b:02x}")).collect()
    };
    Ok(base.join(leaf))
}

fn context_for(app: &AppHandle, inner: &mut Inner, profile: &str) -> Result<WebContext, String> {
    if profile == INCOGNITO {
        return Ok(WebContext::new_ephemeral());
    }
    if let Some(context) = inner.contexts.get(profile) {
        return Ok(context.clone());
    }
    let dir = profile_dir(app, profile)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = |leaf: &str| dir.join(leaf).to_string_lossy().into_owned();
    let manager = WebsiteDataManager::builder()
        .base_data_directory(path("data"))
        .base_cache_directory(path("cache"))
        .build();
    // Sign-ins outlive the launch, as in a browser.
    if let Some(cookies) = manager.cookie_manager() {
        cookies.set_persistent_storage(&path("cookies.sqlite"), CookiePersistentStorage::Sqlite);
    }
    let context = WebContext::with_website_data_manager(&manager);
    inner.contexts.insert(profile.to_string(), context.clone());
    Ok(context)
}

fn tell_main(app: &AppHandle, script: String) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.eval(script);
    }
}

fn make_view(app: &AppHandle, inner: &mut Inner, overlay: &gtk::Overlay, instance: &str, profile: &str) -> Result<WebView, String> {
    let context = context_for(app, inner, profile)?;
    let view = WebView::builder().web_context(&context).build();
    if let Some(settings) = WebViewExt::settings(&view) {
        settings.set_javascript_can_open_windows_automatically(false);
        settings.set_enable_developer_extras(false);
    }

    let answerer = app.clone();
    view.connect_decide_policy(move |view, decision, kind| {
        if !matches!(kind, PolicyDecisionType::NavigationAction | PolicyDecisionType::NewWindowAction) {
            return false;
        }
        let Some(nav) = decision.downcast_ref::<NavigationPolicyDecision>() else {
            return false;
        };
        let target = nav
            .navigation_action()
            .and_then(|action| action.request())
            .and_then(|request| request.uri())
            .and_then(|uri| Url::parse(uri.as_str()).ok());
        let Some(target) = target else {
            decision.ignore();
            return true;
        };
        // A script's answer: handed to Nexus's page, never followed.
        if let Some((id, data)) = ctl_answer(&target) {
            if let (Ok(id), Ok(data)) = (serde_json::to_string(&id), serde_json::to_string(&data)) {
                tell_main(&answerer, format!("window.__nexuxPreviewResult && window.__nexuxPreviewResult({id},{data})"));
            }
            decision.ignore();
            return true;
        }
        if !may_navigate(&target) {
            decision.ignore();
            return true;
        }
        // A link for a new window opens here: the preview is one page.
        if kind == PolicyDecisionType::NewWindowAction {
            decision.ignore();
            view.load_uri(target.as_str());
            return true;
        }
        false
    });

    let teller = app.clone();
    let whose = serde_json::to_string(instance).map_err(|e| e.to_string())?;
    view.connect_load_changed(move |view, event| {
        if event != LoadEvent::Finished {
            return;
        }
        let Some(at) = view.uri().and_then(|u| serde_json::to_string(u.as_str()).ok()) else {
            return;
        };
        // The page of Nexus is told; the previewed site is told nothing.
        tell_main(&teller, format!("window.__nexuxPreviewAt && window.__nexuxPreviewAt({at},{whose})"));
    });

    overlay.add_overlay(&view);
    Ok(view)
}

fn place(view: &WebView, rect: (i32, i32, i32, i32)) {
    PLACES.with(|p| p.borrow_mut().insert(key_of(view), rect));
    view.set_size_request(rect.2, rect.3);
    view.queue_resize();
}

fn drop_view(overlay: Option<&gtk::Overlay>, view: &WebView) {
    PLACES.with(|p| p.borrow_mut().remove(&key_of(view)));
    view.hide();
    if let Some(overlay) = overlay {
        overlay.remove(view);
    }
}

pub(super) async fn show(
    app: AppHandle,
    url: Url,
    rect: Rect,
    viewport: Option<f64>,
    profile: Option<String>,
    instance: Option<String>,
) -> Result<(), String> {
    overlay_rect(rect).ok_or("not a place to show anything")?;
    let profile = clean_profile(profile);
    let instance = clean_instance(instance);
    on_main(&app, move |app| {
        INNER.with(|cell| -> Result<(), String> {
            let mut inner = cell.borrow_mut();
            let overlay = overlay(app, &mut inner)?;
            // The page's pixels as the window's: measured, not assumed — how a
            // zoom reaches getBoundingClientRect differs between WebKitGTKs.
            let page_width = inner.vbox.as_ref().map_or(0.0, |b| b.allocated_width() as f64);
            let place_at = overlay_rect(fit_to_page(rect, page_width, viewport)).ok_or("not a place to show anything")?;
            let before = inner
                .shown
                .insert(instance.clone(), Shown { url: url.clone(), visible: true, profile: profile.clone() });
            inner.front = Some(instance.clone());

            // Another profile's view was on the panel: off it goes, and an
            // incognito one for good, which is what makes it incognito.
            if let Some(prev) = before.as_ref().filter(|s| s.profile != profile) {
                let key = (instance.clone(), prev.profile.clone());
                if prev.profile == INCOGNITO {
                    if let Some(old) = inner.views.remove(&key) {
                        drop_view(Some(&overlay), &old);
                    }
                } else if let Some(old) = inner.views.get(&key) {
                    old.hide();
                }
            }

            let key = (instance.clone(), profile.clone());
            let view = match inner.views.get(&key).cloned() {
                Some(view) => {
                    let there = view.uri().and_then(|u| Url::parse(u.as_str()).ok()).is_some_and(|now| now == url);
                    let asked = before.as_ref().filter(|s| s.profile == profile).map(|s| &s.url) == Some(&url);
                    if !there && !asked {
                        view.load_uri(url.as_str());
                    }
                    view
                }
                None => {
                    let view = make_view(app, &mut inner, &overlay, &instance, &profile)?;
                    view.load_uri(url.as_str());
                    inner.views.insert(key, view.clone());
                    view
                }
            };
            place(&view, place_at);
            view.show();
            Ok(())
        })
    })
    .await?
}

pub(super) async fn hide(app: AppHandle, instance: Option<String>, close: bool) -> Result<(), String> {
    let only = instance.map(|raw| clean_instance(Some(raw)));
    on_main(&app, move |_| {
        INNER.with(|cell| {
            let mut inner = cell.borrow_mut();
            let which: Vec<String> = match only {
                Some(instance) => vec![instance],
                None => inner.shown.keys().cloned().collect(),
            };
            for instance in which {
                if let Some(shown) = inner.shown.get_mut(&instance) {
                    shown.visible = false;
                }
                let mine: Vec<(String, String)> = inner.views.keys().filter(|(i, _)| *i == instance).cloned().collect();
                for key in mine {
                    if close {
                        if let Some(view) = inner.views.remove(&key) {
                            drop_view(inner.overlay.as_ref(), &view);
                        }
                    } else if let Some(view) = inner.views.get(&key) {
                        view.hide();
                    }
                }
                if close {
                    inner.shown.remove(&instance);
                    if inner.front.as_deref() == Some(instance.as_str()) {
                        inner.front = None;
                    }
                }
            }
        })
    })
    .await
}

/// An instance's view on the panel (the one shown last, with none named).
fn target(inner: &Inner, instance: Option<String>) -> Option<WebView> {
    let instance = match instance {
        Some(raw) => clean_instance(Some(raw)),
        None => inner.front.clone()?,
    };
    let shown = inner.shown.get(&instance)?;
    inner.views.get(&(instance, shown.profile.clone())).cloned()
}

pub(super) async fn reload(app: AppHandle, instance: Option<String>) -> Result<(), String> {
    on_main(&app, move |_| {
        INNER.with(|cell| {
            if let Some(view) = target(&cell.borrow(), instance) {
                view.reload();
            }
        })
    })
    .await
}

pub(super) async fn eval(app: AppHandle, id: String, script: String) -> Result<(), String> {
    let wrapped = wrap_script(&id, &script)?;
    on_main(&app, move |_| {
        INNER.with(|cell| -> Result<(), String> {
            let view = target(&cell.borrow(), None).ok_or_else(|| "the preview is not open".to_string())?;
            // Its answer comes back through `nexuxctl://`, as on macOS.
            view.evaluate_javascript(&wrapped, None, None, None::<&gtk::gio::Cancellable>, |_| {});
            Ok(())
        })
    })
    .await?
}

/// A cairo surface of the page as JPEG bytes.
fn jpeg(surface: gtk::cairo::Surface) -> Option<Vec<u8>> {
    let image = gtk::cairo::ImageSurface::try_from(surface).ok()?;
    let pixbuf = gdk::pixbuf_get_from_surface(&image, 0, 0, image.width(), image.height())?;
    pixbuf.save_to_bufferv("jpeg", &[("quality", "80")]).ok()
}

pub(super) async fn snapshot(app: AppHandle, instance: Option<String>) -> Result<String, String> {
    let (tx, rx) = mpsc::channel::<Option<Vec<u8>>>();
    on_main(&app, move |_| {
        INNER.with(|cell| -> Result<(), String> {
            let view = target(&cell.borrow(), Some(instance.unwrap_or_default()))
                .ok_or_else(|| "the preview is not open".to_string())?;
            view.snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&gtk::gio::Cancellable>, move |result| {
                let _ = tx.send(result.ok().and_then(jpeg));
            });
            Ok(())
        })
    })
    .await??;
    let bytes = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_millis(1500)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| "the page gave no picture in time".to_string())?
        .ok_or_else(|| "the page gave no picture".to_string())?;
    Ok(format!("data:image/jpeg;base64,{}", base64(&bytes)))
}
