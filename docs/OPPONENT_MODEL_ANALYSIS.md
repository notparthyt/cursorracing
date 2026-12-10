# Opponent Model Analysis

## Scope and evidence

The source assets were inspected with glTF-Transform. Runtime mesh counts were read from a Spa race with 21 AI and the
player, using the RB22 for the field. The checked-in `?perf=1` report now identifies each vehicle by peer ID and model
ID, provides stable component paths, and reports per-vehicle resource counts. Runtime submissions are distinct from
source-asset geometry totals.

## Source asset inventory

| Model | GLB bytes | glTF meshes | primitives | materials | textures | source triangles | blended primitives | skinned nodes |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| RB22 | 65,462,100 | 29 | 73 | 28 | 34 | 233,772 | 7 | 8 |
| F1 2026 | 6,393,876 | 48 | 57 | 16 | 2 | 177,190 | 0 | 0 |

The RB22 primitive and material split means asset-level `meshes` are not equivalent to Three.js runtime draw calls.
The RB22 rig additionally splits/creates wheel, mirror, signal-light and tyre-marking objects. One live inspection
reported 91 runtime mesh objects and 127,832 indexed triangles per RB22 rig while LOD 1 was selected. The run did not
capture the controller's completion statistics or a paired LOD 0 count, so this is not a verified before/after result.

## Per-car resources and reuse

The current RB22 build clones the cached model hierarchy. Immutable source geometry and model materials are referenced
by the cloned rigs where the RB22 builder does not create per-rig data. Wheels, driver skinning, light materials, livery
overrides and generated tyre markings have model-specific ownership or transforms and must not be treated as wholly
shared. The RB22 runtime simplifier caches generated LOD geometry by source `BufferGeometry`, so repeated opponent rigs
reuse each completed LOD result.

The `?perf=1` inventory records, for each peer, runtime mesh count, unique geometry/material references, material-group
count, visible triangles, shadow casters, transparency, skinned meshes and LOD worker/cache outcomes. The report
identifies each vehicle by peer ID/model ID and each component by a hierarchy-derived stable path; generated
`Mesh#<uuid>` labels are not used as stable identifiers.

LOD accounting distinguishes per-rig eligible meshes and unique source geometries, cached jobs requested, actual
worker messages posted by this controller, jobs reused from another controller, completed/failed/skipped/pending jobs,
source/simplified/active triangles, actual reduction percentage, and eligible meshes still bound to their source
geometry. Per-car triangle totals count mesh usage rather than unique source geometries. A shared result contributes
to every rig's available/active triangles, but only the controller that first posts the job reports it as submitted.
No valid Phase 3 22-car export was available, so these runtime values remain unmeasured.

## Animation, appearance and materials

RB22 LOD simplification is limited to eligible opaque body geometry. DRS/front-wing flaps, steering wheel, signal
lights, mirrors, wheels and driver hierarchy are excluded; transparent materials and skinned meshes are also excluded.
The original vertex attributes and material bindings are preserved by the existing simplifier, which changes only an
eligible geometry's index buffer. Per-driver paint/skin changes therefore remain on the original materials.

The optimization does not merge body meshes or combine material groups. The RB22 `setOriginalLivery`/custom-skin path
uses mesh/material identity to restore appearance, so merging those meshes without changing that ownership contract
would be unsafe. No geometry has been removed from the source assets.

## Draw calls and triangles

Use the JSON report's per-vehicle `callsPerVisibleFrame` and `trianglesPerVisibleFrame`, plus the per-pass rows, for
submitted work. These are averages over frames with at least one color-pass contribution from that vehicle. They are
not unique geometry counts. Scene inventory triangles are a one-time visible-scene estimate, while submitted frame
triangles include each rendered pass. Shadow submissions remain a separately identified subset in pass metrics.

No claim of a final optimized per-car draw-call or triangle count is made until a repeated, foreground browser run is
captured after the new LOD controller finishes its asynchronous worker jobs.

The previous observation of 127,832 indexed triangles per RB22 rig with LOD 1 selected did not include worker
completion accounting or a paired LOD0 measurement; it is not evidence of an actual reduction. See
[LOD_VALIDATION_REPORT.md](./LOD_VALIDATION_REPORT.md) for the current validation status.
