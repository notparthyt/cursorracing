import * as THREE from "three";
import { ProbeReach } from "../../src/lib/render/probe-reach";
import { staticShadowRoots } from "../../src/lib/render/static-shadow-epoch";

// Synthetic static meshes exercise discovery and bounds preparation. GPU work is outside this benchmark.
const root = new THREE.Group();
const geometry = new THREE.PlaneGeometry(1, 1);
const material = new THREE.MeshBasicMaterial();
for (let i = 0; i < 100; i++) {
  const cell = new THREE.Group();
  root.add(cell);
  for (let j = 0; j < 50; j++) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(i * 48, 0, j * 48);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    cell.add(mesh);
  }
}
root.updateMatrixWorld(true);
staticShadowRoots.add(root);
const samples: { synchronousMs: number; largestSliceMs: number; slices: number }[] = [];
try {
  for (let run = 0; run < 3; run++) {
    const start = performance.now();
    const queue: THREE.Mesh[] = [];
    const seen = new Set<THREE.Mesh>();
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || mesh.matrixAutoUpdate !== false || !mesh.geometry?.attributes.position) return;
      seen.add(mesh);
      if (!queue.includes(mesh)) queue.push(mesh);
    });
    const synchronousMs = performance.now() - start;
    const reach = new ProbeReach();
    const state = reach as unknown as { discovery: unknown; building: unknown; queue: unknown[] };
    let largestSliceMs = 0, slices = 0;
    do {
      const t = performance.now();
      reach.step();
      largestSliceMs = Math.max(largestSliceMs, performance.now() - t);
      slices++;
    } while (state.discovery || state.building || state.queue.length);
    samples.push({ synchronousMs: +synchronousMs.toFixed(2), largestSliceMs: +largestSliceMs.toFixed(2), slices });
  }
  console.log(JSON.stringify(samples));
} finally {
  staticShadowRoots.delete(root);
  geometry.dispose();
  material.dispose();
}
