import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  PIT_CREW_ALIGNMENT_REACH_M,
  PIT_CREW_APPROACH_REACH_M,
  PIT_CREW_FRONT_CLEAR_S,
  PIT_CREW_TRAFFIC_CLEAR_S,
  PitCrewChoreography,
  pitCrewAlignmentProgress,
  pitCrewOpeningProgress,
} from "@/lib/render/pit-crew-choreography";
import type {
  PitCrew,
  PitCrewChoreographyState,
  PitCrewMotionContext,
  PitCrewPhase,
} from "@/lib/render/pit-crew";
import { createGltfLoader } from "@/lib/render/gltf-loader";
import { withBasePath } from "@/lib/base-path";
import { getTrackData } from "@/lib/track-data";
import type { PitBox } from "@/lib/sim/pit/pit-lane";
import type { CarTelemetry } from "@/types/f1";

const PIT_CREW_URL = "/cars/pit-stop/pit-stop.glb";
const PIT_BOX_GROUND_SNAP_M = 0.75;
const PIT_CREW_ANIMATION_START_S = 0.9;
const PIT_CREW_ANIMATION_END_S = 3.1;
const PIT_CREW_NEUTRAL_ANIMATION_S = 4;
const PIT_CREW_OLD_TIRE_HANDOFF_WINDOW = [0.08, 0.48] as const;
const PIT_CREW_STAGE_OFFSET_M = 0.72;
const PIT_CREW_WORK_OFFSET_M = 1.15;
const PIT_CREW_FRONT_CLEAR_OFFSET_M = 0.8;
const PIT_CREW_REAR_ENTRY_SHIFT_M = 0.24;
const PIT_CREW_MOVEMENT_THRESHOLD_MPS = 0.025;

interface PitCrewTemplate {
  scene: THREE.Group;
  animation: THREE.AnimationClip;
  tireAnimation: THREE.AnimationClip | null;
  gaitAnimations: { prefix: string; clip: THREE.AnimationClip }[];
}

interface PitCrewTireProps {
  old: THREE.Object3D[];
  replacement: THREE.Object3D[];
}

interface WorkerMove {
  root: THREE.Object3D;
  prefix: string;
  index: number;
  home: THREE.Vector3;
  homeEuler: THREE.Euler;
  footLocal: THREE.Vector3;
  parentFoot: THREE.Vector3;
  boots: THREE.SkinnedMesh[];
}

interface WorkerRepositioner {
  move: (
    state: PitCrewChoreographyState,
    distanceM: number,
    clearingProgress: number,
    garageSideSign: -1 | 1,
    dtSeconds: number
  ) => Map<string, number>;
  ground: () => void;
}

let templatePromise: Promise<PitCrewTemplate> | null = null;
let preloadScheduled = false;
const pitBoxGroundHeights = new WeakMap<object, number>();
const groundedPitCrewWorkers = new WeakSet<THREE.Object3D>();

export function setPitCrewBoxGroundHeight(box: PitBox, height: number): void {
  if (Number.isFinite(height)) pitBoxGroundHeights.set(box, height);
}

export function pitBoxGroundHeight(box: Pick<PitBox, "y">, laneHeight: number, sampledHeight?: number): number {
  const baseHeight = Number.isFinite(laneHeight) ? laneHeight : box.y;
  if (sampledHeight === undefined || !Number.isFinite(sampledHeight)) return baseHeight;
  return Math.abs(sampledHeight - baseHeight) <= PIT_BOX_GROUND_SNAP_M ? sampledHeight : baseHeight;
}

export function pitCrewApproachProgress(
  pitLane: NonNullable<CarTelemetry["pitLane"]>,
  box: PitBox
): number {
  const distance = Math.hypot(box.laneM - pitLane.laneM, box.offsetM - pitLane.offsetM);
  return pitCrewOpeningProgress(distance);
}

export function pitCrewAlignmentApproachProgress(
  pitLane: NonNullable<CarTelemetry["pitLane"]>,
  box: PitBox
): number {
  const distance = Math.hypot(box.laneM - pitLane.laneM, box.offsetM - pitLane.offsetM);
  return pitCrewAlignmentProgress(distance);
}

export function pitCrewIsOnApproach(
  pitLane: NonNullable<CarTelemetry["pitLane"]>,
  box: PitBox
): boolean {
  if (pitLane.phase !== "in") return false;
  return Math.hypot(box.laneM - pitLane.laneM, box.offsetM - pitLane.offsetM) <= PIT_CREW_APPROACH_REACH_M;
}

export function pitCrewBoxForTelemetry(telemetry: CarTelemetry, opponent: boolean) {
  const boxes = getTrackData().pitLane?.boxes;
  if (!boxes?.length) return null;
  const pitLane = telemetry.pitLane;
  if (opponent && pitLane) {
    return pitCrewBoxForPitLane(pitLane, boxes);
  }
  const requestedIndex = telemetry.pit?.boxIndex ?? 0;
  const index = Number.isFinite(requestedIndex)
    ? THREE.MathUtils.clamp(Math.round(requestedIndex), 0, boxes.length - 1)
    : 0;
  return boxes[index];
}

export function pitCrewBoxForPitLane(
  pitLane: NonNullable<CarTelemetry["pitLane"]>,
  boxes = getTrackData().pitLane?.boxes ?? []
): PitBox | null {
  if (!boxes.length) return null;
  return boxes.reduce((nearest, box) => {
    const distance = Math.hypot(box.laneM - pitLane.laneM, box.offsetM - pitLane.offsetM);
    const nearestDistance = Math.hypot(nearest.laneM - pitLane.laneM, nearest.offsetM - pitLane.offsetM);
    return distance < nearestDistance ? box : nearest;
  });
}

export function anchorPitCrewAtBox(
  crew: THREE.Group,
  parent: THREE.Object3D,
  box: { x: number; y: number; z: number; yawRad: number },
  yawOffset = Math.PI / 2
): void {
  if (crew.parent !== parent) parent.add(crew);
  crew.position.set(box.x, pitBoxGroundHeights.get(box) ?? box.y, box.z);
  crew.rotation.set(0, box.yawRad + yawOffset, 0);
}

export function pitCrewGarageSideSign(box: Pick<PitBox, "offsetM">): -1 | 1 {
  // The pit-lane right vector maps to local -Z after the box's +90-degree crew rotation.
  return box.offsetM < 0 ? 1 : -1;
}

export function alignPitCrewFeetToBase(model: THREE.Group): void {
  model.updateWorldMatrix(true, true);
  const feetBounds = new THREE.Box3();
  model.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && /boots/i.test(mesh.name)) {
      const skinnedMesh = mesh as THREE.SkinnedMesh;
      if (skinnedMesh.isSkinnedMesh) skinnedMesh.skeleton.update();
      feetBounds.expandByObject(mesh, true);
    }
  });
  if (feetBounds.isEmpty()) throw new Error("Pit crew model has no boot meshes to align with the pit-box ground");
  model.position.y -= feetBounds.min.y;
  model.updateWorldMatrix(true, true);
}

export function groundPitCrewWorkerToSurface(
  root: THREE.Object3D,
  feetBounds: THREE.Box3,
  groundY: number
): void {
  if (groundedPitCrewWorkers.has(root)) return;
  if (!root.parent) throw new Error("Pit crew worker must belong to a scene before grounding");
  if (feetBounds.isEmpty()) throw new Error("Pit crew worker has no boot bounds to ground");
  if (!Number.isFinite(groundY)) throw new Error("Pit crew ground height must be finite");
  groundedPitCrewWorkers.add(root);
  const correction = groundY - feetBounds.min.y;
  if (Math.abs(correction) < 0.001) return;

  const parent = root.parent;
  parent.updateWorldMatrix(true, false);
  const rootWorld = root.getWorldPosition(new THREE.Vector3());
  const fromParent = parent.worldToLocal(rootWorld.clone());
  const toParent = parent.worldToLocal(rootWorld.clone().add(new THREE.Vector3(0, correction, 0)));
  root.position.add(toParent.sub(fromParent));
}

export function movePitCrewWorkerRoot(
  root: THREE.Object3D,
  home: THREE.Vector3,
  parentFoot: THREE.Vector3,
  targetFootWorld: THREE.Vector3,
  blend: number,
  dtSeconds: number
): number {
  if (!root.parent) throw new Error("Pit crew worker must belong to a scene before moving");
  const parent = root.parent;
  parent.updateWorldMatrix(true, false);
  const targetParent = parent.worldToLocal(targetFootWorld.clone());
  const targetPosition = home.clone().add(targetParent.sub(parentFoot));
  const before = root.getWorldPosition(new THREE.Vector3());
  root.position.lerp(targetPosition, THREE.MathUtils.clamp(blend, 0, 1));
  root.updateWorldMatrix(true, false);
  const after = root.getWorldPosition(new THREE.Vector3());
  return dtSeconds > 0 ? before.distanceTo(after) / dtSeconds : 0;
}

export function setPitCrewSkinnedFrustumCulling(model: THREE.Object3D, enabled: boolean): void {
  model.updateWorldMatrix(true, true);
  model.traverse((object) => {
    const mesh = object as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    if (enabled) {
      mesh.skeleton.update();
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
    }
    mesh.frustumCulled = enabled;
  });
}

export function pitCrewFrontClearProgress(
  state: PitCrewChoreographyState,
  progress: number
): number {
  if (state === "DONE") return 1;
  return state === "CLEARING_FRONT_AND_RELEASE" ? THREE.MathUtils.clamp(progress, 0, 1) : 0;
}

export function pitCrewRearEntryShiftProgress(
  state: PitCrewChoreographyState,
  openingProgress: number,
  alignmentProgress: number
): number {
  if (state === "OPENING_SPACE") return THREE.MathUtils.clamp(openingProgress, 0, 1);
  if (state === "ALIGNING") return 1 - THREE.MathUtils.clamp(alignmentProgress, 0, 1);
  return 0;
}

export function pitCrewGaitWeight(speedMps: number): number {
  return speedMps > PIT_CREW_MOVEMENT_THRESHOLD_MPS
    ? 0.7 * THREE.MathUtils.clamp(speedMps / 0.5, 0.2, 1)
    : 0;
}

function collectPitCrewTireProps(model: THREE.Object3D): PitCrewTireProps {
  const tires: PitCrewTireProps = { old: [], replacement: [] };
  model.traverse((object) => {
    if (object.name.startsWith("Pits_TyreOld_")) tires.old.push(object);
    else if (object.name.startsWith("Pits_TyreNew_")) tires.replacement.push(object);
  });
  if (!tires.old.length || !tires.replacement.length) {
    throw new Error("Pit crew GLB is missing old or replacement tire props");
  }
  return tires;
}

function updatePitCrewTireVisibility(
  tires: PitCrewTireProps,
  state: PitCrewChoreographyState,
  serviceProgress: number,
  completedTireChange: boolean
): void {
  const progress = THREE.MathUtils.clamp(serviceProgress, 0, 1);
  const serviceComplete =
    state === "WAITING_FOR_TRAFFIC" ||
    state === "CLEARING_FRONT_AND_RELEASE" ||
    (state === "DONE" && completedTireChange);
  const oldTireHandoff =
    state === "CHANGING_TIRES" &&
    progress >= PIT_CREW_OLD_TIRE_HANDOFF_WINDOW[0] &&
    progress <= PIT_CREW_OLD_TIRE_HANDOFF_WINDOW[1];
  for (const tire of tires.old) tire.visible = oldTireHandoff;
  for (const tire of tires.replacement) tire.visible = serviceComplete;
}

export function setPitCrewTireVisibility(
  model: THREE.Object3D,
  state: PitCrewChoreographyState,
  serviceProgress: number,
  completedTireChange = false
): void {
  updatePitCrewTireVisibility(collectPitCrewTireProps(model), state, serviceProgress, completedTireChange);
}

export function createPitCrewLivery(model: THREE.Group) {
  const clonedMaterials = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const suits = new Set<THREE.MeshStandardMaterial>();
  const kits = new Set<THREE.MeshStandardMaterial>();
  model.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const isolate = (material: THREE.Material) => {
      if (
        !(material instanceof THREE.MeshStandardMaterial) ||
        (material.name !== "SUITS" && material.name !== "KIT")
      ) return material;
      let copy = clonedMaterials.get(material);
      if (!copy) {
        copy = material.clone();
        copy.map = null;
        copy.needsUpdate = true;
        clonedMaterials.set(material, copy);
        (material.name === "SUITS" ? suits : kits).add(copy);
      }
      return copy;
    };
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(isolate)
      : isolate(mesh.material);
  });
  return {
    setTeamColor(primary: string, accent: string) {
      for (const material of suits) material.color.set(primary);
      for (const material of kits) material.color.set(accent);
    },
    dispose() {
      for (const material of clonedMaterials.values()) material.dispose();
      clonedMaterials.clear();
      suits.clear();
      kits.clear();
    },
  };
}

function loadTemplate(): Promise<PitCrewTemplate> {
  if (!templatePromise) {
    templatePromise = createGltfLoader()
      .loadAsync(withBasePath(PIT_CREW_URL))
      .then((gltf) => {
        const source = gltf.animations[0];
        if (!source) throw new Error("Pit crew animation is missing");
        const movingTracks = source.tracks.filter((track) => {
          if (/^Pits_.*Bip01_Master\.(?:position|quaternion|rotation)$/.test(track.name)) return false;
          const valueSize = track.getValueSize();
          const values = track.values;
          for (let i = valueSize; i < values.length; i++) {
            if (Math.abs(values[i] - values[i % valueSize]) > 1e-6) return true;
          }
          return false;
        });
        if (!movingTracks.length) throw new Error("Pit crew animation has no moving tracks");
        const tireTracks = movingTracks.filter((track) =>
          /(?:^|[.:])Pits_Tyre(?:New|Old)_|OLD_wheel/i.test(track.name)
        );
        const crewTracks = movingTracks.filter((track) => !tireTracks.includes(track));
        const animation = new THREE.AnimationClip(source.name, source.duration, crewTracks);
        const tireAnimation = tireTracks.length
          ? new THREE.AnimationClip(`${source.name}_tires`, source.duration, tireTracks)
          : null;
        const legTracks = crewTracks.filter((track) => /thigh|calf|shin|foot|toe/i.test(track.name));
        const legTracksByWorker = new Map<string, THREE.KeyframeTrack[]>();
        for (const track of legTracks) {
          const boneStart = track.name.indexOf("Bip01");
          if (boneStart < 0) continue;
          const prefix = track.name.slice(0, boneStart).replace(/[:.]+$/, "");
          const tracks = legTracksByWorker.get(prefix);
          if (tracks) tracks.push(track);
          else legTracksByWorker.set(prefix, [track]);
        }
        const gaitAnimations = [...legTracksByWorker].flatMap(([prefix, tracks]) => {
          const sourceClip = new THREE.AnimationClip(`${source.name}_${prefix}_legs`, source.duration, tracks);
          const clip = THREE.AnimationUtils.subclip(sourceClip, `PitCrewGait_${prefix}`, 22, 30, 30);
          return clip.duration > 0 ? [{ prefix, clip }] : [];
        });
        return {
          scene: gltf.scene,
          animation,
          tireAnimation,
          gaitAnimations,
        };
      })
      .catch((error: unknown) => {
        templatePromise = null;
        throw error;
      });
  }
  return templatePromise;
}

export function preloadPitCrewGltf(): void {
  if (preloadScheduled || templatePromise) return;
  preloadScheduled = true;
  const load = () => {
    void loadTemplate().catch((error: unknown) => {
      console.error("Pit crew GLB preload failed; no crew will be rendered until it can be loaded.", error);
    });
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(load, { timeout: 3000 });
  } else {
    window.setTimeout(load, 1000);
  }
}

function makeWorkerRepositioner(
  crewModel: THREE.Group,
  group: THREE.Group,
  wheelAnchors: () => readonly THREE.Object3D[]
): WorkerRepositioner {
  const workers: WorkerMove[] = [];
  const bootGroups = new Map<string, THREE.Object3D>();
  crewModel.updateWorldMatrix(true, true);
  group.updateWorldMatrix(true, true);
  crewModel.traverse((object) => {
    const marker = object.name.toLowerCase().indexOf("boots");
    if (marker < 0 || object.type !== "Group") return;
    bootGroups.set(object.name.slice(0, marker).replace(/[:.]+$/, ""), object);
  });

  crewModel.traverse((root) => {
    if (!root.name.endsWith("Bip01_Master") || !root.parent) return;
    const prefix = root.name.slice(0, -"Bip01_Master".length).replace(/[:.]+$/, "");
    const bootGroup = bootGroups.get(prefix);
    if (!bootGroup) throw new Error(`Pit crew worker ${prefix} has no matching authored boot group`);
    const boots: THREE.SkinnedMesh[] = [];
    bootGroup.traverse((object) => {
      const mesh = object as THREE.SkinnedMesh;
      if (mesh.isSkinnedMesh) boots.push(mesh);
    });
    if (!boots.length) throw new Error(`Pit crew boot group ${prefix} contains no skinned meshes`);
    const feet = new THREE.Box3();
    for (const mesh of boots) {
      mesh.skeleton.update();
      feet.expandByObject(mesh, true);
    }
    if (feet.isEmpty()) throw new Error(`Pit crew boot group ${prefix} has no measurable bounds`);
    const footLocal = group.worldToLocal(feet.getCenter(new THREE.Vector3()));
    const footWorld = group.localToWorld(footLocal.clone());
    workers.push({
      root,
      prefix,
      index: workers.length,
      home: root.position.clone(),
      homeEuler: new THREE.Euler().setFromQuaternion(root.quaternion),
      footLocal,
      parentFoot: root.parent.worldToLocal(footWorld),
      boots,
    });
  });
  if (workers.length !== 16) {
    throw new Error(`Expected 16 grounded pit crew workers, mapped ${workers.length}`);
  }

  const center = workers.reduce((sum, worker) => sum.add(worker.footLocal), new THREE.Vector3())
    .multiplyScalar(1 / Math.max(1, workers.length));
  const smooth = (value: number) => {
    const t = THREE.MathUtils.clamp(value, 0, 1);
    return t * t * (3 - 2 * t);
  };
  let grounded = false;
  let releasedPose: Map<THREE.Object3D, { position: THREE.Vector3; rotation: THREE.Quaternion }> | null = null;

  const move = (
    state: PitCrewChoreographyState,
    distanceM: number,
    clearingProgress: number,
    garageSideSign: -1 | 1,
    dtSeconds: number
  ) => {
    if (state !== "DONE") releasedPose = null;
    if (state === "DONE" && releasedPose) {
      for (const worker of workers) {
        const pose = releasedPose.get(worker.root);
        if (!pose) continue;
        worker.root.position.copy(pose.position);
        worker.root.quaternion.copy(pose.rotation);
      }
      return new Map();
    }

    const wheels = wheelAnchors().slice(0, 4);
    if (!workers.length || !wheels.length) return new Map();
    group.updateWorldMatrix(true, true);
    const wheelPositions = wheels.map((wheel) => {
      wheel.updateWorldMatrix(true, false);
      return group.worldToLocal(wheel.getWorldPosition(new THREE.Vector3()));
    });
    const align = state === "ALIGNING"
      ? pitCrewAlignmentProgress(distanceM)
      : ["CHANGING_TIRES", "WAITING_FOR_TRAFFIC", "CLEARING_FRONT_AND_RELEASE", "DONE"].includes(state)
        ? 1
        : 0;
    const opening = state === "OPENING_SPACE"
      ? pitCrewOpeningProgress(distanceM)
      : ["ALIGNING", "CHANGING_TIRES", "WAITING_FOR_TRAFFIC", "CLEARING_FRONT_AND_RELEASE", "DONE"].includes(state)
        ? 1
        : 0;
    const stepAlpha = 1 - Math.exp(-Math.max(0, dtSeconds) / 0.16);
    const movementSpeeds = new Map<string, number>();

    for (const worker of workers) {
      let nearestIndex = 0;
      let nearestDistanceSq = Number.POSITIVE_INFINITY;
      for (let i = 0; i < wheelPositions.length; i++) {
        const dx = worker.footLocal.x - wheelPositions[i].x;
        const dz = worker.footLocal.z - wheelPositions[i].z;
        const distanceSq = dx * dx + dz * dz;
        if (distanceSq < nearestDistanceSq) {
          nearestDistanceSq = distanceSq;
          nearestIndex = i;
        }
      }

      const wheel = wheelPositions[nearestIndex];
      let outward = new THREE.Vector3(worker.footLocal.x - wheel.x, 0, worker.footLocal.z - wheel.z);
      if (outward.lengthSq() < 1e-5) outward.set(worker.footLocal.x - center.x, 0, worker.footLocal.z - center.z);
      if (outward.lengthSq() < 1e-5) outward.set(nearestIndex % 2 === 0 ? 1 : -1, 0, 0);
      outward.normalize();

      const sideFromCenter = Math.sign(worker.footLocal.z - center.z);
      const sideFromName = /(?:FL|RL)(?:[:_]|$)/i.test(worker.prefix)
        ? 1
        : /(?:FR|RR)(?:[:_]|$)/i.test(worker.prefix)
          ? -1
          : worker.index % 2 === 0 ? 1 : -1;
      const lateral = new THREE.Vector3(0, 0, sideFromCenter || sideFromName);
      const stagedFoot = worker.footLocal.clone().addScaledVector(lateral, PIT_CREW_STAGE_OFFSET_M);
      const workFoot = wheel.clone().addScaledVector(outward, PIT_CREW_WORK_OFFSET_M);
      workFoot.y = worker.footLocal.y;
      const isFrontWorker = worker.prefix.startsWith("Pits_F");
      const garageSide = new THREE.Vector3(0, 0, garageSideSign);
      const clearedFoot = workFoot.clone().addScaledVector(garageSide, PIT_CREW_FRONT_CLEAR_OFFSET_M);

      const approachFoot = worker.footLocal.clone().lerp(stagedFoot, opening);
      const targetFoot = approachFoot.lerp(workFoot, align);
      if (worker.prefix.startsWith("Pits_R")) {
        targetFoot.addScaledVector(
          outward,
          PIT_CREW_REAR_ENTRY_SHIFT_M *
            pitCrewRearEntryShiftProgress(state, opening, align)
        );
      }
      const frontClearProgress = pitCrewFrontClearProgress(state, clearingProgress);
      if (isFrontWorker && frontClearProgress > 0) targetFoot.lerp(clearedFoot, frontClearProgress);

      const targetWorld = group.localToWorld(targetFoot);
      const movementSpeed = movePitCrewWorkerRoot(
        worker.root,
        worker.home,
        worker.parentFoot,
        targetWorld,
        stepAlpha,
        dtSeconds
      );
      movementSpeeds.set(worker.prefix, movementSpeed);

      const faceYaw = Math.atan2(-outward.x, -outward.z);
      const targetRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(
        worker.homeEuler.x,
        THREE.MathUtils.lerp(worker.homeEuler.y, faceYaw, align),
        worker.homeEuler.z
      ));
      if (isFrontWorker && frontClearProgress > 0) {
        targetRotation.setFromEuler(new THREE.Euler(
          worker.homeEuler.x,
          faceYaw + 0.35,
          worker.homeEuler.z
        ));
      }
      worker.root.quaternion.slerp(targetRotation, stepAlpha);
    }
    if (state === "DONE") {
      releasedPose = new Map(
        workers.map((worker) => [
          worker.root,
          { position: worker.root.position.clone(), rotation: worker.root.quaternion.clone() },
        ])
      );
    }
    return movementSpeeds;
  };

  const ground = () => {
    if (grounded) return;
    const groundY = group.getWorldPosition(new THREE.Vector3()).y;
    for (const worker of workers) {
      group.updateWorldMatrix(true, true);
      const feet = new THREE.Box3();
      for (const mesh of worker.boots) {
        mesh.skeleton.update();
        feet.expandByObject(mesh, true);
      }
      groundPitCrewWorkerToSurface(worker.root, feet, groundY);
    }
    group.updateWorldMatrix(true, true);
    grounded = true;
  };

  return { move, ground };
}

export function createGltfPitCrew(
  initialPrimary = "#182431",
  initialAccent = "#32d4e8"
): PitCrew {
  const group = new THREE.Group();
  group.name = "PIT_CREW";

  let model: THREE.Group | null = null;
  let modelLivery: ReturnType<typeof createPitCrewLivery> | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let action: THREE.AnimationAction | null = null;
  let tireAction: THREE.AnimationAction | null = null;
  let gaitActions = new Map<string, THREE.AnimationAction>();
  let tireProps: PitCrewTireProps | null = null;
  let crewFrustumCullingEnabled: boolean | null = null;
  let modelReady = false;
  let disposed = false;
  let primary = initialPrimary;
  let accent = initialAccent;
  let lastProgress = 0;
  let completedTireChange = false;
  let lastContext: PitCrewMotionContext = {};
  let workerReposition: WorkerRepositioner | null = null;
  let wheelAnchors: readonly THREE.Object3D[] = [];
  let lastState: PitCrewChoreographyState = "IDLE";
  const choreography = new PitCrewChoreography();

  const applyTeamColor = () => modelLivery?.setTeamColor(primary, accent);

  const applyAnimation = (
    state: PitCrewChoreographyState,
    dtSeconds: number,
    movementSpeeds: ReadonlyMap<string, number>
  ) => {
    if (!mixer || !action || !model) return;
    const changingTires = state === "CHANGING_TIRES";
    const serviceComplete =
      state === "WAITING_FOR_TRAFFIC" ||
      state === "CLEARING_FRONT_AND_RELEASE" ||
      state === "DONE";
    const serviceTime = THREE.MathUtils.lerp(
      PIT_CREW_ANIMATION_START_S,
      PIT_CREW_ANIMATION_END_S,
      lastProgress
    );
    action.enabled = true;
    action.paused = true;
    action.time = changingTires ? serviceTime : PIT_CREW_NEUTRAL_ANIMATION_S;
    if (tireAction) {
      tireAction.enabled = true;
      tireAction.paused = true;
      tireAction.time = changingTires
        ? serviceTime
        : serviceComplete
          ? PIT_CREW_ANIMATION_END_S
          : PIT_CREW_NEUTRAL_ANIMATION_S;
    }

    for (const [prefix, gaitAction] of gaitActions) {
      const speed = changingTires ? 0 : movementSpeeds.get(prefix) ?? 0;
      const gaitWeight = pitCrewGaitWeight(speed);
      gaitAction.enabled = true;
      gaitAction.paused = gaitWeight === 0;
      gaitAction.setEffectiveWeight(gaitWeight);
      gaitAction.timeScale = THREE.MathUtils.clamp(speed / 0.8, 0.35, 1.2);
    }
    if (changingTires) completedTireChange = false;
    else if (state === "WAITING_FOR_TRAFFIC" || state === "CLEARING_FRONT_AND_RELEASE") {
      completedTireChange = true;
    } else if (state === "IDLE" || state === "OPENING_SPACE" || state === "ALIGNING") {
      completedTireChange = false;
    }
    mixer.update(0);
    mixer.update(dtSeconds);
    if (tireProps) updatePitCrewTireVisibility(tireProps, state, lastProgress, completedTireChange);
  };

  const updateModel = (state: PitCrewChoreographyState, dtSeconds: number) => {
    if (!modelReady || !model || !workerReposition) return;
    workerReposition.ground();
    const distanceM = Number.isFinite(lastContext.distanceM)
      ? Math.max(0, lastContext.distanceM as number)
      : Number.POSITIVE_INFINITY;
    const movementSpeeds = workerReposition.move(
      state,
      distanceM,
      choreography.stateProgress,
      lastContext.garageSideSign ?? 1,
      dtSeconds
    );
    applyAnimation(state, dtSeconds, movementSpeeds);
    model.updateWorldMatrix(true, true);
    const shouldCull = state === "IDLE" &&
      [...movementSpeeds.values()].every((speed) => speed <= PIT_CREW_MOVEMENT_THRESHOLD_MPS);
    if (shouldCull !== crewFrustumCullingEnabled) {
      setPitCrewSkinnedFrustumCulling(model, shouldCull);
      crewFrustumCullingEnabled = shouldCull;
    }
  };

  void loadTemplate()
    .then((template) => {
      if (disposed) return;
      model = cloneSkinned(template.scene) as THREE.Group;
      model.name = "PIT_CREW_GLTF";
      model.scale.setScalar(0.01);
      alignPitCrewFeetToBase(model);
      tireProps = collectPitCrewTireProps(model);
      updatePitCrewTireVisibility(tireProps, "IDLE", 0, false);
      modelLivery = createPitCrewLivery(model);
      group.add(model);
      const crewMixer = new THREE.AnimationMixer(model);
      mixer = crewMixer;
      action = crewMixer.clipAction(template.animation);
      tireAction = template.tireAnimation ? crewMixer.clipAction(template.tireAnimation) : null;
      gaitActions = new Map();
      for (const { prefix, clip } of template.gaitAnimations) {
        const gaitAction = crewMixer.clipAction(clip);
        gaitAction.setLoop(THREE.LoopPingPong, Number.POSITIVE_INFINITY);
        gaitAction.setEffectiveWeight(0);
        gaitAction.play();
        gaitAction.paused = true;
        gaitActions.set(prefix, gaitAction);
      }
      action.play();
      action.paused = true;
      action.time = PIT_CREW_NEUTRAL_ANIMATION_S;
      if (tireAction) {
        tireAction.play();
        tireAction.paused = true;
        tireAction.time = PIT_CREW_NEUTRAL_ANIMATION_S;
      }
      mixer.update(0);
      workerReposition = makeWorkerRepositioner(model, group, () => wheelAnchors);
      modelReady = true;
      applyTeamColor();
      updateModel(lastState, 0);
    })
    .catch((error: unknown) => {
      if (!disposed) {
        console.error("Pit crew GLB failed to load; the crew has been disabled instead of using generated geometry.", error);
      }
    });

  return {
    group,
    setWheels: (wheels) => {
      wheelAnchors = [...wheels];
    },
    setTeamColor: (nextPrimary, nextAccent) => {
      primary = nextPrimary;
      accent = nextAccent ?? nextPrimary;
      applyTeamColor();
    },
    update: (phase, dtSeconds, serviceProgress, context = {}) => {
      const dt = Number.isFinite(dtSeconds) ? Math.min(0.1, Math.max(0, dtSeconds)) : 0;
      lastProgress = Number.isFinite(serviceProgress)
        ? THREE.MathUtils.clamp(serviceProgress as number, 0, 1)
        : 0;
      lastContext = context;
      const state = choreography.update(phase, dt, serviceProgress, context);
      lastState = state;
      updateModel(state, dt);
    },
    choreographyState: () => choreography.state,
    dispose: () => {
      disposed = true;
      action?.stop();
      tireAction?.stop();
      for (const gaitAction of gaitActions.values()) gaitAction.stop();
      mixer?.stopAllAction();
      modelLivery?.dispose();
      model?.removeFromParent();
      group.removeFromParent();
    },
  };
}

export const pitCrewChoreographyTimings = {
  approachReachM: PIT_CREW_APPROACH_REACH_M,
  alignmentReachM: PIT_CREW_ALIGNMENT_REACH_M,
  trafficClearS: PIT_CREW_TRAFFIC_CLEAR_S,
  frontClearS: PIT_CREW_FRONT_CLEAR_S,
} as const;
