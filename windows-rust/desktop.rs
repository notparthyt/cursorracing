use super::{env, io, Duration, ORIGIN};
use tauri::{WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse};
use tauri_plugin_updater::UpdaterExt;

fn message(text: &str, flags: u32) -> i32 {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(parent: usize, text: *const u16, title: *const u16, flags: u32) -> i32;
    }
    let title: Vec<_> = "CursorRacing\0".encode_utf16().collect();
    let text: Vec<_> = text.encode_utf16().chain([0]).collect();
    // MessageBoxW is synchronous and both buffers include a terminator.
    unsafe { MessageBoxW(0, text.as_ptr(), title.as_ptr(), flags) }
}

async fn check_update(app: tauri::AppHandle) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let (Some(endpoint), Some(key)) = (option_env!("CR_UPDATE_URL"), option_env!("CR_UPDATE_PUBLIC_KEY")) else {
        return Ok(());
    };
    let url = tauri::Url::parse(endpoint)?;
    if url.scheme() != "https" || key.trim().is_empty() {
        return Err("Invalid update configuration".into());
    }
    let updater = app.updater_builder().endpoints(vec![url])?.pubkey(key)
        .timeout(Duration::from_secs(120)).build()?;
    if let Some(update) = updater.check().await? {
        if update.download_url.scheme() != "https" || update.signature.is_empty() {
            return Err("Invalid update".into());
        }
        let prompt = format!("CursorRacing {} is available.\n\nDownload and install now? This will close the game.", update.version);
        // MB_YESNO | MB_DEFBUTTON2. Only an explicit Yes starts the signed installer.
        if message(&prompt, 0x104) == 6 {
            update.download_and_install(|_, _| {}, || {}).await?;
        }
    }
    Ok(())
}

pub fn launch() -> io::Result<()> {
    let sustained = env::args().any(|arg| arg == "--sustained-test");
    let grid = sustained || env::args().any(|arg| arg == "--grid-test");
    let test = grid || env::args().any(|arg| arg == "--drive-test");
    let mut url = tauri::Url::parse(&format!("{ORIGIN}/play")).unwrap();
    if sustained {
        url.set_query(Some("profile&perf=1&track=silverstone_2024&gridTest&sustainTest"));
    } else if grid {
        url.set_query(Some("profile&perf=1&track=silverstone_2024&gridTest"));
    } else if test {
        url.set_query(Some("profile&perf=1&track=nurburgring_gp_2016"));
    } else if env::args().any(|arg| arg == "--webgl") {
        url.set_query(Some("renderer=webgl"));
    }
    if test && env::args().any(|arg| arg == "--ultra") {
        url.query_pairs_mut().append_pair("qualityTest", "ultra");
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("CursorRacing")
                .inner_size(1280.0, 720.0)
                .min_inner_size(800.0, 450.0)
                .center()
                .on_navigation(|url| url.origin().ascii_serialization() == ORIGIN)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .initialization_script(include_str!("diagnostics.js"));
            if grid {
                window = window.inner_size(1920.0, 1080.0).fullscreen(true);
            }
            if test {
                let profile = env::temp_dir().join(format!("cr-drive-{}", std::process::id()));
                window = window.data_directory(profile)
                    .on_document_title_changed(|window, title| {
                        if title.starts_with("PASS ") || title.starts_with("FAIL ") || title.starts_with("Testing ") {
                            let _ = window.set_title(&title);
                        }
                    })
                    .initialization_script(include_str!("drive-test.js"));
            }
            window.build()?;
            if !test && option_env!("CR_UPDATE_URL").is_some() {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if check_update(handle).await.is_err() {
                        message("Update unavailable. You can continue playing this version.", 0x40);
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .map_err(io::Error::other)
}
