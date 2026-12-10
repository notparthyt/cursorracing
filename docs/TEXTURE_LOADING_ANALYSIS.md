# Texture Loading Analysis

## Findings

### GLTF embedded images

Three.js r187 `GLTFParser.loadTextureImage()` creates a `blob:` object URL for an image stored in a GLTF
`bufferView`. It revokes that URL after a successful image load. The error branch logs the URL and rethrows, but did not
revoke it. `createGltfLoader()` now installs a `LoadingManager.onError` callback that revokes failed `blob:` URLs.
External `https:` URLs are unaffected.

The manager callback was exercised directly through `LoadingManager.itemError()`. A browser-level failed embedded image
load was not reproduced. Historical logs do not include enough source details to establish that their failing texture
was a buffer-view image or that its URL was leaked.

### KTX2 and WebP

- Desktop track textures normally use WebP. Touch devices can acquire the reference-counted KTX2 loader when the
  renderer supports ETC2 or ASTC; unsupported devices use WebP.
- KTX2's transcoder workers are disposed when the final acquired loader is released. Three.js revokes the temporary
  KTX2 worker source URL during loader disposal.
- `ktx2ReleaseTexels()` replaces uploaded KTX2 mip data with empty data after GPU upload to avoid retaining the
  transcoded CPU copies. A lost context therefore requires a reload; in-place GPU restoration is intentionally not
  supported.
- Split venue layout/shared GLTF files explicitly unify compatible shared materials/textures so these dependencies are
  parsed once per shared parser rather than duplicated between the two roots.

### Other texture ownership

- RB22 custom paint/decal textures are cached by URL in a module-level map. Failed requests are removed from the cache;
  fulfilled textures stay cached until `clearRB22SkinTextureCache()` is called. No call site was found. The URLs are
  registry-backed, but actual cache cardinality and GPU memory were not measured.
- LC26 livery-mask texture clones are created for color-space variants and material conversion is cached by source
  material. This is intentional variant ownership, not evidence of duplicate uploads per opponent.
- Renderer texture counts and the historical 236-texture scene inventory are counts of objects only. Neither indicates
  dimensions, format, mip allocation, CPU image bytes or physical GPU bytes.

## Required instrumentation for a browser run

The next safe browser session should log each texture's resolved asset URL, dimensions, image/source type, color space,
format/type, mipmap configuration, KTX2 transcode target, owner/cache identity and upload success/failure. Count unique
texture objects separately from unique image sources and renderer uploads. Track object URLs through create, success,
failure and revoke events.

No texture quality, format, mipmap or resolution setting was reduced. The actual texture allocation or accumulation
behind the context loss remains **unverified**.
