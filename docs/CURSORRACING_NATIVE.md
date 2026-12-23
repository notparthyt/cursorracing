# CursorRacing local packages and multiplayer

## Embedded Windows desktop

Open `CursorRacing-Desktop.exe` on Windows x64 with WebView2 installed. Close any other CursorRacing host using port 48731 first. The WebView2 profile is separate from the Chrome and Edge app profiles. Press F9 to toggle frame intervals, drawing size, renderer resource counts, simulation placement and Rust cache counters. The frame rate measures animation callbacks. Renderer counters describe the most recent render and the cache reports reserved bytes. Neither measures total GPU memory.

The Tauri 2 window loads the existing Next.js static export through the Rust server below. Only the game origin can navigate the main window. No frontend shell or filesystem permissions are required. The server serves a read-only `/runtime/stats` endpoint and shares full reads below 64 KiB through a 4 MiB LRU. Eviction releases the cache reference while active responses retain their bytes. Range requests and large assets bypass it. Three.js retains ownership of scene resources. The game uses its existing simulation worker, WebGL 2 and Ultra WebGPU path with renderer recovery. Ultra renders at the selected resolution with MSAA; it does not use temporal AA, temporal upscaling or adaptive resolution drops. Launch with `--webgl` to force WebGL.

Use the rebuild environment below plus Cargo on PATH. These commands use the project-local toolchain on E. The final packaging step appends the assets, so run the packaged executable for development too. Add `--dev` to the desktop build for a debug shell.

```powershell
. E:/CursorRacing/env.ps1
$env:Path = "E:/CursorRacing/tools/rust/bin;$env:Path"
$env:CARGO_HOME = 'E:/CursorRacing/cache/cargo'
$env:CARGO_TARGET_DIR = 'E:/CursorRacing/cache/desktop'
$env:NODE_OPTIONS = '--max-old-space-size=8192'
node scripts/site/build-cursorracing-local.mjs
node windows-rust/build.mjs artifacts/native-game E:/CursorRacing/packages/CursorRacing-Desktop.exe --desktop
node windows-rust/smoke.mjs artifacts/native-game E:/CursorRacing/packages/CursorRacing-Desktop.exe
./windows-rust/verify-desktop.ps1 E:/CursorRacing/packages/CursorRacing-Desktop.exe
./windows-rust/verify-desktop.ps1 E:/CursorRacing/packages/CursorRacing-Desktop.exe -FullGrid
./windows-rust/verify-desktop.ps1 E:/CursorRacing/packages/CursorRacing-Desktop.exe -Ultra
node_modules/.bin/tsx.cmd scripts/verify/verify-worker-race.ts silverstone_2024 amg-gt3 clear --full-grid
```

The desktop tests use temporary WebView2 profiles. The full grid test enters Race AI on Silverstone with 21 opponents. The worker test separately compares a 45-second simulated race against the main-thread implementation.

### Desktop verification on 2026-12-22

The unsigned local desktop build was 1,593,845,586 bytes, SHA-256 `93834A9615CFA0418F06953A1F33BA422987B27CC23113F7A8B7BC52DDBC60FB`. The running server matched all 349 staged file digests and served ranges for 39 models. The concurrency check saw one miss and five hits for six requests to the circuit index. The desktop driving runs recorded zero small-file cache hits during initial loading.

The same Chrome harness (`verify.mjs --all`) ran Medium Nürburgring GP practice at 1280×720 against both packages. The original Rust host reached Drive in 21.0 seconds and the desktop package in server-only mode took 22.9 seconds. Both averaged 73 FPS with 13.4 ms p95 frame intervals. Each reported zero page errors.

Each embedded sample covered 12 seconds of acceleration, braking and coasting on the RTX 3050. Times start at page navigation. The race time includes the grid sequence through lights out. These are short samples with a fresh profile and automatic quality disabled.

| Session | Drawing size | Backend | Start | Average FPS | p95 interval |
| --- | --- | --- | ---: | ---: | ---: |
| Nürburgring GP solo Medium | 1280×720 | WebGL 2 | 24.1 s | 70 | 13.4 ms |
| Nürburgring GP solo Ultra | 1280×720 | WebGPU | 57.2 s | 61 | 26.7 ms |
| Silverstone Medium, 22 cars | 1920×1080 | WebGL 2 | 27.9 s | 20 | 93.3 ms |

The 1080p grid fell short of 120 FPS. A separate Silverstone GT3 worker test matched the main-thread race report over 45 simulated seconds with 21 opponents. The Nürburgring GP GT3 check failed its validated-plan prerequisite. Its local metadata lacks that approval. This build uses the existing renderer and session resource lifecycles. Long-session memory growth and GPU recovery still need dedicated runs.

### Update configuration

Local builds omit the feed. A release build needs a bumped Cargo package version, a build-time `CR_UPDATE_URL` pointing to a Tauri HTTPS update manifest and `CR_UPDATE_PUBLIC_KEY` containing the corresponding public verification key. Supply a Tauri updater-compatible Windows installer containing the packed game, with a version-bound signature and HTTPS download URL. Keep signing material on the release service. Rust checks in the background, asks before installation and uses the updater plugin to verify the download. The external feed, installer, signature verification against a real release and upgrade path still need release testing. The EOF restriction below applies to the inner executable.

## What runs where

Both Windows packages and the unsigned APK include the same 46 local circuits whose manifest records explicit modification/conversion and redistribution clearance. The package build fails if a cleared circuit is missing its model or physics data. It excludes five uncleared circuits and the blocked asset prefixes recorded in `scripts/site/asset-clearance.json`. The source checkout keeps those assets; they are not staged into CursorRacing packages. The full catalog may reference circuits that are not in the local package. Hosted music and sound banks are absent. The packaged game skips unavailable bank probes and can use the local engine samples.

## CursorRacing 2026-12-23 build

- Fixed F1 career startup: the yearly F1 series points to itself, so the path display now stops when it reaches a previously visited series. The existing preseason seat test remains the first step. The season settings expose the 2023–2027 calendars.
- Added circuit-specific night fixture setups for Bahrain, Abu Dhabi, Jeddah, Las Vegas, Singapore 2023 and Yas Marina. The night-light verifier resolved fixture meshes from each actual GLB: Abu Dhabi 441, Bahrain 1515, Jeddah 1200 in each checked layout, Las Vegas 882/878, Singapore 2023 one group. The venue still caps local spotlights at 12 per scene.
- Ultra keeps the selected render resolution and MSAA. It does not use temporal AA, temporal upscaling or frame-to-frame detail reconstruction. The Ultra graphics report now says temporal reconstruction is off.
- The Pages build uses the existing online API at `https://librecorsa.org/api`. Accepted lap-board records can be forwarded to Discord by the Worker when `DISCORD_LEADERBOARD_WEBHOOK` is configured as a Worker secret. Only verified fastest laps are currently sent; overtakes and P11-to-P1 race results still need their own event sources. Rotate the webhook that was posted in chat before configuring this secret. Do not put it in `.env`, a build variable, a client bundle, or Git.
- Uncleared tracks and the blocked car asset prefixes remain in the source checkout but are absent from packages. The Android package remains unsigned.

The files under `E:\CursorRacing\packages` are the locally built release packages. GitHub limits each release asset to under 2 GiB, so larger binaries are published as numbered parts with a PowerShell join script and checksum file. [GitHub's release asset limits](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases) are the reason for the split.

To enable Discord posts, after rotating the exposed webhook, run `npx wrangler secret put DISCORD_LEADERBOARD_WEBHOOK` in the normal Cloudflare deployment environment. The Worker code is in this branch, but the CursorRacing Pages workflow does not deploy the production `librecorsa.org` Worker; deploying the production Worker from this branch would also replace its static asset set. Apply the Worker change through its normal deployment workflow after that deployment is updated to include this code. The webhook stays disabled until then.

**Windows browser host** (`CursorRacing-Rust.exe`) starts a dedicated Chrome or Edge app window with a separate local profile. Both Windows hosts bind `http://127.0.0.1:48731/play` before opening the window. Close the window to exit. Each worker reads from its own file cursor. Large responses use Windows TransmitFile. No unpacking or startup scan of 1.58 GB is needed. Large GLBs skip HTTP disk caching. Hashed scripts use immutable caching and other resources get content-based validators. The packaged game skips service worker precaching.

**Android** uses an offline Java WebView and APK assets, with a private HTTPS origin, no network permission, no file or content URL access and no JavaScript bridge. The unsigned build cannot be installed until signed with an authorized key. It requires Android 8 or newer, OpenGL ES 3 and a WebView with working WebGL 2. Test GPU compatibility, audio unlock, touch, pause/resume, memory pressure and sustained frame time on real devices before distribution. No emulator or device result is claimed.

Three.js and the simulation still run in the browser runtime, using the existing WebGL/WebGPU paths and worker support. Rust handles Windows startup and asset delivery. An embedded WebView2 bridge via Tauri or C# could give finer window and lifecycle control but would still use web rendering. A native GPU renderer would require porting the materials, shaders, scene management, HUD and input. The measured cost of a shell alone does not justify such a port. Keyboard and gamepads use browser APIs. The old launcher update, converter, remote steering and force feedback services are outside this wrapper.

## Running the multiplayer checks

Use Node with the project's existing dependencies and an installed Chrome. The live check consumes relay traffic. Keep the shared secret on a trusted machine. For local testing point the last command at a private environment file with BATON_PROJECT and BATON_TURN_SECRET. BATON_HOST defaults to global.turn.getbaton.io and can be set to the dashboard hostname for a regional project. Never put these values in NEXT_PUBLIC variables.

```powershell
node --import tsx scripts/verify/verify-room-server.ts
node --import tsx scripts/verify/browser-room.mjs
node --import tsx scripts/verify/browser-room.mjs --baton .env
```

The two Chrome clients use separate storage partitions and the production multiplayer manager, production room logic and a loopback adapter for Worker sockets and storage. Direct mode provides no external ICE servers. The live check requires relay-only ICE, reads both ends of the selected candidate pair from browser stats and exchanges encoded car states. A connected socket or a gathered relay candidate alone does not pass. Both tests passed on the same PC. They do not exercise cross-ISP matchups, long sessions, a production Worker, Android multiplayer or every fallback transport.

## Enabling remote rooms

Baton supplies TURN transport. CursorRacing still needs a reachable HTTPS/WSS room server to introduce players and sign temporary credentials. See [Baton's quickstart](https://www.getbaton.io/docs) and [credential format](https://www.getbaton.io/docs/credentials). The Worker signs one-hour credentials locally with Web Crypto and returns them in accepted room welcome messages. There is no public credential endpoint. The existing Cloudflare TURN configuration is supported when Baton is absent.

For a hosted build, configure the existing Worker with its ROOMS binding, ONLINE_ROOMS enabled, the correct project, the shared secret in the Worker secret store, and the relay hostname if regional. Restrict allowed origins to intended clients including the exact Windows origin above. Before public use, enforce room creation and join quotas, access controls and relay spending limits. An origin check alone cannot authenticate players. Check credential renewal for new connections in rooms older than one hour. Use the HTTPS API base including its API path as CURSORRACING_ROOM_API **before exporting**. The build then permits only the specified API and matching socket origin in addition to the PeerJS broker. Verify deployment from two independent networks. No room API was provided or deployed here. The current Windows build uses PeerJS pairing and direct connections by default. Android remains offline.

## Rebuild

From the repository root with Node, installed project dependencies, Rust for x64 MSVC, a Windows linker and SDK, PowerShell 7, JDK 17 and the Android SDK (platform 36, build tools 35.0.0). On the test machine the tool setup is local to E and the PowerShell process.

```powershell
. E:/CursorRacing/env.ps1
$env:RUSTC = 'E:/CursorRacing/tools/rust/bin/rustc.exe'
$env:NODE_OPTIONS = '--max-old-space-size=8192'
node scripts/site/build-cursorracing-local.mjs
node windows-rust/build.mjs artifacts/native-game E:/CursorRacing/packages/CursorRacing-Rust.exe
node windows-rust/build.mjs artifacts/native-game E:/CursorRacing/packages/CursorRacing-Desktop.exe --desktop
node windows-rust/smoke.mjs artifacts/native-game E:/CursorRacing/packages/CursorRacing-Rust.exe
node windows-rust/verify.mjs E:/CursorRacing/packages/CursorRacing-Rust.exe --all
./android-local/build.ps1 -Destination E:/CursorRacing/packages/CursorRacing-unsigned.apk
```

Set CR_QUALITY to low, medium, high or ultra for the driving check. Close running copies first. Tests start the EXE with --no-browser and drive its actual game via Chrome. They do not automate the normal dedicated profile. Keep previous exports outside the stage to avoid mixing versioned chunks.

## Measurements from the Windows package

Chrome 159 headless on Windows x64, RTX 3050, 12 logical processors, 16 GB RAM, 1280 × 720 at 100% render scale, automatic quality off. Each test used a fresh browser profile, the same clear midday Nürburgring grid and RB22, accelerated for 5.2 seconds and then braked. All four runs reached driving with no browser errors or missing resources and stayed on asphalt. These are short, single-client tests. Shader compilation, GPU cache state and background tasks can affect them. They are not estimates for a full grid or a phone.

| Preset | Drive ready | Game drive window FPS | 95th percentile frame | CPU work median / P95 | GPU median / P95 | JS heap sample |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Low WebGL | 9.9 s | 71 | 13.4 ms | 4.0 / 5.1 ms | 3.9 / 6.7 ms | 483 MB |
| Medium WebGL | 23.8 s | 68 | 13.4 ms | 4.5 / 6.7 ms | 6.7 / 9.3 ms | 393 MB |
| High WebGL | 23.8 s | 68 | 13.4 ms | 5.4 / 7.9 ms | 7.4 / 9.6 ms | 554 MB |
| Ultra WebGPU | 47.1 s | 59 | 26.7 ms | 11.9 / 16.6 ms | 6.9 / 10.3 ms | 589 MB |

Drive readiness starts at navigation and includes opening Drive from the menu. The table uses the first drive row of the in-game performance report. It includes launch hitches. Peak frame times ranged from 227 to 493 ms. The verification script also records browser animation callbacks over a different interval. Heap samples depend on collection timing. Ultra startup and frame pacing still need work. The sky now builds its jitter texture from the local rank map instead of attempting to download it at runtime.

For asset delivery the earlier three-circuit Go test host served its first page in 92 ms, consumed 0.156 CPU seconds during startup and six GP reads, and used 33.4 MiB of working set. The first buffered Rust version served its first page in 60 ms and used 0.109 CPU seconds and 12.7 MiB. The final Rust host with all local circuits served its first page in 48–59 ms and used 0.016–0.031 CPU seconds and about 10.3 MiB over those four runs. The Rust host itself occupies 415,744 bytes. The browser, GPU memory and OS file cache are separate. The different content revisions and run order make this a directional comparison. The initial Go and Rust driving runs both recorded 72 FPS at Medium before the grid and terrain changes. There is no demonstrated FPS gain from changing the host.

## Release boundary

The 2026-12-23 build staged 46 explicitly cleared track/model pairs into a 371-file static game and embedded 378 payload assets. TypeScript and the GitHub Pages export passed. The Rust packaging step ran three unit checks, all passing. The packaged F1 preseason flow reached its seat test and showed the 2023–2027 season buttons with no browser errors. The Tauri desktop drive check passed at 1280×720, averaging 70 FPS with 13.4 ms p95. The Rust Ultra check reached Drive on WebGPU with no browser errors; the short 1280×720 sample measured 32 FPS with 40 ms p95 and 54.7 s drive readiness. The Ultra HUD reported temporal reconstruction off. The unsigned APK passed zip alignment and its offline permission check.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| CursorRacing-Desktop.exe | 2,183,495,824 | `C51C4704900C9BF6F0F753B980E1CCFE86380CCB4B7E1E77E823D738EE24DAAD` |
| CursorRacing-Rust.exe | 2,171,724,432 | `9015156773F3D151890C33BE30B587C2E0CAB7697687EF537AFBF27FE5F61C5C` |
| CursorRacing-unsigned.apk | 2,145,038,190 | `C459288473D012EED54B62BFCE87C11F98CB405E10C3D173BCA50BEF38AAD16B` |

The desktop and Rust executables exceed GitHub's per-file release limit and are published as numbered parts with a PowerShell join script. The APK is under the limit by about 2.4 MB and is unsigned. Windows locates the Rust payload relative to EOF, so adding an Authenticode signature or any other trailer requires adjusting the offset scheme and retesting before signing.
