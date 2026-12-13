import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import * as THREE from "three";
import { F12026CarSim } from "../src/lib/sim/f12026-car/F12026CarSim";
import { createPitCrew } from "../src/lib/render/pit-crew";
import { createFlatTestTrack } from "./lib/flat-track";

const chassis = new THREE.Group();
const wheels = Array.from({ length: 4 }, (_, index) => {
  const wheel = new THREE.Group();
  wheel.position.set(index % 2 === 0 ? 0.77 : -0.77, 0.36, index < 2 ? 1.42 : -1.48);
  return wheel;
});
const crew = createPitCrew(chassis);
crew.setWheels(wheels);
assert.equal(crew.group.visible, false, "the crew is hidden outside a pit stop");

crew.update("lane", 1 / 60);
assert.equal(crew.group.visible, false, "the crew waits at the box instead of appearing on pit-lane entry");

crew.update("stop_go", 1 / 60);
assert.equal(crew.group.visible, false, "a stop-and-go penalty does not summon the crew");

crew.update("box_entry", 1 / 60);
assert.equal(crew.group.visible, true, "the crew is ready as the car enters the box");

const worker = crew.group.getObjectByName("PIT_CREW_TYRE_0");
const arm = worker?.getObjectByName("PIT_CREW_ARM_LEFT");
assert.ok(arm, "a tyre technician has an animated arm");
crew.update("service", 1 / 60, 0.1);
const firstPose = arm.rotation.z;
crew.update("service", 0.1, 0.72);
assert.notEqual(arm.rotation.z, firstPose, "the crew animates during service");
assert.equal(wheels[0].visible, false, "the wheel comes off during the tyre-change sequence");
assert.equal(crew.group.getObjectByName("PIT_CREW_OLD_TYRE_0")?.visible, true, "the old tyre is carried away");
assert.equal(crew.group.getObjectByName("PIT_CREW_NEW_TYRE_0")?.visible, true, "the replacement tyre is brought to the hub");
assert.equal(crew.group.getObjectByName("PIT_CREW_IMPACT_GUN_0")?.visible, true, "the wheel technician uses an impact gun");
assert.ok(chassis.position.y > 0, "the jacks lift the car during service");

crew.update("service", 0.1, 0.9);
assert.equal(wheels[0].visible, true, "the fitted wheel is visible again");
assert.equal(crew.group.getObjectByName("PIT_CREW_NEW_TYRE_0")?.visible, false, "the replacement prop clears after fitting");

crew.update("idle", 1 / 60);
assert.equal(crew.group.visible, true, "the crew lowers the car on release");
for (let i = 0; i < 5; i++) crew.update("idle", 0.1);
assert.equal(crew.group.visible, false, "the crew clears when the stop ends");
assert.equal(chassis.position.y, 0, "the car returns to its normal ride height");
crew.update("service", 0.1, 0.5);
assert.equal(wheels[0].visible, false, "the wheel is removed before crew teardown");
crew.dispose();
assert.equal(crew.group.parent, null, "disposing the crew detaches its group");
assert.equal(wheels[0].visible, true, "disposing the crew restores the wheel");
assert.equal(chassis.position.y, 0, "disposing the crew restores chassis ride height");

const secondCrew = createPitCrew();
const firstTyre = crew.group.getObjectByName("PIT_CREW_OLD_TYRE_0");
const secondTyre = secondCrew.group.getObjectByName("PIT_CREW_OLD_TYRE_0");
assert.ok(firstTyre && secondTyre, "both crews build their tyre props");
const firstTyreMesh = firstTyre.children[0] as THREE.Mesh;
const secondTyreMesh = secondTyre.children[0] as THREE.Mesh;
assert.equal(
  firstTyreMesh.geometry,
  secondTyreMesh.geometry,
  "pit crews share cached geometry instead of allocating duplicate GPU buffers"
);
assert.equal(
  firstTyreMesh.material,
  secondTyreMesh.material,
  "pit crews share cached materials instead of compiling duplicate GPU programs"
);
secondCrew.dispose();

void (async () => {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const pitCrewDoc = await io.readBinary(readFileSync("public/cars/pit-stop/pit-stop.glb"));
  const pitCrewNodes = new Set(pitCrewDoc.getRoot().listNodes().map((node) => node.getName()));
  assert.equal(pitCrewDoc.getRoot().listAnimations().length, 1, "the optimized pit crew has one animation");
  assert.equal(pitCrewDoc.getRoot().listAnimations()[0].getName(), "Take 001", "the pit crew keeps its authored animation");
  assert.ok(pitCrewNodes.has("Pits_FJ:Bip01_Master"), "the optimized pit crew keeps the front jack crew");
  assert.ok(pitCrewNodes.has("Pits_TyreNew_FL:FrontTyre_AnimBone01"), "the optimized pit crew keeps the new front tire");
  assert.ok(pitCrewNodes.has("Pits_TyreOld_FL:FrontTyre_AnimBone01"), "the optimized pit crew keeps the old front tire");
  assert.ok(pitCrewNodes.has("Pits_FrontGuns:pitstopkit_gantry_a_root"), "the optimized pit crew keeps the front impact guns");
  assert.ok(!pitCrewNodes.has("F1Car_AnimBone"), "the optimized pit crew does not carry the old car body");

  const heldCar = new F12026CarSim(createFlatTestTrack());
  heldCar.restorePose({ x: 0, z: 100, yawRad: 0, speedMs: 20, s: 100 });
  const heldPosition = heldCar.worldPosition.clone();
  heldCar.pitHold = true;
  heldCar.step(1 / 60, { throttle: 1, brake: 0 });
  assert.ok(
    heldCar.worldPosition.distanceTo(heldPosition) < 1e-6,
    "pit hold pins the car exactly in the box"
  );
  heldCar.pitHold = false;
  heldCar.step(1 / 60, { throttle: 1, brake: 0 });
  assert.ok(
    heldCar.worldPosition.z > heldPosition.z,
    "pit hold releases the car after service"
  );

  console.log("Pit crew phase and animation checks passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
