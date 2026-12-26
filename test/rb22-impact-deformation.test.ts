import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createRB22ImpactDeformation, deformRB22Point } from "../src/lib/render/rb22-impact-deformation";

const clean = { front: 0, rear: 0, left: 0, right: 0 };

test("front and side impacts displace only their exterior regions", () => {
  const out = new THREE.Vector3();
  assert.deepEqual(deformRB22Point(2.6, 0.2, 0, clean, out).toArray(), [2.6, 0.2, 0]);
  assert.ok(deformRB22Point(2.6, 0.2, 0, { ...clean, front: 1 }, out).x < 2.4);
  assert.ok(deformRB22Point(0, 0.4, -0.9, { ...clean, left: 1 }, out).z > -0.8);
  assert.equal(deformRB22Point(0, 0.4, 0.9, { ...clean, left: 1 }, out).z, 0.9);
  assert.equal(deformRB22Point(0, 0.7, 0, { front: 1, rear: 1, left: 1, right: 1 }, out).length(), 0.7);
});

test("damage owns geometry per car and restores it after a rewind", () => {
  const geometry = new THREE.BoxGeometry(0.2, 0.1, 0.2);
  const material = new THREE.MeshStandardMaterial({ name: "redbull_paint.007" });
  const body = new THREE.Group();
  const other = new THREE.Mesh(geometry, material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.x = 2.5;
  body.add(mesh);
  const deformation = createRB22ImpactDeformation(body);
  deformation.update({ ...clean, front: 1 });
  assert.notEqual(mesh.geometry, geometry);
  assert.equal(other.geometry, geometry);
  const changed = mesh.geometry;
  deformation.update({ ...clean, front: 1 });
  assert.equal(mesh.geometry, changed);
  deformation.update(clean);
  assert.equal(mesh.geometry, geometry);
  deformation.dispose();
  geometry.dispose();
  material.dispose();
});
