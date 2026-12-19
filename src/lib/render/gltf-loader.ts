import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder as ThreeMeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { activeKtx2Loader, ktx2ReleaseTexels, ktx2TextureCheck } from "@/lib/render/ktx2";
import { isSealed, openSealed } from "@/lib/sealed-content";
import { gltfTextureBudget } from "@/lib/render/gltf-texture-budget";

type DecodeArgs = Parameters<typeof ThreeMeshoptDecoder.decodeGltfBufferAsync>;

/** Worker threads stop after this long with nothing to decode, so their memory goes back between loads (ms) */
const WORKER_IDLE_MS = 15_000;
/** How long the workers get to answer their first decode before the main thread does it instead (ms) */
const WORKER_PROBE_MS = 5_000;
/**
 * Four vertices of four bytes (1..16), meshopt-encoded: the decode every worker start is checked with. A worker that
 * cannot start (a blocked blob: URL, no WebAssembly in workers) would otherwise leave the load waiting forever
 */
const PROBE_SOURCE = [
  160, 1, 63, 0, 0, 0, 8, 8, 8, 1, 63, 0, 0, 0, 8, 8, 8, 1, 63, 0, 0, 0, 8, 8, 8, 1, 63, 0, 0, 0, 8, 8, 8, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4,
];

/** The usual decoder pool, or a smaller pool on two-core machines when the player opts in. */
export function meshoptWorkerCountFor(logicalProcessors: number, cooperativeOptimization = false): number {
  const cores = Number.isFinite(logicalProcessors) && logicalProcessors > 0 ? logicalProcessors : 4;
  if (cooperativeOptimization && cores <= 2) return 1;
  return Math.min(4, Math.max(2, Math.floor(cores / 2)));
}

let cooperativeOptimization = false;
let pending = 0;
let workersReady: Promise<boolean> | null = null;
let workersFailed = false;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let workerConfigurationDirty = false;

function resetWorkersWhenIdle(): void {
  if (idleTimer !== null) clearTimeout(idleTimer);
  idleTimer = null;
  workersReady = null;
  workersFailed = false;
  workerConfigurationDirty = false;
  ThreeMeshoptDecoder.useWorkers(0);
}

/** Selects the decoder pool for subsequent loads; if idle, it releases the old worker pool immediately. */
export function setMeshoptCooperativeOptimization(on: boolean): void {
  if (cooperativeOptimization === on) return;
  cooperativeOptimization = on;
  if (pending !== 0) workerConfigurationDirty = true;
  else resetWorkersWhenIdle();
}

function workerCount(): number {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency : 4;
  return meshoptWorkerCountFor(cores, cooperativeOptimization);
}

/** Whether this runtime can run the decoder's workers (a browser; Node scripts decode on their own thread) */
const workersAvailable = () =>
  typeof window !== "undefined" && typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof URL?.createObjectURL === "function";

function startWorkers(): Promise<boolean> {
  if (workersReady) return workersReady;
  workersReady = (async () => {
    try {
      ThreeMeshoptDecoder.useWorkers(workerCount());
      const probe = ThreeMeshoptDecoder.decodeGltfBufferAsync(4, 4, new Uint8Array(PROBE_SOURCE), "ATTRIBUTES", "NONE");
      const out = await Promise.race([probe, new Promise<null>((resolve) => setTimeout(() => resolve(null), WORKER_PROBE_MS))]);
      if (out && out.length === 16 && out.every((b, i) => b === i + 1)) return true;
      console.warn("Model decoding stays on the main thread: its worker threads did not answer");
    } catch (err) {
      console.warn("Model decoding stays on the main thread:", err);
    }
    workersFailed = true;
    ThreeMeshoptDecoder.useWorkers(0);
    return false;
  })();
  return workersReady;
}

/** After a quiet spell the workers stop (their WebAssembly memory with them); the next model starts them again */
function scheduleIdleStop(): void {
  if (idleTimer !== null) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (pending > 0 || !workersReady) return;
    const ready = workersReady;
    workersReady = null;
    void ready.then((ok) => {
      // A load that started meanwhile keeps them
      if (ok && pending === 0 && workersReady === null) ThreeMeshoptDecoder.useWorkers(0);
    });
  }, WORKER_IDLE_MS);
}

/**
 * three's meshopt decoder, decoding on worker threads in the browser: a circuit holds hundreds to thousands of
 * compressed buffers, which took 18-82 ms of the main thread to decode on a fast desktop (a few times that on a
 * phone); with the workers the main thread spends 3-14 ms handing them over. The workers start with the first model
 * and stop when no model has loaded for a while; where they can't run, the decoder works as before.
 */
export const MeshoptDecoder: typeof ThreeMeshoptDecoder = {
  ...ThreeMeshoptDecoder,
  async decodeGltfBufferAsync(...args: DecodeArgs): Promise<Uint8Array> {
    if (workersFailed || !workersAvailable()) return ThreeMeshoptDecoder.decodeGltfBufferAsync(...args);
    pending++;
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    try {
      // Without workers three decodes on this thread (useWorkers(0) above), with the same result
      await startWorkers();
      return await ThreeMeshoptDecoder.decodeGltfBufferAsync(...args);
    } finally {
      if (--pending === 0) {
        if (workerConfigurationDirty) resetWorkersWhenIdle();
        else scheduleIdleStop();
      }
    }
  },
};

/**
 * A GLTFLoader that opens sealed files first (sealed-content.ts): the hosted cars and circuits are sealed on R2. The
 * download is still three's (with its progress and the X-File-Size it reads); the file is opened when it is parsed, so
 * `load`, `loadAsync`, `parse` and `parseAsync` all take sealed and plain files alike.
 */
class SealedGltfLoader extends GLTFLoader {
  override parse(data: ArrayBuffer | string, path: string, onLoad: (gltf: GLTF) => void, onError?: (event: ErrorEvent) => void): void {
    if (typeof data === "string" || !isSealed(data)) {
      super.parse(data, path, onLoad, onError);
      return;
    }
    openSealed(data).then(
      (plain) => {
        // As three's load() does around parse: a file that throws fails its load rather than leaving it waiting
        try {
          super.parse(plain, path, onLoad, onError);
        } catch (err) {
          onError?.(err as ErrorEvent);
        }
      },
      (err: unknown) => {
        console.warn("[models]", err instanceof Error ? err.message : err);
        onError?.(err as ErrorEvent);
      }
    );
  }
}

/**
 * A GLTFLoader that also reads meshopt-compressed files: the Pages deploy compresses the car models
 * (scripts/cars/compress-car-glb.mjs) while the repository keeps them raw, so the same loader has to take both.
 * While a circuit load holds the KTX2 loader (ktx2.ts) it also reads KTX2 textures, and a KTX2 texture that fails
 * fails the whole load. KTX2 textures let go of their transcoded data once they are on the GPU. Every model the game
 * loads comes through here, so every one may be sealed.
 */
export function createGltfLoader(options: { embeddedTextureBudget?: number } = {}): GLTFLoader {
  const manager = new THREE.LoadingManager();
  manager.onError = (url) => {
    if (url.startsWith("blob:") && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(url);
    }
  };

  const loader = new SealedGltfLoader(manager)
    .setMeshoptDecoder(MeshoptDecoder)
    .register(ktx2TextureCheck)
    .register(ktx2ReleaseTexels)
    .register((parser) => ({
      name: "librecorsa_embedded_image",
      async loadTexture(textureIndex: number): Promise<THREE.Texture> {
        const textureDef = parser.json.textures?.[textureIndex];
        const sourceIndex = textureDef?.source;
        if (typeof sourceIndex !== "number") throw new Error(`Missing GLTF texture source ${textureIndex}`);
        const sourceDef = parser.json.images?.[sourceIndex] as
          | { bufferView?: number; mimeType?: string; extensions?: Record<string, unknown> }
          | undefined;

        if (typeof createImageBitmap !== "function") {
          return parser.loadTextureImage(textureIndex, sourceIndex, parser.textureLoader);
        }
        if (sourceDef?.bufferView === undefined || sourceDef.extensions) {
          return parser.loadTextureImage(textureIndex, sourceIndex, parser.textureLoader);
        }

        const bytes = await parser.getDependency("bufferView", sourceDef.bufferView);
        const arrayBuffer = bytes instanceof ArrayBuffer
          ? bytes
          : (() => {
              const view = bytes as ArrayBufferView;
              const copy = new Uint8Array(view.byteLength);
              copy.set(new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength));
              return copy.buffer as ArrayBuffer;
            })();
        const blob = new Blob([arrayBuffer], { type: sourceDef.mimeType || "image/png" });

        let bitmap: ImageBitmap;
        try {
          bitmap = await createImageBitmap(blob, {
            premultiplyAlpha: "none",
            colorSpaceConversion: "none",
          });
        } catch {
          try {
            bitmap = await createImageBitmap(blob);
          } catch (error) {
            throw error instanceof Error ? error : new Error("Could not decode embedded GLTF texture");
          }
        }

        const texture = new THREE.Texture(bitmap);
        texture.flipY = false;
        texture.needsUpdate = true;
        texture.name = textureDef.name || sourceDef.mimeType || "";

        const sampler = parser.json.samplers?.[textureDef.sampler ?? 0];
        texture.magFilter = sampler?.magFilter === 9728 ? THREE.NearestFilter : THREE.LinearFilter;
        texture.minFilter = sampler?.minFilter === 9984
          ? THREE.NearestFilter
          : sampler?.minFilter === 9986
            ? THREE.NearestMipmapNearestFilter
            : sampler?.minFilter === 9987
              ? THREE.LinearMipmapNearestFilter
              : sampler?.minFilter === 9985
                ? THREE.LinearFilter
                : THREE.LinearMipmapLinearFilter;
        texture.wrapS = sampler?.wrapS === 33071 ? THREE.ClampToEdgeWrapping : sampler?.wrapS === 33648 ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
        texture.wrapT = sampler?.wrapT === 33071 ? THREE.ClampToEdgeWrapping : sampler?.wrapT === 33648 ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
        return texture;
      },
    }));
  if (options.embeddedTextureBudget !== undefined) loader.register(gltfTextureBudget(options.embeddedTextureBudget));
  const ktx2 = activeKtx2Loader();
  if (ktx2) loader.setKTX2Loader(ktx2);
  return loader;
}
