// T021 (079 WP-27): the shell. One window, one address compiled in at build time, no embedded server and no second client.
//
// The product is the clinic's own https address; this binary is a container for it. Two rules follow from #200's decisions and are enforced here
// rather than documented:
//
// 1. **The window never navigates off the customer's address, and anything that would is handed to the operating system.** A shell whose window
//    can be sent to another origin is a browser with no address bar, and a link in a message is enough to send it there. Refusing the click
//    outright would read as broken - a clinic clicks a lab's portal or a supplier's site - so the link opens in the system browser, where the
//    address is visible, and the shell stays where it was built to stay.
// 2. **There is no second connection path.** Reception and doctor machines still use a browser against the same server; the shell does not get its
//    own API route, because a second path would mean a second set of guards.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{WebviewUrl, WebviewWindowBuilder};

/// The address this build opens, compiled in by `build.rs` from `CLINIC_ADDRESS`.
const ADDRESS: &str = env!("CLINIC_ADDRESS");

fn main() {
    tauri::Builder::default()
        // The opener plugin is here for one job: handing a link that is not the clinic's address to the operating system's browser. Step 2 uses
        // it for the same reason when it opens the certificate page.
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(ADDRESS.parse()?))
                .title("Kelan Care")
                .inner_size(1280.0, 860.0)
                .min_inner_size(1024.0, 700.0)
                .build()?;

            // Rule 1: every navigation is compared with the address this binary was built for. A different origin is handed to the operating
            // system's browser and the shell's own window does not move.
            window.on_navigation(move |url| {
                let allowed = url.as_str().starts_with(ADDRESS);
                if !allowed {
                    let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
                }
                allowed
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the desktop shell failed to start");
}
