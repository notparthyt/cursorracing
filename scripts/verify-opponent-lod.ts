import assert from "node:assert/strict";
import * as THREE from "three";
import { nextOpponentRenderLod } from "../src/lib/render/opponent-lod-policy";
import { createOpponentLodController } from "../src/lib/render/car-lod";
import type { CarLodJob, CarLodResult } from "../src/lib/render/car-lod-worker";

assert.equal(nextOpponentRenderLod(0, 47, "high"), 0);
assert.equal(nextOpponentRenderLod(0, 48, "high"), 1);
assert.equal(nextOpponentRenderLod(1, 45, "high"), 1);
assert.equal(nextOpponentRenderLod(1, 42, "high"), 0);
assert.equal(nextOpponentRenderLod(0, 11, "low"), 0);
assert.equal(nextOpponentRenderLod(0, 12, "low"), 1);
assert.equal(nextOpponentRenderLod(1, 9, "low"), 1);
assert.equal(nextOpponentRenderLod(1, 8, "low"), 0);
assert.equal(nextOpponentRenderLod(1, Number.NaN, "high"), 1);

const geometry = new THREE.BufferGeometry();
geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(901 * 3), 3));
geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(2400), 1));
const groupedGeometry = geometry.clone();
groupedGeometry.addGroup(0, 2400, 0);
const root = new THREE.Group();
const eligible = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
const grouped = new THREE.Mesh(groupedGeometry, new THREE.MeshBasicMaterial());
root.add(eligible, grouped);
const controller = createOpponentLodController([root]);
assert.deepEqual(controller.stats(), {
  lod: 0,
  runtimeMeshes: 2,
  eligibleMeshes: 1,
  uniqueGeometries: 1,
  jobsRequested: 1,
  jobsSubmitted: 0,
  jobsShared: 0,
  jobsCompleted: 0,
  jobsFailed: 0,
  jobsSkipped: 1,
  jobsPending: 0,
  sourceTriangles: 800,
  simplifiedTriangles: 0,
  actualReductionPercent: null,
  simplifiedMeshes: 0,
  activeTriangles: 800,
  meshesUsingOriginalGeometry: 1,
  skippedMeshes: 1,
  meshSkipReasons: { "material-groups": 1 },
  skippedUniqueGeometries: { "material-groups": 1 },
  jobSkipReasons: { "worker-unavailable": 1 },
  jobFailureReasons: {},
});
controller.setLod(1);
assert.equal(controller.stats().lod, 1);
controller.dispose();
geometry.dispose();
groupedGeometry.dispose();

async function verifySharedWorkerAccounting(): Promise<void> {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const save = (key: string) => saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  const restore = (key: string) => {
    const descriptor = saved.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  };
  for (const key of ["window", "Worker", "setTimeout", "clearTimeout"]) save(key);

  class FakeWorker {
    static mode: "complete" | "skip" | "fail" = "complete";
    onmessage: ((event: MessageEvent<CarLodResult>) => void) | null = null;
    onerror: ((event: ErrorEvent) => void) | null = null;

    postMessage(job: CarLodJob): void {
      const mode = FakeWorker.mode;
      queueMicrotask(() => {
        const result: CarLodResult =
          mode === "complete"
            ? { id: job.id, indices: new Uint16Array(1200) }
            : mode === "skip"
              ? { id: job.id, indices: null, skippedReason: "no-meaningful-reduction" }
              : { id: job.id, indices: null, error: "test-worker-failure" };
        this.onmessage?.({
          data: result,
        } as MessageEvent<CarLodResult>);
      });
    }

    terminate(): void {}
  }

  try {
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    Object.defineProperty(globalThis, "Worker", { configurable: true, value: FakeWorker });
    Object.defineProperty(globalThis, "setTimeout", {
      configurable: true,
      value: (callback: TimerHandler) => {
        if (typeof callback === "function") queueMicrotask(() => callback());
        return 0;
      },
    });
    Object.defineProperty(globalThis, "clearTimeout", { configurable: true, value: () => {} });

    const sharedGeometry = new THREE.BufferGeometry();
    sharedGeometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(901 * 3), 3));
    sharedGeometry.setIndex(new THREE.BufferAttribute(new Uint16Array(2400), 1));
    const firstRoot = new THREE.Group();
    firstRoot.add(
      new THREE.Mesh(sharedGeometry, new THREE.MeshBasicMaterial()),
      new THREE.Mesh(sharedGeometry, new THREE.MeshBasicMaterial())
    );
    const first = createOpponentLodController([firstRoot]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const firstStats = first.stats();
    assert.equal(firstStats.jobsRequested, 1);
    assert.equal(firstStats.jobsSubmitted, 1);
    assert.equal(firstStats.jobsCompleted, 1);
    assert.equal(firstStats.eligibleMeshes, 2);
    assert.equal(firstStats.simplifiedMeshes, 2);
    assert.equal(firstStats.sourceTriangles, 1600);
    assert.equal(firstStats.simplifiedTriangles, 800);
    assert.equal(firstStats.actualReductionPercent, 50);
    assert.equal(firstStats.activeTriangles, 1600);
    first.setLod(1);
    assert.equal(first.stats().activeTriangles, 800);
    assert.equal(first.stats().meshesUsingOriginalGeometry, 0);
    first.dispose();
    assert(firstRoot.children.every((object) => (object as THREE.Mesh).geometry === sharedGeometry));

    const secondRoot = new THREE.Group();
    secondRoot.add(new THREE.Mesh(sharedGeometry, new THREE.MeshBasicMaterial()));
    const second = createOpponentLodController([secondRoot]);
    const secondStats = second.stats();
    assert.equal(secondStats.jobsRequested, 1);
    assert.equal(secondStats.jobsSubmitted, 0);
    assert.equal(secondStats.jobsShared, 1);
    assert.equal(secondStats.jobsCompleted, 1);
    assert.equal(secondStats.actualReductionPercent, 50);
    second.dispose();
    sharedGeometry.dispose();

    const skippedGeometry = new THREE.BufferGeometry();
    skippedGeometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(901 * 3), 3));
    skippedGeometry.setIndex(new THREE.BufferAttribute(new Uint16Array(2400), 1));
    FakeWorker.mode = "skip";
    const skippedRoot = new THREE.Group();
    skippedRoot.add(new THREE.Mesh(skippedGeometry, new THREE.MeshBasicMaterial()));
    const skipped = createOpponentLodController([skippedRoot]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(skipped.stats().jobsSkipped, 1);
    assert.deepEqual(skipped.stats().jobSkipReasons, { "no-meaningful-reduction": 1 });
    skipped.dispose();
    skippedGeometry.dispose();

    const failedGeometry = new THREE.BufferGeometry();
    failedGeometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(901 * 3), 3));
    failedGeometry.setIndex(new THREE.BufferAttribute(new Uint16Array(2400), 1));
    FakeWorker.mode = "fail";
    const failedRoot = new THREE.Group();
    failedRoot.add(new THREE.Mesh(failedGeometry, new THREE.MeshBasicMaterial()));
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      const failed = createOpponentLodController([failedRoot]);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(failed.stats().jobsFailed, 1);
      assert.deepEqual(failed.stats().jobFailureReasons, { "test-worker-failure": 1 });
      failed.dispose();
    } finally {
      console.error = originalConsoleError;
      failedGeometry.dispose();
    }
  } finally {
    for (const key of ["window", "Worker", "setTimeout", "clearTimeout"]) restore(key);
  }
}

void verifySharedWorkerAccounting()
  .then(() => console.log("Opponent LOD thresholds, hysteresis and worker accounting passed."))
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
