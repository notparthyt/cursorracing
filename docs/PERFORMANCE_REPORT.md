# Performance Report

## Phase 3 status: validation blocked

The historical measured baseline below remains the only comparable 22-car sample. Phase 2 adds independent
far-distance LOD selection, RB22 AI body simplification, stable component attribution, and per-car resource/submission
fields. Phase 3 adds per-car simplification job states and selected CPU-stage timings. No optimized before/after FPS
or per-car draw-call/triangle reduction is claimed.

The current crowd renderer now follows the reference checkout's visual budgets: no generated crowd on Low/short-scenery,
900 spectators on Medium, 2,200 on High, and 3,500 on Ultra (previously 450/1,500/4,000/9,000). This only reduces
decorative crowd work; Low/short-scenery also skips crowd placement during track setup and creates it only if a higher
quality is selected later. Vehicle, AI, and physics behavior is unchanged. No FPS gain is claimed until a controlled run.
Far opponents now keep their live world pose and telemetry but skip small rig, tire, dirt, contact-shadow, and spray
updates beyond 220 m; their animation resumes inside that range. The AI and physics simulation are not throttled.

The new JSON report contains `vehicles` (per-vehicle average submissions over frames with color-pass geometry),
`sceneInventory.vehicles` (runtime mesh, unique geometry/material, material-group, visibility, transparency, shadow,
skinning and LOD job/triangle counts), optional CPU stage samples, and stable component IDs. Component ranking values
are normalized per rendered frame; scene-inventory visible triangles are a one-scan estimate and are not submitted
totals.

The RB22 source GLB has 233,772 triangles. One live inspection saw 127,832 indexed triangles per built rig with LOD 1
selected, but did not capture the controller's completion statistics or a paired LOD 0 count. Actual simplifier
coverage and the before/after triangle delta remain unverified until a foreground 22-car session records them.

## Browser benchmark

Date: 2026-12-06.

Environment:

- Browser: same Chromium window used for the live test.
- URL: `127.0.0.1:3000/play?perf=1&profile`.
- Track: Spa-Francorchamps 2025.
- Field: 21 AI opponents plus player.
- Resolution: 1024x768.
- Camera: player camera / chase path.
- Race state: Lap 1/5, P22/22.
- Session duration represented by collected rows: 205.682 seconds.

## Results

| Measurement | One-car run | 22-car run |
|---|---:|---:|
| FPS (latest 10-second row) | 37.501 | 14.575 |
| Frame p50 | 26.7 ms | 66.7 ms |
| Frame p95 | 26.8 ms | 80.1 ms |
| Frame max | 26.9 ms | 93.3 ms |
| Draw calls/frame | 344 | 1872 |
| Triangles/frame | 3,203,344 | 7,703,163 |
| Main CPU submit | 4.349 ms | 17.333 ms |
| Main GPU average | 3.841 ms | 4.893 ms |
| Rear mirror CPU submit | 0.561 ms | 1.069 ms |
| Rear mirror GPU average | 1.888 ms | 1.877 ms |
| Pass reconciliation | 0/0 | 0/0 |

This is not a repeated controlled median/variation study. It proves that 22 cars reproduce very high draw calls and low frame rate in the observed browser session, but it does not establish an exact performance delta or variation.

## Scene inventory

22-car latest inventory:

- Scene objects: 5345.
- Meshes: 2552.
- Geometries: 1160.
- Materials: 761.
- Textures: 236.
- Visible meshes: 1567.
- Visible triangles: 6,635,955.
- Shadow casters: 1908.
- Frustum-disabled: 3.
- Hidden renderables: 363.
- Objects outside player frustum: 599.
- Opponent visible meshes: 1286.
- Opponent estimated visible triangles: 3,990,202.

## Bottleneck assessment

The measured 22-car frame has approximately 1872 submitted draw calls and 7.703M submitted triangles. Main-scene CPU submission rose to 17.333 ms while measured main-scene GPU time was 4.893 ms average. Rear-view mirror CPU submission was 1.069 ms and GPU time was 1.877 ms average.

The evidence suggests draw submission and scene complexity are likely bottleneck candidates, while GPU cost is also
significant. A definitive CPU-vs-GPU bottleneck cannot be assigned from one historical run with asynchronous GPU
samples and no repeated trials. Added CPU stage timings have not been populated by a valid Phase 3 browser session.
See [FRAME_TIME_ATTRIBUTION.md](./FRAME_TIME_ATTRIBUTION.md).

## Exact pass breakdown

- Main scene: 1838.218 calls/frame, 7.199M triangles/frame.
- Rear-view mirror: 30.291 calls/frame, 503,853 triangles/frame.
- Mirror overlay: 1 call and 2 triangles/frame.
- Tone map/grade: 1 call and 1 triangle/frame.
- Rain lens: 1 call and 1 triangle/frame.
- Reflection probe/PMREM: low amortized submissions.

The latest pass reconciliation was zero.

## Top draw-call and triangle contributors

The prior report's top-five list used accumulated totals and generated UUID-style names. Those values are not suitable
for ranking per-frame cost and have been superseded by the new stable component IDs and per-rendered-frame averages in
the updated JSON report. Re-export a report after the Phase 2 implementation is running to obtain valid rankings.

## Recommendations

Next optimization: run controlled trials with the new per-car inventory and validate completed RB22 LOD coverage,
livery changes, mirrors, and model animation before deciding whether any material grouping or trackside batching is
safe.

Expected impact: unknown until repeated, stable measurements are collected. Risk: low for the current visual-only LOD
fix; higher for mesh merging because it can affect livery restoration and independent animation.

Do not merge/remove geometry or aggressively reduce quality during this investigation.

## Validation and remaining work

Passed:

- `npm run typecheck`.
- Spa/Singapore grid-slot verification script.
- Live `?perf=1&profile` page load.
- 21-AI 22-car race setup.
- Live 22-car report generation.
- JSON export button.
- Pass reconciliation check: 0 delta.
- `npm run typecheck`.
- `npm run verify -- opponent-lod`.

Not completed:

- Repeated controlled before/after benchmark and median/variation.
- Direct visual confirmation of Spa/Singapore grid line placement.
- Shadow-pass attribution confirmation.
- Foreground per-car rankings and completed RB22 LOD measurements.
- `verify-race-start.ts`, which could not start esbuild in this environment with `spawn UNKNOWN`.

The previous event history recorded WebGL OOM/context loss, failed HMR worker imports and GLTF blob-texture loading
errors. The allocation or event that triggered the context loss has not been identified. Previous notes blaming a
second browser instance are a hypothesis, not a measured cause; see
[WEBGL_MEMORY_ANALYSIS.md](./WEBGL_MEMORY_ANALYSIS.md).

## Phase 4 stability investigation

No new frame-time, draw-call, triangle, texture, geometry, renderer-count or GPU-allocation measurements were
collected. The browser context that previously lost WebGL was not recreated, and no second game instance was opened.
Therefore the historical Phase 3 baseline above is unchanged and does not measure the Phase 4 lifecycle fixes.

Source inspection confirmed that Three.js r187 frees resources it tracks when `WebGLRenderer.dispose()` runs. The
application now revokes failed embedded GLTF blob URLs and invalidates/disposes pending track-load results on session
teardown. These are lifecycle fixes, not a measured performance or stability improvement.

Validation:

- `npm run typecheck` — passed.
- `npm run verify -- opponent-lod` — passed.
- A Node/tsx check invoking the GLTF loader manager's `itemError()` — passed for a synthetic `blob:` URL and verified
  that an HTTPS URL was not revoked.

Not verified: repeated browser session cycles, visual regression, live resource-count deltas, production build/session
comparison, or any before/after FPS/frame-time change. See [WEBGL_CONTEXT_STABILITY_REPORT.md](./WEBGL_CONTEXT_STABILITY_REPORT.md)
and [WEBGL_RESOURCE_OWNERSHIP.md](./WEBGL_RESOURCE_OWNERSHIP.md).

## Phase 5 resource diagnostics

The opt-in `?resourceAudit=1` instrumentation records renderer object/render counters and resource/target dimensions at
checkpoints. It is separate from the existing `?perf=1` CPU/GPU timing report. Its instrumentation overhead has not
been measured, so do not use audit-enabled runs as normal gameplay performance samples. With the query parameter
absent, the audit does not install global worker/URL hooks or retain a lifecycle store.

The existing baseline remains unchanged. No FPS, frame-time, draw-call, triangle, GPU-time or CPU-time improvement is
claimed from this diagnostics phase. No live measurements were collected.

Validation:

- `npm run typecheck` — passed.
- `npm run verify -- resource-lifecycle` — passed.
- `npm run verify -- opponent-lod` — passed.

No browser stability cycle or development/production comparison was run because no shared foreground game page was
available. OOM root cause and stability remain unverified. For the exported diagnostic fields and their limitations,
see [RESOURCE_LIFECYCLE_DIAGNOSTICS.md](./RESOURCE_LIFECYCLE_DIAGNOSTICS.md).
