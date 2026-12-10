# Frame-Time Attribution

## Evidence and limits

The only available 22-car benchmark is a historical single run at 1024x768: 66.7 ms frame p50, 80.1 ms p95,
17.333 ms main-scene CPU submission, 4.893 ms average main-scene GPU time, 1.069 ms rear-mirror CPU submission, and
1.877 ms average rear-mirror GPU time. It reported 1,872 draw calls and 7.703 million submitted triangles per frame.
There are no repeated trials or Phase 3 measurements; these values do not prove a before/after gain or a definitive
CPU/GPU bottleneck.

Subtracting those pass averages from the frame p50 would not produce a valid residual: the percentiles and averages
are not paired per frame, and the pass scopes do not cover every browser/main-thread task.

## Implemented CPU attribution

With `?perf=1`, each 10-second JSON/text row now includes `cpuStages`, with average/max duration and sample count for
sections that were explicitly timed:

| Stage | What it covers | Important exclusion/limitation |
|---|---|---|
| `input preparation` | Gamepad polling, input mapping/shaping and control-object preparation inside the animation callback | Does not time DOM keyboard/pointer event callbacks that run outside the callback |
| `main-thread simulation block` | Existing timed block around environment/cooldown work, player physics call and on-page AI field update | Not separately split into physics, collision and AI |
| `vehicle effects and opponent LOD` | Visual-FX update, including opponent visual and LOD updates | LOD selection is not separately timed from other visual effects |
| `HUD state preparation/submission` | Telemetry object construction and synchronous state-submission call at its configured update interval | Does not include React commit/layout/paint completion |
| Scene inventory scan | Scene/camera traversal duration in the inventory itself | Opt-in diagnostic scan occurs every five seconds, not every frame |

Stage averages are per recorded sample, not automatically per rendered frame. The sample count distinguishes throttled
stages such as HUD submission. `work50/work95` remain page JavaScript time around the animation callback on drawn
frames; they are not GPU time.

Render instrumentation retains per-pass CPU submission and enclosing CPU pass time, target dimensions, camera,
visibility and counters. Main scene, rear/wing mirrors, reflection probe, composer/post effects and other wrapped
passes appear as attributed passes when they render. Frame counters are reset at frame start with `renderer.info`
auto-reset disabled during diagnostics; pass deltas are reconciled against frame totals to avoid double counting.
Shadow submissions/timing are reported as a subset using object shadow hooks, not added a second time to frame totals.

## GPU attribution

GPU queries use `EXT_disjoint_timer_query_webgl2` asynchronously. Pending results are polled later; no synchronous
wait is used. Unsupported extensions report unavailable; disjoint results are discarded and pending-limit skips are
reported. CPU submission and CPU pass durations are never labeled as GPU time.

The timer-query result for a wrapped renderer/composer pass is a GPU interval, not a full application frame. Shadow
work is included in the containing render interval and is not yet isolated into its own GPU query. A valid live report
is needed to determine which pass names produced completed samples.

## Current stage coverage

| Requested subsystem | Attribution |
|---|---|
| Input | Partial: animation-callback preparation; DOM event callbacks excluded |
| Physics | Included in main-thread simulation block; not isolated |
| AI decisions | Worker busy percentage/max wake when available; on-page field update in simulation block; not separately timed |
| Collision | Included in physics/simulation block; not isolated |
| Scene traversal | Five-second detailed inventory scan duration; routine renderer traversal is not separately timed |
| LOD selection | Included in visual effects/opponent LOD timing; not isolated |
| Vehicle animation | Included in visual effects/opponent LOD timing |
| Main/mirror/post-processing submission | Per-pass CPU timing and counters |
| HUD/UI | Telemetry preparation/submission timed; React commit and browser paint unavailable |
| Asset/worker completion callbacks | Not individually timed |
| Shadows | CPU submission subset available; GPU time not independently isolated |

No run is available to fill these measurements after the Phase 3 additions. Diagnostics overhead versus normal gameplay
has not been measured. The report now adds timestamps/counters only when requested, but the stage timers and five-second
scene scan still have nonzero diagnostic cost.

## Next candidates, ranked by current evidence

Benefits below are qualitative estimates, not measured gains. No candidate is implemented in this phase.

| Rank | Candidate | Evidence | Expected benefit (estimate) | Implementation / visual risk | Validation |
|---:|---|---|---|---|---|
| 1 | Opponent draw-call reduction (A) | Historical inventory: 1,286 visible opponent meshes and ~3.99M estimated opponent triangles; main CPU submission 17.333 ms | Potentially high CPU submission benefit if those mesh draws dominate; amount unknown | High: material/livery, animation and damage ownership | Per-car calls and passes, three repeated fixed-condition trials, then visual checks |
| 2 | Mirror-specific rendering policy (F) | Historical mirror: ~30.3 calls, ~503,853 triangles, 1.877 ms GPU average | Bounded opportunity in the mirror pass; exact gain unknown | Medium: mirror clarity, relative appearance and car visibility | Compare mirror pass timing/counters and same-camera visual captures |
| 3 | Shadow submission optimization (G) | 1,908 visible shadow casters historically; shadow submissions were not separately isolated | Unknown until redundant/expensive casters are identified | High: contact/readability and shadow correctness | Attribute shadow-only draws and compare fixed scene captures before any policy change |
| 4 | Trackside environment batching (D) | 5,345 scene objects and 2,552 meshes historically; no stable top-five contributor list | Potentially moderate CPU/draw-call benefit if individual trackside objects dominate | High: material groups, culling, track changes and visual seams | Stable category/component rankings, then route-specific visual comparison |
| 5 | Safe material grouping (C) | 761 materials and 2,552 meshes historically; no measured repeated-material waste by component | Unknown; only compatible opaque/static groups can benefit | High: livery/material semantics, transparency, shadows | Inspect top draw contributors and material groups; compare output and pass counts |
| 6 | Scene traversal/update optimization (I) | 5,345 objects; detailed inventory now has a timed five-second scan, but there is no measured frame traversal profile | Unknown; likely CPU-only if measured hot | Medium: stale transforms/camera visibility | CPU stage samples and profiler trace with diagnostics-on overhead separated |
| 7 | Improved screen-space LOD (E) | Current distance LOD uses 48/42m (Medium/High), 12/8m (Low); no projected-size data | Unknown; could reduce distant visual work, but current LOD completion is unverified | High: popping, mirror/camera consistency | Capture projected size, transition distances and all visual regression cases |
| 8 | Physics/AI CPU scheduling (H) | Worker busy/max-wake fields exist; no valid Phase 3 worker data or isolated collision timing | Unknown; do not alter cadence or simulation quality | Very high: deterministic race/simulation behavior | Worker timing and deterministic race/physics regression |
| 9 | Further shared geometry/material reuse (B) | Existing cloned hierarchies and LOD cache already reuse immutable resources; no duplicate-upload byte report | Unknown; possibly small where reuse is already present | Medium/high: disposal ownership and mutable materials | Resource identity audit plus GPU texture/geometry memory before/after |

The priority is to collect a valid single-session export before choosing any optimization. These rankings are an
evidence-based investigation order, not a claim that the first candidate has proven performance impact.
