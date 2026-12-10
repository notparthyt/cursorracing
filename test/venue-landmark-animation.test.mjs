import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createVenueLandmarkAnimation } from "../src/lib/render/venue-landmark-animation.ts";

test("Yas Marina hotel materials cycle their emissive colour and respect night level", () => {
  const root = new THREE.Group();
  const texture = new THREE.Texture();
  const source = new THREE.MeshStandardMaterial({ map: texture });
  const hotel = new THREE.Mesh(new THREE.BoxGeometry(), source);
  hotel.name = "abu_building_marinahotel_roof";
  root.add(hotel);

  const animation = createVenueLandmarkAnimation("yas_marina_2021", root);
  assert.notEqual(hotel.material, source);
  const animated = hotel.material;
  animation.update(0, 1);
  const nightColour = animated.emissive.getHex();
  const nightIntensity = animated.emissiveIntensity;
  animation.update(3, 0);

  assert.notEqual(animated.emissive.getHex(), nightColour);
  assert.ok(nightIntensity > animated.emissiveIntensity);
  assert.equal(animated.emissiveMap, texture);
  animation.dispose();
  assert.equal(hotel.material, source);
});

test("other circuits are left unchanged by the Yas Marina hotel animation", () => {
  const root = new THREE.Group();
  const source = new THREE.MeshStandardMaterial();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), source);
  mesh.name = "abu_building_marinahotel_roof";
  root.add(mesh);

  const animation = createVenueLandmarkAnimation("las_vegas", root);
  animation.update(1, 1);
  assert.equal(mesh.material, source);
  animation.dispose();
});
