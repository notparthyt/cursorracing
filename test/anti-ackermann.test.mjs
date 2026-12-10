import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { updateCorners } from "../src/lib/render/corner-rig.ts";
import { F12026_CAR_CONFIG } from "../src/lib/sim/f12026-car/F12026CarConfig.ts";
import { buildLc26Config } from "../src/lib/sim/f12026-car/Lc26Config.ts";
import { buildDoubleWishboneHardpoints, solveAxleKinematics3D } from "../src/lib/sim/suspension-kinematics.ts";

test("F1 steering geometry turns the outside wheel sharper in both directions", () => {
  for (const [config, trackWidthM, radiusM, geometry] of [
    [F12026_CAR_CONFIG, 1.56, 0.33, "f1"],
    [buildLc26Config(), 1.55, 0.345, "gt3"],
  ]) {
    const front = config.suspensions.front;
    const hardpoints = buildDoubleWishboneHardpoints(front.hardpoints, true, front.actuation, { geometry });
    const leftTurn = solveAxleKinematics3D(hardpoints, 0, 0, 0.2, trackWidthM, radiusM, radiusM);
    const rightTurn = solveAxleKinematics3D(hardpoints, 0, 0, -0.2, trackWidthM, radiusM, radiusM);

    assert.ok(Math.abs(leftTurn.right.wheelSteerRad) > Math.abs(leftTurn.left.wheelSteerRad));
    assert.ok(Math.abs(rightTurn.left.wheelSteerRad) > Math.abs(rightTurn.right.wheelSteerRad));
  }
});

test("wheel rendering uses the physics steering angle for each front wheel", () => {
  const left = { rotation: { y: 0 }, position: { x: 0, y: 0, z: 1 } };
  const right = { rotation: { y: 0 }, position: { x: 0, y: 0, z: 1 } };
  const corners = [
    { steer: right, spin: { rotation: { x: 0 } }, isFront: true, isLeft: false, restY: 0, tyre: null },
    { steer: left, spin: { rotation: { x: 0 } }, isFront: true, isLeft: true, restY: 0, tyre: null },
  ];
  const tyre = (steerAngleRad) => ({
    steerAngleRad,
    contactInCar: { x: 0, y: 0, z: 1 },
    onRoad: false,
  });
  const wheels = {
    tyres: [tyre(-0.18), tyre(0.16), tyre(0), tyre(0)],
    ground: null,
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
  };

  updateCorners(corners, 0.2, 0, wheels);

  assert.equal(right.rotation.y, -0.18);
  assert.equal(left.rotation.y, 0.16);
});
