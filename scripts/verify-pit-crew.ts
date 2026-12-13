import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NodeIO, type Node as GltfNode } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import * as THREE from "three";
import { F12026CarSim } from "../src/lib/sim/f12026-car/F12026CarSim";
import { sanitizeRace } from "../src/lib/net/wire";
import { PitCrewChoreography } from "../src/lib/render/pit-crew-choreography";
import {
  alignPitCrewFeetToBase,
  anchorPitCrewAtBox,
  createPitCrewLivery,
  pitBoxGroundHeight,
  pitCrewAlignmentApproachProgress,
  pitCrewApproachProgress,
  pitCrewIsOnApproach,
  setPitCrewBoxGroundHeight,
  setPitCrewTireVisibility,
} from "../src/lib/render/pit-crew-gltf";
import { createFlatTestTrack } from "./lib/flat-track";

const choreography = new PitCrewChoreography();
const frame = 0.1;
assert.equal(
  choreography.update("approach", frame, undefined, { distanceM: 34 }),
  "OPENING_SPACE",
  "the crew starts opening the approach corridor within its configured reach"
);
assert.equal(
  choreography.update("approach", frame, undefined, { distanceM: 7 }),
  "ALIGNING",
  "the crew begins wheel alignment near the box"
);
assert.equal(
  choreography.update("service", frame, 0.4),
  "CHANGING_TIRES",
  "the crew plays its tire-change state while the car is stopped"
);
assert.equal(
  choreography.update("service", frame, 1, { trafficAhead: true }),
  "WAITING_FOR_TRAFFIC",
  "completed tire service waits when the exit is occupied"
);
for (let i = 0; i < 10; i++) {
  assert.equal(
    choreography.update("service", frame, 1, { trafficAhead: true }),
    "WAITING_FOR_TRAFFIC",
    "the crew remains in its safe waiting state while traffic is ahead"
  );
}
for (let i = 0; i < 4; i++) choreography.update("service", frame, 1, { trafficAhead: false });
assert.equal(
  choreography.state,
  "CLEARING_FRONT_AND_RELEASE",
  "the front crew clears after the traffic gap is safe"
);
for (let i = 0; i < 7; i++) choreography.update("service", frame, 1, { trafficAhead: false });
assert.equal(choreography.state, "DONE", "the crew completes its release choreography");
assert.equal(
  choreography.update("lane", frame, undefined, { distanceM: 36 }),
  "IDLE",
  "the choreography resets for the next stop"
);

const pitBoxPose = { index: 0, x: 14, y: 1.5, z: -28, yawRad: 0.6, laneM: 0, offsetM: 0 };
const laneApproach = { laneM: 20, offsetM: 0, phase: "in" as const, inLimitZone: true };
assert.ok(pitCrewIsOnApproach(laneApproach, pitBoxPose), "the crew becomes visible during the pit-box approach");
assert.ok(pitCrewApproachProgress(laneApproach, pitBoxPose) > 0, "the crew begins opening space before the box");
assert.equal(
  pitCrewAlignmentApproachProgress(laneApproach, pitBoxPose),
  0,
  "the crew does not align to wheel positions too early"
);
assert.ok(
  pitCrewAlignmentApproachProgress({ ...laneApproach, laneM: 5 }, pitBoxPose) > 0,
  "wheel alignment begins inside the final approach distance"
);
assert.equal(pitBoxGroundHeight(pitBoxPose, 0.75, 1.95), 0.75, "a high nearby surface does not lift the pit crew");
assert.equal(pitBoxGroundHeight(pitBoxPose, 0.75, 0.9), 0.9, "a matching ground sample seats the crew precisely");
setPitCrewBoxGroundHeight(pitBoxPose, 0.75);

const anchorParent = new THREE.Group();
const movingCar = new THREE.Group();
const anchoredCrew = new THREE.Group();
anchorParent.add(movingCar);
movingCar.add(anchoredCrew);
anchorPitCrewAtBox(anchoredCrew, anchorParent, pitBoxPose);
movingCar.position.set(100, 0, 100);
anchorParent.updateMatrixWorld(true);
assert.equal(anchoredCrew.parent, anchorParent, "pit crew is parented outside the moving car");
assert.ok(
  anchoredCrew.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(pitBoxPose.x, 0.75, pitBoxPose.z)) < 1e-6,
  "the crew stays grounded at its pit box as the car moves"
);
const modelForward = new THREE.Vector3(-1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), anchoredCrew.rotation.y);
const pitLaneForward = new THREE.Vector3(Math.sin(pitBoxPose.yawRad), 0, Math.cos(pitBoxPose.yawRad));
assert.ok(modelForward.dot(pitLaneForward) > 0.999, "the imported crew faces along the pit-lane heading");

const tireModel = new THREE.Group();
const oldTire = new THREE.Group();
oldTire.name = "Pits_TyreOld_FRFrontTyre_AnimBone01";
const newTire = new THREE.Group();
newTire.name = "Pits_TyreNew_FRFrontTyre_AnimBone01";
const unrelatedAsset = new THREE.Group();
unrelatedAsset.name = "Pits_FrontGuns:pitstopkit_gantry_a_root";
tireModel.add(oldTire, newTire, unrelatedAsset);
setPitCrewTireVisibility(tireModel, false, 0.3);
assert.equal(oldTire.visible, false, "used tires stay hidden outside their baked handoff");
assert.equal(newTire.visible, false, "replacement tires stay hidden outside their baked handoff");
setPitCrewTireVisibility(tireModel, true, 0.3);
assert.equal(oldTire.visible, true, "the existing old-tire asset appears during its handoff window");
assert.equal(newTire.visible, true, "the existing new-tire asset appears during its handoff window");
assert.equal(unrelatedAsset.visible, true, "other imported pit equipment remains visible");
setPitCrewTireVisibility(tireModel, true, 0.9);
assert.equal(oldTire.visible, false, "old tires clear after the baked handoff window");
assert.equal(newTire.visible, false, "new tires clear after the baked handoff window");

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

assert.equal(
  sanitizeRace({ id: "race", dist: 1, fin: null, best: null, retired: true })?.retired,
  true,
  "retirement state is preserved in peer race telemetry"
);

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
  assert.ok(animationChannels.some((channel) => /Pits_Tyre(New|Old)|OLD_wheel/.test(channel.getTargetNode()?.getName() ?? "")));
  assert.ok(animationChannels.some((channel) => channel.getTargetNode()?.getName().startsWith("Pits_FJ:")));
  assert.ok(animationChannels.some((channel) => channel.getTargetNode()?.getName().startsWith("Pits_FrontGuns:")));
  const pitCrewMaterials = new Set(pitCrewDoc.getRoot().listMaterials().map((material) => material.getName()));
  assert.ok(pitCrewMaterials.has("SUITS"), "the pit crew has a team-suit material");
  assert.ok(pitCrewMaterials.has("KIT"), "the pit crew has a team-kit material");
  assert.ok(pitCrewNodes.has("Pits_FJ:Bip01_Master"), "the optimized pit crew keeps the front jack crew");
  assert.ok(pitCrewNodes.has("Pits_TyreNew_FL:FrontTyre_AnimBone01"), "the optimized pit crew keeps the new front tire");
  assert.ok(pitCrewNodes.has("Pits_TyreOld_FL:FrontTyre_AnimBone01"), "the optimized pit crew keeps the old front tire");
  assert.ok(!pitCrewNodes.has("F1Car_AnimBone"), "the optimized pit crew does not carry the old car body");

  const heldCar = new F12026CarSim(createFlatTestTrack());
  heldCar.restorePose({ x: 0, z: 100, yawRad: 0, speedMs: 20, s: 100 });
  const heldPosition = heldCar.worldPosition.clone();
  heldCar.pitHold = true;
  heldCar.step(1 / 60, { throttle: 1, brake: 0 });
  assert.ok(heldCar.worldPosition.distanceTo(heldPosition) < 1e-6, "pit hold pins the car exactly in the box");
  heldCar.pitHold = false;
  heldCar.step(1 / 60, { throttle: 1, brake: 0 });
  assert.ok(heldCar.worldPosition.z > heldPosition.z, "pit hold releases the car after service");

  assert.doesNotMatch(
    readFileSync("src/lib/render/pit-crew.ts", "utf8"),
    /new THREE\.(Mesh|.*Geometry)/,
    "pit-crew.ts contains contracts only, not generated crew or tire geometry"
  );
  console.log("Pit crew choreography and GLB animation checks passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
