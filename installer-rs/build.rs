use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=app.rc");
    println!("cargo:rerun-if-changed=app.manifest");
    println!("cargo:rerun-if-changed=icon.ico");
    println!("cargo:rerun-if-changed=payload.zip");

    let out_dir = std::env::var("OUT_DIR").expect("OUT_DIR");
    let res_path = format!("{out_dir}/app.res");
    let status = Command::new("windres")
        .args(["app.rc", "-O", "coff", "-o", &res_path])
        .status()
        .expect("failed to run windres");
    assert!(status.success(), "windres failed");
    println!("cargo:rustc-link-arg={res_path}");
}
