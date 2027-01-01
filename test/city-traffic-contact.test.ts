import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { resolvePlayerVsRemoteCar } from "../src/lib/sim/ai-opponents";
import type { SimulatorCar } from "../src/lib/sim/simulator-car";
import type { InterpolatedPeerState } from "../src/lib/sim/multiplayer-sync";

function playerAt(z: number): { car: SimulatorCar; pushes: number[][] } {
  const pushes: number[][] = [];
  const car = {
    worldPosition: new THREE.Vector3(0, 0, z),
    worldQuaternion: new THREE.Quaternion(),
    vxMs: 0,
    vyMs: 0,
    yawRateRadS: 0,
    applyRigidBodyCollision: (...values: number[]) => pushes.push(values),
  } as unknown as SimulatorCar;
  return { car, pushes };
}

function trafficAt(z: number): InterpolatedPeerState {
  return {
    peerId: "t42",
    driverCode: "TRAFFIC",
    teamColorHex: "#858b92",
    position: new THREE.Vector3(0, 0, z),
    quaternion: new THREE.Quaternion(),
    linearVelocity: new THREE.Vector3(),
    steerAngle: 0,
    wheelRPMs: [0, 0, 0, 0],
    throttle: 0,
    brake: 0,
    trackS: 0,
    speedKmh: 0,
    isAiPeer: false,
    contactReady: true,
    contactBox: { halfLengthM: 2.25, halfWidthM: 0.9, centreAheadM: 0, reachM: Math.hypot(2.25, 0.9) },
    contactMassKg: 1450,
    contactYawInertiaKgM2: 2500,
  };
}

test("city traffic uses its own vehicle outline and blocks the player on overlap", () => {
  const { car, pushes } = playerAt(0);
  assert.equal(resolvePlayerVsRemoteCar(car, trafficAt(4.9), 1 / 60), false);
  assert.equal(pushes.length, 0);
  assert.equal(resolvePlayerVsRemoteCar(car, trafficAt(2.7), 1 / 60), true);
  assert.equal(pushes.length, 1);
});
