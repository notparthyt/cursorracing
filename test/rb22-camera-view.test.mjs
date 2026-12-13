import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { OnboardViews } from "../src/lib/render/onboard-views.ts";

test("RB22 T-Cam uses the camera-rig placement instead of its model anchor", () => {
  const views = new OnboardViews();
  const anchors = {
    cockpit: { pos: new THREE.Vector3(0, 0.8, 0), pitchRad: 0, fovDeg: 58 },
    shoulder: { pos: new THREE.Vector3(0, 1, -0.3), pitchRad: 0, fovDeg: 58 },
    tcam: { pos: new THREE.Vector3(0.12, 0.9, -0.25), pitchRad: -0.35, fovDeg: 60 },
    dash: { pos: new THREE.Vector3(0, 0.7, 0.1), pitchRad: 0, fovDeg: 58 },
    bumper: { pos: new THREE.Vector3(0, 0.3, 2), pitchRad: 0, fovDeg: 58 },
    nearChase: { pos: new THREE.Vector3(0, 1, -3), pitchRad: 0, fovDeg: 58 },
    farChase: { pos: new THREE.Vector3(0, 2, -6), pitchRad: 0, fovDeg: 58 },
  };

  assert.equal(views.resolve(anchors, "tv_pod", "hyper-rb22"), null);
  assert.equal(views.resolve(anchors, "cockpit", "hyper-rb22"), anchors.cockpit);
  assert.equal(views.resolve(anchors, "tv_pod", "lc26"), anchors.tcam);
});
