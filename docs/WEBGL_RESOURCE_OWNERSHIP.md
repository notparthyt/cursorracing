# WebGL Resource Ownership

## Scope and evidence

This is a source-level ownership map for the current client. No live `renderer.info` snapshot, browser GPU-memory
counter, or repeated session-cycle trace was available for this phase. Three.js memory counters are object counts, not
GPU byte totals.

## Ownership map

| Resource | Creator / owner | Sharing and lifetime | Disposal evidence |
|---|---|---|---|
| Main WebGL context and renderer | One `DriveSession` | One renderer per mounted drive session. The pit-lane editor has a separate renderer when mounted. | Drive-session teardown calls `renderer.dispose()`. This disposes renderer-owned internal state; it is not proof that every scene-owned geometry, material, texture or target received its own disposal call. The app no longer forces context loss during teardown; context-count behavior was not measured. |
| Main post-processing composer | `createPostFx()` | Owns the composer buffers, output buffer, passes and effects for the session renderer. Default composer MSAA is 4; output buffer is explicitly non-MSAA. | `PostFx.dispose()` removes passes and disposes the composer and pass/effect resources. |
| Sun shadow map | `GoldenHourEnvironment` / `SunLight` | Two cascades in a 4096x2048 atlas at the full 2048-per-cascade plan; the adaptive half plan sets 1024 per cascade. | Environment teardown disposes its light's shadow resource and environment. Actual allocated format/bytes were not captured. |
| Sky environment bake | `SkyBaker` under `GoldenHourEnvironment` | Owns a 256x256 half-float cube source, PMREM generator and PMREM target. | `SkyBaker.dispose()` disposes target, cube target, generator and bake-scene resources. |
| Car reflection probe | `CarReflectionProbe` | Owns a half-float cube target (256 square desktop, 128 square mobile), optional PMREM output and PMREM generator; assigns its output to tracked car materials. | Session teardown calls `reflectionProbe.dispose()`, which clears assignments and disposes both targets and the generator. |
| Rear-view mirror | `VirtualMirror` | Owns one 640x160 half-float render target and overlay materials/geometry. | Session teardown calls `virtualMirror.dispose()`. |
| Physical wing mirrors | `WingMirrors` | Owns a 256x128 half-float target unless the mirror is given another texture; each mirror instance restores the car's original glass binding on disposal. | Session teardown calls `wingMirrors.dispose()`; the target and mirror surfaces are disposed. |
| GLTF geometries, materials and textures | Each `createGltfLoader()` call / its returned scene | GLTFLoader caches dependencies within a parser. Split venue layout/shared files intentionally share materials and textures after merge. No global GLTF scene cache was found in the loader factory. | Track roots that are superseded or finish after session teardown are detached and disposed. Other active scene resources depend on explicit owner disposal; renderer disposal alone does not establish scene-object disposal. |
| Embedded GLTF image blob URLs | Three.js `GLTFParser` | Temporary object URL per embedded buffer-view image. | Three.js r187 revoked on successful image load, but its failure path did not revoke. The app's loader manager now revokes failed `blob:` requests. |
| KTX2 transcoder and textures | Reference-counted loader in `render/ktx2.ts` | Acquired for a KTX2 track load; shared while users are active. Textures release transcoded CPU mip data after GPU upload. | Track loading releases in `finally`; last release disposes the loader and worker pool. KTX2 worker source URL is revoked by Three.js loader disposal. |
| Meshopt decoder workers | Shared Three.js `MeshoptDecoder` wrapper | Starts 2–4 workers while decoding and stops them after 15 seconds idle; startup probe failure falls back to main-thread decoding. | Idle shutdown calls `useWorkers(0)`. Three.js decoder creates a temporary worker blob URL and revokes it after worker creation. No explicit development-HMR dispose hook exists in this wrapper. |
| Opponent simplification worker | Module-level `car-lod.ts` worker | Shared by controllers; pending jobs are keyed in the module and simplified geometries are weakly cached by source geometry and ratio. | Worker terminates after 15 seconds idle; worker errors terminate it and fail pending jobs. No explicit HMR invalidation hook was found. |
| Simulation worker | `DriveSession` through `SimHost` | One simulation worker transport per session when worker startup succeeds. | `SimHost.dispose()` calls transport disposal; the transport terminates the worker and clears listeners/waiters. |
| RB22 livery textures | Module-level skin texture cache in `rb22-car-rig.ts` | Reused by URL across RB22 rigs. Cache has a clearing function; no caller was found. The available skin URLs appear registry-backed, but live key count and GPU uploads were not measured. | Individual car/tree disposal handles materials' texture references; cache-wide disposal is available but was not changed without runtime evidence of accumulation. |
| Scenery instance bookkeeping | Module-level sets in `scenery-instances.ts` | Tracks instanced foliage and far batches for density changes; objects themselves belong to the loaded track root. | Track loads and drive-session teardown reset the sets; scene/render-resource disposal belongs to track/session teardown. |

## Lifecycle fixes in this phase

1. Failed GLTF embedded-image requests now revoke their generated blob URL through the loader's `LoadingManager.onError`.
2. Track-load generations are invalidated when a drive session ends (and by any subsequent load, including a track without a GLB).
   Results that arrive after invalidation cannot call `onLoaded`; detached track/scenery roots are disposed when the
   outstanding loads settle. Network requests are not aborted.

These are confirmed source-level lifecycle defects and narrow fixes. They do **not** establish that either defect caused
the historical WebGL context loss.

## Unmeasured ownership questions

- Whether the browser retains old WebGL contexts after each session's `renderer.dispose()` and canvas replacement.
- Whether object counts or physical GPU allocations grow monotonically over repeated race cycles.
- Actual texture dimensions, transcode format, mip allocation and duplicate GPU-upload counts.
- Whether dev HMR leaves an old simplification worker alive beyond its idle timeout, and whether that has any relation to
  the recorded worker import failures.

## Phase 5 diagnostics update

The opt-in `?resourceAudit=1` report now records session/renderer/canvas/context lifecycle events, scalar renderer
snapshots, resource identities first observed from scene traversals, explicit mirror/PMREM target observations,
GLTF asset and blob URL events, worker/pool lifecycle events, and track-load/scenery lifecycle events. Shared object
identities are counted once globally. Active session snapshot providers are removed on teardown. Dispose listeners on
still-live resources remain until their dispose event so ownerless resources can be identified; the store uses only
weak references and retains no strong Three.js resource references.

The report distinguishes first observation from construction: scene resources are first seen at a checkpoint, while
selected locally constructed targets and PMREM generators are observed immediately. `renderer.info` values remain
object/render counters, not GPU bytes. No live checkpoint, session-cycle trace, context-retention count, or physical GPU
allocation was collected. The implementation and limits are documented in
[RESOURCE_LIFECYCLE_DIAGNOSTICS.md](./RESOURCE_LIFECYCLE_DIAGNOSTICS.md).
