// T021 (079 WP-27): the shell. One window, one address compiled in at build time, no embedded server and no second client.
//
// The product is the clinic's own https address; this binary is a container for it. Two rules follow from #200's decisions and are enforced here
// rather than documented:
//
// 1. **The window never navigates off the customer's address, and anything that would is handed to the operating system.** A shell whose window can
//    be sent to another origin is a browser with no address bar, and a link in a message is enough to send it there. Refusing the click outright
//    would read as broken - a clinic clicks a lab's portal or a supplier's site - so the link opens in the system browser, where the address is
//    visible, and the shell stays where it was built to stay. Only http and https are handed over: the opener performs no scope check of its own,
//    so `file://`, `smb://` and custom schemes stop here.
// 2. **There is no second connection path.** Reception and doctor machines still use a browser against the same server; the shell does not get its
//    own API route, because a second path would mean a second set of guards.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::webview::NewWindowResponse;
use tauri::{Url, WebviewUrl, WebviewWindowBuilder};

/// The address this build opens, compiled in by `build.rs` and already normalized by `scripts/address.mjs`.
const ADDRESS: &str = env!("CLINIC_ADDRESS");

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
    let address = Url::parse(ADDRESS).expect("build.rs compiles in an address it has already checked");
    let allowed = address.clone();

    tauri::Builder::default()
        // The opener plugin hands a link that is not the clinic's address to the operating system's browser. Step 2 uses it for the same reason
        // when it opens the certificate page.
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(address.clone()))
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
