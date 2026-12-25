# Optimization plan

## Guardrails

- Preserve the current visual quality, native render resolution, and full 22-car race simulation.
- Do not reduce physics fidelity, AI count, or simulation update cadence to improve FPS.
- Require repeatable measurements before keeping a change that trades visible quality or HUD responsiveness.
- Use the development profiler to find a candidate, then validate any material gain in a production build without
  disturbing the active development server.

## Current status

The first low-risk experiment reduced driving HUD telemetry synchronization from 30 Hz to 20 Hz. Physics and simulation
cadence were left alone. Recent React profiling suggests a small reduction in React work, but the frame-time samples
vary substantially, so the change still needs a controlled A/B comparison.

The new renderer counters expose a larger investigation target: approximately 5.5k draw calls and 22.4-22.9 million
triangles per frame across the main view and offscreen/post-processing passes. These are aggregate figures; the
responsible pass has not been identified.

## Next phases

1. **Attribute rendering work.** Record draw calls and triangles separately for the main camera, car reflection probe,
   rear-view mirror, and other offscreen passes. Keep aggregate totals as a cross-check.
2. **Optimize the measured pass.** Prefer eliminating redundant work, better visibility/culling, or batching that
   preserves the current appearance. Do not lower resolution or quality as a substitute for finding the source.
3. **Re-run the same race.** Use Spa, heavy rain, 21 AI opponents, High graphics, 100% render scale, adaptive quality
   off, and no FPS cap at 1920x1080. Collect at least five steady 10-second windows per run and compare frame p50/p95,
   page work, worker busy/wake, React work/s, draw calls, and triangles.
4. **Check the HUD experiment.** Repeat an A/B test at 30 Hz and 20 Hz under the same conditions. Keep 20 Hz only if
   the reduction in main-thread/React work is repeatable and the HUD remains acceptably responsive.
5. **Validate release behavior.** Benchmark a production build separately from the active dev server and re-run
   `npm run typecheck` plus the focused simulation-worker verifier after implementation changes.

## Exit criteria

A phase is complete only when the exact change has a repeatable improvement in its target metric, the 22-car simulation
and visual quality remain intact, and no meaningful regression appears in the frame p95 or input/HUD responsiveness.

## Three.js reflection probe work

Circuit mesh discovery and reflection bounds generation now advance in time slices. Meshes without completed bounds
continue through the normal renderer path. Bounds are discarded when geometry, index versions, draw ranges or world
transforms change. The budget is cooperative, so individual chunks and allocations can exceed one millisecond.

Run `node --import tsx scripts/verify/verify-probe-reach.ts` to check culling and invalidation. For live attribution,
use `?perf=1&profile` and inspect the reflection probe counters and frame-time distribution. This change targets
discovery stalls. Sustained FPS depends on the main scene and shadow passes as well.

### Local validation

The rebuilt Desktop ran a 45-second Silverstone Ultra test with 22 cars at 1920×1080 on WebGPU. The latest run
averaged 13 FPS with a 146.7 ms frame p95. Another run of the preceding slice implementation averaged 16 FPS with a
106.7 ms p95. These runs varied and do not establish a sustained performance gain. Shadow and mirror submission remain
priority targets for a controlled comparison. The Rust package also passed the packaged Ultra drive and circuit checks.

For a synthetic discovery comparison, run `node --import tsx scripts/verify/bench-probe-discovery.ts`.
It reports the old synchronous discovery time and the largest cooperative step for 5,000 static meshes. It excludes
GPU work and does not represent a full circuit benchmark. Allocation and garbage collection can exceed the slice budget.
