use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let rc_file = manifest_dir.join("app.rc");
    let ico_file = manifest_dir.join("app.ico");

    println!("cargo:rerun-if-changed={}", rc_file.display());
    println!("cargo:rerun-if-changed={}", ico_file.display());

    if rc_file.is_file() && ico_file.is_file() {
        let res_file = out_dir.join("app.res");
        if let Some(rc_bin) = find_rc_exe() {
            if let Ok(status) = Command::new(rc_bin)
                .args([
                    "/nologo",
                    "/fo",
                    &res_file.to_string_lossy(),
                    &rc_file.to_string_lossy(),
                ])
                .current_dir(&manifest_dir)
                .status()
            {
                if status.success() && res_file.is_file() {
                    println!("cargo:rustc-link-arg-bins={}", res_file.display());
                }
            }
        }
    }
}

fn find_rc_exe() -> Option<PathBuf> {
    if Command::new("rc.exe").arg("/?").output().is_ok() {
        return Some(PathBuf::from("rc.exe"));
    }
    let kits_bin = PathBuf::from(r"C:\Program Files (x86)\Windows Kits\10\bin");
    let mut versions: Vec<PathBuf> = fs::read_dir(&kits_bin)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    versions.sort();
    versions.reverse();
    for ver in versions {
        let cand = ver.join("x64").join("rc.exe");
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}
