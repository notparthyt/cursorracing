import assert from "node:assert/strict";
import { createRequire } from "node:module";
const THREE = createRequire(import.meta.url)("three");
import { prepareSceneryRendering } from "../src/lib/render/scenery-render-budget.ts";
import { HAND_TRANSFER_ANGLE, handTransferForAngle } from "../src/f1/rb22.mjs";

const radians = Math.PI / 180;
assert.equal(HAND_TRANSFER_ANGLE, 150 * radians);
assert.equal(handTransferForAngle(149 * radians, -1), 0);
assert.ok(handTransferForAngle(154 * radians, -1) > 0 && handTransferForAngle(154 * radians, -1) < 1);
assert.equal(handTransferForAngle(160 * radians, -1), 1);
assert.equal(handTransferForAngle(180 * radians, -1), 1);
assert.equal(handTransferForAngle(-180 * radians, 1), 1);
assert.equal(handTransferForAngle(180 * radians, 1), 0);

const root = new THREE.Group();
root.position.set(17, 2, -11);
const material = new THREE.MeshStandardMaterial();
material.name = "Building";
const positions = [];
const indices = [];
for (let i = 0; i < 5000; i++) {
  const x = i < 2500 ? 10 : 600;
  const base = positions.length / 3;
  positions.push(x, 0, 0, x + 1, 0, 0, x, 1, 1);
  indices.push(base, base + 1, base + 2);
}
const geometry = new THREE.BufferGeometry();
geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
geometry.setIndex(indices);
const building = new THREE.Mesh(geometry, material);
building.name = "Building";
root.add(building);
for (let i = 0; i < 6; i++) {
  const small = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  // BoxGeometry has material groups, so use a single-material triangle geometry for batching.
  small.geometry.clearGroups();
  small.name = "BuildingSmall";
  small.position.x = 100 + i * 2;
  root.add(small);
}
root.updateMatrixWorld(true);
const boundsBefore = new THREE.Box3().setFromObject(root);
await prepareSceneryRendering(root, () => true);
root.updateMatrixWorld(true);
const boundsAfter = new THREE.Box3().setFromObject(root);
assert.ok(boundsBefore.min.distanceTo(boundsAfter.min) < 1e-4);
assert.ok(boundsBefore.max.distanceTo(boundsAfter.max) < 1e-4);
let triangles = 0;
root.traverse((obj) => {
  if (obj.isMesh) triangles += (obj.geometry.index?.count ?? obj.geometry.attributes.position.count) / 3;
});
assert.equal(triangles, 5000 + 6 * 12);
assert.ok(root.children.some((obj) => obj.name.endsWith("_Spatial")), root.children.map((obj) => obj.name).join(", "));
console.log("Scenery bounds, triangle preservation and hand transfer checks passed");
