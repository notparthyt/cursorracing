# Draw Call Analysis

## Measured result

The live 22-car Spa sample reported 1872 draw calls/frame in the latest 10-second row:

- Main scene: 1838.218/frame.
- Rear-view mirror: 30.291/frame.
- Mirror overlay: 1/frame.
- Tone map/grade: 1/frame.
- Rain lens: 1/frame.
- Reflection probe and PMREM: less than 1/frame amortized across the sample.

No shadow draw-call subset was observed.

## Scene draw-call inventory

The latest scene scan reported:

- 5345 scene objects.
- 2552 meshes.
- 1 instanced mesh.
- 1160 geometries.
- 761 materials.
- 236 textures.
- 1567 visible meshes.
- 363 hidden renderables.
- 599 objects outside the player frustum.
- 1908 shadow-casting objects.

The 22-car opponent category contained 2108 mesh objects, 1286 visible meshes, and 1597 shadow-casting objects.

## Ranked contributors

The report’s accumulated object attribution is useful for finding high-cost named objects, but values are accumulated across frames and passages. The top values from the 22-car JSON were:

1. `Mesh#696a1687` - environment - 7864 accumulated calls.
2. `Mesh#24b4e0bd` - player car - 6648 accumulated calls.
3. `Object_49961_7` - player car - 6648 accumulated calls.
4. `Object_49961_8` - player car - 6648 accumulated calls.
5. `Glass_M_Glass_0` - player car - 6648 accumulated calls.

The glass and player-car mesh values require inspection of material groups and repeated frame accumulation before classifying them as exact per-frame contributors. They are retained here as measured ranked-attribution entries, not as proof of an optimization effect.

## Dominant root cause

The opponent field expands the scene from 1985 objects/1096 meshes in the one-car sample to 5345 objects/2552 meshes in the 22-car sample. The player-camera draw call count rose from 309.537/frame to 1838.218/frame. Most of the direct draw-call increase is therefore tied to opponent model submissions and repeated model material/mesh groups, not the HUD or post-processing.

## Investigation priorities

1. Add stable categories/names to opponent mesh roots and player model roots.
2. Inspect material reuse and geometry/material groups for the player and opponent models.
3. Validate whether opponent LOD 1 is suitable for the current distance/camera.
4. Measure repeated geometry and material instances per object.
5. Validate mirror and reflection passes for legitimate full/partial scene rendering.

No merge or removal is recommended until stable per-frame, per-pass rankings are collected.

