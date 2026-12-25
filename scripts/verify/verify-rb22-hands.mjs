import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { buildRB22Car, loadRB22Template } from '../../src/f1/rb22.mjs';

const bytes = readFileSync('public/cars/hyper-rb22/model/redbull22.glb');
const template = await loadRB22Template(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.46 }, { originalLivery: true });
const scene = new THREE.Group(), chassis = new THREE.Group(), driver = new THREE.Group();
scene.add(car.group, chassis);
chassis.add(driver);
scene.updateMatrixWorld(true);
chassis.attach(car.body);
for (const rig of car.driver) driver.attach(rig);
scene.updateMatrixWorld(true);

function pose(degrees, pitch, roll) {
  chassis.rotation.set(pitch, 0, roll);
  car.steeringWheel.rotation.x = THREE.MathUtils.degToRad(degrees);
  // Deliberately solve before the renderer updates the scene, as the driving loop does.
  car.updateArms();
  car.updateHead({ ax: 5, ay: 8, steer: degrees / 180, speed: 70, time: 3 });
  scene.updateMatrixWorld(true);
  return car.driverHands.map((hand) => car.steeringWheel.worldToLocal(hand.getWorldPosition(new THREE.Vector3())));
}

for (const degrees of [0, 15, -30, 90, 149, 152, 154, 156, 158, 160, -154, -160, 0]) {
  const reference = pose(degrees, 0, 0);
  for (const [pitch, roll] of [[0.03, 0.07], [-0.04, -0.06], [0.05, -0.08]]) {
    const moved = pose(degrees, pitch, roll);
    for (let i = 0; i < moved.length; i++) {
      assert.ok(moved[i].distanceTo(reference[i]) < 1e-4,
        `Wrist ${i} drifted at ${degrees} degrees with chassis ${pitch}, ${roll}`);
    }
  }
}
console.log('RB22 wrist positions remain stable through steering, pitch and roll');
