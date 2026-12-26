# Online Windows launcher

`windows-rust/online-launcher.rs` opens the deployed game at
`https://cursorracing.vercel.app/play` in a Chrome or Edge app window. It uses
the existing CursorRacing browser profile to retain settings. The game and its
assets load from the site, so new deployments become available on the next
launch or reload. Internet access is required. The offline packed executable
remains a separate build.

Compile with the Windows Rust toolchain using
`rustc --edition=2021 -C opt-level=3 -C lto=fat -C strip=symbols windows-rust/online-launcher.rs -o CursorRacing.exe`.

An older packed executable cannot gain launcher behavior from a website
deployment. Install the online launcher once to receive subsequent site updates.
