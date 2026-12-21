// Ported from @takram/three-geospatial (MIT, Copyright (c) 2024 Shota Matsuda).
import { Fn, frameId, screenCoordinate, texture3D, vec3 } from 'three/tsl'
import { createJitterTexture } from '../../../textures/loadBakedCloudTextures'

// The same 128 x 128 x 64 blue-noise volume as the cloud pass uses.
// Share one sampler per module, including the very first offline frame.
export const stbnTexture = texture3D(createJitterTexture())

export const stbn = /*#__PURE__*/ Fn(() => {
  return stbnTexture
    .sample(vec3(screenCoordinate.xy, frameId.mod(64)).div(vec3(128, 128, 64)))
    .r.toConst('stbn')
}).once()()
