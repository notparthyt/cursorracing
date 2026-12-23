# CursorRacing 2026.12.23

## What's new

- Fixed the F1 career startup crash. The career path now stops at the F1 yearly self-link instead of looping. Starting the career still begins with the preseason seat test, and the season settings offer 2023–2027 calendars.
- Set up floodlighting for the supported night layouts in Bahrain, Abu Dhabi, Jeddah, Las Vegas, Singapore 2023 and Yas Marina. The GLB check resolved lamp fixtures from every listed model.
- Ultra draws at the selected render resolution. Temporal upscaling and frame-to-frame detail reconstruction are off, and the HUD telemetry reports that state. The RTX 3050 check ran at 1280×720 with no page errors; the short sample measured 32 FPS and 40 ms p95.
- The normal Tauri desktop package passed the 12-second drive check at 1280×720, averaging 70 FPS with 13.4 ms p95.
- The packages include 46 circuits with recorded modification and redistribution clearance. `singapore_2020`, `zandvoort_euroracers`, `baku_f1_2022`, `madrid_2026` and `monza_f1_2023` are excluded until their clearance is recorded. The blocked asset prefixes are `cars/liana/`, `cars/ka100/` and `cars/lc-lmdh/audio/`.
- Accepted lap-board records can be forwarded by the Worker to Discord after `DISCORD_LEADERBOARD_WEBHOOK` is installed as a Worker secret. Fastest laps are currently wired. Most-overtakes and P11-to-P1 notices still need verified race event sources. The webhook shared in chat must be rotated before this secret is configured; it is not included in these files.

## Build files

The local package hashes are in `SHA256SUMS.txt`.

| File | Size | SHA-256 | Notes |
| --- | ---: | --- | --- |
| `CursorRacing-Desktop.exe` | 2,183,495,824 bytes | `C51C4704900C9BF6F0F753B980E1CCFE86380CCB4B7E1E77E823D738EE24DAAD` | Tauri desktop shell; release download is split into parts |
| `CursorRacing-Rust.exe` | 2,171,724,432 bytes | `9015156773F3D151890C33BE30B587C2E0CAB7697687EF537AFBF27FE5F61C5C` | Rust loopback host; release download is split into parts |
| `CursorRacing-unsigned.apk` | 2,145,038,190 bytes | `C459288473D012EED54B62BFCE87C11F98CB405E10C3D173BCA50BEF38AAD16B` | Offline Android package; unsigned |

The two Windows executables exceed GitHub's 2 GiB per-file release asset limit, so their release downloads are numbered parts. Download every part for an executable and run `join-large-assets.ps1` from the same folder to assemble and hash it. The APK fits the release asset limit and is uploaded as a single file. No signing key was used.

## Worker setup

The Pages build points to the existing `https://librecorsa.org/api` service. This branch contains the Discord forwarding code and CORS allowance for `https://notparthyt.github.io`, but the CursorRacing Pages workflow does not deploy the production Worker. Its normal deployment builds and publishes the full `librecorsa.org` asset set, so deploying the Worker from this branch would replace that site. Add this branch's Worker changes to the normal production Worker release, rotate the exposed webhook, then run:

```powershell
npx wrangler secret put DISCORD_LEADERBOARD_WEBHOOK
```

The Worker keeps the value server-side and rate-limits forwards to 12 per address per minute.
