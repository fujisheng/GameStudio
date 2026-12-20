fn main() {
    // Track frontend build-meta.json so rust-cache restores never keep stale embedded web assets.
    println!("cargo:rerun-if-changed=../../web/dist/build-meta.json");
    println!("cargo:rerun-if-changed=../../web/dist/index.html");
    println!("cargo:rerun-if-changed=native/macos_surface_host.mm");
    println!("cargo:rerun-if-changed=native/windows_surface_host.cpp");

    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    match target_os.as_str() {
        "macos" => {
            cc::Build::new()
                .cpp(true)
                .file("native/macos_surface_host.mm")
                .flag("-std=c++17")
                .flag("-ObjC++")
                .flag("-fobjc-arc")
                .flag("-Wall")
                .flag("-Wextra")
                .compile("gs_native_surface_host");
            println!("cargo:rustc-link-lib=framework=Cocoa");
            println!("cargo:rustc-link-lib=framework=QuartzCore");
            println!("cargo:rustc-link-lib=framework=IOSurface");
            println!("cargo:rustc-link-lib=framework=CoreVideo");
        }
        "windows" => {
            cc::Build::new()
                .cpp(true)
                .file("native/windows_surface_host.cpp")
                .flag_if_supported("/std:c++17")
                .flag_if_supported("-std=c++17")
                .flag_if_supported("/EHsc")
                .flag_if_supported("/W4")
                .compile("gs_native_surface_host");
            println!("cargo:rustc-link-lib=d3d11");
            println!("cargo:rustc-link-lib=dxgi");
            println!("cargo:rustc-link-lib=user32");
        }
        _ => {}
    }

    tauri_build::build();
}
