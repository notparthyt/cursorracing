# Opponent LOD Validation Report

## Status

This report distinguishes implementation from live validation. The shared browser graphics context was reported lost
and blocked, so no fresh Spa run, per-AI export, visual inspection or controlled benchmark was performed. No 22-car
results are invented to fill this report.

## Implemented accounting

Each vehicle's `sceneInventory.vehicles[peerId].lodStats` now reports:

| Field | Meaning |
|---|---|
| `modelId`, `peerId` | Stable vehicle identity attached to the scene inventory |
| `runtimeMeshes` | Meshes found beneath the controller's visual roots |
| `eligibleMeshes`, `uniqueGeometries` | Eligible mesh uses and distinct source geometry objects |
| `jobsRequested` | Distinct cached source-geometry/target-ratio entries referenced by the controller |
| `jobsSubmitted` | Entries for which this controller posted a worker message |
| `jobsShared` | Cached entries first requested by a different controller |
| `jobsCompleted`, `jobsFailed`, `jobsSkipped`, `jobsPending` | Current result state of unique requested entries |
| `sourceTriangles` | Original triangles summed across eligible mesh uses |
| `simplifiedTriangles` | Available LOD1 triangles summed across completed eligible mesh uses |
| `actualReductionPercent` | `100 * (1 - simplified / source)` for completed eligible mesh uses; null until available |
| `activeTriangles` | Triangles currently bound to eligible mesh uses |
| `meshesUsingOriginalGeometry` | Eligible meshes still bound to their source geometry |
| `skippedMeshes`, `meshSkipReasons`, `skippedUniqueGeometries` | Mesh-level exclusions and distinct excluded geometries |
| `jobSkipReasons`, `jobFailureReasons` | Worker/cache outcomes, including reasons |

These are per-vehicle runtime values, not yet measured values. Triangle totals count mesh uses, not unique geometry.
The first rig to request a shared geometry/ratio posts its job; later rigs count the cached job as shared. Target ratios
(22% body, 30% tyre) are simplifier requests, not actual overall vehicle reductions. A generated job is accepted only
when it cuts more than 15% of source indices.

## Current evidence

- RB22 source asset: 233,772 triangles.
- Prior single-rig observation: 91 runtime mesh objects and 127,832 indexed triangles while LOD1 was selected.
- That observation did not include worker results, source-bound mesh counts or a paired LOD0 measurement. It does not
  establish actual simplification coverage or a 22% overall reduction.
- Threshold/hysteresis checks pass: Low enters at 12 m and returns at 8 m; Medium/High enters at 48 m and returns at
  42 m. The focused test covers exact boundaries, non-finite distance, grouped-geometry exclusion and worker
  unavailable reporting. A mocked worker also verifies successful accounting, shared-cache reuse, actual computed
  index reduction, skipped results and worker-reported failures; it does not execute Meshopt or a browser worker.

## Per-AI result table

No valid Phase 3 vehicle inventory was captured. The following required columns are emitted for each AI peer in a
future JSON export; values are intentionally marked unavailable here rather than copied from stale or aggregate data.

| Peer ID / model ID | Runtime meshes | Eligible meshes / unique geometries | Jobs submitted / completed / failed / skipped | Original / simplified triangles | Actual reduction | Active LOD | Eligible meshes still on original |
|---|---:|---:|---|---|---:|---:|---:|
| All AI peers | **Not captured** | **Not captured** | **Not captured** | **Not captured** | **Not measured** | **Not captured** | **Not captured** |

## Live visual validation matrix

| Check | Result |
|---|---|
| Enter LOD1 / return to LOD0 in motion | Not tested |
| Hysteresis boundary behavior in a running race | Unit-tested only |
| First visible beyond 220 m; approach to player | Not tested |
| Overtaking and side-by-side | Not tested |
| Wheels, steering and suspension | Not tested |
| Driver and steering wheel | Not tested |
| DRS and front-wing movement | Not tested |
| Brake lights and mirrors | Not tested |
| Original/custom liveries | Not tested |
| Camera transitions | Not tested |
| No asynchronous geometry popping or material restoration defects | Not tested |

RB22 articulated and appearance-sensitive components are excluded from simplification by source rules; that is not a
substitute for visual regression. The existing code changes geometry indices while sharing vertex attributes and
materials, but no live visual result is claimed.

## Benchmark status

The requested 1/6/11/16/22-car trials at 1024x768 and 1920x1080 were not run. There are no Phase 3 p50/p95/max frame
times, medians, variation, per-grid triangle reductions, or diagnostic-on/off overhead measurements. The browser
context-loss/OOM and failed asset/worker events must be resolved before restarting a single foreground session.

## Implemented vs validated

- **Implemented:** per-car worker/cache and triangle accounting in the `?perf=1` JSON/text report.
- **Validated:** typecheck, focused LOD verifier, thresholds, grouped geometry skip, worker-unavailable state, and
  mocked successful/shared/skipped/failed worker outcomes.
- **Measured:** historical source-asset inventory and the unpaired 127,832-triangle single-rig observation only.
- **Estimated:** none presented as an actual per-car reduction.
- **Not verified:** live worker completion, every peer's metrics, transitions, visuals and benchmarks.
