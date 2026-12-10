# Triangle Analysis

## Measured result

The one-car Spa sample reported 344 draw calls and 3,203,344 triangles/frame in a late 10-second row. The 22-car Spa sample reported 1872 draw calls and 7,703,163 triangles/frame in the latest 10-second row.

Pass breakdown in the 22-car row:

- Main scene: 7,199,289.618 triangles/frame.
- Rear-view mirror: 503,853.382 triangles/frame.
- Mirror overlay: 2 triangles/frame.
- Tone map/grade: 1 triangle/frame.
- Rain lens: 1 triangle/frame.

The 599 objects outside the player frustum were not submitted to the player pass; visible scene inventory estimated 6,635,955 unique visible triangles across the mesh scene before submission/multipass accounting.

## Scene category triangles

At the latest 22-car inventory:

| Category | Visible meshes | Estimated visible triangles |
|---|---:|---:|
| Player car | 89 | 241,200 |
| Opponent cars | 1286 | 3,990,202 |
| Track surface | 7 | 296,416 |
| Kerbs | 5 | 72,196 |
| Barriers | 27 | 451,634 |
| Grandstands | 7 | 39,795 |
| Environment | 130 | 1,304,324 |
| Trees | 9 | 194,088 |
| Lighting | 6 | 46,084 |
| HUD/minimap | 1 | 16 |

Opponent cars contributed 60.1% of estimated unique visible triangles. LOD inventory reported:

- Opponent LOD 0: 33 meshes / 158,921 triangles.
- Opponent LOD 1: 1253 meshes / 3,831,281 triangles.

## Ranked accumulated contributors

The report ranked these object names highest for submitted triangle accumulation:

1. `asphalt_chunk1` - track surface - 455,325,600 accumulated triangles.
2. `asphalt_chunk0` - track surface - 432,036,364 accumulated triangles.
3. `tyres_chunk1` - environment - 331,184,496 accumulated triangles.
4. `tyres_chunk25` - environment - 296,103,192 accumulated triangles.
5. `tyres_chunk0` - environment - 269,742,316 accumulated triangles.

These accumulated rankings should not be read as fixed unique geometry triangle counts. The object hook is currently counting submitted geometry across repeated frames and mirror passes. Stable per-frame/per-pass asset attribution requires further hook validation.

## Multipass and hidden-object checks

- Main scene and rear-view mirror both submit track and environment geometry.
- No minimap Three.js pass exists.
- 363 hidden renderables were reported by the latest scene inventory.
- 599 objects were outside the player frustum.
- 3 objects had frustum culling disabled.
- Reflection probe work is an incremental 256x256 render target and PMREM refresh, not an extra full-resolution main scene submission.

## AC F1 car comparison

No Assetto Corsa F1 pack was provided or measured. A pack cannot be declared better solely from the existing 2M+ GLB claim. For a valid comparison, test each candidate in this engine with the same resolver, LOD system, material count, texture budget, animation rig, shadow casting, and rendered frame. A complete 2M-triangle source model is not necessarily submitted; the engine may display a lower-LOD mesh, and shadow and mirror passes can multiply submissions.

