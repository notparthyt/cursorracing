import * as THREE from "three";
import type { GLTFLoaderPlugin, GLTFParser } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * Budgets for embedded GLB images: sizes come from image headers, then the largest images are resized first with
 * createImageBitmap so their full-size copies never stay in memory. This avoids a canvas fallback that could
 * premultiply the alpha of normal and finish maps.
 */

/** One car body's textures on a phone, decoded RGBA with mipmaps (bytes) */
export const PHONE_CAR_TEXTURE_BUDGET = 96 * 1024 * 1024;
/** A circuit model's embedded textures on Low or touch devices, decoded RGBA with mipmaps (bytes) */
export const LOW_TRACK_TEXTURE_BUDGET = 128 * 1024 * 1024;
/** An image's longer side never goes below this (px) */
const MIN_SIDE = 256;

export interface ImageSize {
  width: number;
  height: number;
}

/** What an image takes on the GPU: 4 bytes per texel, a third more for its mipmaps */
export function textureBytes(size: ImageSize): number {
  return Math.round((size.width * size.height * 16) / 3);
}

/** A JPEG's frame size: the first start-of-frame marker (any coding but the table and arithmetic-conditioning ones) */
function jpegSize(b: Uint8Array): ImageSize | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    // Fill bytes, then markers that carry no length
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      i += 2;
      continue;
    }
    const length = (b[i + 2] << 8) | b[i + 3];
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame)
      return {
        height: (b[i + 5] << 8) | b[i + 6],
        width: (b[i + 7] << 8) | b[i + 8],
      };
    i += 2 + length;
  }
  return null;
}

/** A JPEG, PNG or WebP file's width and height from its header; null for anything else */
export function imageSize(b: Uint8Array): ImageSize | null {
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) return jpegSize(b);
  const tag = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (b.length >= 30 && tag(0) === "RIFF" && tag(8) === "WEBP") {
    const chunk = tag(12);
    if (chunk === "VP8X")
      return {
        width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)),
        height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)),
      };
    if (chunk === "VP8 ")
      return {
        width: (b[26] | (b[27] << 8)) & 0x3fff,
        height: (b[28] | (b[29] << 8)) & 0x3fff,
      };
    if (chunk === "VP8L") {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      };
    }
  }
  return null;
}

/**
 * The sizes that fit `budget`: the largest image (by area, the first of equals) is halved until the total fits or
 * every image is down to MIN_SIDE on its longer side. Unknown sizes (null) stay null and count nothing.
 */
export function planTextureBudget(sizes: readonly (ImageSize | null)[], budget: number): (ImageSize | null)[] {
  const out = sizes.map((s) => (s ? { ...s } : null));
  let total = out.reduce((sum, s) => sum + (s ? textureBytes(s) : 0), 0);
  while (total > budget) {
    let pick = -1;
    for (let i = 0; i < out.length; i++) {
      const s = out[i];
      if (!s || Math.max(s.width, s.height) / 2 < MIN_SIDE) continue;
      if (pick < 0 || s.width * s.height > out[pick]!.width * out[pick]!.height) pick = i;
    }
    if (pick < 0) break;
    const s = out[pick]!;
    total -= textureBytes(s);
    s.width = Math.max(1, Math.round(s.width / 2));
    s.height = Math.max(1, Math.round(s.height / 2));
    total += textureBytes(s);
  }
  return out;
}

const BITMAP_OPTIONS = {
  premultiplyAlpha: "none",
  colorSpaceConversion: "none",
} as const;
let warnedNoResize = false;

/**
 * Decodes an image at `size`. A browser that ignores createImageBitmap's resize (or throws on it) gives the image at
 * its own size: the texture is right, only the memory isn't saved
 */
export async function decodeImageAt(source: Blob | ImageBitmapSource, size: ImageSize): Promise<ImageBitmap> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(source, {
      ...BITMAP_OPTIONS,
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: "high",
    });
  } catch {
    bitmap = await createImageBitmap(source, BITMAP_OPTIONS);
  }
  if ((bitmap.width !== size.width || bitmap.height !== size.height) && !warnedNoResize) {
    warnedNoResize = true;
    console.warn(`Embedded textures keep their full size: this browser decoded ${bitmap.width} x ${bitmap.height} for ${size.width} x ${size.height}`);
  }
  return bitmap;
}

/** GLTFLoader's image loader for one smaller image: an ImageBitmap at the planned size, as three's ImageBitmapLoader gives */
class ResizingBitmapLoader extends THREE.Loader<ImageBitmap> {
  readonly isImageBitmapLoader = true;

  constructor(
    private readonly size: ImageSize,
    manager: THREE.LoadingManager
  ) {
    super(manager);
  }

  load(url: string, onLoad: (bitmap: ImageBitmap) => void, _onProgress?: unknown, onError?: (err: unknown) => void): void {
    this.manager.itemStart(url);
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`Could not load embedded image: ${res.status} ${res.statusText}`);
        return res.blob();
      })
      .then((blob) => decodeImageAt(blob, this.size))
      .then(
        (bitmap) => {
          onLoad(bitmap);
          this.manager.itemEnd(url);
        },
        (err) => {
          onError?.(err);
          this.manager.itemError(url);
          this.manager.itemEnd(url);
        }
      );
  }
}

/** A GLTFLoader plugin that fits embedded images to `budget`; KTX2 textures remain compressed and unchanged. */
export function gltfTextureBudget(budget: number): (parser: GLTFParser) => GLTFLoaderPlugin {
  return (parser) => {
    /** Source image index -> its smaller size */
    const planned = new Map<number, ImageSize>();
    const plainSource = (textureIndex: number): number | undefined => {
      const def = parser.json.textures?.[textureIndex] as { source?: number; extensions?: Record<string, { source?: number }> } | undefined;
      if (!def || def.extensions?.KHR_texture_basisu) return undefined;
      const source = def.extensions?.EXT_texture_webp?.source ?? def.source;
      return typeof source === "number" ? source : undefined;
    };
    return {
      name: "librecorsa_gltf_texture_budget",
      beforeRoot: async () => {
        if (typeof createImageBitmap !== "function") return;
        const images: { bufferView?: number }[] = parser.json.images ?? [];
        const sources = new Set<number>();
        (parser.json.textures ?? []).forEach((_: unknown, i: number) => {
          const src = plainSource(i);
          if (src !== undefined && images[src]?.bufferView !== undefined) sources.add(src);
        });
        const list = [...sources];
        // The binary chunk is in memory: these are copies of each image's bytes, which the texture loads reuse
        const sizes = await Promise.all(list.map(async (src) => imageSize(new Uint8Array((await parser.getDependency("bufferView", images[src].bufferView!)) as ArrayBuffer))));
        const plan = planTextureBudget(sizes, budget);
        list.forEach((src, k) => {
          const from = sizes[k];
          const to = plan[k];
          if (from && to && (to.width < from.width || to.height < from.height)) planned.set(src, to);
        });
        const loadTextureImage = parser.loadTextureImage.bind(parser);
        parser.loadTextureImage = (textureIndex, sourceIndex, loader) => {
          const size = planned.get(sourceIndex);
          if (!size || (loader as THREE.Loader & { isKTX2Loader?: boolean }).isKTX2Loader) {
            return loadTextureImage(textureIndex, sourceIndex, loader);
          }
          return loadTextureImage(textureIndex, sourceIndex, new ResizingBitmapLoader(size, loader.manager));
        };
      },
    };
  };
}
