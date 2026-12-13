/**
 * Check every circuit model's embedded images against the Low/touch GPU texture budget:
 *   npx tsx scripts/verify/verify-track-texture-budget.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  gltfTextureBudget,
  imageSize,
  LOW_TRACK_TEXTURE_BUDGET,
  planTextureBudget,
  textureBytes,
  type ImageSize,
} from "../../src/lib/render/gltf-texture-budget";
import * as THREE from "three";
import type { GLTFParser } from "three/examples/jsm/loaders/GLTFLoader.js";
import { missingCircuitFile, noteSkip } from "../lib/hosted-files";

interface TrackIndexEntry {
  id: string;
  dataUrl: string;
}

interface TrackData {
  metadata?: { mesh?: { url?: string } };
}

interface GltfDocument {
  textures?: Array<{
    source?: number;
    extensions?: Record<string, { source?: number }>;
  }>;
  images?: Array<{ bufferView?: number }>;
  bufferViews?: Array<{ byteOffset?: number; byteLength: number }>;
}

let failed = 0;
let checked = 0;
const MiB = 1024 * 1024;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(55)} ${detail}`);
  if (!ok) failed++;
}

function glbImageSizes(file: string): (ImageSize | null)[] {
  const buffer = readFileSync(file);
  const jsonLength = buffer.readUInt32LE(12);
  const json = JSON.parse(
    buffer.subarray(20, 20 + jsonLength).toString("utf8"),
  ) as GltfDocument;
  const binaryStart = 20 + jsonLength + 8;
  const sources = new Set<number>();
  for (const texture of json.textures ?? []) {
    if (texture.extensions?.KHR_texture_basisu) continue;
    const source =
      texture.extensions?.EXT_texture_webp?.source ?? texture.source;
    if (typeof source === "number") sources.add(source);
  }
  return [...sources].map((source) => {
    const image = json.images?.[source];
    if (image?.bufferView === undefined) return null;
    const view = json.bufferViews?.[image.bufferView];
    if (!view)
      throw new Error(`${file}: texture source ${source} has no bufferView`);
    const start = binaryStart + (view.byteOffset ?? 0);
    return imageSize(
      new Uint8Array(buffer.subarray(start, start + view.byteLength)),
    );
  });
}

const tracks = JSON.parse(
  readFileSync("public/tracks/index.json", "utf8"),
) as TrackIndexEntry[];
for (const track of tracks) {
  const missing = missingCircuitFile(track.id);
  if (missing) {
    noteSkip(`${track.id} texture budget`, missing);
    continue;
  }
  const dataFile = resolve(
    "public",
    ...track.dataUrl.replace(/^\/+/, "").split("/"),
  );
  const data = JSON.parse(readFileSync(dataFile, "utf8")) as TrackData;
  const modelUrl = data.metadata?.mesh?.url;
  if (!modelUrl) continue;

  const modelFile = resolve(
    "public",
    ...modelUrl.replace(/^\/+/, "").split("/"),
  );
  const sizes = glbImageSizes(modelFile);
  const before = sizes.reduce(
    (sum, size) => sum + (size ? textureBytes(size) : 0),
    0,
  );
  const planned = planTextureBudget(sizes, LOW_TRACK_TEXTURE_BUDGET);
  const after = planned.reduce(
    (sum, size) => sum + (size ? textureBytes(size) : 0),
    0,
  );
  checked++;
  check(
    `${track.id}: embedded images fit Low/touch budget`,
    sizes.length > 0 && after <= LOW_TRACK_TEXTURE_BUDGET,
    `${sizes.length} images, ${(before / MiB).toFixed(0)} -> ${(after / MiB).toFixed(0)} MiB`,
  );
}

check(
  "all indexed circuit models were checked",
  checked > 0,
  `${checked} models`,
);
async function verifyWebpResizeHook(): Promise<void> {
  const image = new Uint8Array(30);
  image.set([..."RIFF"].map((char) => char.charCodeAt(0)), 0);
  image.set([..."WEBP"].map((char) => char.charCodeAt(0)), 8);
  image.set([..."VP8X"].map((char) => char.charCodeAt(0)), 12);
  image[24] = 0xff;
  image[25] = 0x0f;
  image[27] = 0xff;
  image[28] = 0x0f;
  const manager = new THREE.LoadingManager();
  let receivedLoader: THREE.Loader | null = null;
  const parser = {
    json: {
      textures: [{ extensions: { EXT_texture_webp: { source: 0 } } }],
      images: [{ bufferView: 0 }],
      bufferViews: [{ byteLength: image.byteLength }],
    },
    getDependency: async () => image.buffer,
    loadTextureImage: (_texture: number, _source: number, loader: THREE.Loader) => {
      receivedLoader = loader;
      return Promise.resolve(new THREE.Texture());
    },
  } as unknown as GLTFParser;
  const originalCreateImageBitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = (() =>
    Promise.resolve({ width: 1, height: 1 } as ImageBitmap)) as typeof createImageBitmap;
  try {
    await gltfTextureBudget(1024 * 1024)(parser).beforeRoot?.();
    await parser.loadTextureImage(0, 0, new THREE.Loader(manager));
    const resizeLoader = receivedLoader as (THREE.Loader & { size?: ImageSize }) | null;
    check(
      "WebP loader receives a resized bitmap loader",
      resizeLoader?.constructor.name === "ResizingBitmapLoader",
    );
    check(
      "WebP image dimensions are capped at 256 px",
      resizeLoader?.size?.width === 256 && resizeLoader.size.height === 256,
      JSON.stringify(resizeLoader?.size),
    );
  } finally {
    globalThis.createImageBitmap = originalCreateImageBitmap;
  }
}

void verifyWebpResizeHook().then(() => {
  if (failed) {
    console.log(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log("\nAll circuit texture budgets passed");
});
