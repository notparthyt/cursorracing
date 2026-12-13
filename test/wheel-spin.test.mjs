import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { updateCorners, wheelVisualRotationRad } from "../src/lib/render/corner-rig.ts";

test("wheel visuals rotate clockwise while moving forward and anticlockwise in reverse", () => {
  const spin = new THREE.Group();
  const corner = {
    steer: new THREE.Group(),
    spin,
    isFront: false,
    isLeft: false,
    restY: 0,
    tyre: null,
  };

  updateCorners([corner], 0, Math.PI / 2);
  assert.equal(spin.rotation.x, -Math.PI / 2);

  updateCorners([corner], 0, -Math.PI / 2);
  assert.equal(spin.rotation.x, Math.PI / 2);
  assert.equal(wheelVisualRotationRad(Math.PI / 2), -Math.PI / 2);
  assert.equal(wheelVisualRotationRad(-Math.PI / 2), Math.PI / 2);
});
