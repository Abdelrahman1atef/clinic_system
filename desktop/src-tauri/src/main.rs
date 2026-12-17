// T021 (079 WP-27): the shell. One window, one address compiled in at build time, no embedded server and no second client.
//
// The product is the clinic's own https address; this binary is a container for it. Two rules follow from #200's decisions and are enforced here
// rather than documented:
//
// 1. **The window cannot navigate away from the customer's address.** A shell whose window can be sent to another origin is a browser with no
//    address bar, and a link in a message is enough to send it there. Anything else opens in the system browser, where the address is visible.
// 2. **There is no second connection path.** Reception and doctor machines still use a browser against the same server; the shell does not get its
//    own API route, because a second path would mean a second set of guards.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{WebviewUrl, WebviewWindowBuilder};

/// The address this build opens, compiled in by `build.rs` from `CLINIC_ADDRESS`.
const ADDRESS: &str = env!("CLINIC_ADDRESS");

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(ADDRESS.parse()?))
                .title("Kelan Care")
                .inner_size(1280.0, 860.0)
                .min_inner_size(1024.0, 700.0)
                .build()?;

            // Rule 1: every navigation is compared with the address this binary was built for, and anything else is refused. Opening it in the
            // system browser instead would need the opener plugin, which is a step-2 decision (it is also how the CA page will be opened), so for
            // now the refusal is the whole behaviour: the window cannot be sent anywhere this build was not made for.
            window.on_navigation(move |url| url.as_str().starts_with(ADDRESS));

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the desktop shell failed to start");
}
