# Resource Lifecycle Diagnostics

## Status and scope

Phase 5 adds opt-in lifecycle instrumentation. It does not change rendering quality, physics, AI, race logic, asset
formats, or resource allocation settings. No live browser session was available for this phase, so the diagnostics have
not yet produced actual renderer counts or a stability result.

Enable the audit by appending `?resourceAudit=1` to the game URL. The checkpoint interval defaults to 10 seconds and can
be set with `resourceAuditIntervalMs` (clamped to 1,000–60,000 ms). In the same browser page, use:

```js
window.__lcResourceAudit.report()
window.__lcResourceAudit.checkpoint("after-race")
window.__lcResourceAudit.download()
```

`report()` returns formatted JSON text. `download()` saves that report as a JSON file and revokes its temporary download
URL. The API remains available after a drive session ends; it does not open a second game or browser context.

## Captured information

- Session IDs, track IDs, creation/disposal timestamps, renderer IDs, canvas IDs, WebGL context IDs, creation failures,
  context lost/restored events, and detection of multiple active drive-session renderers.
- Checkpoint snapshots of `renderer.info.memory.geometries`, `renderer.info.memory.textures`,
  `renderer.info.render.calls`, `renderer.info.render.triangles`, canvas dimensions, active observed resource counts,
  render-target dimensions/sample counts, shadow-map dimensions, and composer input/output dimensions.
- Stable per-page resource IDs, kind, bounded owner labels, dimensions/formats exposed by Three.js objects, first-seen
  and disposal events. Texture `onUpdate` callbacks are chained to observe uploads while preserving existing callbacks.
  Shared object identities count once globally and are attributed to each observing session.
- Worker creation/termination/errors, active worker metadata, opponent-LOD pending-job counts, Meshopt pending-decode
  counts, KTX2 pool state, blob URL creation/revocation, GLTF asset request start/completion/failure, and track-load
  generation start/completion/failure/invalidation/late-result/scenery events.
- Checkpoint-to-checkpoint changes in event totals and currently active resource, worker, blob URL, track-load, and
  asset-request counts.

History is bounded to 4,000 events, 120 checkpoints, 80 session records, and 100 failed asset events. Resource owner
labels are capped per identity. Resource object identities use `WeakMap`; the store holds only `WeakRef`s and scalar
metadata, never strong references to Three.js resource objects. Active-session snapshot providers are removed on
teardown. Dispose listeners remain attached to still-live observed resources until their dispose event, allowing the
report to flag resources that outlive their session; they are removed when disposal is observed. Collected resources
without a dispose event are recorded at the next checkpoint.

## Interpretation limits

- `renderer.info.memory` values are Three.js object counts, not physical GPU bytes. Render calls/triangles are renderer
  counters at the time of a checkpoint, not a byte measurement or a full-frame attribution.
- A resource discovered by a scene traversal is **first observed**, not necessarily newly constructed. Explicitly
  instrumented mirror, PMREM, and render-target constructors are observed at creation sites; composer/shadow targets
  are discovered at checkpoints. A short-lived resource created and disposed between checkpoints may be absent.
- Texture metadata includes dimensions and exposed format/type/color-space/mipmap information where available. It does
  not report the actual driver-selected compressed format, upload bytes, duplicate physical uploads, or GPU allocation.
  A successful `onUpdate` is observable; upload failures are represented only when they surface as loader errors or
  context events, not as a dedicated low-level GPU upload error.
- Worker pending-job counts are exact only for the LOD and decoder pools that explicitly report them. Generic workers
  are tracked for creation, errors, and termination without guessing message backlog.
- A render-target dispose event indicates object disposal, not proof that the browser returned physical VRAM.
- `resourcesWithoutActiveSession` are still-live objects last observed under a session that has ended. They are useful
  for finding cached or unowned objects, but do not by themselves prove a GPU leak; weakly collected objects are removed
  at the next checkpoint with a separate event.
- No development-HMR disposal hook was added. The audit can expose worker instances that remain active through
  creation/termination events, but it does not itself terminate a shared worker with pending jobs.

The existing application context-loss teardown used `WEBGL_lose_context` on an already-restored context. That explicit
force-loss cleanup call was removed; teardown now performs normal resource disposals and does not force context loss.
This is not evidence that context loss or OOM is fixed.

## Validation

- `npm run typecheck` — passed.
- `npm run verify -- resource-lifecycle` — passed. It checks shared-resource identity deduplication, dispose listener
  cleanup, checkpoint count deltas, and failed asset request cleanup.
- `npm run verify -- opponent-lod` — passed.
- `git diff --check` across the full worktree reports trailing whitespace in unrelated pre-existing changes; no files
  were staged or committed.

Not performed: live browser resource snapshots, repeated race/session cycles, development-versus-production comparison,
or physical GPU memory measurement. See [WEBGL_CONTEXT_STABILITY_REPORT.md](./WEBGL_CONTEXT_STABILITY_REPORT.md).
