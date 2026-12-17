// T021 (079 WP-27): the customer's address is baked into the binary here, at build time, not read from a file at run time.
//
// The shell opens one address, decided by the person building it for that customer. A config file next to the executable could be edited (or
// replaced by a phishing shortcut), so the address is compiled in: changing it means a new build, which is the same event as a new signature.
use std::env;

fn main() {
    println!("cargo:rerun-if-env-changed=CLINIC_ADDRESS");
    let address = env::var("CLINIC_ADDRESS").unwrap_or_default();
    let trimmed = address.trim();
    if trimmed.is_empty() {
        panic!(
            "CLINIC_ADDRESS is required: the https address this customer's shell opens, for example https://clinic.local. \
             Set it for this build only - the address is compiled in, so a different customer is a different build."
        );
    }
    // The same rules the build script checks in `scripts/address.mjs`, repeated here because the binary is what ships: https only (the API's
    // guards refuse a non-https client address), no trailing slash and no path (the shell opens the app root).
    if !trimmed.starts_with("https://") {
        panic!("CLINIC_ADDRESS must be https: {trimmed} - the API refuses a non-https client address, which is why T029-01 exists");
    }
    if trimmed.ends_with('/') || trimmed["https://".len()..].contains('/') {
        panic!("CLINIC_ADDRESS must be the origin only, with no trailing slash and no path: {trimmed}");
    }
    println!("cargo:rustc-env=CLINIC_ADDRESS={trimmed}");
}
