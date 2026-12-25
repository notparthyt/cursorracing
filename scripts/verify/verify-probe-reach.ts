import assert from "node:assert/strict";
import * as THREE from "three";
import { ProbeReach, reachHidden } from "../../src/lib/render/probe-reach";
import { staticShadowRoots } from "../../src/lib/render/static-shadow-epoch";

const root = new THREE.Group();
const geometry = new THREE.PlaneGeometry(10, 10, 100, 100);
const material = new THREE.MeshBasicMaterial();
const near = new THREE.Mesh(geometry, material);
const far = new THREE.Mesh(geometry, material);
near.position.z = -20;
far.position.set(1000, 0, -20);
for (const mesh of [near, far]) {
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  root.add(mesh);
}
root.updateMatrixWorld(true);
staticShadowRoots.add(root);
const reach = new ProbeReach();
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);

function finish(): void {
  const state = reach as unknown as { discovery: unknown; building: unknown; queue: unknown[] };
  for (let i = 0; i < 10000; i++) {
    reach.step();
    if (!state.discovery && !state.building && !state.queue.length) return;
  }
  throw new Error("Probe discovery did not finish");
}

try {
  finish();
  reach.hideOutside(camera);
  assert.equal(near.visible, true);
  assert.equal(far.visible, false);
  assert.equal(reachHidden.has(far), true);
  reach.restore();
  assert.equal(far.visible, true);
  assert.equal(reachHidden.has(far), false);

  // Changed ranges and transforms must be drawn until their new bounds are ready.
  geometry.setDrawRange(0, 3);
  reach.hideOutside(camera);
  assert.equal(far.visible, true);
  reach.restore();
  finish();

  // Replacing a position buffer can preserve its version number.
  geometry.setAttribute("position", geometry.getAttribute("position").clone());
  reach.hideOutside(camera);
  assert.equal(far.visible, true);
  reach.restore();
  finish();
  far.position.x = 0;
  far.updateMatrix();
  root.updateMatrixWorld(true);
  reach.hideOutside(camera);
  assert.equal(far.visible, true);
  reach.restore();
  finish();
  reach.hideOutside(camera);
  assert.equal(far.visible, true);
  reach.restore();

  staticShadowRoots.delete(root);
  reach.step();
  reach.hideOutside(camera);
  assert.equal(far.visible, true);
  reach.restore();
  console.log("Probe reach checks passed");
} finally {
  reach.restore();
  staticShadowRoots.delete(root);
  geometry.dispose();
  material.dispose();
}
