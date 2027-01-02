#![cfg_attr(not(test), windows_subsystem = "windows")]

use std::env;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::os::windows::io::{AsRawHandle, AsRawSocket};
#[cfg(not(feature = "desktop"))]
use std::path::PathBuf;
#[cfg(not(feature = "desktop"))]
use std::process::Command;
#[cfg(feature = "desktop")]
mod desktop;
mod cache;
use std::thread;
use std::time::Duration;

const ADDRESS: &str = "127.0.0.1:48731";
const ORIGIN: &str = "http://127.0.0.1:48731";
struct Asset {
    name: &'static str,
    start: u64,
    size: u64,
    etag: &'static str,
}
include!(env!("CR_ASSET_INDEX"));

fn asset(path: &str) -> Option<&'static Asset> {
    let name = path.split('?').next()?.strip_prefix('/')?.trim_end_matches('/');
    let name = if name.is_empty() { "play" } else { name };
    let find = |s: &str| FILES.binary_search_by_key(&s, |a| a.name).ok().map(|i| &FILES[i]);
    find(name).or_else(|| find(&format!("{name}.html")))
}

fn mime(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "webmanifest" => "application/manifest+json",
        "wasm" => "application/wasm",
        "glb" => "model/gltf-binary",
        "woff2" => "font/woff2",
        "webp" => "image/webp",
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "ico" => "image/x-icon",
        "wav" => "audio/wav",
        "bin" => "application/octet-stream",
        _ => "text/plain; charset=utf-8",
    }
}

// Single byte ranges, with an exclusive upper bound internally.
fn byte_range(value: &str, size: u64) -> Option<(u64, u64)> {
    let (left, right) = value.strip_prefix("bytes=")?.split_once('-')?;
    let (start,end) = if left.is_empty() {
        (size.saturating_sub(right.parse().ok()?),size)
    } else {
        let start = left.parse().ok()?;
        let end = if right.is_empty() { size } else { size.min(right.parse::<u64>().ok()?.saturating_add(1)) };
        (start,end)
    };
    (start < end).then_some((start,end))
}

fn empty(stream: &mut TcpStream, status: &str) -> io::Result<()> {
    write!(stream, "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
}

fn response_security_headers() -> String {
    format!("Cache-Control: private, no-cache\r\n\
        Cross-Origin-Opener-Policy: same-origin\r\nCross-Origin-Embedder-Policy: require-corp\r\n\
        Cross-Origin-Resource-Policy: same-origin\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n\
        Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; \
        style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: data:; \
        worker-src 'self' blob:; connect-src 'self' blob: data: wss://0.peerjs.com {CONNECT}; \
        object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\n")
}

#[link(name="mswsock")]
extern "system" {
    fn TransmitFile(socket: usize, file: *mut std::ffi::c_void, bytes: u32, chunk: u32,
        overlapped: *mut std::ffi::c_void, buffers: *mut std::ffi::c_void, flags: u32) -> i32;
}

fn serve(mut stream: TcpStream, file: &mut File, base: u64) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(4)))?;
    stream.set_write_timeout(Some(Duration::from_secs(20)))?;
    stream.set_nodelay(true)?;
    let mut input = BufReader::new(&stream).take(16384);
    let mut header = String::new();
    loop {
        if input.read_line(&mut header)? == 0 { return Ok(()); }
        if header.ends_with("\r\n\r\n") { break; }
    }
    let mut lines = header.lines();
    let mut request = lines.next().unwrap_or_default().split_ascii_whitespace();
    let method = request.next().unwrap_or_default();
    if !matches!(method, "GET" | "HEAD") { return empty(&mut stream, "405 Method Not Allowed"); }
    let path = request.next().unwrap_or_default();
    let mut host = false;
    let mut range = None;
    let mut validator = None;
    for line in lines.filter(|s| !s.is_empty()) {
        let Some((key, value)) = line.split_once(':') else { return empty(&mut stream,"400 Bad Request"); };
        let value = value.trim();
        match key.to_ascii_lowercase().as_str() {
            "host" if host || value != ADDRESS => return empty(&mut stream, "403 Forbidden"),
            "host" => host = true,
            "origin" if value != ORIGIN => return empty(&mut stream, "403 Forbidden"),
            "sec-fetch-site" if !matches!(value,"same-origin"|"none") => return empty(&mut stream, "403 Forbidden"),
            "if-none-match" => validator = Some(value),
            "range" => range = Some(value),
            _ => {}
        }
    }
    if !host { return empty(&mut stream, "403 Forbidden"); }
    if path == "/runtime/stats" {
        let body = cache::stats();
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nCross-Origin-Resource-Policy: same-origin\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len())?;
        if method == "GET" { stream.write_all(body.as_bytes())?; }
        return Ok(());
    }
    let Some(a) = asset(path) else { return empty(&mut stream, "404 Not Found"); };
    let etag = format!("\"{}\"",a.etag);
    if validator == Some(etag.as_str()) {
        // A 304 must refresh security headers too. Otherwise WebView2 can keep the old
        // stricter CSP from its cached response and still block the Basis worker's eval.
        return write!(stream, "HTTP/1.1 304 Not Modified\r\nETag: {etag}\r\n{}Connection: close\r\n\r\n",
            response_security_headers());
    }
    let mut status = "200 OK".to_owned();
    let (start,end) = if let Some(value) = range {
        let Some((from,to)) = byte_range(value,a.size) else {
            return write!(stream, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",a.size);
        };
        status = format!("206 Partial Content\r\nContent-Range: bytes {from}-{}/{}",to-1,a.size);
        (from,to)
    } else { (0,a.size) };
    // The desktop app is served from a stable loopback origin across executable updates. Even Next's static chunk
    // names can remain unchanged when a shared chunk changes, so immutable browser caching can pair old JS with the
    // new embedded payload. Revalidate every response against this executable before reuse. Large GLBs still use
    // ETags and byte ranges, so unchanged assets avoid a full transfer and can be read efficiently from disk.
    let headers = format!("HTTP/1.1 {status}\r\nContent-Type: {}\r\nContent-Length: {}\r\n\
        {}ETag: {etag}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n",
        mime(a.name),end-start,response_security_headers());
    stream.write_all(headers.as_bytes())?;
    if method == "HEAD" { return Ok(()); }
    if range.is_none() && a.size < 65536 {
        let bytes = cache::read(a, file, base)?;
        return stream.write_all(&bytes);
    }
    file.seek(SeekFrom::Start(base + a.start + start))?;
    let count = end-start;
    // Never pass zero (WinSock interprets that as the entire rest of the EXE).
    if (65536..=0x7fff_fffe).contains(&count) {
        // Synchronous transfer from this worker's private file cursor. Both
        // handles live through the call, with no OVERLAPPED or extra buffers.
        let sent = unsafe {
            TransmitFile(stream.as_raw_socket() as usize, file.as_raw_handle(), count as u32,
                0, std::ptr::null_mut(), std::ptr::null_mut(), 0)
        };
        if sent == 0 { return Err(io::Error::last_os_error()); }
    } else {
        io::copy(&mut file.take(count), &mut stream)?;
    }
    Ok(())
}

#[cfg(not(feature = "desktop"))]
fn launch() -> io::Result<()> {
    let data = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or(io::ErrorKind::NotFound)?);
    for (vendor,browser) in [("Google\\Chrome","chrome"),("Microsoft\\Edge","msedge")] {
        for key in ["ProgramFiles","ProgramFiles(x86)","LOCALAPPDATA"] {
            let Some(root) = env::var_os(key).map(PathBuf::from) else { continue; };
            if !root.is_absolute() { continue; }
            let exe = root.join(vendor).join("Application").join(format!("{browser}.exe"));
            if !exe.is_file() { continue; }
            let profile = data.join("CursorRacing").join(browser).join("profile");
            let child = Command::new(exe)
                .arg(format!("--app={ORIGIN}/play"))
                .arg(format!("--user-data-dir={}",profile.display()))
                .args(["--no-first-run","--no-default-browser-check","--disable-background-mode"])
                .env_remove("BATON_TURN_SECRET").spawn();
            if let Ok(mut process) = child { process.wait()?; return Ok(()); }
        }
    }
    Err(io::Error::other("CursorRacing needs Chrome or Edge installed."))
}

fn run() -> io::Result<()> {
    let exe = env::current_exe()?;
    let base = exe.metadata()?.len().checked_sub(PAYLOAD).ok_or(io::ErrorKind::InvalidData)?;
    let listener = TcpListener::bind(ADDRESS)?;
    // Separate file cursors avoid shared seek locks. Bound the worker count.
    for _ in 0..8 {
        let socket = listener.try_clone()?;
        let mut file = File::open(&exe)?;
        thread::Builder::new().spawn(move || {
            for stream in socket.incoming().flatten() {
                let _ = serve(stream, &mut file, base);
            }
        })?;
    }
    if env::args().any(|s| s == "--no-browser") { loop { thread::park(); } }
    #[cfg(feature = "desktop")]
    return desktop::launch();
    #[cfg(not(feature = "desktop"))]
    launch()
}

fn main() {
    if let Err(error) = run() {
        if !env::args().any(|s| s == "--no-browser") {
            #[link(name="user32")]
            extern "system" { fn MessageBoxW(parent: usize, text: *const u16, title: *const u16, flags: u32) -> i32; }
            let title: Vec<_> = "CursorRacing\0".encode_utf16().collect();
            let text: Vec<_> = format!("Cannot launch CursorRacing. Close other copies and retry.\n{error}\0").encode_utf16().collect();
            // Both strings are UTF-16, NUL terminated, and live until this synchronous call returns.
            unsafe { MessageBoxW(0,text.as_ptr(),title.as_ptr(),16); }
        }
        std::process::exit(1);
    }
}

#[test]
fn only_indexed_assets() {
    assert_eq!(asset("/play?test=1").unwrap().name,"play.html");
    for path in ["/.env","/../play","/%2e%2e/play","/api","/C:/Windows","/play.html.map"] {
        assert!(asset(path).is_none());
    }
    assert_eq!(FILES.last().unwrap().start + FILES.last().unwrap().size, PAYLOAD);
}

#[test]
fn range_bounds() {
    assert_eq!(byte_range("bytes=2-4",10),Some((2,5)));
    assert_eq!(byte_range("bytes=-4",10),Some((6,10)));
    assert_eq!(byte_range("bytes=8-",10),Some((8,10)));
    assert_eq!(byte_range("bytes=0-18446744073709551615",10),Some((0,10)));
    for range in ["bytes=10-","bytes=6-2","bytes=-0","bytes=1-2,4-6","bytes=-"] {
        assert!(byte_range(range,10).is_none());
    }
}
