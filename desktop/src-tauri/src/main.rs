// T021 (079 WP-27): the shell. One window, one address compiled in at build time, no embedded server and no second client.
//
// The product is the clinic's own https address; this binary is a container for it. Four rules follow from #200's decisions and are enforced
// here rather than documented:
//
// 1. **The window never navigates off the customer's address, and anything that would is handed to the operating system.** A shell whose window can
//    be sent to another origin is a browser with no address bar, and a link in a message is enough to send it there. Refusing the click outright
//    would read as broken - a clinic clicks a lab's portal or a supplier's site - so the link opens in the system browser, where the address is
//    visible, and the shell stays where it was built to stay. Only http and https are handed over: the opener performs no scope check of its own,
//    so `file://`, `smb://` and custom schemes stop here.
// 2. **There is no second connection path.** Reception and doctor machines still use a browser against the same server; the shell does not get its
//    own API route, because a second path would mean a second set of guards.
// 3. **A machine that does not trust the clinic's certificate yet is told so, and is never repaired silently.** `ca.rs` reads the local authority's
//    root, shows its fingerprint, and installs it only from a click - see that file for the rules it is built to.
// 4. **Nothing slow runs on the thread that draws the window.** A non-async Tauri command runs on the main thread, so the certificate work - a
//    process start that waits for Windows' consent prompt, a network read, a certificate store listing - would freeze the page that is asking for
//    the answer. Every command here is `async` and hands its blocking part to `spawn_blocking`, and the window is created before anything is read
//    from the network: a shell whose purpose is the machine that cannot reach the server must not show nothing while it finds that out.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ca;

use std::sync::Mutex;

use tauri::webview::NewWindowResponse;
use tauri::{Manager, State, Url, WebviewUrl, WebviewWindowBuilder};

/// The address this build opens, compiled in by `build.rs` and already normalized by `scripts/address.mjs`.
const ADDRESS: &str = env!("CLINIC_ADDRESS");

/// What the certificate page shows, and the whole of what it is given.
///
/// The page decides nothing: it renders this, and every action it can take is a command whose answer is another one of these. That is why the
/// fingerprint is here rather than fetched by the page - what is shown and what is installed are the same value, from the same read.
#[derive(Clone, serde::Serialize)]
struct CaReport {
    /// The address this build opens, so the page never has to be told it twice.
    address: String,
    /// `trusted`, `untrusted`, `unknown` (this build cannot read the machine's store) or `unreachable` (no certificate could be read at all).
    state: String,
    /// SHA-256 of the root that would be installed. Absent when nothing could be read, which is also when nothing can be installed.
    fingerprint: Option<String>,
    /// The store thumbprint, which is what the page prints as the command that undoes an install.
    thumbprint: Option<String>,
    /// Why no certificate could be read, in the words the page shows.
    problem: Option<String>,
}

/// The root that was last read and shown.
///
/// `ca_install` installs *this* and never a fresh read: the rule is that nothing is installed that the page has not displayed, and a second read
/// between the display and the click would be a way for the two to differ.
struct Shown(Mutex<Option<ca::Root>>);

fn address() -> Url {
    Url::parse(ADDRESS).expect("build.rs compiles in an address it has already checked")
}

fn report(address: &Url, root: &ca::Root) -> CaReport {
    let state = match ca::is_trusted(&root.sha1) {
        Some(true) => "trusted",
        Some(false) => "untrusted",
        None => "unknown",
    };
    CaReport {
        address: address.to_string(),
        state: state.to_string(),
        fingerprint: Some(root.sha256.clone()),
        thumbprint: Some(root.sha1.clone()),
        problem: None,
    }
}

fn unreachable(address: &Url, problem: String) -> CaReport {
    CaReport { address: address.to_string(), state: "unreachable".to_string(), fingerprint: None, thumbprint: None, problem: Some(problem) }
}

/// Read the root again and say what this machine thinks of it. The page's "check again", and what it loads with.
///
/// The read, the store listing and the fingerprint all happen on a blocking thread: none of them is the window's work, and the page stays drawn
/// while they run.
#[tauri::command]
async fn ca_report(app: tauri::AppHandle) -> CaReport {
    let address = address();
    let fallback = address.clone();
    match tauri::async_runtime::spawn_blocking(move || {
        let shown = app.state::<Shown>();
        let mut held = shown.0.lock().expect("the certificate state is not poisoned");
        match ca::fetch(&address) {
            Ok(root) => {
                let answer = report(&address, &root);
                *held = Some(root);
                answer
            }
            Err(problem) => {
                *held = None;
                unreachable(&address, problem)
            }
        }
    })
    .await
    {
        Ok(answer) => answer,
        Err(error) => unreachable(&fallback, format!("the certificate check stopped before it answered: {error}")),
    }
}

/// Install the certificate that is on screen. The only path to an install, and it takes what was shown.
///
/// Blocking by nature: the elevated command waits for Windows' consent prompt, and a person can take as long as they like to answer it.
#[tauri::command]
async fn ca_install(app: tauri::AppHandle) -> Result<CaReport, String> {
    let address = address();
    tauri::async_runtime::spawn_blocking(move || {
        let shown = app.state::<Shown>();
        let root = shown
            .0
            .lock()
            .expect("the certificate state is not poisoned")
            .clone()
            .ok_or("there is no certificate on screen, so there is nothing to install")?;
        let directory = app.path().app_data_dir().map_err(|error| format!("could not find this app's data directory: {error}"))?;
        ca::install(&root, &directory)?;
        Ok(report(&address, &root))
    })
    .await
    .map_err(|error| format!("the install stopped before it answered: {error}"))?
}

/// Take it out again, by the same thumbprint the install used.
#[tauri::command]
async fn ca_remove(app: tauri::AppHandle) -> Result<CaReport, String> {
    let address = address();
    tauri::async_runtime::spawn_blocking(move || {
        let shown = app.state::<Shown>();
        let root = shown
            .0
            .lock()
            .expect("the certificate state is not poisoned")
            .clone()
            .ok_or("there is no certificate on screen, so there is nothing to remove")?;
        ca::remove(&root.sha1)?;
        Ok(report(&address, &root))
    })
    .await
    .map_err(|error| format!("the removal stopped before it answered: {error}"))?
}

/// Leave the certificate page for the clinic's address - only once this machine actually trusts the certificate, because the alternative is the
/// webview's own error page, which is the thing this page exists to replace.
#[tauri::command]
async fn ca_open(window: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<CaReport, String> {
    let address = address();
    let target = address.clone();
    let (answer, trusted) = tauri::async_runtime::spawn_blocking(move || {
        let shown = app.state::<Shown>();
        let root = shown
            .0
            .lock()
            .expect("the certificate state is not poisoned")
            .clone()
            .ok_or("there is no certificate on screen, so there is nothing to open")?;
        let answer = report(&address, &root);
        let trusted = answer.state == "trusted";
        Ok::<_, String>((answer, trusted))
    })
    .await
    .map_err(|error| format!("the check stopped before it answered: {error}"))??;
    if !trusted {
        return Ok(answer);
    }
    window.navigate(target).map_err(|error| format!("could not open the clinic's address: {error}"))?;
    Ok(answer)
}

/// The same origin as the address this build was made for, compared by scheme, host and port.
///
/// A string prefix is not the same question and answers wrongly in both directions: `https://clinic.local.evil.com/`,
/// `https://clinic.local@evil.com/` and `https://clinic.locale/` all start with the address and are other origins, while `https://CLINIC.local/` is
/// the clinic's own address in another case. `Url` normalizes the case of scheme and host, so comparing parsed parts gets all four right.
fn same_origin(address: &Url, candidate: &Url) -> bool {
    address.scheme() == candidate.scheme()
        && address.host_str() == candidate.host_str()
        && address.port_or_known_default() == candidate.port_or_known_default()
}

/// The one rule, applied to both ways a page can leave this window: navigation inside it, and a request for a new one.
///
/// Returns `true` when the shell may keep the URL in its own window. Anything else is handed to the operating system's browser when it is http or
/// https, and dropped otherwise - `open_url` performs no scope check of its own, so `file://` and `smb://` would reach the OS otherwise.
fn hand_to_browser(url: &Url) -> bool {
    if matches!(url.scheme(), "http" | "https") {
        let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
    }
    false
}

fn main() {
    let address = address();
    let allowed = address.clone();

    tauri::Builder::default()
        // The opener plugin hands a link that is not the clinic's address to the operating system's browser, and opens the certificate file's
        // folder for a clinic that has to install it by hand.
        .plugin(tauri_plugin_opener::init())
        .manage(Shown(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![ca_report, ca_install, ca_remove, ca_open])
        .setup(move |app| {
            // The window is created first, always on the certificate page, and the page asks the first question itself. Nothing is read from the
            // network before there is a window: on a machine whose server is not up, that read is the slow case, and a shell that shows nothing
            // while it finds out is a shell that looks broken. The page navigates on to the clinic's address as soon as the answer says it may.
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Kelan Care")
                .inner_size(1280.0, 860.0)
                .min_inner_size(1024.0, 700.0)
                // `on_navigation` belongs to the builder: the built `WebviewWindow` has no such method, which is what the first version of this
                // file got wrong. Returning false keeps the shell's own window where it is.
                .on_navigation(move |url| {
                    if same_origin(&allowed, url) {
                        return true;
                    }
                    hand_to_browser(url)
                })
                // `on_navigation` covers this window, redirects and scripted `location` changes. `window.open` and `target="_blank"` do not go
                // through it - they ask for a new window, and on WebView2 the platform default is a second webview at the page's chosen origin,
                // outside the rule above and with no address bar. `target="_blank"` is how a web app opens a lab's portal, so this is the common
                // path rather than the edge one: every new window is denied, and http/https goes to the system browser like any other link.
                .on_new_window(move |url, _features| {
                    // Every new window is denied, including one for the clinic's own origin: the shell is one window, and a second webview is a
                    // second thing to guard. A `target="_blank"` link opens in the system browser, which is where a lab's portal belongs anyway.
                    hand_to_browser(&url);
                    NewWindowResponse::Deny
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the desktop shell failed to start");
}
