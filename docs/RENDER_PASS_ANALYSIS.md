# Render Pass Analysis

## Scope

This report uses one browser run of the Spa 2025 layout at `http://127.0.0.1:3000/play?perf=1&profile`, with 21 AI opponents plus the player (22 vehicles). The first 22 vehicle perf rows covered 205.682 seconds including startup and race activity. The resolution was 1024x768. This is a live attribution sample, not a repeated controlled benchmark.

## Pass inventory

| Pass | Identity | Target | Dimensions | Measured state |
|---|---|---|---|---|
| Main scene | `main-scene` / player camera | `EffectComposer.Buffer` | 1024x768 | 1838.2 draw calls and 7.199M triangles per frame in the latest 10-second row |
| Rear-view mirror | Rear-view mirror camera | `screen` in the 22-car sample, mirror RT in source | 1024x768 or mirror RT | 30.29 draw calls and 503,853 triangles per frame in the latest 10-second row |
| Rear-view mirror overlay | Orthographic overlay camera | 1024x768 | 1024x768 | 1 call / 2 triangles per frame |
| Tone map and grade | Orthographic post-processing camera | `EffectComposer.Buffer` | 1024x768 | 1 call / 1 triangle per frame |
| Rain lens | Orthographic post-processing camera | screen | 1024x768 | 1 call / 1 triangle per frame |
| Reflection probe | 6 face cameras plus PMREM work | 256x256 cube/PMREM targets | 256x256 | Incremental face refresh; 0.036-0.127 calls per frame amortized in the reported rows |
| Wing mirrors | Labeled pass; no independent submissions observed | Mirror render targets | Existing mirror dimensions | 0 attributed submissions in the sample |
| Minimap | UI/SVG | Browser DOM | Dynamic | No Three.js render pass |
| Cockpit display | Scene/HUD objects | Main scene/post-processing | 1024x768 | No separate renderer pass identified |

## Latest 22-car sample

- Draw calls: 1872/frame.
- Triangles: 7,703,163/frame.
- Main scene CPU submission: 17.333 ms/frame.
- Rear-view mirror CPU submission: 1.069 ms/frame.
- Post-processing CPU submission: 0.073 ms/frame combined in the latest row.
- FPS: 14.575.
- Frame p50/p95/max: 66.7 / 80.1 / 93.3 ms.
- Render work p50/p95: 36.8 / 51.6 ms.
- Pass reconciliation: 0 draw-call delta and 0 triangle delta.

These are the pass totals measured from live renderer counters. CPU submission time is not GPU time.

## GPU timing

`EXT_disjoint_timer_query_webgl2` was supported. Completed asynchronous samples reported:

- Main scene: 4.893 ms average.
- Rear-view mirror: 1.877 ms average.
- Tone map/grade: 0.185 ms average.
- Rain lens: 0.098 ms average.
- Rear-view mirror overlay: 0.047 ms average.
- Reflection PMREM/cube-face samples: about 0.033-0.165 ms average per pass.

The GPU summary also recorded 87 queries skipped at the 48-query pending cap, 4 pending results, and 0 disjoint results. Pending GPU metrics must not be interpreted as completed GPU cost.

## Shadow and post-processing findings

No shadow draw calls or shadow triangles were observed in the live 22-car sample. The scene inventory found 1908 shadow-casting objects, so shadow behavior is present in the scene and this pass attribution needs further validation against Three.js shadow callbacks and current settings. Shadow submissions should not be reported as 0 unless the instrumented callback path and scene behavior confirm that no shadow pass ran.

## Reconciliation

The per-pass and frame totals reconciled to zero in both the one-car and 22-car samples. The rows therefore avoid known pass double counting in the Three.js renderer counters. Dynamic reflection and mirror work remain separately labeled.

