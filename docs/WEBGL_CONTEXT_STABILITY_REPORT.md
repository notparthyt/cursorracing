# WebGL Context Stability Report

## Status

**Root cause of `GL_OUT_OF_MEMORY` / WebGL context loss: not identified.**

The prior browser history recorded HMR worker import failures, GLTF blob-texture load failures and context loss. Their
causal relationship is unproven. No repeated race/session stability result is available, so this report does not claim
the problem is fixed or that production is stable.

## Confirmed source findings and fixes

- Three.js r187 `GLTFLoader` makes an object URL for an embedded `bufferView` image. Its success path revokes that URL;
  its image-request failure path logs/rejects without revoking it. `createGltfLoader()` now uses a `LoadingManager` error
  callback to revoke failed `blob:` URLs. The manager error callback was exercised with a synthetic blob URL; an
  end-to-end failed GLTF image request was not run in a browser.
- Track-load generations previously changed only when another GLB load started. Drive-session teardown did not
  invalidate the pending load. The session now invalidates it, and late roots/scenery are disposed rather than attached
  or passed to callbacks. Already-issued network requests are not aborted.
- Main renderer teardown calls Three.js `WebGLRenderer.dispose()`. It cleans renderer-owned internal state; it is not
  evidence that every scene-owned object was explicitly disposed. The app no longer forces context loss during
  teardown. Whether contexts themselves accumulate across cycles is unknown.
- The simulation worker is terminated through `SimHost.dispose()`. The Meshopt decoder and opponent LOD workers have
  idle termination; the LOD worker also fails pending jobs on worker error. Neither has a module-level HMR dispose hook.
- KTX2 loading uses acquire/release accounting and disposes its worker pool on the last release. The track load releases
  in `finally`; the KTX2 textures release their transcoded CPU mip data after upload.

## HMR, workers and asset failures

The app's module workers are the simulation worker and the opponent simplification worker. Simulation-worker teardown
is explicit. The LOD worker is shared at module scope and shuts down 15 seconds after its final job. The Meshopt decoder
also idles out after 15 seconds; its temporary worker blob URL is revoked after worker creation.

The installed Next.js documentation says Fast Refresh can rerun effects during development updates; this session's
effect cleanup calls `DriveSession.dispose()`, which now also invalidates track loads. The `dev` script uses `next dev`,
and the installed Next.js documentation identifies Turbopack as the default bundler. No evidence proves that HMR
invalidation caused a worker leak or the context loss. The previous failed worker imports remain a development-mode
observation; the browser log and worker state were not available to reproduce the precise invalidation sequence. No
permanent HMR disablement or speculative worker rewrite was made.

The historical GLTF blob-texture errors could be compatible with failed embedded-image requests, but the original asset
URLs and image source definitions were not captured. The new error callback addresses the confirmed URL cleanup gap;
it does not assert that the historical texture errors had that cause.

## Tests and measurements

Passed:

- `npm run typecheck` — passed.
- `npm run verify -- opponent-lod` — passed; LOD thresholds, hysteresis and worker accounting.
- The following Node/tsx check passed; `LoadingManager.itemError()` revoked a synthetic `blob:` URL and left a normal
  HTTPS URL untouched:

  ```powershell
  node --import tsx -e "import { createGltfLoader } from './src/lib/render/gltf-loader.ts'; const original = URL.revokeObjectURL; const revoked = []; URL.revokeObjectURL = (url) => revoked.push(url); try { const loader = createGltfLoader(); loader.manager.itemError('blob:failed-image'); loader.manager.itemError('https://example.test/asset.png'); if (revoked.length !== 1 || revoked[0] !== 'blob:failed-image') throw new Error(JSON.stringify(revoked)); console.log('PASS: failed blob URL revoked; ordinary URL untouched'); } finally { URL.revokeObjectURL = original; }"
  ```

Not performed:

- One-browser initial load / 22-car race / exit / second circuit / repeated session cycles.
- Any live renderer, texture or geometry count snapshot; no monotonic-growth comparison.
- Clean production build plus browser-session comparison against development.
- Visual regression checks or a new context creation after the previous context-loss event.

The browser-only tests were not repeated because the previous foreground session had lost its context and the available
page did not provide a usable snapshot. Per the stability protocol, no second heavy game instance or repeated context
creation was attempted.

## Conclusion

The two source-backed lifecycle fixes reduce known cleanup failures, but they are not a verified resolution for
`GL_OUT_OF_MEMORY`. The next required evidence is a single foreground session with renderer/context counters and
per-cycle `renderer.info.memory` counts, followed by equivalent development and production session cycles. Until those
tests pass repeatedly, context stability remains **unverified**.

## Phase 5 diagnostics and validation

The opt-in lifecycle report is available at `?resourceAudit=1` through `window.__lcResourceAudit`. It records renderer
and canvas/context identities, context loss/restoration, active drive-renderer count, renderer object/render counters,
target dimensions, first-observed scene resources, worker and blob-URL lifecycle, asset failures, track-load
generations, scenery attachment/disposal events, and checkpoint deltas. Counts are object/render statistics—not GPU
bytes. The diagnostic store uses scalar IDs and weak references and removes active-session providers/listeners at
teardown. See [RESOURCE_LIFECYCLE_DIAGNOSTICS.md](./RESOURCE_LIFECYCLE_DIAGNOSTICS.md) for export instructions and
limitations.

Phase 5 also removed the application's explicit `WEBGL_lose_context` call from drive-session teardown. Normal
renderer/resource disposal remains; no context is deliberately lost as a cleanup action. This behavioral change does
not demonstrate stability.

Validation performed:

- `npm run typecheck` — passed.
- `npm run verify -- resource-lifecycle` — passed.
- `npm run verify -- opponent-lod` — passed.

Not performed: a live audit export, one-browser repeated 22-car session cycles, production build/session comparison,
live renderer/resource counts, or a context-loss reproduction. The available browser page was not shared for this
task, so no additional game instance was opened. OOM root cause and fix status remain **unverified**.

## Context-loss retry

The retry handler previously created a temporary WebGL context to check availability, deliberately lost that context,
then immediately remounted the simulator to create its real renderer. It now attempts only the real renderer; renderer
construction already reports an unavailable context through the existing recovery notice. Diagnostic renderer probes
also skip canvas creation after a context loss has been recorded on the page. This avoids an unnecessary context
creation during recovery, but does not establish why the browser blocked the context or prove the retry succeeds.

Validation: the GPU-health verification now checks that a probe does not create a canvas after a recorded loss. A live
browser reproduction and retry were not available, so context recovery and overall stability remain **unverified**.
