import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { splitCells } from "../src/lib/render/scenery-render-budget.ts";

test("scenery partition keeps triangle indices and groups them into spatial cells", async () => {
  const triangleCount = 4096;
  const positions = new Float32Array(triangleCount * 9);
  const indices = new Uint32Array(triangleCount * 3);
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const x = triangle < triangleCount / 2 ? 12 : 300;
    const vertex = triangle * 3;
    const offset = vertex * 3;
    positions.set([x,0,0, x+0.5,0,0, x,0,0.5], offset);
    indices.set([vertex, vertex+1, vertex+2], triangle * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.updateMatrixWorld(true);

  const cells = await splitCells(mesh);
  assert.equal(cells?.length, 2);
  assert.deepEqual(cells?.map((cell) => cell.indices.length), [triangleCount * 3 / 2, triangleCount * 3 / 2]);
  assert.ok(cells?.every((cell) => cell.indices instanceof Uint16Array || cell.indices instanceof Uint32Array));
  const sorted = cells?.flatMap((cell) => Array.from(cell.indices)).sort((a, b) => a - b);
  assert.deepEqual(sorted, Array.from(indices));
  assert.ok(cells?.[0].box.max.x < cells?.[1].box.min.x);
});
