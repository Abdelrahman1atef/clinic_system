// T021 (079 WP-27): the customer's address is baked into the binary here, at build time, not read from a file at run time.
//
// The rules live in `scripts/address.mjs` and this script **runs that file**. It does not re-implement them: the first version of this file did,
// with a weaker check (it accepted a query string, a fragment and credentials, and refused an uppercase scheme), while the node file - the one with
// tests - was called by nothing. One rule set, one place, and the build is what calls it.
use std::env;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-env-changed=CLINIC_ADDRESS");
    println!("cargo:rerun-if-changed=../scripts/address.mjs");

    let raw = env::var("CLINIC_ADDRESS").unwrap_or_default();
    if raw.trim().is_empty() {
        panic!(
            "CLINIC_ADDRESS is required: the https address this customer's shell opens, for example https://clinic.local. \
             Set it for this build only - the address is compiled in, so a different customer is a different build."
        );
    }

    // The compiled value is what the checker decided, not what a person typed: `HTTPS://Clinic.Local` becomes `https://clinic.local`, and a
    // query string, a fragment, credentials or a non-https scheme fail the build with the rule it broke.
    let checked = Command::new("node")
        .arg("../scripts/address.mjs")
        .arg(&raw)
        .current_dir(env::var("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR"))
        .output()
        .expect("running `node ../scripts/address.mjs` - node is required to check CLINIC_ADDRESS");

    if !checked.status.success() {
        let problem = String::from_utf8_lossy(&checked.stderr);
        panic!("CLINIC_ADDRESS was refused ({}): {raw}", problem.trim());
    }

    let address = String::from_utf8_lossy(&checked.stdout).trim().to_string();
    println!("cargo:rustc-env=CLINIC_ADDRESS={address}");

    // Tauri 2's own build step: it generates the context `tauri::generate_context!` compiles against, including the icon check that caught this
    // crate's first real failure ("failed to open icon icons/icon.png"). Without this call the crate does not build at all.
    tauri_build::build();
}
