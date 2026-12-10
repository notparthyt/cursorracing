# Vehicle Rendering Optimization

## Implemented

- Fixed opponent LOD selection so it is applied even when far-distance wheel/ground updates are skipped.
- Exposed a visual-only `setRenderLod` path so the selected level is independent of wheel telemetry availability.
- Applied the existing worker-based simplifier to the RB22 AI body, excluding articulated, skinned and transparent
  parts that must preserve animation or appearance.
- Added stable per-opponent IDs and hierarchy-derived component IDs to render attribution.
- Added per-car resource and LOD inventory, session-averaged per-car draw/triangle totals, and normalized top-component
  rankings to the `?perf=1` JSON/text reports.
- Added per-car simplification accounting for requested/submitted/shared/completed/failed/skipped/pending jobs,
  source/simplified/active triangles, actual reduction, source-geometry bindings and skip/failure reasons.
- Added optional CPU timings for input preparation, the main-thread simulation block, opponent visual effects/LOD,
  HUD state preparation/submission, and the five-second scene-inventory traversal.
- Added focused tests for LOD thresholds, hysteresis, unsupported grouped geometry and controller state.

The simplifier is visual-only. Cars continue to participate in the same full physics, AI, tyre, collision, strategy and
race systems. No vehicles, shadows, geometry, simulation steps or graphics settings were removed or reduced.

## Explicitly not implemented

- Static mesh merging or material consolidation. RB22 livery restoration relies on source mesh/material identity, so
  merging requires a separate appearance-ownership redesign and visual tests.
- Whole-car instancing. Wheels, steering, suspension, lights, damage and liveries require independent state.
- New distant proxy models or changes to LOD distances/ratios.
- Automatic batching of trackside or vehicle assets.

These changes are intentionally measurement-first and preserve the existing assets.

## Results and limitations

The previous Spa 22-car sample (21 AI plus player, 1024x768) recorded 1,872 total draw calls/frame, 7.703 million
triangles/frame, 14.575 FPS, 17.333 ms main-scene CPU submission, and 4.893 ms average main-scene GPU time. It was a
single browser sample, not a repeated controlled benchmark.

A subsequent browser attempt was not valid for before/after comparison. Its event history included a WebGL
context-loss/OOM, failed development-HMR worker imports and GLTF blob-texture load errors. Earlier notes attributed
the loss to a second validation page, but no allocation telemetry proves that causal link. This is not presented as an
optimized result. No frame-rate gain is claimed.

| Required measurement | Status |
|---|---|
| Original per-car draw calls | Not available from the old UUID/accumulated report |
| Optimized per-car draw calls | Added to the JSON report, but no valid post-change export was captured |
| Original per-car triangles | Source RB22: 233,772; no paired runtime LOD 0 count |
| Optimized per-car triangles | Not measured after asynchronous LOD completion |
| Geometry/material reuse counts | Source inventories above; post-change per-car inventory is implemented but not captured |
| LOD worker accounting and actual reduction | Implemented in JSON/text reporting; no valid post-change 22-car export |
| LOD transition verification | Distance/hysteresis unit checks pass; live transition and visual regression remain outstanding |
| Before/after FPS and frame time | Not measured comparably |
| Visual regression | Not completed |
| CPU attribution | Selected stages implemented; unmeasured categories documented in `FRAME_TIME_ATTRIBUTION.md` |
| WebGL memory cause | Unresolved; static allocation estimates documented in `WEBGL_MEMORY_ANALYSIS.md` |

## Remaining work

Run at least three foreground trials in the same browser with the same Spa conditions, camera, AI count and settings at
1024x768 and 1920x1080. Capture one-, six-, eleven-, sixteen- and 22-car samples, separate diagnostic-on overhead,
confirm worker completion, and visually inspect the excluded/animated components and mirrors. Record medians and
variation before selecting additional batching or LOD changes. Do not retry until one browser context is available
without the current dev-HMR/asset-loading failures.
