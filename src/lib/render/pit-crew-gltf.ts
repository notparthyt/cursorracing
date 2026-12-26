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

interface PitCrewTemplate {
  scene: THREE.Group;
  animation: THREE.AnimationClip;
  tireAnimation: THREE.AnimationClip | null;
}

interface PitCrewTireProps {
  old: THREE.Object3D[];
  replacement: THREE.Object3D[];
}

let templatePromise: Promise<PitCrewTemplate> | null = null;
let preloadScheduled = false;
const pitBoxGroundHeights = new WeakMap<object, number>();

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
  const requestedIndex = telemetry.pitLane?.boxIndex ?? telemetry.pit?.boxIndex ?? 0;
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
  const requestedIndex = pitLane.boxIndex;
  if (Number.isInteger(requestedIndex) && requestedIndex! >= 0 && requestedIndex! < boxes.length) {
    return boxes[requestedIndex!] ?? null;
  }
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
        return {
          scene: gltf.scene,
          animation,
          tireAnimation,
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
  let tireProps: PitCrewTireProps | null = null;
  let crewFrustumCullingEnabled: boolean | null = null;
  let modelReady = false;
  let disposed = false;
  let primary = initialPrimary;
  let accent = initialAccent;
  let lastProgress = 0;
  let completedTireChange = false;
  let lastState: PitCrewChoreographyState = "IDLE";
  const choreography = new PitCrewChoreography();

  const applyTeamColor = () => modelLivery?.setTeamColor(primary, accent);

  const applyAnimation = (
    state: PitCrewChoreographyState,
    dtSeconds: number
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
    if (!modelReady || !model) return;
    applyAnimation(state, dtSeconds);
    model.updateWorldMatrix(true, true);
    const shouldCull = state !== "CHANGING_TIRES";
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
      action.play();
      action.paused = true;
      action.time = PIT_CREW_NEUTRAL_ANIMATION_S;
      if (tireAction) {
        tireAction.play();
        tireAction.paused = true;
        tireAction.time = PIT_CREW_NEUTRAL_ANIMATION_S;
      }
      mixer.update(0);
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
      const state = choreography.update(phase, dt, serviceProgress, context);
      lastState = state;
      updateModel(state, dt);
    },
    choreographyState: () => choreography.state,
    dispose: () => {
      disposed = true;
      action?.stop();
      tireAction?.stop();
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
