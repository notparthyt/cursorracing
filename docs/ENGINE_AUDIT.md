# Engine performance audit

## Scope and evidence

This audit covers the client-side Three.js driving loop, the simulation worker, and the telemetry/HUD path. The current
measurements came from the development server and an integrated Chromium browser at 1920x1080, with a player and 21
AI opponents at Spa in heavy rain.

`DriveSession` owns the frame loop, draws the scene through the post-processing chain, updates offscreen views and the
reflection probe, and synchronizes telemetry to the HUD. AI race simulation runs in a worker. Existing cost controls
include adaptive quality, opponent car LOD, simplified opponent shadow proxies, static-mesh merging, scenery LOD and
instancing, and throttled mirror/reflection updates.

## Findings

1. **The main/render path is the leading measured concern.** Two post-change race windows reported 5,512-5,652 average
   Three.js draw calls and 22.39-22.90 million triangles per rendered frame. Page work p50 was 47.3-48.2 ms, frame p95
   was 80.1-93.3 ms, and the measured rate was 15.3-16.5 FPS. These counters include all renderer passes in the frame;
   they are not a main-camera-only count or GPU-time measurement.
2. **The simulation worker is not the only bottleneck.** Worker busy share varied from 29.2% to 62.2% in those same
   windows. Its longest reported wake was 72.6 ms in one window and 38.1 ms in the other, so worker scheduling still
   merits observation, but the high page work and render counters warrant investigating the rendering path first.
3. **HUD/React work is material but not isolated.** The 30 Hz to 20 Hz driving HUD update experiment was followed by
   profiler windows at 23.1-24.0 commits/s and 131.2-131.6 ms of React work/s, versus a baseline near 22 commits/s and
   141 ms/s. This is a small, noisy difference and does not establish causality.
4. **Per-pass attribution is missing.** The reflection probe, rear-view mirror, main post-processing render, and shadow
   maps all contribute to the current frame-level renderer totals. No individual pass has yet been proven to dominate.

## Changes in this optimization pass

- Driving HUD telemetry synchronization now runs at 20 Hz; paused/menu synchronization remains at 4 Hz. Simulation
  update frequency and physics are unchanged.
- The optional `?perf=1` report now records average draw calls and triangles per rendered frame. It temporarily disables
  Three.js automatic per-render counter resets and resets counters once per animation frame so multiple rendering
  passes are included. The original `autoReset` value is restored when the drive session is disposed.
- The instrumentation is opt-in and does not change rendering behavior when `?perf=1` is absent.

## Not changed

No visual quality tier, resolution, AI population, AI detail policy, or physics fidelity was reduced. The measured
numbers are from a development build and should not be used as release-performance claims.
