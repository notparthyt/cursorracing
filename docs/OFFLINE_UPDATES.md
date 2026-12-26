# Offline Windows updates

CursorRacing.exe is a small desktop updater. It downloads the signed Rust game
once to %LOCALAPPDATA%\CursorRacing\versions and starts it locally. Later
launches check the website for a signed manifest and reuse unchanged chunks from
the previous game. The previous version remains installed. Without a connection,
the latest installed game launches offline. Multiplayer requires internet.

The updater verifies Ed25519 signatures, individual chunk hashes and the complete
executable hash. The signing key is kept outside Git. The public key is in
desktop-updater/update-key.pub.

## Publishing a release

Build the packed Rust game first. From desktop-updater, using Go 1.26 or later,

```powershell
go test ./...
$pub = (Get-Content update-key.pub -Raw).Trim()
go build -trimpath -ldflags "-s -w -X main.publicKey=$pub" -o CursorRacing.exe .
go run . pack -exe PATH_TO_RUST_GAME -out OUTPUT_DIRECTORY -base HTTPS_RELEASE_DOWNLOAD_URL -key PRIVATE_KEY_FILE -version NEXT_INTEGER
```

Upload the part-*.bin files to a GitHub release at the base URL. The host must
support HTTP byte ranges. After verifying all parts are public, copy windows.json
to public/updates/windows.json and deploy the site. Publish the small updater as
CursorRacing.exe. Use a strictly increasing integer for each release. Keep the
private key out of Git, logs, release assets and client builds.

On first use, the updater downloads the full game. To reuse an existing packed
game, run CursorRacing.exe -seed "C:\path\to\old\CursorRacing.exe".
Only chunks matching the signed manifest are reused. Use -offline to skip the
update check. The updater needs enough space for the new and previous versions.

The manifest does not update itself on ordinary website deployments. Each desktop
release must be packed, signed, uploaded and published using the steps above.

## Windows setup

The graphical installer opens on first launch and lets the player select a
folder on any writable drive. Existing installations in the default location
are offered for migration. The optional removal checkbox deletes only game
executables whose copies have been verified. Run `CursorRacing.exe -configure`
to change the folder later. Keep the updater itself wherever convenient.

Build the GUI executable with `-ldflags "-s -w -H windowsgui -X main.publicKey=$pub"`.
The small settings file remains in Local AppData even when the game is on
another drive.
