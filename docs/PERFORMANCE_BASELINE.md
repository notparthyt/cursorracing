# Performance baseline

## Test setup

Measured on 2026-12-06 in the integrated VS Code Chromium browser (Chrome 150 / Electron 43) on Windows, with an
NVIDIA RTX 3050, 12 logical cores, and 16 GB of memory. The viewport and drawing buffer were 1920x1080 at DPR 1.

The run used the existing Next development server, not a production build. It was a Spa race with 21 AI opponents and
the player (22 cars), High graphics, 100% render scale, adaptive quality off, no FPS cap, and heavy rain with a flooded
surface. The rain was dynamic. Development-server and Electron overhead, the changing race state, and the weather mean
these numbers are diagnostic rather than a production guarantee.

The session report samples 10-second windows. `work50` is the median time the page spent processing a drawn frame;
worker percentage is the simulation worker's busy share. The two initial stable baseline windows were:

| FPS | Frame p50 | Frame p95 | Page work p50 | Worker busy |
| ---: | ---: | ---: | ---: | ---: |
| 12.43 | 66.7 ms | 93.4 ms | 52.9 ms | 60.8% |
| 15.00 | 66.6 ms | 80.1 ms | 50.1 ms | 60.1% |

React profiling in the same baseline showed about 22 commits/s, 6.2-6.4 ms average per commit, and about 141 ms of
React work per second.

## First change and follow-up

The driving HUD telemetry synchronization was reduced from 30 Hz on desktop to 20 Hz (50 ms); paused/menu updates
remain at 4 Hz. Physics, AI count, simulation cadence, graphics quality, resolution, and render scale were not changed.
The change is in [`src/lib/drive-session.ts`](../src/lib/drive-session.ts).

A follow-up race used the same viewport, track, 22-car field, graphics settings, and flooded heavy-rain conditions.
Two representative 10-second windows from the later run, after the renderer counters were added, were:

| FPS | Frame p50 | Frame p95 | Page work p50 | Draw calls/frame | Triangles/frame | Worker busy |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 16.48 | 53.4 ms | 93.3 ms | 47.3 ms | 5,652 | 22,896,656 | 29.2% |
| 15.34 | 66.6 ms | 80.1 ms | 48.2 ms | 5,512 | 22,392,027 | 62.2% |

The two later React profiler windows recorded 23.1-24.0 commits/s, 5.46-5.69 ms average per commit, and
131.2-131.6 ms of React work per second. This is suggestive of a small reduction in React cost, but it is not a
controlled A/B test; the frame-time results remain noisy. Other windows in the same run ranged from 12 to 46 FPS.
Treat the HUD cadence as an experiment, not a proven overall performance improvement.

## Measurement limits

- The baseline predates draw-call and triangle collection, so those values have no baseline comparison yet.
- The new renderer counters aggregate the main view and all offscreen/post-processing renders in a frame; they do not
  attribute cost to a specific pass or measure GPU execution time.
- No production-build benchmark, 1% low, or repeated randomized A/B result has been collected.
- Measurements used `?perf=1&profile` in the running development app; development React profiling is not representative
  of production.

## Validation performed

- `npm run typecheck` — passed.
- `node --disable-warning=THREE_CJS_DEPRECATED --import tsx scripts/verify-sim-worker-perf.ts` — passed.
- Browser run at 1920x1080 with 21 AI opponents — confirmed the 22-car field and reported the new draw-call and triangle
  values.
