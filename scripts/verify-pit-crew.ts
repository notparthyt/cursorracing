import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NodeIO, type Node as GltfNode } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import * as THREE from "three";
import { F12026CarSim } from "../src/lib/sim/f12026-car/F12026CarSim";
import { sanitizeRace } from "../src/lib/net/wire";
import { createPitCrew } from "../src/lib/render/pit-crew";
import {
  alignPitCrewFeetToBase,
  anchorPitCrewAtBox,
  createGltfPitCrew,
  createPitCrewLivery,
  hidePitCrewTireProps,
  pitBoxGroundHeight,
  pitCrewApproachProgress,
  pitCrewIsOnApproach,
  setPitCrewBoxGroundHeight,
} from "../src/lib/render/pit-crew-gltf";
import { createFlatTestTrack } from "./lib/flat-track";

const chassis = new THREE.Group();
const lightweightCrew = createGltfPitCrew(chassis, "#ff0000", "#ffffff", { animated: false });
assert.ok(
  lightweightCrew.group.getObjectByName("PIT_CREW_TYRE_0"),
  "Low-quality crews use the lightweight procedural model"
);
assert.equal(
  lightweightCrew.group.getObjectByName("PIT_CREW_GLTF"),
  undefined,
  "Low-quality crews do not instantiate the animated GLTF"
);
lightweightCrew.update("idle", 1 / 60);
assert.equal(lightweightCrew.group.visible, true, "the lightweight crew stays visible at its pit box");
const lightweightWorker = lightweightCrew.group.getObjectByName("PIT_CREW_TYRE_0");
assert.ok(lightweightWorker, "the lightweight crew contains a tyre technician");
const lightweightSuit = lightweightWorker.children[0];
assert.ok(lightweightSuit instanceof THREE.Mesh, "the lightweight crew has a suit mesh");
assert.ok(lightweightSuit.material instanceof THREE.MeshStandardMaterial, "the suit uses a standard material");
assert.equal(lightweightSuit.material.color.getHexString(), "ff0000", "the lightweight crew keeps the team livery");
lightweightCrew.dispose();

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

crew.update("approach", 1 / 60);
assert.equal(crew.group.visible, true, "the crew is visible while the car aligns with the box");

crew.update("stop_go", 1 / 60);
assert.equal(crew.group.visible, false, "a stop-and-go penalty does not summon the crew");
crew.update("exit", 1 / 60);
assert.equal(crew.group.visible, false, "the crew clears when its car retires");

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

const liveryCrewA = createPitCrew();
const liveryCrewB = createPitCrew();
liveryCrewA.setTeamColor("#ff0000", "#ffffff");
const suitA = (liveryCrewA.group.getObjectByName("PIT_CREW_TYRE_0")?.children[0] as THREE.Mesh).material;
const suitB = (liveryCrewB.group.getObjectByName("PIT_CREW_TYRE_0")?.children[0] as THREE.Mesh).material;
assert.notEqual(suitA, suitB, "procedural crews own team-specific suit materials");
assert.equal((suitA as THREE.MeshStandardMaterial).color.getHexString(), "ff0000");
assert.equal((suitB as THREE.MeshStandardMaterial).color.getHexString(), "182431");
liveryCrewA.dispose();
liveryCrewB.dispose();

const sourceSuit = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
sourceSuit.name = "SUITS";
const sourceKit = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
sourceKit.name = "KIT";
const liveryTemplate = new THREE.Group();
liveryTemplate.add(new THREE.Mesh(new THREE.BoxGeometry(), sourceSuit));
liveryTemplate.add(new THREE.Mesh(new THREE.BoxGeometry(), sourceKit));
const teamModelA = liveryTemplate.clone(true) as THREE.Group;
const teamModelB = liveryTemplate.clone(true) as THREE.Group;
const teamLiveryA = createPitCrewLivery(teamModelA);
const teamLiveryB = createPitCrewLivery(teamModelB);
teamLiveryA.setTeamColor("#ff0000", "#ffffff");
teamLiveryB.setTeamColor("#0000ff", "#00ff00");
const teamSuitA = (teamModelA.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
const teamSuitB = (teamModelB.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
const teamKitA = (teamModelA.children[1] as THREE.Mesh).material as THREE.MeshStandardMaterial;
assert.notEqual(teamSuitA, teamSuitB, "GLTF crews do not share team suit materials");
assert.equal(teamSuitA.map, null, "team colors replace the source suit texture");
assert.equal(teamKitA.map, null, "team colors replace the source kit texture");
assert.equal(teamSuitA.color.getHexString(), "ff0000");
assert.equal(teamSuitB.color.getHexString(), "0000ff");
assert.equal(teamKitA.color.getHexString(), "ffffff");
teamLiveryA.dispose();
teamLiveryB.dispose();

const anchorParent = new THREE.Group();
const authoredCrew = new THREE.Group();
const boot = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial());
boot.name = "Pits_FJ:boots_x0_SUITS_0";
boot.position.y = 0.6;
authoredCrew.add(boot);
authoredCrew.scale.setScalar(0.01);
alignPitCrewFeetToBase(authoredCrew);
const bootBounds = new THREE.Box3().setFromObject(boot, true);
assert.ok(Math.abs(bootBounds.min.y) < 1e-6, "GLTF boot soles sit on the pit-box base without scaling the crew");
assert.equal(authoredCrew.scale.y, 0.01, "grounding preserves the crew's authored scale");

const movingCar = new THREE.Group();
const anchoredCrew = new THREE.Group();
anchorParent.add(movingCar);
movingCar.add(anchoredCrew);
const pitBoxPose = { index: 0, x: 14, y: 1.5, z: -28, yawRad: 0.6, laneM: 0, offsetM: 0 };
assert.ok(
  pitCrewIsOnApproach({ laneM: 20, offsetM: 0, phase: "in", inLimitZone: true }, pitBoxPose),
  "the crew becomes visible during the final pit-box approach"
);
assert.equal(
  pitCrewApproachProgress({ laneM: 20, offsetM: 0, phase: "in", inLimitZone: true }, pitBoxPose),
  0,
  "the crew stays clear of the car while it rolls toward the box"
);
assert.ok(
  pitCrewApproachProgress({ laneM: 5, offsetM: 0, phase: "in", inLimitZone: true }, pitBoxPose) > 0,
  "the crew begins moving to wheel positions as the car aligns"
);
assert.equal(pitBoxGroundHeight(pitBoxPose, 0.75, 1.95), 0.75, "a high nearby surface does not lift the pit crew");
assert.equal(pitBoxGroundHeight(pitBoxPose, 0.75, 0.9), 0.9, "a matching ground sample seats the pit crew precisely");
setPitCrewBoxGroundHeight(pitBoxPose, 0.75);
anchorPitCrewAtBox(anchoredCrew, anchorParent, pitBoxPose);
movingCar.position.set(100, 0, 100);
anchorParent.updateMatrixWorld(true);
assert.equal(anchoredCrew.parent, anchorParent, "pit crew is parented outside the moving car");
assert.ok(
  anchoredCrew.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(pitBoxPose.x, 0.75, pitBoxPose.z)) < 1e-6,
  "pit crew uses the ground-seated pit-box height when the car moves"
);
const modelForward = new THREE.Vector3(-1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), anchoredCrew.rotation.y);
const pitLaneForward = new THREE.Vector3(Math.sin(pitBoxPose.yawRad), 0, Math.cos(pitBoxPose.yawRad));
assert.ok(modelForward.dot(pitLaneForward) > 0.999, "the imported crew model faces along the pit-lane heading");

const tirePropModel = new THREE.Group();
const oldTireProp = new THREE.Group();
oldTireProp.name = "Pits_TyreOld_FRFrontTyre_AnimBone01";
const newTireProp = new THREE.Group();
newTireProp.name = "Pits_TyreNew_FLFrontTyre_AnimBone01";
const otherModelPart = new THREE.Group();
otherModelPart.name = "Pits_FrontGuns:pitstopkit_gantry_a_root";
tirePropModel.add(oldTireProp, newTireProp, otherModelPart);
hidePitCrewTireProps(tirePropModel);
assert.equal(oldTireProp.visible, false, "used-tire props are hidden outside the service animation");
assert.equal(newTireProp.visible, false, "replacement-tire props are hidden outside the service animation");
assert.equal(otherModelPart.visible, true, "non-tire crew and equipment remain visible");
assert.equal(
  sanitizeRace({ id: "race", dist: 1, fin: null, best: null, retired: true })?.retired,
  true,
  "retirement state is preserved in peer race telemetry"
);

const propsOnlyCrew = createPitCrew();
propsOnlyCrew.setWheels(wheels);
propsOnlyCrew.setPropsOnly?.();
propsOnlyCrew.updateTireProps?.(false, 0.6);
assert.equal(propsOnlyCrew.group.visible, false, "handheld replacement tires remain hidden outside service");
assert.equal(propsOnlyCrew.group.getObjectByName("PIT_CREW_OLD_TYRE_0")?.visible, false);
propsOnlyCrew.updateTireProps?.(true, 0.6);
assert.equal(propsOnlyCrew.group.visible, true, "handheld tire props appear during the wheel change");
assert.equal(propsOnlyCrew.group.getObjectByName("PIT_CREW_OLD_TYRE_0")?.visible, true);
assert.equal(propsOnlyCrew.group.getObjectByName("PIT_CREW_NEW_TYRE_0")?.visible, true);
assert.equal(
  (propsOnlyCrew.group.getObjectByName("PIT_CREW_TYRE_0")?.children[0] as THREE.Object3D).visible,
  false,
  "the props-only overlay does not duplicate GLTF crew members"
);
propsOnlyCrew.dispose();

void (async () => {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const pitCrewDoc = await io.readBinary(readFileSync("public/cars/pit-stop/pit-stop.glb"));
  const pitCrewNodes = new Set(pitCrewDoc.getRoot().listNodes().map((node) => node.getName()));
  const pitCrewScene = pitCrewDoc.getRoot().listScenes()[0];
  assert.ok(pitCrewScene, "the pit crew has a default scene");
  const sceneNodes = new Set<GltfNode>();
  const collectSceneNodes = (node: GltfNode): void => {
    if (sceneNodes.has(node)) return;
    sceneNodes.add(node);
    for (const child of node.listChildren()) collectSceneNodes(child);
  };
  for (const child of pitCrewScene.listChildren()) collectSceneNodes(child);
  for (const node of sceneNodes) {
    const skin = node.getSkin();
    if (!skin) continue;
    assert.ok(
      skin.listJoints().every((joint) => sceneNodes.has(joint)),
      `skinned node "${node.getName()}" has all of its bones in the default scene`
    );
  }
  assert.equal(pitCrewDoc.getRoot().listAnimations().length, 1, "the optimized pit crew has one animation");
  assert.equal(pitCrewDoc.getRoot().listAnimations()[0].getName(), "Take 001", "the pit crew keeps its authored animation");
  const animationChannels = pitCrewDoc.getRoot().listAnimations()[0].listChannels();
  const animatedChannels = animationChannels.filter((channel) => {
    const sampler = channel.getSampler();
    if (!sampler) return false;
    const output = sampler.getOutput();
    if (!output) return false;
    const values = output.getArray();
    if (!values) return false;
    const valueSize = output.getElementSize();
    for (let i = valueSize; i < values.length; i++) {
      if (Math.abs(values[i] - values[i % valueSize]) > 1e-6) return true;
    }
    return false;
  });
  assert.ok(
    animatedChannels.length > 0 && animatedChannels.length < 3000,
    "the pit crew animation drops constant tracks while preserving moving parts"
  );
  assert.ok(animatedChannels.some((channel) => /Pits_Tyre(New|Old)|OLD_wheel/.test(channel.getTargetNode()?.getName() ?? "")));
  assert.ok(animatedChannels.some((channel) => channel.getTargetNode()?.getName().startsWith("Pits_FJ:")));
  assert.ok(animatedChannels.some((channel) => channel.getTargetNode()?.getName().startsWith("Pits_FrontGuns:")));
  const pitCrewMaterials = new Set(pitCrewDoc.getRoot().listMaterials().map((material) => material.getName()));
  assert.ok(pitCrewMaterials.has("SUITS"), "the pit crew has a team-suit material");
  assert.ok(pitCrewMaterials.has("KIT"), "the pit crew has a team-kit material");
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
