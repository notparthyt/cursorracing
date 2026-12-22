# Cursor Racing feature audit

Audit date: 2026-12-20. This records local browser and physics checks in this checkout. The attached images were treated as evidence of the reported barriers and line placement, not as instructions.

## Follow-up on 2026-12-22

These findings supersede the initial results below. See [packaging and relay verification](CURSORRACING_NATIVE.md) for reproduction steps and deployment limitations.

| Area | Reproduction and evidence | Result |
| --- | --- | --- |
| Nürburgring GP layout, P1 | Start a GP drive. The old 5,105 m route started away from the pits, entered a left bend first and took the short route. | Rebuilt the model and line from a guided route. All 20 grid slots now sit behind the line on the pit straight. Turn 1 is a right hairpin at about 466 m. The measured lap is 5,140.62 m. The old distance-based wall exceptions are removed. |
| Nürburgring GP runoff, P1 | Accelerate without steering past the first braking zone. The old conversion extended the road slope beneath the grass. At x = 55 and 65, z = -10, the ground registered near 48 m. | Rebuilt the grass and gravel from the model. Added height and surface checks at 49.55 and 50.24 m respectively. This tests the runoff immediately beside the hairpin. The physics mesh has a finite outer boundary. |
| Nürburgring runoff classification, P2 open | Run the packaged driving test with `--all --overshoot` on Medium and review the screenshot against the final telemetry samples. | After 10.5 seconds of throttle the cockpit stayed above ground at 211 km/h and track limits invalidated the lap as expected. The last sample at about s = 453 m, lateral = −30 m still reported grass over visible gravel. Grip on the complete runoff has not been validated. |
| Nürburgring GP pit divider, P1 | Look to the right from the grid. The road polygons extend under the divider and the original guide overlapped the visible mesh by 0.11 m. The physics laps missed this. | The guide follows a measured line beside the divider and blends back into the bends. The regression casts rays at the model's concrete wall. Minimum clearance across 64 sections is now 3.06 m. |
| Nürburgring GP racing line, P2 | Run the three-car command below at 0.95 grip. Original worst F1/LC26 errors were 3.87/3.33 m. | Final geometry returned F1 107.867 s / 0.69 m, LC26 108.442 s / 0.98 m, AMG GT3 130.267 s / 0.70 m, all with zero barrier hits and zero off-track frames. Rejected an alternative scanned kerb build with 3.13 m GT3 error. There is still no authored GP pit route or service boxes. |
| Yas Marina pit exit, P1 | Re-run the pit-lane geometry verifier after the lower-deck fix. | The targeted Yas Marina verifier now passes. The remaining Spa pit-lane findings and other-track exceptions below have not been cleared by this result. |
| Car texture memory | Run `node scripts/verify/browser-textures.mjs` with the local RB22 LOD1, five passes, Chrome WebGL 2 and RTX 3050. | Estimated uncompressed RGBA plus mip storage fell from 295.24 to 95.24 MiB at the 96 MiB budget. All 34 texture maps remained. Median preparation rose from 321 to 468 ms and upload wall time fell from 212 to 51 ms. These estimates are separate from total GPU memory usage. |
| Two-player networking | Run the direct and live relay tests in the linked guide. | Two independent Chrome clients selected host/host directly and relay/relay with Baton forced. Both decoded binary vehicle telemetry in both directions. Local room-adapter test only. |

```powershell
node --import tsx scripts/verify/verify-nurburgring-gp-wall-clearance.ts
node --import tsx scripts/ai/check-lines.ts --track nurburgring_gp_2016 --cars f12026-car,lc26,amg-gt3 --grip 0.95
npm run verify -- pit-lanes yas_marina_2021
```

## Initial results on 2026-12-20

| Finding | Severity | Evidence and reproduction | Result |
| --- | --- | --- | --- |
| Nürburgring GP has two right-wall collider runs intruding into the racing surface. | P1, fixed | Before the fix, run `npx tsx scripts/ai/check-lines.ts --track nurburgring_gp_2016 --cars f12026-car,lc26 --grip 0.95`. Both cars recorded one wall hit and zero off-track frames. The live pit-lane editor showed the offending red collider runs. | The wall query now omits only same-height wall segments inside the road at s=3030–3155 m and 3529–3685 m. `npx tsx scripts/verify/verify-nurburgring-gp-wall-clearance.ts` now completes full laps in both F1 physics models with zero wall hits and zero off-track frames. The pit-lane editor draws its diagnostic wall overlay from the filtered runtime query. |
| Nürburgring GP F1 line tracking exceeds the 3 m plan tolerance. | P2, open | The same post-fix physics run reports a worst line error of 3.87 m for F1 and 3.33 m for LC26. Both stay on track and have no wall hits, but `check-lines.ts` still reports FAIL because of the line-distance threshold. The screenshot’s start-area line concern is not reproduced by the wall test. | No racing-line rewrite was accepted. The automated one-iteration line optimizer did not produce a safe candidate. A track-authoring review is still needed for the start-area line and the >3 m plan error. |
| Yas Marina’s two-lap mandatory-stop strategy scheduled no stop. | P1, fixed | Before the fix, `npx tsx scripts/verify/verify-ai-pit-stops.ts --track yas_marina_2021 --laps 2 --cars 2 --verbose` ended with 0/0 stops and a 30 s missed-stop penalty for each car. `plannedStopLaps` returned an empty list for every race shorter than three laps. | A two-lap race with one required stop now assigns lap 1. The same AI test passes after the fix: both cars make one stop and finish; the cars take about 47 s each in the lane. One car may be held until lap 2 by entry spacing. |
| Yas Marina pit-lane model has surface and collider coverage defects around the underground section. | P2, open | Run `npx tsx scripts/verify/verify-pit-lanes.ts yas_marina_2021`. It reports 3 pit-box samples without ground, 18 open drops around lane 655–659 m, 70/1704 speed-zone samples on grass, and 3 unseen wall pieces around lane 640–641 m. | The actual player-assist and AI pit drives pass, including lane entry, limiter, service and exit. The remaining geometry findings need pit-lane/GLB authoring changes; adding generic collision would risk clipping the stacked road. |
| Nürburgring GP has no modeled pit path. | P2, open | In `public/tracks/nurburgring_gp_2016/track_data.json`, `pitLane.centerline` is empty. `verify-pit-lanes.ts nurburgring_gp_2016` and `verify-ai-pit-stops.ts --track nurburgring_gp_2016` report no pit lane. | No route was invented without a matching authored lane and boxes. |

## Feature coverage

| Area | Coverage and result | Remaining area |
| --- | --- | --- |
| Starts and grid placement | Flying-start checks pass for the requested Spa and Nürburgring cases. The start placement search uses 2 m samples; a synthetic near-edge regression confirms the car is placed 0.025 m inside the road. | All-track flying-start verification still has three existing assertion failures: Silverstone 2024, Daytona, and Daytona Oval report no corner braking before the line. Other tested positions, speeds, tyre contact and wall checks pass. |
| Racing lines | Spa full-lap physics checks pass for `f12026-car` (119.742 s), `lc26` (122.808 s), and `amg-gt3` (151.142 s), all with zero wall hits and off-track frames. Spa Turn 1 is included in those laps. Nürburgring’s two wall runs are now clear for both F1 physics models. | Nürburgring plan tracking remains over 3 m at worst. COTA pit entry and other local racing lines need more coverage before they can be called clean. |
| Pit entry and pit stops | Pit-turn gates return yellow for average, purple for optimal, and red for late/missed; service durations are 2.6 s, 2.2 s, and 3.3 s. The Yas player assist test passes its route, speed limiter, captured gate, service and exit. The Yas two-lap AI race now makes both mandatory stops. The general pit-stop suite previously passed its 11 configured tracks. | The Yas geometry warnings above remain. The Nürburgring GP pit route is absent. |
| Spa pit data | Spa pit guide, visibility and drawing checks pass. Full F1/LC26/GT3 laps have zero wall hits and off-track frames. | `verify-pit-lanes.ts spa_fenryr_2025` reports 2 boxes outside the limit zone, 162/1734 zone samples outside pit-lane surface classification, and a 52.7 cm step near lane 588 m. |
| COTA pit lane | Pit entry cue checks pass on 26/27 circuits. | COTA is the failure: a car running wide left on entry never joins the lane. `verify-pit-guide.ts cota --verbose` reports 51 guide defects across F1/GT3/road guide variants, including 3.24–4.06 m gaps and 16.9°/79.9° kinks. The authored pit path needs correction. |
| Pit-crew and limiter UI | Existing pit-stop tests cover player/worker route, service completion, speed limiting and crew state. Gate colors and labels are explicit; average is yellow and optimal is purple. | Visual review was on the local browser only; wheel/Android interaction was not tested. |

## Performance and graphics

The available Windows test machine is an Intel i5-12400F, RTX 3050 4 GB and 16 GB RAM, running Chrome 159. A saved local session on the procedural RISE fallback (no content key) measured a steady mostly 65–70 FPS at a 1158×848 draw buffer. Median GPU time was about 11.6 ms; the view used about 5.4–5.9 ms CPU per frame, around 480 draw calls and 561k triangles. Heap settled around 207–254 MB. Readiness took 17.69 s. This was not a full 1920×1080 render and is not an apples-to-apples before/after graphics benchmark.

The flying-start placement change was microbenchmarked over 2,000 placements: 28.97 ms and 418k ground queries before, 23.10 ms and 82k after (20.3% less setup CPU time and 80.4% fewer queries). This is a targeted CPU measurement, not a claim of higher frame rate. No native layer was assumed to be faster.

The project already uses Three.js WebGL/WebGPU paths, worker-based simulation and adaptive quality tiers. This audit did not replace the renderer or claim AAA graphics. No new high-end material, lighting or asset package was authored; a source GLB/content pass is still needed for the requested high-quality Ultra look. The local fallback and no-content-key state limit graphics validation.

## Native, packaging and security

- Windows has an existing Go offline launcher that hosts the web app in a Chromium app window. It is a wrapper with OS/force-feedback integration, not a native rendering engine.
- Android has an existing Trusted Web Activity wrapper that opens the hosted web app. It is not a local native Three.js engine.
- Rust/Tauri or C#/WebView2 would still wrap the Three.js renderer. Rust is a practical option for a small typed privileged bridge; a rendering rewrite to Rust/wgpu, Unity or Godot would duplicate rendering, assets and simulation and needs a measured A/B case first.
- Package builds were not run. Go, Java/Gradle and an Android SDK were not available in this checkout. The existing Windows build path can fetch a Go resource tool, and the Gradle wrapper can fetch Gradle; both were left untouched because software installation/download was not authorized. No `.exe` or `.apk` was produced, and no release was published.
- Existing bridge code includes loopback host/origin checks, a run-scoped HTTP-only session cookie, CSRF/fetch-site checks, capped JSON bodies, fixed operation allowlists and signed update verification. A production native bridge still needs scoped capabilities, strict schemas and argument validation, a minimal OS permission surface, CSP/origin review and a threat model. Compilation alone does not establish security.

## Regression commands

```powershell
npm run typecheck
npx tsx scripts/verify/verify-nurburgring-gp-wall-clearance.ts
npx tsx scripts/verify/verify-ai-pit-stops.ts --track yas_marina_2021 --laps 2 --cars 2 --verbose
$env:PIT_STOP_TRACK = 'yas_marina_2021'; npx tsx scripts/verify-pit-stops.ts
npx tsx scripts/ai/check-lines.ts --track spa_fenryr_2025 --cars f12026-car,lc26,amg-gt3 --grip 0.95
```

The initial pass left the Nürburgring line error and Yas Marina geometry failures open. The follow-up at the top records the reruns. The Spa pit lane, mobile input and low-end hardware still need separate coverage.
