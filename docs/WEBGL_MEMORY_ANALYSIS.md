# WebGL Memory Analysis

## Finding

The browser event history available for this phase included `GL_OUT_OF_MEMORY`/WebGL context-loss warnings, failed
development-HMR worker imports (including an LOD worker module invalidated during HMR), and GLTF blob-texture load
errors. The browser then blocked further context creation. These events establish a failed graphics session, but do
not identify which allocation or event caused the loss. HMR/asset-loading failures may be independent of GPU memory
pressure.

Earlier notes attributed the context loss to opening a second heavy validation page. No browser GPU allocation
snapshot proves that explanation, so it remains a hypothesis, not a root-cause finding. No second heavy game instance
was opened for this phase. A fresh benchmark and a visual test were not attempted while the graphics context remained
blocked.

## Source-backed render-target inventory

Estimates use binary MiB and assume half-float RGBA color storage is 8 bytes/pixel and a depth attachment is
4 bytes/pixel. They exclude driver alignment, multisample resolve buffers, mip chains, PMREM intermediates and other
implementation-specific allocations. These are capacity estimates, not observed VRAM usage.

| Allocation | Source configuration | Approximate storage / caveat |
|---|---|---|
| Desktop main composer | Half-float target, default 4x multisampling; output buffer is explicitly non-MSAA | At 1024x768, a hypothetical 4x color+depth multisample attachment is ~36 MiB; at 1920x1080 ~94.9 MiB. Resolve/output targets and bloom are additional. Driver implementation may allocate differently. |
| Sun cascaded shadow map | Two 2048² cascades in a 4096x2048 atlas at full plan size | ~32 MiB for one 4-byte-per-texel plane; actual shadow target may have additional color/depth storage. Low/half-size plan reduces dimensions. |
| Sky environment cube source | 256² per face, six faces, half-float, no mipmaps | ~3 MiB color; ~4.5 MiB if a 4-byte depth plane per face is allocated. PMREM output and working targets are additional. |
| Car reflection cube source | 256² per face desktop (128² mobile), six faces, half-float, no mipmaps | Same ~4.5 MiB color+depth assumption at desktop size; PMREM environment target and processing resources are additional. |
| Rear-view mirror | 640x160, half-float, no MSAA, depth buffer | ~0.78 MiB color + ~0.39 MiB depth = ~1.17 MiB under the stated assumptions. |
| Physical wing mirror | 256x128, half-float, no MSAA, depth buffer | ~0.25 MiB color + ~0.125 MiB depth = ~0.375 MiB per independent target. Some vehicle configurations can reuse a texture instead. |
| Bloom and other post effects | Five-level bloom configuration and composer intermediates | Not fully sized from the current runtime report; additional targets are expected. |

The desktop MSAA figure is deliberately a theoretical upper-style estimate (`width * height * 12 bytes * 4 samples`)
for one color+depth attachment, not proof that the browser allocates exactly that way. At the historical 1024x768
resolution this indicates that composer targets are worth measuring, but cannot alone explain the OOM.

## Texture and geometry memory

The prior scene scan saw 236 texture objects, but did not export image dimensions, transcoded GPU formats, mip counts,
or physical GPU allocation. `renderer.info.memory.textures` reports a count, not byte usage. JavaScript heap size is
not GPU memory. Source asset file bytes are compressed download/storage sizes and cannot be substituted for GPU bytes.

For uncompressed textures, a first-order base-level estimate is `width * height * bytesPerPixel`; a full mip chain is
about 4/3 of the base level. KTX2/Basis assets are transcoded to a device-supported GPU format, so bytes per pixel
depend on the selected compressed format and cannot be inferred from the file size alone. No evidence currently shows
widespread duplicate GPU uploads or accumulation, nor does the scene texture count distinguish separate GPU texture
allocations from shared source data. Per-texture dimensions/formats and resource identity are needed before attributing
texture memory.

The loader uses KTX2 on supported touch devices and releases transcoded mip data after GPU upload; desktop circuits
normally use WebP. LC26 livery-mask materials intentionally clone a source texture to change its color-space
interpretation. Material conversion is cached by source material, so this is not evidence of one clone per opponent,
but each distinct mask clone may need its own GPU texture; its count/bytes were not captured. The historical 236
texture-object count does not establish how many such clones were uploaded.

## Ownership and lifecycle evidence

- The drive-session source creates one `WebGLRenderer` for its session; renderer creation failure is surfaced as
  `WebGLUnavailableError`.
- The pit-lane editor has a separate renderer creation site when that tool is mounted. It is not created by the drive
  session itself.
- Drive-session teardown disposes session diagnostics, post-processing, reflection probe, environment, both mirrors,
  effects, and the renderer.
- `disposeTree` deduplicates geometry/material/texture references under a root and avoids disposing textures owned by
  render targets. Mirror, reflection-probe and environment classes dispose their owned targets.
- `CarReflectionProbe` and `SkyBaker` each own a PMREM generator and cube source target. Their PMREM outputs/work
  targets are not included in the estimates above.
- The context-loss handler pauses the session and does not attempt to rebuild stale GPU resources in place. Restoring
  the circuit requires a new context/session through the existing user-facing flow.

These paths are evidence of explicit cleanup, not proof that every scene-owned resource was released before the
observed context loss. `WebGLRenderer.dispose()` cleans renderer-owned internal state; geometries, materials, textures,
and targets still require their owning code to dispose them. No repeated create/dispose loop or live `renderer.info`
delta was captured.

## Required follow-up to isolate the cause

1. Keep one foreground game/browser session; do not open another heavy page.
2. Resolve/avoid the observed dev-HMR worker invalidation and GLTF blob-texture errors, then confirm normal asset and
   worker completion before measuring.
3. Capture renderer/context count, `renderer.info.memory.textures/geometries`, render-target dimensions/formats,
   shadow target dimensions, device pixel ratio, settings and browser console events immediately before loss.
4. Repeat create/dispose and reload tests one at a time; look for monotonic resource growth rather than inferring a
   leak from one OOM.
5. Compare a clean production-built session with the dev session under identical settings; do not change resolution,
   texture quality, shadows or vehicle count to make the error disappear.

Until that evidence exists, the responsible allocation and the causal role of multiple pages, HMR, textures, shadows
or post-processing remain **unverified**. No memory-quality setting was changed.

## Phase 4 source-level lifecycle update

The Phase 4 audit confirmed two cleanup gaps and added narrow fixes:

- Failed embedded GLTF image requests now revoke the generated `blob:` URL through the loader's `LoadingManager`.
  Three.js r187 already revoked the URL on success. The error callback was tested directly; a browser-level failed
  embedded-image request was not reproduced.
- Drive-session teardown now invalidates its pending track-load generation. A late track root and detached scenery
  roots are disposed when the outstanding loads settle instead of being attached to a retired session. Downloads
  already in flight are not aborted.

Neither defect is confirmed as the cause of the historical GPU context loss. Three.js r187 `WebGLRenderer.dispose()`
cleans renderer-owned internal state; scene-owned geometries, materials, textures and targets still depend on explicit
owner disposal. The renderer does not itself force context loss. Actual context retention/counts across session
replacement remain unmeasured.

No live texture dimensions/formats, render-target allocation events, shadow allocation, renderer count, or
`renderer.info.memory` snapshot was available. The estimates above remain source-derived capacity estimates—not actual
GPU byte measurements. The existing 236 texture count remains an object count.

See [WEBGL_RESOURCE_OWNERSHIP.md](./WEBGL_RESOURCE_OWNERSHIP.md),
[WEBGL_CONTEXT_STABILITY_REPORT.md](./WEBGL_CONTEXT_STABILITY_REPORT.md), and
[TEXTURE_LOADING_ANALYSIS.md](./TEXTURE_LOADING_ANALYSIS.md) for the ownership map and test limits. Repeated browser
cycles and development-versus-production stability comparison are still blocked; the issue is not claimed fixed.

## Phase 5 diagnostics

The opt-in lifecycle audit (`?resourceAudit=1`) now exposes checkpointed `renderer.info` geometry/texture counts,
render calls/triangles, canvas and target dimensions, shadow/composer/mirror/reflection targets, stable resource
identities and owner labels, worker/pending-job state, blob URLs, asset failures, track-load generations, and
checkpoint deltas. It does not report physical VRAM bytes or infer driver allocations from object counts.

Scene graph resources are first observed during a checkpoint; selected targets and PMREM generators are observed at
their constructor sites. Render-target resizes and dispose events are logged when visible to the audit. The active
history is bounded and exported through `window.__lcResourceAudit.report()` or `.download()`. The report does not hold
strong references to disposed Three.js resources.

No live report was exported in this phase. Texture upload formats/bytes, driver allocation sizes, duplicate GPU uploads,
monotonic resource growth, and the OOM allocation remain unresolved. No quality, resolution, shadow, reflection, or
asset setting was reduced.

The application teardown no longer forces context loss through `WEBGL_lose_context`; this does not establish that the
OOM has been resolved. See [RESOURCE_LIFECYCLE_DIAGNOSTICS.md](./RESOURCE_LIFECYCLE_DIAGNOSTICS.md) for the audit
protocol and interpretation limits.
