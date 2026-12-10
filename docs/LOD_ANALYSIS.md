# Opponent LOD Analysis

## Existing LOD behavior

The project has two visual levels: LOD 0 uses the original geometry; LOD 1 uses asynchronously generated indexed
geometry at 22% target triangles for body meshes and 30% for tyre meshes, with target error 0.035. Simplification
runs in a Web Worker and shares the original vertex attributes. It does not change physics, AI, collision, tyres, fuel
or race strategy.

The simplifier only accepts indexed meshes with at least 800 triangles, a position attribute, no material groups or
morph attributes, and a full draw range. Skinned, instanced, transparent-sensitive, hidden, and model-specific
articulated meshes are left unchanged. Unsupported meshes remain at their original geometry in LOD 1. Thus the
per-mesh target ratio is not an overall car ratio.

## Distance selection

| Graphics tier | Enter LOD 1 | Return to LOD 0 |
|---|---:|---:|
| Low | 12 m | 8 m |
| Medium/High | 48 m | 42 m |

These are distance thresholds with hysteresis, not projected screen-space sizing. Selection is evaluated for every
opponent each update. Previously, LOD selection was nested inside the wheel-ground sampling branch, which is skipped
for cars beyond 220 m; an opponent first observed at that distance could remain in LOD 0. LOD selection is now
independent of wheel sampling and animation throttling, and each visual rig can receive its LOD without wheel data.

The car's world pose and simulation remain active beyond the 220 m animation cutoff. That cutoff still only skips
small visual updates (wheel/suspension/contact-shadow animation); the LOD fix does not alter it.

## RB22 safety boundary

RB22 AI rigs now use the existing asynchronous simplifier on their model body. The steering wheel, DRS and front-wing
flaps, rear signal lights, mirrors, wheel pivots, driver, and transparent meshes are excluded. The controller excludes
grouped and otherwise unsupported geometry before counting it as an eligible candidate. The player RB22 is unchanged.

LOD metrics are attached to the vehicle inventory: runtime meshes, eligible meshes and unique geometries, requested,
submitted, shared, completed, failed, skipped and pending jobs, source/simplified/active candidate triangles, actual
reduction percentage, source-bound eligible meshes, and skip/failure reasons. Triangle totals describe eligible
candidates only, not the entire vehicle; they count per mesh usage rather than unique geometry. `jobsSubmitted` is
the number of unique worker messages posted by that rig's controller; `jobsShared` counts cached entries first
requested by another controller.

## Transition and disposal

The distance selector preserves its existing hysteresis boundaries. Focused tests cover both quality tiers, exact
enter/exit boundaries, non-finite distance handling, controller state, worker-unavailable reporting, grouped geometry
exclusion, and mocked worker success/shared-cache/skip/failure accounting. The verifier does not execute a real browser
worker or prove that the simplifier produces a valid visual result.
Controller disposal restores original geometry bindings. Cached simplified geometry is shared by source geometry and
remains managed by the existing weak-key cache.

## Phase 3 validation state

**Validated in code/tests:** LOD thresholds and hysteresis, candidate selection, grouped-geometry exclusion, and
reporting when a worker is unavailable. Typecheck and the focused verifier pass.

**Not validated live:** per-AI job completion/failure counts and actual reductions; first appearance beyond 220 m;
LOD0/LOD1 transitions while driving; overtaking/side-by-side; wheel rotation, steering, suspension, driver/steering
wheel, DRS/front wing, brake lights, mirrors, liveries and camera changes. The shared browser graphics context was
reported lost/blocked; no second heavy game instance was opened to retry.

The 22%/30% values are per-mesh target ratios, not the actual overall car reduction. Actual reduction remains unknown
until completed worker results are exported in a valid foreground run. See
[LOD_VALIDATION_REPORT.md](./LOD_VALIDATION_REPORT.md).
