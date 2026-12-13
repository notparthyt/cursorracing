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
  groundPitCrewWorkerToSurface,
  movePitCrewWorkerRoot,
  pitBoxGroundHeight,
  pitCrewAlignmentApproachProgress,
  pitCrewApproachProgress,
  pitCrewFrontClearProgress,
  pitCrewGaitWeight,
  pitCrewGarageSideSign,
  pitCrewIsOnApproach,
  pitCrewRearEntryShiftProgress,
  setPitCrewSkinnedFrustumCulling,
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
assert.equal(pitCrewFrontClearProgress("CLEARING_FRONT_AND_RELEASE", 0.6), 0.6);
assert.equal(pitCrewFrontClearProgress("DONE", 0), 1, "the front crew stays clear after the release animation");
assert.equal(pitCrewFrontClearProgress("WAITING_FOR_TRAFFIC", 1), 0);
assert.equal(pitCrewRearEntryShiftProgress("OPENING_SPACE", 0.5, 0), 0.5);
assert.equal(pitCrewRearEntryShiftProgress("ALIGNING", 0, 0.25), 0.75);
assert.equal(pitCrewRearEntryShiftProgress("CHANGING_TIRES", 1, 1), 0);
assert.equal(pitCrewGaitWeight(0), 0, "stationary workers have no gait animation weight");
assert.equal(pitCrewGaitWeight(0.025), 0, "sub-threshold movement does not animate the legs");
assert.ok(pitCrewGaitWeight(0.2) > 0, "a moving worker receives gait animation weight");
assert.equal(
  choreography.update("lane", frame, undefined, { distanceM: 36 }),
  "IDLE",
  "the choreography resets for the next stop"
);

const pitBoxPose = { index: 0, x: 14, y: 1.5, z: -28, yawRad: 0.6, laneM: 0, offsetM: 0 };
const laneApproach = { laneM: 20, offsetM: 0, phase: "in" as const, inLimitZone: true };
assert.ok(pitCrewIsOnApproach(laneApproach, pitBoxPose), "the crew becomes visible during the pit-box approach");
assert.ok(
  pitCrewIsOnApproach({ ...laneApproach, laneM: 70 }, pitBoxPose),
  "the crew is present early enough to open space before the car reaches the box"
);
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

const pitLaneRight = new THREE.Vector3(-Math.cos(pitBoxPose.yawRad), 0, Math.sin(pitBoxPose.yawRad));
for (const offsetM of [-3, 3]) {
  const garageDirection = new THREE.Vector3(0, 0, pitCrewGarageSideSign({ offsetM }))
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), pitBoxPose.yawRad + Math.PI / 2);
  assert.ok(
    garageDirection.dot(pitLaneRight.clone().multiplyScalar(Math.sign(offsetM))) > 0.999,
    "front crew clearance points toward the pit wall/garage side"
  );
}

const groundedWorkerParent = new THREE.Group();
const groundedWorkerRoot = new THREE.Group();
const groundedBoot = new THREE.Mesh(
  new THREE.BoxGeometry(0.2, 0.2, 0.2),
  new THREE.MeshBasicMaterial()
);
groundedWorkerRoot.position.y = 0.5;
groundedWorkerRoot.add(groundedBoot);
groundedWorkerParent.add(groundedWorkerRoot);
groundedWorkerParent.updateMatrixWorld(true);
groundPitCrewWorkerToSurface(
  groundedWorkerRoot,
  new THREE.Box3().setFromObject(groundedBoot, true),
  0.75
);
groundedWorkerParent.updateMatrixWorld(true);
assert.ok(
  Math.abs(new THREE.Box3().setFromObject(groundedBoot, true).min.y - 0.75) < 1e-6,
  "each worker's animated boot bounds are corrected to the pit-box surface"
);
const groundedWorkerY = groundedWorkerRoot.position.y;
groundPitCrewWorkerToSurface(
  groundedWorkerRoot,
  new THREE.Box3().setFromObject(groundedBoot, true),
  0.75
);
assert.equal(groundedWorkerRoot.position.y, groundedWorkerY, "repeated grounding does not accumulate drift");
groundPitCrewWorkerToSurface(
  groundedWorkerRoot,
  new THREE.Box3(new THREE.Vector3(-1, 1, -1), new THREE.Vector3(1, 2, 1)),
  0.75
);
assert.equal(
  groundedWorkerRoot.position.y,
  groundedWorkerY,
  "grounding does not move the whole worker root to follow animated boot poses"
);

const motionParent = new THREE.Group();
motionParent.scale.setScalar(0.01);
const movingWorkerRoot = new THREE.Group();
motionParent.add(movingWorkerRoot);
motionParent.updateMatrixWorld(true);
const initialWorkerWorld = movingWorkerRoot.getWorldPosition(new THREE.Vector3());
const workerHome = movingWorkerRoot.position.clone();
const workerParentFoot = motionParent.worldToLocal(initialWorkerWorld.clone());
const workerTargetWorld = initialWorkerWorld.clone().add(new THREE.Vector3(1, 0, 0.75));
let maximumWorldSpeed = 0;
for (let frameIndex = 0; frameIndex < 30; frameIndex++) {
  maximumWorldSpeed = Math.max(
    maximumWorldSpeed,
    movePitCrewWorkerRoot(
      movingWorkerRoot,
      workerHome,
      workerParentFoot,
      workerTargetWorld,
      0.25,
      1 / 60
    )
  );
}
const finalWorkerWorld = movingWorkerRoot.getWorldPosition(new THREE.Vector3());
assert.ok(finalWorkerWorld.distanceTo(workerTargetWorld) < 0.001, "crew roots move to their world-space foot target");
assert.ok(maximumWorldSpeed > 1 && maximumWorldSpeed < 25, "gait speed uses meters-per-second world displacement");

const skinnedGeometry = new THREE.BoxGeometry(1, 1, 1);
const skinnedVertexCount = skinnedGeometry.getAttribute("position").count;
const skinIndices = new Uint16Array(skinnedVertexCount * 4);
const skinWeights = new Float32Array(skinnedVertexCount * 4);
for (let vertex = 0; vertex < skinnedVertexCount; vertex++) skinWeights[vertex * 4] = 1;
skinnedGeometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
skinnedGeometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));
const cullingRig = new THREE.Group();
const cullingBone = new THREE.Bone();
const cullingMesh = new THREE.SkinnedMesh(skinnedGeometry, new THREE.MeshBasicMaterial());
cullingRig.add(cullingMesh);
cullingMesh.add(cullingBone);
cullingMesh.bind(new THREE.Skeleton([cullingBone]));
setPitCrewSkinnedFrustumCulling(cullingRig, false);
assert.equal(cullingMesh.frustumCulled, false, "animated crew meshes skip stale-bound culling");
setPitCrewSkinnedFrustumCulling(cullingRig, true);
assert.equal(cullingMesh.frustumCulled, true, "static crew meshes use refreshed frustum culling");
assert.ok(cullingMesh.boundingBox && !cullingMesh.boundingBox.isEmpty(), "skinned mesh bounds are refreshed before culling");
assert.ok(cullingMesh.boundingSphere && !cullingMesh.boundingSphere.isEmpty(), "skinned mesh sphere is refreshed before culling resumes");

const tireModel = new THREE.Group();
const oldTire = new THREE.Group();
oldTire.name = "Pits_TyreOld_FRFrontTyre_AnimBone01";
const replacementTire = new THREE.Group();
replacementTire.name = "Pits_TyreNew_FRFrontTyre_AnimBone01";
const unrelatedAsset = new THREE.Group();
unrelatedAsset.name = "Pits_FrontGuns:pitstopkit_gantry_a_root";
tireModel.add(oldTire, replacementTire, unrelatedAsset);
setPitCrewTireVisibility(tireModel, "OPENING_SPACE", 0.3);
assert.equal(oldTire.visible, false, "removed tire props stay hidden before service");
assert.equal(replacementTire.visible, false, "replacement tires stay hidden during approach");
setPitCrewTireVisibility(tireModel, "CHANGING_TIRES", 0.3);
assert.equal(oldTire.visible, true, "removed tires follow the authored handoff window");
assert.equal(replacementTire.visible, false, "replacement tires remain hidden while the car is stopped");
setPitCrewTireVisibility(tireModel, "CHANGING_TIRES", 1);
assert.equal(replacementTire.visible, false, "replacement tires do not appear before the change finishes");
setPitCrewTireVisibility(tireModel, "WAITING_FOR_TRAFFIC", 1);
assert.equal(replacementTire.visible, true, "replacement tires appear after the baked tire change completes");
assert.equal(unrelatedAsset.visible, true, "crew and other imported assets are never hidden with the tires");
setPitCrewTireVisibility(tireModel, "DONE", 1);
assert.equal(replacementTire.visible, false, "retirement does not mark a tire change as completed");
setPitCrewTireVisibility(tireModel, "DONE", 1, true);
assert.equal(replacementTire.visible, true, "completed tires stay staged until the crew resets");
setPitCrewTireVisibility(tireModel, "IDLE", 0);
assert.equal(replacementTire.visible, false, "replacement tire props reset before the next approach");

assert.doesNotMatch(
  readFileSync("src/lib/render/pit-crew-gltf.ts", "utf8"),
  /group\.visible\s*=/,
  "pit-crew choreography never hides the crew group"
);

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
  const workerPrefixes = [...pitCrewNodes]
    .filter((name) => name.endsWith("Bip01_Master"))
    .map((name) => name.slice(0, -"Bip01_Master".length))
    .sort();
  const bootPrefixes = [...pitCrewNodes]
    .filter((name) => name.toLowerCase().includes("boots"))
    .map((name) => name.slice(0, name.toLowerCase().indexOf("boots")))
    .sort();
  assert.equal(workerPrefixes.length, 16, "the authored GLB has 16 worker roots");
  assert.deepEqual(bootPrefixes, workerPrefixes, "each worker maps to its own authored boot group");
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
  assert.ok(
    !animationChannels.some((channel) => channel.getTargetNode()?.getName().endsWith("Bip01_Master")),
    "crew root motion is code-driven and cannot be canceled by the baked clip"
  );
  assert.ok(animationChannels.some((channel) => /Pits_Tyre(New|Old)|OLD_wheel/.test(channel.getTargetNode()?.getName() ?? "")));
  assert.ok(animationChannels.some((channel) => channel.getTargetNode()?.getName().startsWith("Pits_FJ:")));
  assert.ok(animationChannels.some((channel) => channel.getTargetNode()?.getName().startsWith("Pits_FrontGuns:")));
  const gaitWorkerPrefixes = new Set(
    animationChannels
      .map((channel) => channel.getTargetNode()?.getName() ?? "")
      .filter((name) => /thigh|calf|shin|foot|toe/i.test(name))
      .map((name) => name.slice(0, name.indexOf("Bip01")).replace(/[:.]+$/, ""))
  );
  assert.deepEqual(
    [...gaitWorkerPrefixes].sort(),
    workerPrefixes.map((prefix) => prefix.replace(/[:.]+$/, "")).sort(),
    "leg animation tracks are partitionable into one gait clip per authored worker"
  );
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
