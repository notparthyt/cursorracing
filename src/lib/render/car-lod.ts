import * as THREE from "three";
import type { CarLodJob, CarLodResult } from "./car-lod-worker";
import { recordResourceLifecycleEvent, recordLifecycleWorkerPending, recordLifecycleWorkerPool } from "@/lib/render/resource-lifecycle-diagnostics";

/**
 * Runtime LOD1 generator and switcher for opponent cars (`>= 45 m` from the player).
 *
 * Each eligible high-poly indexed mesh (`>= 800` tris) is simplified once per shared `BufferGeometry` in a background
 * Web Worker running `MeshoptSimplifier` (0 ms main-thread stalls). The resulting LOD1 `BufferGeometry` shares the
 * exact same vertex attribute buffers (position, normal, uv, tangent, color, `_occlusion`) and swaps ONLY the compact
 * index buffer, so extra VRAM is negligible (~10-20 KB per mesh) and liveries / carbon weave / vertex occlusion / tyre
 * deformation shaders work unchanged.
 *
 * All opponent rigs cloned from the same template share one cached LOD1 `BufferGeometry` per mesh, and the worker
 * automatically terminates after 15 s of idle time to return its WASM heap.
 */

const MIN_TRIS_FOR_LOD = 800;
const DEFAULT_BODY_RATIO = 0.22;
const DEFAULT_TYRE_RATIO = 0.30;
const DEFAULT_TARGET_ERROR = 0.035;
const WORKER_IDLE_MS = 15_000;

export interface OpponentLodOptions {
  /** Close-range sub-pixel meshes hidden entirely at LOD1 (uprights, driver, harness, mirror glass, interior, exhaust) */
  microMeshes?: readonly THREE.Object3D[];
  /** Target triangle ratio for bodywork / wings / rims (default 0.22) */
  bodyRatio?: number;
  /** Target triangle ratio for tyre meshes (default 0.30) */
  tyreRatio?: number;
  /** Exclude model-specific articulated or appearance-sensitive meshes from geometric simplification. */
  skipMesh?: (mesh: THREE.Mesh) => boolean;
  onStats?: (stats: OpponentLodStats) => void;
}

export interface OpponentLodStats {
  lod: 0 | 1;
  runtimeMeshes: number;
  eligibleMeshes: number;
  uniqueGeometries: number;
  jobsRequested: number;
  jobsSubmitted: number;
  jobsShared: number;
  jobsCompleted: number;
  jobsFailed: number;
  jobsSkipped: number;
  jobsPending: number;
  sourceTriangles: number;
  simplifiedTriangles: number;
  actualReductionPercent: number | null;
  simplifiedMeshes: number;
  activeTriangles: number;
  meshesUsingOriginalGeometry: number;
  skippedMeshes: number;
  meshSkipReasons: Record<string, number>;
  skippedUniqueGeometries: Record<string, number>;
  jobSkipReasons: Record<string, number>;
  jobFailureReasons: Record<string, number>;
}

export interface OpponentLodController {
  /** Switch between LOD0 (full detail) and LOD1 (simplified meshes + micro-meshes hidden). Allocation-free. */
  setLod(lod: 0 | 1): void;
  /** Restore LOD0 geometry bindings so disposal sees original template references cleanly */
  dispose(): void;
  /** Current candidate/active geometry statistics; triangle totals are per mesh submission, not unique geometry. */
  stats(): OpponentLodStats;
}

interface PendingJob {
  resolve: (result: CarLodResult) => void;
  fail: (message: string) => void;
}

type JobState = "pending" | "completed" | "failed" | "skipped";

interface LodCacheEntry {
  promise: Promise<THREE.BufferGeometry | null>;
  geometry: THREE.BufferGeometry | null;
  state: JobState;
  reason: string | null;
  submitted: boolean;
}

interface LodRequest {
  entry: LodCacheEntry;
  created: boolean;
}

let lodWorker: Worker | null = null;
let workerFailed = false;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingJob>();
let idleTimer: ReturnType<typeof setTimeout> | null = null;

/** One cached LOD1 result per source BufferGeometry + target ratio, shared by every opponent rig. */
const lod1Cache = new WeakMap<THREE.BufferGeometry, Map<string, LodCacheEntry>>();

function workersSupported(): boolean {
  return typeof window !== "undefined" && typeof Worker !== "undefined";
}

function scheduleWorkerShutdown(): void {
  if (idleTimer !== null) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (pendingJobs.size > 0 || !lodWorker) return;
    recordLifecycleWorkerPool("worker-idle-shutdown", "opponent-lod", { pendingJobs: pendingJobs.size });
    lodWorker.terminate();
    lodWorker = null;
  }, WORKER_IDLE_MS);
}

function getLodWorker(): Worker | null {
  if (workerFailed || !workersSupported()) return null;
  if (lodWorker) return lodWorker;
  try {
    const worker = new Worker(new URL("./car-lod-worker.ts", import.meta.url), {
      type: "module",
      name: "librecorsa-car-lod",
    });
    recordLifecycleWorkerPool("worker-pool-ready", "opponent-lod", { pendingJobs: pendingJobs.size });
    worker.onmessage = (ev: MessageEvent<CarLodResult>) => {
      const job = pendingJobs.get(ev.data.id);
      pendingJobs.delete(ev.data.id);
      recordLifecycleWorkerPending(worker, pendingJobs.size);
      if (ev.data.error) {
        console.error(`[car-lod] simplification job ${ev.data.id} failed`, ev.data.error);
        job?.fail(ev.data.error);
      } else {
        job?.resolve(ev.data);
      }
      if (pendingJobs.size === 0) scheduleWorkerShutdown();
    };
    worker.onerror = (event) => {
      workerFailed = true;
      console.error("[car-lod] simplification worker failed", event.message);
      recordResourceLifecycleEvent("worker-error", undefined, { owner: "opponent-lod", message: event.message || "worker-error" });
      for (const job of pendingJobs.values()) job.fail(event.message || "worker-error");
      pendingJobs.clear();
      recordLifecycleWorkerPending(worker, 0);
      worker.terminate();
      if (lodWorker === worker) lodWorker = null;
    };
    lodWorker = worker;
    return worker;
  } catch (error) {
    workerFailed = true;
    console.error("[car-lod] unable to create simplification worker", error);
    return null;
  }
}

/** Extracts plain Float32 vertex positions (safe for meshopt interleaved / normalized / Float16 attributes) */
function extractPositions(pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    out[i * 3] = pos.getX(i);
    out[i * 3 + 1] = pos.getY(i);
    out[i * 3 + 2] = pos.getZ(i);
  }
  return out;
}

/** Extracts a fresh Uint32 index copy safe to transfer to the worker without detaching the source geometry */
function extractIndices(index: THREE.BufferAttribute): Uint32Array {
  const out = new Uint32Array(index.count);
  for (let i = 0; i < index.count; i++) out[i] = index.getX(i);
  return out;
}

/** Builds a BufferGeometry sharing `src`'s vertex attributes with a compacted LOD1 index buffer */
function shareAttributesWithIndex(
  src: THREE.BufferGeometry,
  indices: Uint16Array | Uint32Array
): THREE.BufferGeometry {
  const lod1 = new THREE.BufferGeometry();
  lod1.name = src.name ? `${src.name}_LOD1` : "Car_LOD1";
  for (const [key, attr] of Object.entries(src.attributes)) {
    lod1.setAttribute(key, attr);
  }
  lod1.setIndex(new THREE.BufferAttribute(indices, 1));
  if (src.boundingBox) lod1.boundingBox = src.boundingBox.clone();
  else lod1.computeBoundingBox();
  if (src.boundingSphere) lod1.boundingSphere = src.boundingSphere.clone();
  else lod1.computeBoundingSphere();
  return lod1;
}

function getOrBuildLod1Geometry(
  src: THREE.BufferGeometry,
  ratio: number,
  targetError = DEFAULT_TARGET_ERROR
): LodRequest {
  const ratioKey = `${ratio}:${targetError}`;
  let byRatio = lod1Cache.get(src);
  if (!byRatio) {
    byRatio = new Map();
    lod1Cache.set(src, byRatio);
  }
  const cached = byRatio.get(ratioKey);
  if (cached) return { entry: cached, created: false };

  let resolvePromise!: (geometry: THREE.BufferGeometry | null) => void;
  const entry: LodCacheEntry = {
    promise: new Promise<THREE.BufferGeometry | null>((resolve) => {
      resolvePromise = resolve;
    }),
    geometry: null,
    state: "pending",
    reason: null,
    submitted: false,
  };
  byRatio.set(ratioKey, entry);
  const index = src.index;
  const pos = src.getAttribute("position") as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
  const tris = index ? Math.floor(index.count / 3) : 0;
  if (
    !index ||
    !pos ||
    tris < MIN_TRIS_FOR_LOD ||
    src.groups.length > 0 ||
    Object.keys(src.morphAttributes).length > 0 ||
    src.drawRange.start !== 0 ||
    src.drawRange.count < index.count
  ) {
    entry.state = "skipped";
    entry.reason = "ineligible-geometry";
    resolvePromise(null);
    return { entry, created: true };
  }

  const worker = getLodWorker();
  if (!worker) {
    entry.state = "skipped";
    entry.reason = workerFailed ? "worker-failed" : "worker-unavailable";
    resolvePromise(null);
    return { entry, created: true };
  }

  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }

  const positions = extractPositions(pos);
  const indices = extractIndices(index);
  const targetIndexCount = Math.max(90, Math.floor(tris * ratio)) * 3;
  const id = nextJobId++;

  pendingJobs.set(id, {
    resolve: (result) => {
      if (result.indices) {
        try {
          entry.geometry = shareAttributesWithIndex(src, result.indices);
          entry.state = "completed";
          resolvePromise(entry.geometry);
        } catch (error) {
          entry.state = "failed";
          entry.reason = error instanceof Error ? error.message : String(error);
          console.error(`[car-lod] unable to create LOD1 geometry for job ${id}`, error);
          resolvePromise(null);
        }
      } else {
        entry.state = "skipped";
        entry.reason = result.skippedReason ?? "no-result";
        resolvePromise(null);
      }
    },
    fail: (message) => {
      entry.state = "failed";
      entry.reason = message;
      resolvePromise(null);
    },
  });
  recordLifecycleWorkerPending(worker, pendingJobs.size);
  const job: CarLodJob = {
    id,
    positions,
    indices,
    targetIndexCount,
    targetError,
  };
  try {
    worker.postMessage(job, [positions.buffer, indices.buffer]);
    entry.submitted = true;
  } catch (error) {
    pendingJobs.delete(id);
    recordLifecycleWorkerPending(worker, pendingJobs.size);
    entry.state = "failed";
    entry.reason = error instanceof Error ? error.message : String(error);
    console.error("[car-lod] unable to submit simplification job", error);
    resolvePromise(null);
  }
  return { entry, created: true };
}

/** Builds an index-only LOD in the shared worker without changing the source geometry. */
export function requestGeometryLod(src: THREE.BufferGeometry, ratio: number, targetError: number): Promise<THREE.BufferGeometry | null> {
  return getOrBuildLod1Geometry(src, ratio, targetError).entry.promise;
}

/**
 * Simplifies `indices` over `positions` in the LOD worker (the opponents' one-material far level, car-far-lod.ts):
 * a new index buffer into the same vertices, or null (no worker). Collapses across seams (Permissive) and drops parts
 * smaller than the error (Prune). Takes both arrays (transferred)
 */
export function simplifyIndices(
  positions: Float32Array,
  indices: Uint32Array,
  targetIndexCount: number,
  targetError: number,
  /** Weld positions on this grid (m) first, in the worker (the player car's shadow twin: car-shadow-twin.ts) */
  weld?: number
): Promise<Uint16Array | Uint32Array | null> {
  const worker = getLodWorker();
  if (!worker) return Promise.resolve(null);
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  const id = nextJobId++;
  return new Promise((resolve) => {
    pendingJobs.set(id, {
      resolve: (result) => resolve(result.indices),
      fail: () => resolve(null),
    });
    const job: CarLodJob = { id, positions, indices, targetIndexCount, targetError, minCut: 0, flags: ["Prune", "Permissive"], weld };
    try {
      worker.postMessage(job, [positions.buffer, indices.buffer]);
    } catch {
      pendingJobs.delete(id);
      resolve(null);
    }
  });
}

interface TrackedSlot {
  mesh: THREE.Mesh;
  lod0: THREE.BufferGeometry;
  lod1: THREE.BufferGeometry | null;
  entry: LodCacheEntry;
}

/**
 * Attaches an asynchronous LOD1 controller to an opponent car's mesh roots. Simplification jobs run once per shared
 * geometry in a background worker and activate automatically on any car currently at `lod === 1`.
 */
export function createOpponentLodController(
  roots: readonly THREE.Object3D[],
  options: OpponentLodOptions = {}
): OpponentLodController {
  const bodyRatio = options.bodyRatio ?? DEFAULT_BODY_RATIO;
  const tyreRatio = options.tyreRatio ?? DEFAULT_TYRE_RATIO;
  const skipMesh = options.skipMesh;
  const microList = options.microMeshes ? [...options.microMeshes] : [];
  const microSet = new Set<THREE.Object3D>(microList);

  const isInsideMicro = (obj: THREE.Object3D): boolean => {
    for (let o: THREE.Object3D | null = obj; o; o = o.parent) {
      if (microSet.has(o)) return true;
    }
    return false;
  };

  const slots: TrackedSlot[] = [];
  const requestedJobs = new Set<LodCacheEntry>();
  const submittedJobs = new Set<LodCacheEntry>();
  const sharedJobs = new Set<LodCacheEntry>();
  const meshSkipReasons = new Map<string, number>();
  const skippedGeometries = new WeakSet<THREE.BufferGeometry>();
  const skippedGeometryCounts = new Map<string, number>();
  let runtimeMeshes = 0;
  let currentLod: 0 | 1 = 0;
  let disposed = false;

  const getStats = (): OpponentLodStats => {
    const geometries = new Set<THREE.BufferGeometry>();
    let sourceTriangles = 0;
    let activeTriangles = 0;
    let simplifiedTriangles = 0;
    let completedSourceTriangles = 0;
    let simplifiedMeshes = 0;
    let meshesUsingOriginalGeometry = 0;
    for (const slot of slots) {
      geometries.add(slot.lod0);
      const originalTriangles = slot.lod0.index ? Math.floor(slot.lod0.index.count / 3) : 0;
      sourceTriangles += originalTriangles;
      activeTriangles += slot.mesh.geometry.index ? Math.floor(slot.mesh.geometry.index.count / 3) : 0;
      const lod1 = slot.lod1 ?? slot.entry.geometry;
      if (lod1) {
        simplifiedMeshes++;
        completedSourceTriangles += originalTriangles;
        simplifiedTriangles += lod1.index ? Math.floor(lod1.index.count / 3) : 0;
      }
      if (slot.mesh.geometry === slot.lod0) meshesUsingOriginalGeometry++;
    }
    const jobs = Array.from(requestedJobs);
    const jobSkipReasons: Record<string, number> = {};
    const jobFailureReasons: Record<string, number> = {};
    for (const job of jobs) {
      if (job.state === "skipped" && job.reason) {
        jobSkipReasons[job.reason] = (jobSkipReasons[job.reason] ?? 0) + 1;
      } else if (job.state === "failed" && job.reason) {
        jobFailureReasons[job.reason] = (jobFailureReasons[job.reason] ?? 0) + 1;
      }
    }
    return {
      lod: currentLod,
      runtimeMeshes,
      eligibleMeshes: slots.length,
      uniqueGeometries: geometries.size,
      jobsRequested: jobs.length,
      jobsSubmitted: submittedJobs.size,
      jobsShared: sharedJobs.size,
      jobsCompleted: jobs.filter((job) => job.state === "completed").length,
      jobsFailed: jobs.filter((job) => job.state === "failed").length,
      jobsSkipped: jobs.filter((job) => job.state === "skipped").length,
      jobsPending: jobs.filter((job) => job.state === "pending").length,
      sourceTriangles,
      simplifiedTriangles,
      actualReductionPercent:
        completedSourceTriangles > 0
          ? Number(((1 - simplifiedTriangles / completedSourceTriangles) * 100).toFixed(2))
          : null,
      simplifiedMeshes,
      activeTriangles,
      meshesUsingOriginalGeometry,
      skippedMeshes: Array.from(meshSkipReasons.values()).reduce((sum, count) => sum + count, 0),
      meshSkipReasons: Object.fromEntries(meshSkipReasons),
      skippedUniqueGeometries: Object.fromEntries(skippedGeometryCounts),
      jobSkipReasons,
      jobFailureReasons,
    };
  };
  const publishStats = () => options.onStats?.(getStats());
  const recordMeshSkip = (reason: string, geometry?: THREE.BufferGeometry) => {
    meshSkipReasons.set(reason, (meshSkipReasons.get(reason) ?? 0) + 1);
    if (geometry && !skippedGeometries.has(geometry)) {
      skippedGeometries.add(geometry);
      skippedGeometryCounts.set(reason, (skippedGeometryCounts.get(reason) ?? 0) + 1);
    }
  };

  for (const root of roots) {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      runtimeMeshes++;
      if (isInsideMicro(obj)) return recordMeshSkip("micro-detail", mesh.geometry);
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) return recordMeshSkip("skinned", mesh.geometry);
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) return recordMeshSkip("instanced", mesh.geometry);
      if (!mesh.visible) return recordMeshSkip("hidden", mesh.geometry);
      if (skipMesh?.(mesh)) return recordMeshSkip("model-specific", mesh.geometry);
      const geom = mesh.geometry;
      const index = geom.index;
      const position = geom.getAttribute("position");
      const tris = index ? Math.floor(index.count / 3) : 0;
      const eligibilityReason =
        !index ? "non-indexed" :
        !position ? "missing-position" :
        tris < MIN_TRIS_FOR_LOD ? "below-triangle-threshold" :
        geom.groups.length > 0 ? "material-groups" :
        Object.keys(geom.morphAttributes).length > 0 ? "morph-attributes" :
        geom.drawRange.start !== 0 || geom.drawRange.count < index.count ? "partial-draw-range" :
        null;
      if (eligibilityReason) return recordMeshSkip(eligibilityReason, geom);

      const request = getOrBuildLod1Geometry(geom, mesh.name.endsWith("_TYRE") ? tyreRatio : bodyRatio);
      if (!requestedJobs.has(request.entry)) {
        requestedJobs.add(request.entry);
        if (request.created) {
          if (request.entry.submitted) submittedJobs.add(request.entry);
        } else {
          sharedJobs.add(request.entry);
        }
      }
      const slot: TrackedSlot = { mesh, lod0: geom, lod1: null, entry: request.entry };
      slots.push(slot);
      void request.entry.promise.then((lod1) => {
        if (disposed || !lod1) return;
        slot.lod1 = lod1;
        if (currentLod === 1 && slot.mesh.geometry === slot.lod0) {
          slot.mesh.geometry = lod1;
        }
        publishStats();
      });
    });
  }
  publishStats();

  return {
    setLod(lod: 0 | 1): void {
      if (disposed || lod === currentLod) return;
      currentLod = lod;
      const showMicro = lod === 0;
      for (const obj of microList) obj.visible = showMicro;
      if (lod === 1) {
        for (const s of slots) {
          if (s.lod1 && s.mesh.geometry === s.lod0) s.mesh.geometry = s.lod1;
        }
      } else {
        for (const s of slots) {
          if (s.lod1 && s.mesh.geometry === s.lod1) s.mesh.geometry = s.lod0;
        }
      }
      publishStats();
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const s of slots) {
        if (s.lod1 && s.mesh.geometry === s.lod1) s.mesh.geometry = s.lod0;
      }
    },
    stats: getStats,
  };
}
