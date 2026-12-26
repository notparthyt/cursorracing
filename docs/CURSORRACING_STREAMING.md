# CursorRacing asset streaming and simulation

Web production builds remove the cleared model GLBs listed in
`src/lib/generated/model-streams.json` from the static export. The shared
glTF loader requests them on demand. The manifest pins GitHub LFS media or
ordinary Git files to a commit. Native builds set
`NEXT_PUBLIC_CURSORRACING_LOCAL=1` and retain local models for offline use.
Development also loads local files.

The existing Meshopt decoder runs in a worker pool when available. Circuit
compression preserves the designated physics meshes and checks their vertices.
The service worker caches complete, versioned model responses and applies its
existing storage budget. A circuit must be downloaded once before it can be
used offline.

## Cloudflare R2

The R2 reader is in `cloudflare/cursorracing-assets`. It serves content-addressed
GLBs, with optional Brotli and gzip variants and original-file range requests.
R2 must be enabled on the Cloudflare account before creating the bucket.
The account used during development reported that R2 was disabled, so the
published configuration continues to use the pinned GitHub fallback.

After enabling R2, use the project's Wrangler installation from the repo root.

```sh
npx wrangler r2 bucket create cursorracing-assets
node scripts/assets/upload-model-streams.mjs
node scripts/assets/upload-model-streams.mjs --upload
npx wrangler deploy --config cloudflare/cursorracing-assets/wrangler.jsonc
```

The dry run checks local files against their manifest hashes and skips assets
without packaging clearance. Uploading creates the original and smaller
compressed variants. Set `NEXT_PUBLIC_CURSORRACING_ASSET_ORIGIN` in the
Vercel build environment to the deployed worker origin, and set the GitHub
repository variable `CURSORRACING_ASSET_ORIGIN` to the same origin for Pages.
Rebuild both sites after uploading. Keep the value empty to use GitHub media.

## Rendering and physics

Three.js uses WebGPU for Ultra on supported desktop browsers and falls back
to WebGL 2 when unavailable. The existing WebGL path remains the default for
the other quality presets. Rendering and simulation remain separate.

The Rust WebAssembly module implements the ride-height aerodynamic map
interpolation used by the vehicle solver. It is embedded in the simulation
worker, so it needs no additional download. The worker compares the equivalent
JavaScript and WASM implementations once and uses WASM only when it is
measurably faster. The full vehicle solver remains TypeScript.

```sh
npm run test:aero-wasm
npm run race:headless -- --track interlagos_f1_2023 --car f12026-car --laps 1 --cars 2 --no-learn
```

To rebuild the embedded module, provide a Rust compiler with the
`wasm32-unknown-unknown` target and run `npm run physics:wasm`. Set `RUSTC`
to the compiler path if it is not on PATH.
