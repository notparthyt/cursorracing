#![cfg_attr(not(test), windows_subsystem = "windows")]

use std::{env, io, path::PathBuf, process::Command};

const GAME_URL: &str = "https://cursorracing.vercel.app/play";

fn launch() -> io::Result<()> {
    let data = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or(io::ErrorKind::NotFound)?);
    for (vendor, browser) in [("Google\\Chrome", "chrome"), ("Microsoft\\Edge", "msedge")] {
        for key in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            let Some(root) = env::var_os(key).map(PathBuf::from) else { continue };
            if !root.is_absolute() { continue; }
            let exe = root.join(vendor).join("Application").join(format!("{browser}.exe"));
            if !exe.is_file() { continue; }
            let profile = data.join("CursorRacing").join(browser).join("profile");
            match Command::new(exe)
                .arg(format!("--app={GAME_URL}"))
                .arg(format!("--user-data-dir={}", profile.display()))
                .args(["--no-first-run", "--no-default-browser-check", "--disable-background-mode"])
                .spawn() {
                Ok(mut child) => { child.wait()?; return Ok(()); }
                Err(_) => continue,
            }
        }
    }
    Err(io::Error::other("Install Chrome or Edge to launch CursorRacing."))
}

fn main() {
    if let Err(error) = launch() {
        #[link(name = "user32")]
        extern "system" { fn MessageBoxW(parent: usize, text: *const u16, title: *const u16, flags: u32) -> i32; }
        let title: Vec<u16> = "CursorRacing\0".encode_utf16().collect();
        let message: Vec<u16> = format!("{error}\0").encode_utf16().collect();
        unsafe { MessageBoxW(0, message.as_ptr(), title.as_ptr(), 16); }
        std::process::exit(1);
    }
}
