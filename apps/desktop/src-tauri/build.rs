fn main() {
    // Track frontend build-meta.json so rust-cache restores never keep stale embedded web assets.
    println!("cargo:rerun-if-changed=../../web/dist/build-meta.json");
    println!("cargo:rerun-if-changed=../../web/dist/index.html");
    tauri_build::build();
}
